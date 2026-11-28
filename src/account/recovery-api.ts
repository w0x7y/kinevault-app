import { isSecurityQuestionId, type SecurityQuestionId } from "./security-questions.ts";

export type RecoveryApiResult<T = object> =
  ({ ok: true } & T) | { ok: false; error: string; status: number };

function config() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!url || !key) return null;
  return { endpoint: `${url.replace(/\/$/, "")}/functions/v1/account-recovery`, key };
}

async function postRecovery<T extends Record<string, unknown>>(
  body: Record<string, unknown>,
  accessToken?: string,
): Promise<RecoveryApiResult<T>> {
  const settings = config();
  if (!settings) {
    return { ok: false, status: 503, error: "Account services are not configured." };
  }
  const headers: Record<string, string> = {
    apikey: settings.key,
    "Content-Type": "application/json",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  const response = await fetch(settings.endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  let payload: Record<string, unknown> = {};
  try {
    const parsed = await response.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed))
      payload = parsed as Record<string, unknown>;
  } catch {
    /* Non-JSON responses fall through to generic status handling. */
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error:
        typeof payload.error === "string"
          ? payload.error
          : "Couldn't complete your account request. Check your connection and try again.",
    };
  }
  return { ok: true, ...(payload as T) };
}

export async function saveSecurityQuestion(
  accessToken: string,
  questionId: SecurityQuestionId,
  answer: string,
): Promise<RecoveryApiResult> {
  return postRecovery({ action: "save", questionId, answer }, accessToken);
}

export async function lookupSecurityQuestion(
  username: string,
  captchaToken?: string,
): Promise<RecoveryApiResult<{ questionId: SecurityQuestionId }>> {
  const result = await postRecovery<{ questionId?: unknown }>({
    action: "question",
    username,
    ...(captchaToken ? { captchaToken } : {}),
  });
  if (!result.ok) return result;
  if (!isSecurityQuestionId(result.questionId)) {
    return {
      ok: false,
      status: 502,
      error: "Couldn't load the security question. Try again.",
    };
  }
  return { ok: true, questionId: result.questionId };
}

export async function resetPasswordWithQuestion(
  username: string,
  answer: string,
  password: string,
  captchaToken?: string,
): Promise<RecoveryApiResult> {
  return postRecovery({
    action: "reset",
    username,
    answer,
    password,
    ...(captchaToken ? { captchaToken } : {}),
  });
}
