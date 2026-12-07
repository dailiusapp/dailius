// Called only by the Settings server action.

import { revokeCalendarForDeletion } from "./revokeCalendarForDeletion";
import { deleteAuthUser } from "@/lib/supabase/deleteAuthUser";
import { verifyDeletionIntent } from "./verifyDeletionIntent";

const UNKNOWN = "We couldn't confirm whether deletion finished. Sign in again to check your account.";

export async function requestAccountDeletion(password: string, confirmation: string) {
  let revoked = false;
  const uncertain = () => revoked ? "Google confirmed revocation. " + UNKNOWN : UNKNOWN;
  try {
    const intent = await verifyDeletionIntent(password, confirmation);
    if (!intent.ok) return intent;
    const { client, userId } = intent;
    const connection = await client.from("google_calendar_connections").select("user_id")
      .eq("user_id", userId).maybeSingle();
    if (connection.error) return {ok:false, message:"Could not check your Calendar connection. Your account has not been deleted."};
    if (connection.data) {
      const message = await revokeCalendarForDeletion(client,userId);
      if (message) return {ok:false,message};
      revoked = true;
    }

    const { error } = await deleteAuthUser(userId);
    if (error) return {ok:false, message:uncertain()};

    // Auth deletion is complete even if browser-session cleanup fails.
    try {
      const signedOut = await client.auth.signOut({scope:"local"});
      if (!signedOut.error) return {ok:true, cleanupComplete:true, message:"Your Dailius account has been deleted."};
    } catch { /* Report the separate cleanup outcome below. */ }
    return {ok:true, cleanupComplete:false, message:"Your account was deleted. Close this tab to finish leaving Dailius."};
  } catch {
    return {ok:false, message:uncertain()};
  }
}
