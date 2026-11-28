import type { Session, User } from "@supabase/supabase-js";
import { parseAuthLink, sanitizedAuthPath } from "./auth-links.ts";
import {
  isSecurityQuestionId,
  isValidSecurityAnswer,
  type SecurityQuestionId,
} from "./security-questions.ts";
import type { RecoveryApiResult } from "./recovery-api.ts";
import { isValidUsername, normalizeUsername, usernameToAuthEmail } from "./username.ts";

type AuthError = { message: string; code?: string; status?: number };
type Result = { error: AuthError | null };
type SessionResult = Result & { data: { session: Session | null } };
export type AccountAuthPort = {
  getSession: () => Promise<SessionResult>;
  /** This device's saved session, read without the SDK's token refresh. */
  storedSession: () => Promise<Session | null>;
  onAuthStateChange: (callback: (event: string, session: Session | null) => void) => {
    data: { subscription: { unsubscribe: () => void } };
  };
  signInWithPassword: (credentials: {
    email: string;
    password: string;
    options?: { captchaToken?: string };
  }) => Promise<SessionResult>;
  signUp: (credentials: {
    email: string;
    password: string;
    options?: { captchaToken?: string };
  }) => Promise<Result & { data: { session: Session | null; user?: User | null } }>;
  signInWithOAuth: (credentials: {
    provider: "google";
    options: { redirectTo: string; skipBrowserRedirect: true };
  }) => Promise<{ data: { url: string | null }; error: AuthError | null }>;
  resetPasswordForEmail: (email: string, options: { redirectTo: string }) => Promise<Result>;
  updateUser: (attributes: { password: string }) => Promise<Result>;
  saveSecurityQuestion: (
    accessToken: string,
    questionId: SecurityQuestionId,
    answer: string,
  ) => Promise<RecoveryApiResult>;
  lookupSecurityQuestion: (
    username: string,
    captchaToken?: string,
  ) => Promise<RecoveryApiResult<{ questionId: SecurityQuestionId }>>;
  resetPasswordWithQuestion: (
    username: string,
    answer: string,
    password: string,
    captchaToken?: string,
  ) => Promise<RecoveryApiResult>;
  clearDeletedSession: (
    ownerId: string,
    isCurrent: () => boolean,
  ) => Promise<Result & { cleared: boolean }>;
  signOut: (options: { scope: "local" }) => Promise<Result>;
  exchangeCodeForSession: (code: string) => Promise<SessionResult>;
};
export type AccountSnapshot = {
  loading: boolean;
  configured: boolean;
  session: Session | null;
  user: User | null;
  recovery: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
};

const existingAccountMessage = "That username is already taken. Choose another, or log in.";

function messageFor(error: AuthError): string {
  if (error.code === "invalid_credentials")
    return "The username or password is incorrect. Try again.";
  if (error.code === "user_already_exists") return existingAccountMessage;
  if (error.code === "captcha_failed")
    return "Security check didn't pass. Complete the check and try again.";
  if (error.code === "email_address_not_authorized")
    return "Account services aren't configured for this request yet. Contact Kine Track support.";
  if (error.code === "weak_password" || error.code === "validation_failed")
    return "Check your username and use a password of at least 10 characters.";
  if (error.code === "over_email_send_rate_limit" || error.status === 429)
    return "Too many requests. Wait a little before trying again.";
  if (
    error.code === "otp_expired" ||
    error.code === "flow_state_expired" ||
    error.code === "flow_state_not_found"
  )
    return "This sign-in link has expired or already been used. Request a new one.";
  if (error.code === "bad_code_verifier" || error.code === "pkce_code_verifier_not_found")
    return "Open this sign-in link on the device where you requested it, or request a new one.";
  return "Couldn't complete your account request. Check your connection and try again.";
}

