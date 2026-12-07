import { calendarSyncMessages, staleCalendarNotice } from "@/features/calendar/syncMessages";

export function UnplacedFixedTimeWarnings({ warnings }: { warnings: string[] }) {
  if (warnings.length === 0) return null;

  return (
    <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
      <p className="font-medium">Weekly plan notices</p>
      <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
        {warnings.map((warning) => (
          <li key={warning}>
            {warning} {warning === staleCalendarNotice + " " + calendarSyncMessages.reconnect && (
              <a className="underline" href="/auth/google">Reconnect Google Calendar</a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
