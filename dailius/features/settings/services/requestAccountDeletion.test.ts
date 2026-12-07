import {afterEach,describe,beforeEach,expect,it,vi} from "vitest";
const m=vi.hoisted(()=>({verify:vi.fn(),remove:vi.fn(),check:vi.fn(),signOut:vi.fn(),eq:vi.fn()}));
vi.mock("./verifyDeletionIntent",()=>({verifyDeletionIntent:m.verify}));
vi.mock("@/lib/supabase/deleteAuthUser",()=>({deleteAuthUser:m.remove}));
import {requestAccountDeletion} from "./requestAccountDeletion";
beforeEach(()=>{
  vi.resetAllMocks();
  m.eq.mockReturnValue({maybeSingle:m.check});
  m.verify.mockResolvedValue({ok:true,userId:"owner",client:{from:()=>({select:()=>({eq:m.eq})}),auth:{signOut:m.signOut}}});
  m.check.mockResolvedValue({data:null}); m.remove.mockResolvedValue({error:null});m.signOut.mockResolvedValue({error:null});
});
it("deletes only the confirmed session owner and clears the session",async()=>{
  expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(true);
  expect(m.eq).toHaveBeenCalledWith("user_id","owner");expect(m.remove).toHaveBeenCalledExactlyOnceWith("owner");
  expect(m.signOut).toHaveBeenCalledWith({scope:"local"});
});
it.each([{data:{user_id:"owner"}},{error:{message:"unavailable"}}])("stops when Calendar is connected or cannot be checked",async result=>{
  m.check.mockResolvedValue(result);expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);
  expect(m.remove).not.toHaveBeenCalled();expect(m.signOut).not.toHaveBeenCalled();
});
it("does not report a lost deletion response as success",async()=>{
  m.remove.mockRejectedValue(new Error("network"));expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);
  expect(m.signOut).not.toHaveBeenCalled();
});
it("reports a completed deletion separately from cleanup failure",async()=>{
  m.signOut.mockRejectedValue(new Error("network"));expect(await requestAccountDeletion("sample","DELETE")).toMatchObject({ok:true,message:expect.stringContaining("Close this tab")});
});
it("rejects a stale or repeated request before deletion",async()=>{
  m.verify.mockResolvedValue({ok:false,message:"Sign in again"});expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);expect(m.remove).not.toHaveBeenCalled();
});

describe("dedicated-project gate",()=>{
  beforeEach(()=>{vi.stubEnv("DAILIUS_CALENDAR_DEDICATED_PROJECT_VERIFIED","true");});
  afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
  function connected(){
    m.check.mockResolvedValueOnce({data:{user_id:"owner"}}).mockResolvedValueOnce({data:{refresh_token:"fixture-only"}});
    const rpc=vi.fn().mockResolvedValue({data:true});
    m.verify.mockResolvedValue({ok:true,userId:"owner",client:{from:()=>({select:()=>({eq:m.eq})}),rpc,auth:{signOut:m.signOut}}});
    const provider=vi.fn().mockResolvedValue({status:200});vi.stubGlobal("fetch",provider);
    return {rpc,provider};
  }
  it("revokes the fixture grant before clearing the connection and deleting the owner",async()=>{
    const {rpc,provider}=connected();
    expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(true);
    expect(provider).toHaveBeenCalledExactlyOnceWith("https://oauth2.googleapis.com/revoke",expect.objectContaining({method:"POST",redirect:"error",body:new URLSearchParams({token:"fixture-only"})}));
    expect(rpc).toHaveBeenCalledWith("clear_revoked_calendar_connection",{p_refresh_token:"fixture-only"});
    expect(provider.mock.invocationCallOrder[0]).toBeLessThan(rpc.mock.invocationCallOrder[0]);
    expect(rpc.mock.invocationCallOrder[0]).toBeLessThan(m.remove.mock.invocationCallOrder[0]);
  });
  it.each([400,429,500])("keeps account and saved grant on HTTP %i",async status=>{
    const {rpc,provider}=connected();provider.mockResolvedValue({status});
    expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);
    expect(rpc).not.toHaveBeenCalled();expect(m.remove).not.toHaveBeenCalled();
  });
  it("preserves the owner after a lost response or changed connection",async()=>{
    const {rpc,provider}=connected();provider.mockRejectedValueOnce(new Error("timeout"));
    expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);expect(rpc).not.toHaveBeenCalled();
    const next=connected();next.rpc.mockResolvedValue({data:false});
    expect((await requestAccountDeletion("sample","DELETE")).message).toContain("Google confirmed");
    expect(m.remove).not.toHaveBeenCalled();
  });
  it("does not contact Google with the gate off",async()=>{
    const {provider,rpc}=connected();vi.stubEnv("DAILIUS_CALENDAR_DEDICATED_PROJECT_VERIFIED","false");
    expect((await requestAccountDeletion("sample","DELETE")).ok).toBe(false);
    expect(provider).not.toHaveBeenCalled();expect(rpc).not.toHaveBeenCalled();expect(m.remove).not.toHaveBeenCalled();
  });
});