type AccountControllerOptions = {
  redirectTo: string;
  /** Opens the provider's sign-in page; resolves with the callback URL, or null when the user leaves. */
  openAuthSession: (url: string) => Promise<string | null>;
  /** False where the browser session keeps the provider's redirect (iOS), so no callback
   * screen acknowledges the result. Android also opens the callback route, which may
   * remount and resume it. Defaults to true. */
  oauthRedirectOpensCallback?: boolean;
};

export function createAccountController(
  auth: AccountAuthPort | null,
  options: AccountControllerOptions,
) {
  let snapshot: AccountSnapshot = {
    loading: Boolean(auth),
    configured: Boolean(auth),
    session: null,
    user: null,
    recovery: false,
    busy: false,
    error: null,
    notice: null,
  };
  const listeners = new Set<() => void>();
  let running = false;
  let generation = 0;
  let authRevision = 0;
  let identityRevision = 0;
  let recoveryRevision = 0;
  let unsubscribe: (() => void) | undefined;
  let pending = false;
  let googleOpen = false;
  const completedLinks = new Set<string>();
  const pendingLinks = new Map<string, Promise<boolean>>();
  // Lives above account-owned screen remounts; credentials never leave memory.
  let callbackContext: { target: string; result: Promise<boolean> } | null = null;
  function callbackTarget(value: string, requireClean = false): string | null {
    try {
      const url = new URL(value);
      if (requireClean && (url.search || url.hash)) return null;
      url.search = "";
      url.hash = "";
      return url.href;
    } catch {
      return null;
    }
  }
  function resumeAuthLink(cleanUrl: string): Promise<boolean> | null {
    const target = callbackTarget(cleanUrl, true);
    return target && callbackContext?.target === target ? callbackContext.result : null;
  }
  function clearCallbackContext() {
    callbackContext = null;
    completedLinks.clear();
  }
  function publish(patch: Partial<AccountSnapshot>) {
    snapshot = { ...snapshot, ...patch };
    listeners.forEach((listener) => listener());
  }
  function publishSession(
    session: Session | null,
    recovery = snapshot.user?.id === session?.user.id && snapshot.recovery,
  ) {
    const changedIdentity = snapshot.user?.id !== session?.user.id;
    if (changedIdentity) identityRevision++;
    publish({
      loading: false,
      session,
      user: session?.user ?? null,
      recovery: Boolean(session) && recovery,
      ...(changedIdentity ? { error: null, notice: null } : {}),
    });
  }
  function clearFeedback() {
    publish({ error: null, notice: null });
  }
  function username(value: string): string | null {
    const normalized = normalizeUsername(value);
    if (!isValidUsername(normalized)) {
      publish({
        error: "Use 3 to 24 letters, numbers, dots, hyphens or underscores for your username.",
        notice: null,
      });
      return null;
    }
    return normalized;
  }
  function password(value: string, creating: boolean): boolean {
    if (!value || (creating && value.length < 10) || value.length > 128) {
      publish({
        error: creating
          ? "Use at least 10 characters and no more than 128 for your password."
          : "Enter your password, up to 128 characters.",
        notice: null,
      });
      return false;
    }
    return true;
  }
  function securityAnswer(value: string): string | null {
    if (!isValidSecurityAnswer(value)) {
      publish({
        error: "Enter a security answer between 2 and 100 characters.",
        notice: null,
      });
      return null;
    }
    return value.trim();
  }
  async function run(
    work: (
      port: AccountAuthPort,
      current: () => boolean,
      revision: number,
      sameJourney: () => boolean,
    ) => Promise<boolean>,
  ): Promise<boolean> {
    if (!running || pending || snapshot.loading) return false;
    if (!auth) {
      publish({
        error: "Account sign-in isn't configured yet. Your saved tracking stays on this device.",
        notice: null,
      });
      return false;
    }
    pending = true;
    const id = generation;
    const revision = authRevision;
    const identity = identityRevision;
    const recovery = recoveryRevision;
    const current = () => running && id === generation;
    const sameJourney = () =>
      current() && identity === identityRevision && recovery === recoveryRevision;
    publish({ busy: true, error: null, notice: null });
    try {
      if (!sameJourney()) return false;
      return await work(auth, current, revision, sameJourney);
    } catch {
      if (sameJourney())
        publish({
          error: "Couldn't complete your account request. Check your connection and try again.",
        });
      return false;
    } finally {
      if (current()) {
        pending = false;
        publish({ busy: false });
      }
    }
  }
  function check(result: Result, current: () => boolean, errorCurrent = current): boolean {
    if (!current()) return false;
    if (result.error) {
      if (errorCurrent()) publish({ error: messageFor(result.error) });
      return false;
    }
    return true;
  }
  const controller = {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start() {
      if (running) return;
      running = true;
      const id = ++generation;
      pending = false;
      publish({ loading: Boolean(auth), busy: false });
      if (!auth || !running || id !== generation) return;
      const revision = authRevision;
      const { data } = auth.onAuthStateChange((event, session) => {
        if (!running || id !== generation) return;
        if (event === "SIGNED_OUT") clearCallbackContext();
        else if (snapshot.user && snapshot.user.id !== session?.user.id) {
          completedLinks.clear();
          if (!pendingLinks.size) callbackContext = null;
        }
        authRevision++;
        if (event === "PASSWORD_RECOVERY") recoveryRevision++;
        publishSession(
          session,
          event === "PASSWORD_RECOVERY"
            ? true
            : event === "SIGNED_OUT"
              ? false
              : snapshot.user?.id === session?.user.id && snapshot.recovery,
        );
      });
      if (!running || id !== generation) {
        data.subscription.unsubscribe();
        return;
      }
      unsubscribe = () => data.subscription.unsubscribe();
      void auth
        .storedSession()
        .then((session) => {
          const current = running && id === generation && revision === authRevision;
          if (session && current && snapshot.loading) publishSession(session);
        })
        .catch(() => {});
      const failed = () => {
        if (running && id === generation && revision === authRevision && !snapshot.user)
          publish({
            loading: false,
            error: "Couldn't restore your account session. Try logging in again.",
          });
      };
      void auth
        .getSession()
        .then((result) => {
          if (result.error) failed();
          else if (running && id === generation && revision === authRevision)
            publishSession(result.data.session);
        })
        .catch(failed);
    },
    stop() {
      running = false;
      generation++;
      pending = false;
      unsubscribe?.();
      unsubscribe = undefined;
      pendingLinks.clear();
      clearCallbackContext();
    },
    clearFeedback,
    async signIn(handle: string, secret: string, captchaToken?: string) {
      const normalized = username(handle);
      if (!normalized || !password(secret, false)) return false;
      return run(async (port, current, revision, sameJourney) => {
        const result = await port.signInWithPassword({
          email: usernameToAuthEmail(normalized),
          password: secret,
          ...(captchaToken ? { options: { captchaToken } } : {}),
        });
        if (!check(result, current, sameJourney)) return false;
        if (!result.data.session) {
          if (sameJourney())
            publish({ error: "Couldn't start your account session. Try logging in again." });
          return false;
        }
        if (revision === authRevision) publishSession(result.data.session, false);
        else if (sameJourney() && snapshot.user?.id === result.data.session.user.id)
          publish({ recovery: false });
        return snapshot.user?.id === result.data.session.user.id;
      });
    },
    async signInWithGoogle(): Promise<boolean> {
      // A second sign-in would replace the open browser's PKCE verifier.
      if (googleOpen) return false;
      googleOpen = true;
      try {
        let providerUrl = null as string | null;
        const started = await run(async (port, _current, _revision, sameJourney) => {
          const result = await port.signInWithOAuth({
            provider: "google",
            options: { redirectTo: options.redirectTo, skipBrowserRedirect: true },
          });
          if (!check(result, sameJourney)) return false;
          providerUrl = result.data.url;
          return providerUrl !== null;
        });
        if (!started || !providerUrl) return false;
        let callback: string | null;
        try {
          callback = await options.openAuthSession(providerUrl);
        } catch {
          publish({ error: "Couldn't open Google sign-in. Try again." });
          return false;
        }
        if (!callback) return false;
        if (parseAuthLink(callback).kind !== "code") {
          publish({ error: "Google sign-in didn't finish. Try again." });
          return false;
        }
        const result = controller.completeAuthLink(callback);
        const signedIn = await result;
        if (options.oauthRedirectOpensCallback === false && callbackContext?.result === result)
          callbackContext = null;
        return signedIn;
      } finally {
        googleOpen = false;
      }
    },
    async signUp(
      handle: string,
      secret: string,
      securityQuestion: { questionId: SecurityQuestionId; answer: string },
      captchaToken?: string,
    ) {
      const normalized = username(handle);
      if (!normalized || !password(secret, true)) return false;
      if (!isSecurityQuestionId(securityQuestion.questionId)) {
        publish({ error: "Choose a security question.", notice: null });
        return false;
      }
      const trimmedAnswer = securityAnswer(securityQuestion.answer);
      if (!trimmedAnswer) return false;
      return run(async (port, current, revision, sameJourney) => {
        const result = await port.signUp({
          email: usernameToAuthEmail(normalized),
          password: secret,
          ...(captchaToken ? { options: { captchaToken } } : {}),
        });
        if (!check(result, current, sameJourney)) return false;
        if (!result.data.session && result.data.user?.identities?.length === 0) {
          if (sameJourney()) publish({ error: existingAccountMessage });
          return false;
        }
        if (!result.data.session) {
          if (sameJourney())
            publish({ error: "Couldn't start your account session. Try logging in again." });
          return false;
        }
        const saved = await port.saveSecurityQuestion(
          result.data.session.access_token,
          securityQuestion.questionId,
          trimmedAnswer,
        );
        if (!current()) return false;
        if (revision === authRevision) publishSession(result.data.session, false);
        if (!saved.ok && snapshot.user?.id === result.data.session.user.id)
          publish({ error: saved.error });
        return snapshot.user?.id === result.data.session.user.id;
      });
    },
    async lookupSecurityQuestion(
      handle: string,
      captchaToken?: string,
    ): Promise<SecurityQuestionId | null> {
      const normalized = username(handle);
      if (!normalized) return null;
      let questionId: SecurityQuestionId | null = null;
      await run(async (port, _current, _revision, sameJourney) => {
        const result = await port.lookupSecurityQuestion(normalized, captchaToken);
        if (!sameJourney()) return false;
        if (!result.ok) {
          publish({ error: result.error });
          return false;
        }
        questionId = result.questionId;
        return true;
      });
      return questionId;
    },
    async resetPasswordWithQuestion(
      handle: string,
      answer: string,
      secret: string,
      captchaToken?: string,
    ): Promise<boolean> {
      const normalized = username(handle);
      if (!normalized) return false;
      const trimmedAnswer = securityAnswer(answer);
      if (!trimmedAnswer || !password(secret, true)) return false;
      return run(async (port, _current, _revision, sameJourney) => {
        const result = await port.resetPasswordWithQuestion(
          normalized,
          trimmedAnswer,
          secret,
          captchaToken,
        );
        if (!sameJourney()) return false;
        if (!result.ok) {
          publish({ error: result.error });
          return false;
        }
        publish({ notice: "Your password has been updated. Log in with your new password." });
        return true;
      });
    },
    async updatePassword(secret: string) {
      if (!password(secret, true)) return false;
      if (!snapshot.session || !snapshot.recovery) {
        publish({ error: "Open the password reset link first." });
        return false;
      }
      return run(async (port, _current, _revision, sameJourney) => {
        if (!check(await port.updateUser({ password: secret }), sameJourney)) return false;
        publish({ recovery: false, notice: "Your password has been updated." });
        return true;
      });
    },
    async signOut() {
      return run(async (port, current, revision, sameJourney) => {
        if (!check(await port.signOut({ scope: "local" }), current, sameJourney)) return false;
        if (revision === authRevision || !snapshot.session) {
          clearCallbackContext();
          publishSession(null, false);
        }
        return snapshot.session === null;
      });
    },
    async deleteAccount(
      ownerId: string,
      remove: (isCurrent: () => boolean) => Promise<string | null>,
      failureFeedback?: { isCurrent: () => boolean; reportError: (message: string) => void },
    ) {
      return run(async (port, _current, _revision, sameJourney) => {
        const isOwner = () => sameJourney() && snapshot.user?.id === ownerId;
        if (!isOwner()) return false;
        let cleanupNotice: string | null;
        try {
          cleanupNotice = await remove(isOwner);
        } catch (error) {
          if (isOwner()) {
            const message =
              error instanceof Error
                ? error.message
                : "Couldn't confirm account deletion. Your local data has been kept.";
            if (failureFeedback) {
              if (failureFeedback.isCurrent()) failureFeedback.reportError(message);
            } else publish({ error: message });
          }
          return false;
        }
        if (!isOwner()) return false;
        let logoutFailed = false;
        const identityBeforeClear = identityRevision;
        try {
          const cleared = await port.clearDeletedSession(ownerId, isOwner);
          if (!cleared.cleared && !cleared.error) return false;
          logoutFailed = Boolean(cleared.error);
        } catch {
          logoutFailed = true;
        }
        if (
          !_current() ||
          (!isOwner() && (snapshot.user !== null || identityRevision !== identityBeforeClear + 1))
        )
          return false;
        clearCallbackContext();
        publishSession(null, false);
        publish({
          notice: cleanupNotice ?? "Your Kine Track account has been deleted.",
          error: logoutFailed
            ? "Your account was deleted, but this device couldn't clear its login. Close the app and clear its storage."
            : null,
        });
        return true;
      });
    },
    acknowledgeAuthLink() {
      callbackContext = null;
    },
    /** A cleaned callback URL resumes the link this controller retained for a remounted screen. */
    completeAuthLink(url: string): Promise<boolean> {
      const retained = resumeAuthLink(url);
      if (retained) return retained;
      if (completedLinks.has(url)) return Promise.resolve(true);
      const existing = pendingLinks.get(url);
      if (existing) return existing;
      const parsed = parseAuthLink(url);
      if (parsed.kind === "invalid" || parsed.kind === "error") {
        if (sanitizedAuthPath(url))
          callbackContext = { target: callbackTarget(url)!, result: Promise.resolve(false) };
        publish({
          error:
            parsed.kind === "error"
              ? parsed.message
              : "This sign-in link couldn't be verified. Request a new one and try again.",
          notice: null,
        });
        return Promise.resolve(false);
      }
      let resolve!: (success: boolean) => void;
      const result = new Promise<boolean>((done) => {
        resolve = done;
      });
      pendingLinks.set(url, result);
      callbackContext = { target: callbackTarget(url)!, result };
      void run(async (port, current, revision, sameJourney) => {
        const response = await port.exchangeCodeForSession(parsed.code);
        if (!check(response, current, sameJourney) || !response.data.session) return false;
        if (revision === authRevision) publishSession(response.data.session, parsed.recovery);
        else if (snapshot.user?.id === response.data.session.user.id && parsed.recovery)
          publish({ recovery: true });
        if (snapshot.user?.id !== response.data.session.user.id) return false;
        completedLinks.add(url);
        if (completedLinks.size > 8) completedLinks.delete(completedLinks.values().next().value!);
        return true;
      })
        .then(resolve)
        .finally(() => {
          if (pendingLinks.get(url) === result) pendingLinks.delete(url);
        });
      return result;
    },
  };
  return controller;
}

const appControllers = new WeakMap<AccountAuthPort, ReturnType<typeof createAccountController>>();
export function getAppAccountController(
  auth: AccountAuthPort | null,
  options: AccountControllerOptions,
) {
  if (!auth) return createAccountController(null, options);
  let controller = appControllers.get(auth);
  if (!controller) {
    controller = createAccountController(auth, options);
    appControllers.set(auth, controller);
  }
  return controller;
}
