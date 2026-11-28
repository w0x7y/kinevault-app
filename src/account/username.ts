export const usernameAuthDomain = "users.kine.track";

const usernamePattern = /^[a-z0-9](?:[a-z0-9._-]{1,22}[a-z0-9])$/;

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

export function isValidUsername(value: string): boolean {
  const normalized = normalizeUsername(value);
  return usernamePattern.test(normalized) && !normalized.includes("..");
}

/** Maps a normalized username to its internal Supabase Auth email identifier. */
export function usernameToAuthEmail(username: string): string {
  return `${normalizeUsername(username)}@${usernameAuthDomain}`;
}

/** Extracts the username from an internal username-account email, or null for real emails (e.g. Google). */
export function authEmailToUsername(email: string | null | undefined): string | null {
  if (!email) return null;
  const normalized = email.trim().toLowerCase();
  const suffix = `@${usernameAuthDomain}`;
  if (!normalized.endsWith(suffix)) return null;
  const candidate = normalized.slice(0, -suffix.length);
  return isValidUsername(candidate) ? candidate : null;
}

/** What Settings displays for the signed-in account: username for password accounts, email for Google. */
export function accountIdentifier(user: { email?: string | null } | null | undefined): string {
  if (!user?.email) return "";
  return authEmailToUsername(user.email) ?? user.email;
}
