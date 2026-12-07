import { createClient } from "@/lib/supabase/server";
import { getWeekStart, toISODate, todayInTimezone, weekBounds } from "@/features/planning/services/dateUtils";
import { getUserTimezone } from "@/features/auth/services/getUserTimezone";
import { getValidAccessToken } from "./getValidAccessToken";
import { googleJson, ReconnectGoogleCalendar } from "./googleRequest";
import { calendarSyncMessages, type CalendarSyncAction } from "../syncMessages";

const CALENDAR_EVENTS_ENDPOINT = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const SOURCE = "Google Calendar";
const PAGE_SIZE = 250;
const MAX_PAGES = 40;
const TIMED_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i;

function validDate(date: string) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const instant = Date.parse(date);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === date;
}

type GoogleEvent = {
  id: string;
  summary?: string;
  // `timeZone` is the IANA zone the event's dateTime was expressed in
  // (Google defaults it to the calendar's own timezone when not
  // explicitly overridden on the event) — the only reliable timezone
  // signal available without building a settings UI of our own.
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  status?: string;
};

type GoogleEventsResponse = {
  items: GoogleEvent[];
  nextPageToken?: string;
};

export type SyncGoogleCalendarResult = { ok: true; imported: number } | { ok: false; action: CalendarSyncAction; message: string };

function importEvent(event: GoogleEvent, timezone: string, userId: string) {
  if (!event || typeof event.id !== "string" || !event.id.trim()) throw new Error("Invalid event ID");
  if (event.status === "cancelled") return null;
  if (event.start?.date && event.end?.date && !event.start.dateTime && !event.end.dateTime) {
    const dates = [event.start.date, event.end.date];
    if (dates.every(validDate) && dates[0] < dates[1]) return null;
    throw new Error("Invalid all-day event");
  }
  const start = event.start?.dateTime;
  const end = event.end?.dateTime;
  if (!start || !end || !TIMED_INSTANT.test(start) || !TIMED_INSTANT.test(end) ||
      !validDate(start.slice(0, 10)) || !validDate(end.slice(0, 10)) ||
      !(Date.parse(end) > Date.parse(start)) || event.start?.date || event.end?.date) {
    throw new Error("Invalid timed event");
  }
  return {
    user_id: userId, title: event.summary?.trim() || "Busy", start_time: start, end_time: end,
    timezone: event.start?.timeZone || event.end?.timeZone || timezone, source: SOURCE, external_event_id: event.id,
  };
}

export async function syncGoogleCalendarEvents(userId: string): Promise<SyncGoogleCalendarResult> {
  try {
    const deadline = Date.now() + 20_000;
    const accessToken = await getValidAccessToken(userId, deadline);
    if (!accessToken) throw new ReconnectGoogleCalendar();
    const timezone = (await getUserTimezone(userId)) ?? "UTC";
    const { start, end } = weekBounds(toISODate(getWeekStart(todayInTimezone(timezone))), timezone);
    const url = new URL(CALENDAR_EVENTS_ENDPOINT);
    url.search = new URLSearchParams({
      timeMin: start.toISOString(), timeMax: end.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: String(PAGE_SIZE),
    }).toString();
    const rows = [];
    const eventIds = new Set<string>();
    const seenTokens = new Set<string>();
    for (;;) {
      const page = await googleJson(url.toString(), { headers: { Authorization: `Bearer ${accessToken}` } }, deadline) as GoogleEventsResponse;
      if (!Array.isArray(page?.items) || page.items.length > PAGE_SIZE) throw new Error("Invalid calendar page");
      for (const event of page.items) {
        const row = importEvent(event, timezone, userId);
        if (!row) continue;
        if (eventIds.has(row.external_event_id) || Date.parse(row.start_time) >= end.getTime() ||
            Date.parse(row.end_time) <= start.getTime()) throw new Error("Inconsistent Google Calendar page");
        eventIds.add(row.external_event_id);
        rows.push(row);
      }
      if (page.nextPageToken === undefined) break;
      const token = page.nextPageToken;
      if (typeof token !== "string" || !token.trim() || seenTokens.has(token) || seenTokens.size >= MAX_PAGES - 1) {
        throw new Error("Incomplete calendar import");
      }
      seenTokens.add(token);
      url.searchParams.set("pageToken", token);
    }
    const supabase = await createClient();
    const { error } = await supabase.rpc("replace_google_calendar_events", {
      p_user_id: userId, p_week_start: start.toISOString(), p_week_end: end.toISOString(), p_events: rows,
    });
    if (error) throw new Error("Calendar replacement failed");
    return { ok: true, imported: rows.length };
  } catch (error) {
    const action = error instanceof ReconnectGoogleCalendar ? "reconnect" : "retry";
    return { ok: false, action, message: calendarSyncMessages[action] };
  }
}
