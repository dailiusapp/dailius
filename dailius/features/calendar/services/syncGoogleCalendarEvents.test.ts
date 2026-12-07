import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ token: vi.fn(), timezone: vi.fn(), client: vi.fn(), rpc: vi.fn(), fetch: vi.fn() }));
vi.mock("@/features/auth/services/getUserTimezone", () => ({ getUserTimezone: mocks.timezone }));
vi.mock("./getValidAccessToken", () => ({ getValidAccessToken: mocks.token }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
import { syncGoogleCalendarEvents } from "./syncGoogleCalendarEvents";
const event = { id: "event", summary: " Meeting ", start: { dateTime: "2026-11-03T10:00:00Z", timeZone: "UTC" }, end: { dateTime: "2026-11-03T11:00:00Z" } };
describe("syncGoogleCalendarEvents", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-04T12:00:00Z"));
    vi.stubGlobal("fetch", mocks.fetch);
    mocks.token.mockResolvedValue("token");
    mocks.timezone.mockResolvedValue("UTC");
    mocks.client.mockResolvedValue({ rpc: mocks.rpc });
    mocks.rpc.mockResolvedValue({ error: null });
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ items: [event] }) });
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  it("replaces events and sync timestamp through one RPC", async () => {
    expect(await syncGoogleCalendarEvents("user")).toEqual({ ok: true, imported: 1 });
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("replace_google_calendar_events", {
      p_user_id: "user", p_week_start: "2026-11-02T00:00:00.000Z", p_week_end: "2026-11-09T00:00:00.000Z",
      p_events: [{ user_id: "user", title: "Meeting", start_time: event.start.dateTime, end_time: event.end.dateTime, timezone: "UTC", source: "Google Calendar", external_event_id: "event" }],
    });
  });
  it("replaces the week with an empty set when Google returns no events", async () => {
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ items: [] }) });
    expect(await syncGoogleCalendarEvents("user")).toEqual({ ok: true, imported: 0 });
    expect(mocks.rpc.mock.calls[0][1].p_events).toEqual([]);
  });
  it("does not report a successful import or fall back on RPC failure", async () => {
    mocks.rpc.mockResolvedValue({ error: { code: "23514" } });
    expect((await syncGoogleCalendarEvents("user")).ok).toBe(false);
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
  });
  it("does not touch stored events when Google fails", async () => {
    mocks.fetch.mockRejectedValue(new Error("Google unavailable"));
    const pending = syncGoogleCalendarEvents("user");
    await vi.runAllTimersAsync();
    expect((await pending).ok).toBe(false);
    expect(mocks.fetch).toHaveBeenCalledTimes(3);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("syncs the profile's local week and retains timed overnight events", async () => {
    mocks.timezone.mockResolvedValue("America/New_York");
    mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ items: [{ ...event, start: { dateTime: "2026-11-02T04:00:00Z", timeZone: "Asia/Tokyo" }, end: { dateTime: "2026-11-02T07:00:00Z" } }] }) });
    expect(await syncGoogleCalendarEvents("user")).toEqual({ ok: true, imported: 1 });
    const url = new URL(mocks.fetch.mock.calls[0][0]);
    expect(url.searchParams.get("timeMin")).toBe("2026-11-02T05:00:00.000Z");
    expect(url.searchParams.get("timeMax")).toBe("2026-11-09T05:00:00.000Z");
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_week_start: "2026-11-02T05:00:00.000Z", p_events: [expect.objectContaining({ start_time: "2026-11-02T04:00:00Z" })] });
  });

  it("follows empty intermediate pages with identical bounds and replaces once after the last page", async () => {
    const pages = [
      { items: [{ ...event, recurringEventId: "series" }], nextPageToken: "second" },
      { items: [], nextPageToken: "third" },
      { items: [{ ...event, id: "occurrence-2", recurringEventId: "series" }, { id: "cancelled", status: "cancelled" },
        { id: "holiday", start: { date: "2026-11-03" }, end: { date: "2026-11-04" } }] },
    ];
    const urls: URL[] = [];
    mocks.fetch.mockImplementation(async (input: string) => {
      expect(mocks.rpc).not.toHaveBeenCalled();
      urls.push(new URL(input));
      return Response.json(pages.shift());
    });
    expect(await syncGoogleCalendarEvents("user")).toEqual({ ok: true, imported: 2 });
    expect(urls.map(url => url.searchParams.get("pageToken"))).toEqual([null, "second", "third"]);
    for (const url of urls) {
      url.searchParams.delete("pageToken");
      expect(url.href).toBe(urls[0].href);
      expect(url.searchParams.get("singleEvents")).toBe("true");
    }
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc.mock.calls[0][1].p_events.map((row: {external_event_id: string}) => row.external_event_id)).toEqual(["event", "occurrence-2"]);
  });
  it.each([{}, { items: [null] }, { items: [event] }, { items: [{...event, id: "outside", start: {dateTime:"2025-12-01T09:00:00Z"}, end:{dateTime:"2025-12-01T10:00:00Z"}}] }, { items: [{ ...event, end: {} }] }, { items: [], nextPageToken: "second" }])(
    "keeps the previous import and sync timestamp on an incomplete later page", async badPage => {
      mocks.fetch.mockResolvedValueOnce(Response.json({ items: [event], nextPageToken: "second" }))
        .mockResolvedValueOnce(Response.json(badPage));
      expect(await syncGoogleCalendarEvents("user")).toMatchObject({ ok: false, action: "retry" });
      expect(mocks.rpc).not.toHaveBeenCalled();
    });
  it.each([403, 429, 503])("backs off for retryable HTTP %s and recovers", async status => {
    mocks.fetch.mockResolvedValueOnce(Response.json({error: {errors: [{reason: "rateLimitExceeded"}]}},
      {status, headers: {"Retry-After": "1"}}));
    const pending = syncGoogleCalendarEvents("user");
    await vi.advanceTimersByTimeAsync(999);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toMatchObject({ok: true});
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });
  it.each([401, 403])("requests reconnect for HTTP %s with no retry", async status => {
    mocks.fetch.mockResolvedValue(Response.json({error: {errors: [{reason: "insufficientPermissions"}]}}, {status}));
    expect(await syncGoogleCalendarEvents("user")).toMatchObject({ok: false, action: "reconnect"});
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("returns safely on refresh failure before fetching or replacing events", async () => {
    mocks.token.mockRejectedValue(new Error("refresh failed"));
    expect(await syncGoogleCalendarEvents("user")).toMatchObject({ok: false, action: "retry"});
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("defers a long Retry-After without sending an early request", async () => {
    mocks.fetch.mockResolvedValue(Response.json({}, { status: 429, headers: {"Retry-After": "60"} }));
    expect(await syncGoogleCalendarEvents("user")).toMatchObject({ok: false, action: "retry"});
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

});
