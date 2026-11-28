import { jsonReply as reply, preflightReply, readLimited } from "../_shared/request.ts";
import { hashAnswer, hashKey, normalizeAnswer, verifyAnswer } from "./crypto.ts";

const usernameDomain = "users.kine.track";
const usernamePattern = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])$/;
const questionIds = new Set([
  "first_pet",
  "birth_city",
  "childhood_nickname",
  "first_school",
  "favorite_teacher",
  "first_car",
]);

export type RecoveryRecord = { userId: string; questionId: string; answerHash: string };

export type AccountRecoveryPort = {
  authenticate(token: string): Promise<{ id: string; email: string | null } | null>;
  recordAttempt(key: string, limit: number, windowSeconds: number): Promise<boolean>;
  verifyCaptcha(token: string | null, expectedAction: string, remoteIp: string): Promise<boolean>;
  saveRecovery(
    userId: string,
    username: string,
    questionId: string,
    answerHash: string,
  ): Promise<void>;
  getRecovery(username: string): Promise<RecoveryRecord | null>;
  updatePassword(userId: string, password: string): Promise<void>;
};

function parseUsername(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (!usernamePattern.test(normalized) || normalized.includes("..")) return null;
  return normalized;
}

function usernameFromAuthEmail(email: string | null): string | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  const suffix = `@${usernameDomain}`;
  if (!normalized.endsWith(suffix)) return null;
  return parseUsername(normalized.slice(0, -suffix.length));
}

function parseAnswer(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = normalizeAnswer(value);
  return normalized.length >= 2 && normalized.length <= 100 ? normalized : null;
}

function clientIp(request: Request): string {
  const forwarded =
    request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for");
  return forwarded?.split(",")[0]?.trim() || "unknown";
}

export function createAccountRecoveryHandler(port: AccountRecoveryPort) {
  return async (request: Request): Promise<Response> => {
    if (request.method === "OPTIONS") return preflightReply();
    if (request.method !== "POST") return reply(405, { error: "Method not allowed" });

    let body: Record<string, unknown>;
    try {
      const bytes = await readLimited(request.body, 4096);
      if (!bytes) return reply(413, { error: "Request too large" });
      const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
        return reply(400, { error: "Invalid request" });
      body = parsed as Record<string, unknown>;
    } catch {
      return reply(400, { error: "Invalid request" });
    }

    const action = body.action;
    if (action === "save") {
      const token = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
      if (!token) return reply(401, { error: "Authentication required" });
      const questionId = body.questionId;
      const answer = parseAnswer(body.answer);
      if (typeof questionId !== "string" || !questionIds.has(questionId) || !answer)
        return reply(400, { error: "Choose a security question and enter an answer." });
      try {
        const owner = await port.authenticate(token);
        if (!owner) return reply(401, { error: "Authentication required" });
        const username = usernameFromAuthEmail(owner.email);
        if (!username)
          return reply(400, { error: "Security questions apply only to username accounts." });
        if (!(await port.recordAttempt(`save:${owner.id}`, 10, 3600)))
          return reply(429, { error: "Too many requests. Wait a little before trying again." });
        const hash = await hashAnswer(answer);
        await port.saveRecovery(owner.id, username, questionId, hash);
        return reply(200, { saved: true });
      } catch {
        return reply(503, { error: "Couldn't save your security question. Try again." });
      }
    }

    const ip = clientIp(request);
    const captchaToken = typeof body.captchaToken === "string" ? body.captchaToken : null;

    if (action === "question") {
      const username = parseUsername(body.username);
      if (!username) return reply(400, { error: "Enter a valid username." });
      try {
        const ipKey = `q-ip:${await hashKey(ip)}`;
        const allowedIp = await port.recordAttempt(ipKey, 20, 3600);
        const allowedUser = await port.recordAttempt(`q-user:${username}`, 10, 3600);
        if (!allowedIp || !allowedUser)
          return reply(429, { error: "Too many requests. Wait a little before trying again." });
        if (!(await port.verifyCaptcha(captchaToken, "reset-lookup", ip)))
          return reply(403, {
            error: "Security check didn't pass. Complete the check and try again.",
          });
        const record = await port.getRecovery(username);
        if (!record)
          return reply(404, { error: "No username account with a security question was found." });
        return reply(200, { questionId: record.questionId });
      } catch {
        return reply(503, { error: "Couldn't look up your security question. Try again." });
      }
    }

    if (action === "reset") {
      const username = parseUsername(body.username);
      const answer = parseAnswer(body.answer);
      const password = body.password;
      if (!username || !answer)
        return reply(400, { error: "Enter your username and security answer." });
      if (typeof password !== "string" || password.length < 10 || password.length > 128)
        return reply(400, {
          error: "Use at least 10 characters and no more than 128 for your password.",
        });
      try {
        const ipKey = `r-ip:${await hashKey(ip)}`;
        const allowedIp = await port.recordAttempt(ipKey, 15, 3600);
        const allowedUser = await port.recordAttempt(`r-user:${username}`, 5, 3600);
        if (!allowedIp || !allowedUser)
          return reply(429, {
            error: "Too many reset attempts. Wait an hour before trying again.",
          });
        if (!(await port.verifyCaptcha(captchaToken, "reset-password", ip)))
          return reply(403, {
            error: "Security check didn't pass. Complete the check and try again.",
          });
        const record = await port.getRecovery(username);
        if (!record || !(await verifyAnswer(answer, record.answerHash)))
          return reply(403, { error: "The username or security answer is incorrect." });
        await port.updatePassword(record.userId, password);
        return reply(200, { updated: true });
      } catch {
        return reply(503, { error: "Couldn't reset your password right now. Try again." });
      }
    }

    return reply(400, { error: "Invalid request" });
  };
}
