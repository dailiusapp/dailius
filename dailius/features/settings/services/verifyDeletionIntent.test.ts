import { beforeEach, expect, it, vi } from "vitest";
const auth=vi.hoisted(()=>({getUser:vi.fn(),signInWithPassword:vi.fn()}));
vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({auth})}));
import {verifyDeletionIntent} from "./verifyDeletionIntent";
beforeEach(()=>{vi.resetAllMocks();auth.getUser.mockResolvedValue({data:{user:{id:"owner",email:"owner@example.test"}}});});
it("requires explicit confirmation before sign-in",async()=>{
  expect((await verifyDeletionIntent("sample","")).ok).toBe(false);
  expect(auth.getUser).not.toHaveBeenCalled();
});
it("stops for a stale session before fresh sign-in",async()=>{
  auth.getUser.mockResolvedValue({data:{user:null},error:{message:"expired"}});
  expect((await verifyDeletionIntent("sample","DELETE")).ok).toBe(false);
  expect(auth.signInWithPassword).not.toHaveBeenCalled();
});
it.each([null,"other"])("rejects unverified or mismatched fresh identity",async id=>{
  auth.signInWithPassword.mockResolvedValue({data:{user:id?{id}:null}});
  expect((await verifyDeletionIntent("sample","DELETE")).ok).toBe(false);
});
it("uses the session email and returns only its verified account ID",async()=>{
  auth.signInWithPassword.mockResolvedValue({data:{user:{id:"owner"}}});
  expect(await verifyDeletionIntent("sample","DELETE")).toMatchObject({ok:true,userId:"owner"});
  expect(auth.signInWithPassword).toHaveBeenCalledWith({email:"owner@example.test",password:"sample"});
});
