import { createClient } from "@/lib/supabase/server";

export async function verifyDeletionIntent(password: string, confirmation: string) {
  if (confirmation !== "DELETE" || typeof password !== "string" || !password) {
    return { ok: false, message: "Enter your password and type DELETE to confirm." } as const;
  }
  const client = await createClient();
  const current = await client.auth.getUser();
  const user = current.data.user;
  if (current.error || !user?.email) return { ok: false, message: "Sign in again to delete your account." } as const;
  const fresh = await client.auth.signInWithPassword({email:user.email,password});
  if (fresh.error || fresh.data.user?.id !== user.id) {
    return { ok:false, message:"Could not verify your sign-in. Your account has not been deleted." } as const;
  }
  return { ok:true, userId:user.id, client } as const;
}
