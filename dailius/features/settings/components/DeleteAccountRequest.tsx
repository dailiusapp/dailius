"use client";

import { useState, type FormEvent } from "react";
import { deleteAccount } from "../services/deleteAccount";

export function DeleteAccountRequest() {
  const [open,setOpen] = useState(false);
  const [pending,setPending] = useState(false);
  const [result,setResult] = useState<{ok:boolean;message:string} | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setPending(true);
    setResult(null);
    try {
      const response = await deleteAccount(String(data.get("password") ?? ""),String(data.get("confirmation") ?? ""));
      form.reset();
      setResult(response);
    } catch {
      form.reset();
      setResult({ok:false,message:"We couldn't confirm whether deletion finished. Sign in again to check your account."});
    } finally {
      setPending(false);
    }
  }

  if (result?.ok) return <div role="status"><p>{result.message}</p><a className="underline" href="/login">Return to sign in</a></div>;
  return <div className="space-y-3 text-sm">
    <p>Deleting your account immediately and permanently removes your Dailius profile, plans, activities and planning history. For a connected Google Calendar, deletion requires revoking Dailius’s access. Your Google events stay in your calendar. A separate waitlist signup stays subscribed.</p>
    {result && <p role="alert">{result.message}</p>}
    {open ? <form className="space-y-3" onSubmit={submit}>
      <label className="block">Current password <input required type="password" name="password" autoComplete="current-password" className="rounded border p-2" /></label>
      <label className="block">Type DELETE to confirm <input required pattern="DELETE" name="confirmation" autoComplete="off" className="rounded border p-2" /></label>
      <button disabled={pending} className="rounded border px-3 py-2 text-red-700">{pending ? "Deleting…" : "Permanently delete my account"}</button>
      <button type="button" disabled={pending} className="ml-3 underline" onClick={()=>{setOpen(false);setResult(null);}}>Cancel</button>
    </form> : <button className="rounded border px-3 py-2 text-red-700" onClick={()=>setOpen(true)}>Delete account</button>}
  </div>;
}
