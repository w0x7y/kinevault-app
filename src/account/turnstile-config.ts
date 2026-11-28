export function turnstileSiteKey(): string | null {
  const key = process.env.EXPO_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  return key ? key : null;
}

export function turnstileOrigin(): string {
  const origin = process.env.EXPO_PUBLIC_TURNSTILE_ORIGIN?.trim();
  return origin || "https://kine-track.pages.dev";
}
