import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

const fixture = vi.hoisted(() => ({ fetch: vi.fn(), rpc: vi.fn(), upsert: vi.fn(), profile: vi.fn() }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => ({value: "local-state"}), delete: vi.fn() }) }));
vi.mock("@/features/auth/services/requireUser", () => ({ requireUser: async () => ({id: "fixture-user"}) }));
vi.mock("@/features/auth/services/getProfile", () => ({ getProfile: fixture.profile }));
vi.mock("@/features/auth/services/getUserTimezone", () => ({ getUserTimezone: async () => "UTC" }));
vi.mock("@/lib/env", () => ({ getAppUrl: () => "http://localhost:3000" }));
vi.mock("@/features/calendar/services/env", () => ({ getGoogleClientId: () => "fixture", getGoogleClientSecret: () => "fixture" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from: () => ({
    upsert: fixture.upsert,
    select: () => ({ eq: () => ({ maybeSingle: async () => ({
      data: { access_token: "fixture", refresh_token: "fixture", token_expires_at: "2000-01-01T00:00:00Z" },
    }) }) }),
    update: () => ({eq: async () => ({error: null})}),
  }), rpc: fixture.rpc,
}) }));
const request = () => new Request("http://localhost:3000/auth/google/callback?code=local&state=local-state");
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("fetch", fixture.fetch);
  fixture.upsert.mockResolvedValue({error: null});
  fixture.rpc.mockResolvedValue({error: null});
  fixture.profile.mockResolvedValue({onboardingCompleted: false});
  fixture.fetch.mockResolvedValueOnce(Response.json({access_token:"fixture", refresh_token:"fixture", expires_in:3600}));
});
afterEach(() => vi.unstubAllGlobals());

it("completes onboarding callback after refresh and two empty pages", async () => {
  fixture.fetch.mockResolvedValueOnce(Response.json({access_token:"fixture", expires_in:3600}))
    .mockResolvedValueOnce(Response.json({items: [], nextPageToken:"more"}))
    .mockResolvedValueOnce(Response.json({items: []}));
  expect((await GET(request())).headers.get("location")).toBe("http://localhost:3000/onboarding");
  expect(fixture.rpc).toHaveBeenCalledExactlyOnceWith("replace_google_calendar_events",
    expect.objectContaining({p_user_id:"fixture-user", p_events:[]}));
});
it("returns a returning user to the dashboard with reconnect guidance after revoked consent", async () => {
  fixture.profile.mockResolvedValue({onboardingCompleted: true});
  fixture.fetch.mockResolvedValueOnce(Response.json({error:"invalid_grant"}, {status:400}));
  expect((await GET(request())).headers.get("location")).toBe("http://localhost:3000/dashboard?googleCalendarError=reconnect");
  expect(fixture.rpc).not.toHaveBeenCalled();
});
