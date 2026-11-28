import { createClient } from "npm:@supabase/supabase-js@2.117.2";
import { createDeleteAccountHandler } from "./handler.ts";

const url = Deno.env.get("SUPABASE_URL");
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!url || !serviceKey) throw new Error("Account deletion service is not configured");
const options = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
};
// This privileged client lives only in the Edge Function environment.
const admin = createClient(url, serviceKey, options);

Deno.serve(
  createDeleteAccountHandler({
    async authenticate(token) {
      const { data, error } = await admin.auth.getUser(token);
      return error || !data.user ? null : { id: data.user.id, email: data.user.email ?? null };
    },
    async recordAttempt(id) {
      const { data, error } = await admin.rpc("record_account_deletion_attempt", {
        p_user_id: id,
      });
      if (error) throw error;
      return data === true;
    },
    async reauthenticate(email, password) {
      // Verify directly against auth.users bcrypt hash so deletion works with Auth CAPTCHA enabled.
      const { data, error } = await admin.rpc("verify_account_deletion_password", {
        p_email: email,
        p_password: password,
      });
      if (error) throw error;
      return typeof data === "string" && data ? { id: data, accessToken: "" } : null;
    },
    async revokeSessions(token) {
      const { error } = await admin.auth.admin.signOut(token, "global");
      if (error) throw error;
    },
    async deleteUser(id) {
      // Hard deletion cascades the reviewed shared account + Track FK rows.
      const { error } = await admin.auth.admin.deleteUser(id, false);
      if (error) throw error;
    },
  }),
);
