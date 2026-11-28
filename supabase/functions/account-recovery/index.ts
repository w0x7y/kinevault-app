import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import { createAccountRecoveryHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!url || !serviceKey) throw new Error("Account recovery service is not configured");

const turnstileSecret = Deno.env.get("TURNSTILE_SECRET")?.trim() ?? "";
const turnstileHostnames = new Set(
  (Deno.env.get("TURNSTILE_HOSTNAMES") ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
);

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});

async function verifyTurnstile(
  token: string | null,
  expectedAction: string,
  remoteIp: string,
): Promise<boolean> {
  // If Turnstile secret isn't configured in this environment, allow through.
  if (!turnstileSecret) return true;
  if (!token || token.length > 2048 || turnstileHostnames.size === 0) return false;
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({
        secret: turnstileSecret,
        response: token,
        ...(remoteIp !== "unknown" ? { remoteip: remoteIp } : {}),
      }),
    });
    if (!response.ok) return false;
    const result = (await response.json()) as {
      success?: boolean;
      action?: string;
      hostname?: string;
    };
    return (
      result.success === true &&
      result.action === expectedAction &&
      typeof result.hostname === "string" &&
      turnstileHostnames.has(result.hostname)
    );
  } catch {
    return false;
  }
}

Deno.serve(
  createAccountRecoveryHandler({
    async authenticate(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? null };
    },
    async recordAttempt(key, limit, windowSeconds) {
      const { data, error } = await admin.rpc("record_password_reset_attempt", {
        p_key: key,
        p_limit: limit,
        p_window_seconds: windowSeconds,
      });
      if (error) throw error;
      return data === true;
    },
    verifyCaptcha: verifyTurnstile,
    async saveRecovery(userId, username, questionId, answerHash) {
      const { error } = await admin.rpc("set_account_recovery", {
        p_user_id: userId,
        p_username: username,
        p_question_id: questionId,
        p_answer_hash: answerHash,
      });
      if (error) throw error;
    },
    async getRecovery(username) {
      const { data, error } = await admin.rpc("get_account_recovery", { p_username: username });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : null;
      if (!row || typeof row.user_id !== "string") return null;
      return {
        userId: row.user_id,
        questionId: row.question_id,
        answerHash: row.answer_hash,
      };
    },
    async updatePassword(userId, password) {
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      if (error) throw error;
    },
  }),
);
