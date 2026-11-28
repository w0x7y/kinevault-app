import type { AccountAuthPort } from "./controller.ts";
import { persistedSession, type OwnedSessionStorage } from "./owned-session-storage.ts";
import {
  lookupSecurityQuestion,
  resetPasswordWithQuestion,
  saveSecurityQuestion,
} from "./recovery-api.ts";

type RecoveryPort = Pick<
  AccountAuthPort,
  "saveSecurityQuestion" | "lookupSecurityQuestion" | "resetPasswordWithQuestion"
>;

/** Server deletion already revoked sessions; clearing this device needs no HTTP logout. */
export function createAccountAuthAdapter(
  auth: Omit<AccountAuthPort, "clearDeletedSession" | "storedSession" | keyof RecoveryPort>,
  storage: OwnedSessionStorage,
  storageKey: string,
  recovery: RecoveryPort = {
    saveSecurityQuestion,
    lookupSecurityQuestion,
    resetPasswordWithQuestion,
  },
): AccountAuthPort {
  return {
    getSession: () => auth.getSession(),
    storedSession: async () => persistedSession(await storage.getItem(storageKey)),
    onAuthStateChange(callback) {
      const stopStorage = storage.subscribeSession(storageKey, (raw) => {
        try {
          callback(raw === null ? "SIGNED_OUT" : "SIGNED_IN", persistedSession(raw));
        } catch {
          /* Unreadable storage is surfaced by the SDK's normal session read. */
        }
      });
      const { data } = auth.onAuthStateChange(callback);
      return {
        data: {
          subscription: {
            unsubscribe() {
              stopStorage();
              data.subscription.unsubscribe();
            },
          },
        },
      };
    },
    signInWithPassword: (credentials) => auth.signInWithPassword(credentials),
    signUp: (credentials) => auth.signUp(credentials),
    signInWithOAuth: (credentials) => auth.signInWithOAuth(credentials),
    resetPasswordForEmail: (email, options) => auth.resetPasswordForEmail(email, options),
    updateUser: (attributes) => auth.updateUser(attributes),
    saveSecurityQuestion: recovery.saveSecurityQuestion,
    lookupSecurityQuestion: recovery.lookupSecurityQuestion,
    resetPasswordWithQuestion: recovery.resetPasswordWithQuestion,
    signOut: (options) => auth.signOut(options),
    exchangeCodeForSession: (code) => auth.exchangeCodeForSession(code),
    async clearDeletedSession(ownerId, isCurrent) {
      return {
        cleared: await storage.clearDeletedOwner(storageKey, ownerId, isCurrent),
        error: null,
      };
    },
  };
}
