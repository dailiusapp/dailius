import type { createClient } from "@/lib/supabase/server";

const UNCONFIRMED = "Google revocation could not be confirmed. Your Dailius account was kept.";

export async function revokeCalendarForDeletion(client: Awaited<ReturnType<typeof createClient>>, userId: string) {
  if (process.env.DAILIUS_CALENDAR_DEDICATED_PROJECT_VERIFIED !== "true") {
    return "Account deletion is currently unavailable for connected Google Calendars.";
  }
  const grant = await client.from("google_calendar_connections").select("refresh_token")
    .eq("user_id", userId).maybeSingle();
  if (grant.error || !grant.data?.refresh_token) return UNCONFIRMED;
  const token = grant.data.refresh_token;
  try {
    const response = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST", body: new URLSearchParams({ token }), redirect: "error",
      cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (response.status !== 200) return UNCONFIRMED;
  } catch {
    return UNCONFIRMED;
  }

  // Pass the token in an RPC body, never a URL filter. A concurrent
  // reconnect must survive cleanup; the Auth deletion trigger guards it.
  try {
    const cleanup = await client.rpc("clear_revoked_calendar_connection", { p_refresh_token: token });
    if (!cleanup.error && cleanup.data === true) return null;
  } catch { /* The response may be lost after the row was removed. */ }
  return "Google confirmed revocation. Your Dailius account was kept because the saved Calendar connection could not be confirmed as cleared.";
}
