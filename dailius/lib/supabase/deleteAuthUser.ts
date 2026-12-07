import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseUrl } from "./env";

// Keep the privileged client isolated from cookie-backed sessions.
export async function deleteAuthUser(userId: string) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Account deletion is unavailable.");
  const admin = createClient(getSupabaseUrl(), key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return admin.auth.admin.deleteUser(userId, false);
}
