import {
  addDays,
  getWeekStart,
  localDateTimeToInstant,
  localDayStart,
  parseISODate,
  toISODate,
} from "@/features/planning/services/dateUtils";

import type { UnavailabilityTrigger } from "@/features/planning/types";

export type Interval = UnavailabilityTrigger;
const dayNames = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
];
const day = "(today|tomorrow|" + dayNames.join("|") + "|\\d{4}-\\d{2}-\\d{2})";
const clock = "(\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)";
const vacation = new RegExp(
  "^(?:from |on )?" + day + "(?:(?: through | to | - )" + day + ")?$",
);
const work = new RegExp(
  "^(?:on )?" +
    day +
    " (?:from )?" +
    clock +
    "(?: to | until |\\s*[-–]\\s*)" +
    clock +
    "$",
);

function civilDay(value: string, today: string, week: string) {
  if (value === "today") return today;
  if (value === "tomorrow") return toISODate(addDays(parseISODate(today), 1));
  const index = dayNames.indexOf(value);
  if (index >= 0) return toISODate(addDays(parseISODate(week), index));
  return toISODate(parseISODate(value)) === value ? value : "";
}

function civilTime(value: string) {
  const [, hours, minutes, suffix] = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(
    value.trim(),
  )!;
  const h = Number(hours);
  if ((suffix && (h < 1 || h > 12)) || (!suffix && !minutes && h <= 12))
    return "";
  return (
    String(suffix ? (h % 12) + (suffix === "pm" ? 12 : 0) : h).padStart(
      2,
      "0",
    ) +
    ":" +
    (minutes ?? "00")
  );
}

export function parseUnavailability(
  message: string,
  today: string,
  timezone: string,
): { interval: Interval } | { reply: string } | null {
  const text = message.toLowerCase().trim().replace(/[.!]$/, "");
  const match = /\b(vacation|work(?:ing)? late)\b/.exec(text);
  if (!match) return null;
  const isVacation = match[1] === "vacation";
  const clarify = {
    reply: isVacation
      ? "Which dates will you be away? For example, ‘vacation Wednesday through Friday’ (both dates included)."
      : "Which day and what start and end times? For example, ‘work late Wednesday from 5 pm to 9 pm’.",
  };
  const outside = {
    reply:
      "I can only update the remaining days of your current plan week. Future-week and multi-week changes are unsupported.",
  };
  if (/\b(?:next week|weeks|next month)\b/.test(text)) return outside;
  if (
    !/^(?:i(?:'m| am| have to| need to| will| will be| am going on|'m going on)?\s+)?(?:on |going on )?$/.test(
      text.slice(0, match.index),
    )
  )
    return clarify;
  const parts = (isVacation ? vacation : work).exec(
    text.slice(match.index + match[0].length).trim(),
  );
  if (!parts) return clarify;
  const week = toISODate(getWeekStart(parseISODate(today)));
  const first = civilDay(parts[1], today, week);
  const last = isVacation && parts[2] ? civilDay(parts[2], today, week) : first;
  if (!first || !last || last < first) return clarify;
  if (first < today || last >= toISODate(addDays(parseISODate(week), 7)))
    return outside;
  try {
    const start = isVacation
      ? localDayStart(first, timezone)
      : localDateTimeToInstant(first, civilTime(parts[2]), timezone);
    const end = isVacation
      ? localDayStart(toISODate(addDays(parseISODate(last), 1)), timezone)
      : localDateTimeToInstant(first, civilTime(parts[3]), timezone);
    if (end <= start) return clarify;
    const title = isVacation ? "Vacation" : "Work late";
    const range = isVacation
      ? first + " through " + last + " inclusive"
      : first + " " + civilTime(parts[2]) + "–" + civilTime(parts[3]);
    return {
      interval: {
        type: "UNAVAILABILITY",
        title,
        start: start.toISOString(),
        end: end.toISOString(),
        label: title + " · " + range + " (" + timezone + ")",
      },
    };
  } catch {
    return {
      reply:
        "Please give an unambiguous date and time range in " +
        timezone +
        ". A clock change may affect those times.",
    };
  }
}
