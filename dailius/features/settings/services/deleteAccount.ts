"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requestAccountDeletion } from "./requestAccountDeletion";

export async function deleteAccount(password: string, confirmation: string) {
  const result = await requestAccountDeletion(password, confirmation);
  if (!result.ok || !("cleanupComplete" in result)) return result;

  (await cookies()).set("dailius-deletion-notice", result.cleanupComplete ? "deleted" : "close-tab", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/login",
    maxAge: 60,
  });
  redirect("/login");
}
