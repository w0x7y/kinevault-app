# Web deploy

The web app is a static Expo Router export hosted on **Cloudflare Pages** at `https://kine-track.pages.dev`. `public/_headers` holds the production security headers (copied into `dist/_headers` by `npm run export:web`), and `vercel.json` keeps matching headers as a fallback. The store listings and Google sign-in use two pages there: `/privacy` and `/delete-account`.

## 1. Build and deploy to Cloudflare Pages

1. Export the static web bundle with the public environment variables set (Expo copies `EXPO_PUBLIC_*` values into the bundle at build time):

   | Name                                   | Value                                                            | Needed                                                                |
   | -------------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------------- |
   | `EXPO_PUBLIC_SUPABASE_URL`             | `https://kkywpvkckxniriatelta.supabase.co`                       | Yes                                                                   |
   | `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The publishable key from Supabase -> Project Settings -> API Keys | Yes                                                                   |
   | `EXPO_PUBLIC_TURNSTILE_SITE_KEY`       | `0x4AAAAAAGXHy2K9_fJIpIKs`                                       | Yes (CAPTCHA on sign-up, login and password reset)                    |
   | `EXPO_PUBLIC_TURNSTILE_ORIGIN`         | `https://kine-track.pages.dev`                                   | Optional (defaults to `https://kine-track.pages.dev`)                 |
   | `EXPO_PUBLIC_TRACK_PARTITIONS`         | Leave unset                                                      | Not until the [monthly history rollout](history-migration-rollout.md) |

   Everything here ships in the public bundle. Never add a service-role key, secret key, Turnstile secret or access token.

2. Build with Node 24 (`.nvmrc`):

   ```bash
   npm ci
   npm run export:web
   ```

   Expo writes `dist/` with clean URLs (`dist/privacy.html` -> `/privacy`, `dist/delete-account.html` -> `/delete-account`) and copies `public/_headers` to `dist/_headers`.

3. Deploy `dist/` to Cloudflare Pages project `kine-track` (production branch `main`). Cloudflare Pages free tier allows commercial applications and serves `dist/_headers` automatically.

## 2. Check the deployment

1. Check the headers:

   ```bash
   curl -sI https://kine-track.pages.dev/privacy | grep -i content-security-policy
   curl -sI https://kine-track.pages.dev/delete-account | grep -i content-security-policy
   ```

2. Open `https://kine-track.pages.dev/`, `/privacy` and `/delete-account` in a private window with the browser console open. None of them should log a Content Security Policy violation. Signed out, `/` moves on to setup ("Hi, I'm Kine."), and the other two stay on their own address.
3. Sign in with a test account and wait for Settings to say "All changes saved to your account." That confirms Supabase requests pass `connect-src` and Cloudflare Turnstile passes `script-src`/`frame-src`/`connect-src`.

A blocked inline script means Expo Router changed its hydration script, so the SHA-256 hash in `public/_headers` and `vercel.json` is stale. `tests/web-headers.test.ts` fails in `npm run check` when that happens.

To inspect the export locally before deploying, run `npm run export:web` and `npx expo serve` (note `expo serve` does not apply `public/_headers`, so check CSP on Cloudflare Pages).

## 3. Supabase Auth URLs

In Supabase, Authentication -> URL Configuration uses:

- Site URL: `https://kine-track.pages.dev`
- Redirect URLs:
  ```text
  kinevaulttrack://auth/callback
  kinevaulttrack://auth/callback?flow=recovery
  https://kine-track.pages.dev/auth/callback
  https://kine-track.pages.dev/auth/callback?flow=recovery
  ```

The web app asks Supabase to return to `<origin>/auth/callback` after Google sign-in (`redirectTo` in `src/account/provider.tsx`).

## 4. Google Auth Platform

In Google Cloud Console, open Google Auth Platform for the project that holds the sign-in client.

1. On **Branding**, set:
   - App home page: `https://kine-track.pages.dev/`
   - App privacy policy link: `https://kine-track.pages.dev/privacy`
   - Authorized domains: add `kine-track.pages.dev`. Keep `kkywpvkckxniriatelta.supabase.co`, which the sign-in redirect uses.
2. On **Audience**, choose **Publish app** to move it from Testing to In production. Until then, only listed test users can sign in with Google.

If Google asks for brand verification, verify the domain in Google Search Console with the HTML file method: put the file in `public/`, which the export copies to the site root, and redeploy.

## 5. Store listings

| Store             | Field                                             | URL                                          |
| ----------------- | ------------------------------------------------- | -------------------------------------------- |
| Google Play       | App content -> Privacy policy                      | `https://kine-track.pages.dev/privacy`        |
| Google Play       | App content -> Data safety, the delete account URL | `https://kine-track.pages.dev/delete-account` |
| App Store Connect | App Privacy -> Privacy Policy URL                  | `https://kine-track.pages.dev/privacy`        |
