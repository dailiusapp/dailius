export const calendarSyncMessages = {
  reconnect: "Reconnect Google Calendar to allow read-only access to your primary calendar.",
  retry: "Google Calendar could not finish syncing. Try generating your plan again later.",
} as const;

export type CalendarSyncAction = keyof typeof calendarSyncMessages;
export const staleCalendarNotice = "This plan used saved commitments. Your Google Calendar events may be missing or out of date.";
