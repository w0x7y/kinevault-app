import assert from "node:assert/strict";
import test from "node:test";
import {
  accountIdentifier,
  authEmailToUsername,
  isValidUsername,
  usernameToAuthEmail,
} from "../src/account/username.ts";
import {
  isSecurityQuestionId,
  normalizeSecurityAnswer,
} from "../src/account/security-questions.ts";
import { hashAnswer, verifyAnswer } from "../supabase/functions/account-recovery/crypto.ts";
import {
  createAccountRecoveryHandler,
  type AccountRecoveryPort,
  type RecoveryRecord,
} from "../supabase/functions/account-recovery/handler.ts";

test("username normalization, validation and auth-email mapping handle edge cases", () => {
  assert.equal(isValidUsername("alex_99"), true);
  assert.equal(isValidUsername("A.B-1"), true);
  assert.equal(isValidUsername("ab"), false);
  assert.equal(isValidUsername("a".repeat(25)), false);
  assert.equal(isValidUsername("_alex"), false);
  assert.equal(isValidUsername("alex..one"), false);
  assert.equal(isValidUsername("alex@example.com"), false);
  assert.equal(usernameToAuthEmail(" Alex_99 "), "alex_99@users.kine.track");
  assert.equal(authEmailToUsername("alex_99@users.kine.track"), "alex_99");
  assert.equal(authEmailToUsername("alex@gmail.com"), null);
  assert.equal(accountIdentifier({ email: "alex_99@users.kine.track" }), "alex_99");
  assert.equal(accountIdentifier({ email: "alex@gmail.com" }), "alex@gmail.com");
});

test("security answer hashing is salted, case-insensitive and whitespace-normalized", async () => {
  assert.equal(isSecurityQuestionId("first_pet"), true);
  assert.equal(isSecurityQuestionId("custom"), false);
  assert.equal(normalizeSecurityAnswer("  Fluffy   Dog "), "fluffy dog");
  const hashA = await hashAnswer("  Fluffy   Dog ");
  const hashB = await hashAnswer("fluffy dog");
  assert.notEqual(hashA, hashB);
  assert.equal(await verifyAnswer("FLUFFY dog", hashA), true);
  assert.equal(await verifyAnswer("mittens", hashA), false);
});

test("account-recovery handler saves, looks up and resets passwords with rate limits and captcha", async () => {
  const saved = new Map<string, RecoveryRecord>();
  const attempts = new Map<string, number>();
  const updatedPasswords: { userId: string; password: string }[] = [];
  let captchaOk = true;

  const port: AccountRecoveryPort = {
    async authenticate(token) {
      return token === "valid-jwt" ? { id: "user-1", email: "alex_99@users.kine.track" } : null;
    },
    async recordAttempt(key, limit) {
      const next = (attempts.get(key) ?? 0) + 1;
      if (next > limit) return false;
      attempts.set(key, next);
      return true;
    },
    async verifyCaptcha(token, expectedAction) {
      return captchaOk && token === `tok:${expectedAction}`;
    },
    async saveRecovery(userId, username, questionId, answerHash) {
      saved.set(username, { userId, questionId, answerHash });
    },
    async getRecovery(username) {
      return saved.get(username) ?? null;
    },
    async updatePassword(userId, password) {
      updatedPasswords.push({ userId, password });
    },
  };
  const handler = createAccountRecoveryHandler(port);
  const post = (body: unknown, token?: string) =>
    handler(
      new Request("https://example.test/functions/v1/account-recovery", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );

  // Unauthenticated save fails.
  assert.equal(
    (await post({ action: "save", questionId: "first_pet", answer: "Milo" })).status,
    401,
  );
  // Authenticated save succeeds.
  assert.equal(
    (await post({ action: "save", questionId: "first_pet", answer: "Milo" }, "valid-jwt")).status,
    200,
  );

  // Question lookup rejects invalid captcha, then returns questionId with valid captcha.
  assert.equal(
    (await post({ action: "question", username: "alex_99", captchaToken: "bad" })).status,
    403,
  );
  const lookup = await post({
    action: "question",
    username: "alex_99",
    captchaToken: "tok:reset-lookup",
  });
  assert.equal(lookup.status, 200);
  assert.deepEqual(await lookup.json(), { questionId: "first_pet" });

  // Wrong answer fails with 403.
  assert.equal(
    (
      await post({
        action: "reset",
        username: "alex_99",
        answer: "wrong",
        password: "new-safe-password",
        captchaToken: "tok:reset-password",
      })
    ).status,
    403,
  );

  // Correct answer updates password.
  const reset = await post({
    action: "reset",
    username: "alex_99",
    answer: "  milo ",
    password: "new-safe-password",
    captchaToken: "tok:reset-password",
  });
  assert.equal(reset.status, 200);
  assert.deepEqual(updatedPasswords, [{ userId: "user-1", password: "new-safe-password" }]);

  // Exhausting the 5/hour per-username limit returns 429.
  for (let i = 0; i < 3; i++) {
    await post({
      action: "reset",
      username: "alex_99",
      answer: "wrong",
      password: "new-safe-password",
      captchaToken: "tok:reset-password",
    });
  }
  assert.equal(
    (
      await post({
        action: "reset",
        username: "alex_99",
        answer: "milo",
        password: "new-safe-password",
        captchaToken: "tok:reset-password",
      })
    ).status,
    429,
  );

  captchaOk = false;
  assert.equal(
    (await post({ action: "question", username: "alex_99", captchaToken: "tok:reset-lookup" }))
      .status,
    403,
  );
});
