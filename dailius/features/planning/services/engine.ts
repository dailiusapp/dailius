import { readWindow, rangesForDay } from "./protectedWindows";
import { isExercise as exerciseClass, recoveryConflict, workoutInterval, type WorkoutInterval } from "./workoutRules";
import { occupiedSegments } from "./elapsedTime";
import { instantToLocalDateTime, localDayStart, possibleInstants, type TimeOccurrence } from "./dateUtils";
import { commitmentSegments } from "./commitmentSegments";
import type {
  ActivityInput,
  AvailabilityInput,
  EngineInput,
  EngineResult,
  GoalInput,
  GoalPriority,
  ScheduledBlockDraft,
} from "../types";
import {
  addDays,
  dayOfWeekLabel,
  getWeekStart,
  isWeekend,
  minutesToTime,
  parseISODate,
  timeToMinutes,
  toISODate,
} from "./dateUtils";
import { buildRationale, type PlacementReason } from "./rationale";

// Matches GoalsStep.tsx's FREQUENCY_OPTIONS exactly. Unknown/future values
// default to 1 weekly occurrence.
export const FREQUENCY_TO_WEEKLY_COUNT: Record<string, number> = {
  Daily: 7,
  "3 times per week": 3,
  "2 times per week": 2,
  "Once per week": 1,
  // No cross-week memory exists (Plan Version is out of scope this pass),
  // so alternating weeks isn't possible — rounding up is the safer
  // deterministic choice and is explainable via rationale.
  "Twice per month": 1,
};

const DEFAULT_ACTIVITY_DURATION_MINUTES = 30;

type MinuteRange = { start: number; end: number };
type ElapsedSlot = MinuteRange & { startTime: string; endTime: string; startInstant: string; endInstant: string; timeOccurrence?: TimeOccurrence | null };

function elapsedSlot(day: DayPlan, start: number, duration: number, occurrence?: TimeOccurrence | null): ElapsedSlot | null {
  const startTime = minutesToTime(start);
  const candidates = possibleInstants(day.date, startTime, day.timezone);
  if (!candidates.length) return null;
  // With no preference this is a temporary placement only. The service
  // returns a choice request and will not persist it until the user chooses.
  const instant = occurrence === "later" ? candidates[candidates.length - 1] : candidates[0];
  const endInstant = new Date(instant.getTime() + duration * 60_000).toISOString();
  const endLocal = instantToLocalDateTime(endInstant, day.timezone);
  const segments = occupiedSegments(instant.toISOString(), endInstant, day.timezone);
  if (segments.length !== 1 || segments[0].scheduledDate !== day.date) return null;
  const endTime = endLocal.date !== day.date ? "24:00" : endLocal.time;
  return { start: timeToMinutes(segments[0].startTime), end: timeToMinutes(segments[0].endTime),
    startTime, endTime, startInstant: instant.toISOString(), endInstant,
    timeOccurrence: candidates.length > 1 ? occurrence : null };
}

type ProtectedRange = { label: string; start: number; end: number };

type DayPlan = {
  timezone: string;
  dayStart: number;
  dayEnd: number;
  hasRepeatedMinutes: boolean;
  recovery: { hours:number; workouts:WorkoutInterval[] };
  busyInstants: { start: number; end: number }[];
  date: string;
  dayLabel: string;
  isWeekend: boolean;
  isPast: boolean;
  freeRanges: MinuteRange[];
  plannedMinutes: number;
  hasExerciseBlock: boolean;
  activeProtectedRanges: ProtectedRange[];
};

const TIME_OF_DAY_BOUNDS: Record<string, MinuteRange> = {
  Morning: { start: 0, end: 12 * 60 },
  Afternoon: { start: 12 * 60, end: 17 * 60 },
  Evening: { start: 17 * 60, end: 24 * 60 },
};

const PRIORITY_RANK: Record<GoalPriority, number> = { high: 3, medium: 2, low: 1 };

function subtractRange(ranges: MinuteRange[], sub: MinuteRange): MinuteRange[] {
  const result: MinuteRange[] = [];
  for (const range of ranges) {
    if (sub.end <= range.start || sub.start >= range.end) {
      result.push(range);
      continue;
    }
    if (sub.start > range.start) {
      result.push({ start: range.start, end: Math.min(sub.start, range.end) });
    }
    if (sub.end < range.end) {
      result.push({ start: Math.max(sub.end, range.start), end: range.end });
    }
  }
  return result.filter((range) => range.end > range.start);
}

function windowsForDay(availability: AvailabilityInput, weekend: boolean): MinuteRange[] {
  const morning = weekend ? availability.weekendMorning : availability.weekdayMorning;
  const afternoon = weekend ? availability.weekendAfternoon : availability.weekdayAfternoon;
  const evening = weekend ? availability.weekendEvening : availability.weekdayEvening;
  return [morning, afternoon, evening]
    .filter((range): range is NonNullable<typeof range> => range !== null)
    .map((range) => ({ start: timeToMinutes(range.start), end: timeToMinutes(range.end) }));
}

export function computeFreeBlocksForWeek(input: EngineInput): DayPlan[] {
  const weekStartDate = getWeekStart(input.today);
  const todayIso = toISODate(input.today);
  const windows = input.constraints.filter(c => c.type === "protected_time").map(c => readWindow(c.value).window);
  const hours = Number(input.constraints.find(c => c.type === "recovery_hours")?.value ?? 24);
  const recovery = { hours, workouts: [...(input.recoveryHistory ?? [])] };

  const days: DayPlan[] = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(weekStartDate, i);
    const iso = toISODate(date);
    const dayLabel = dayOfWeekLabel(date);
    const weekend = isWeekend(date);
    const isPast = iso < todayIso;

    let freeRanges: MinuteRange[] = [];
    const activeProtectedRanges: ProtectedRange[] = [];

    if (!isPast) {
      freeRanges = windowsForDay(input.availability, weekend);
      for (const window of windows) {
        if (!window) continue;
        for (const range of rangesForDay(window, dayLabel)) {
          freeRanges = subtractRange(freeRanges, range);
          activeProtectedRanges.push(range);
        }
      }
      freeRanges.sort((a,b) => a.start-b.start);
    }

    const timezone = input.timezone ?? "UTC";
    const dayStart = localDayStart(iso, timezone).getTime();
    const dayEnd = localDayStart(toISODate(addDays(date, 1)), timezone).getTime();
    days.push({
      recovery, timezone, dayStart, dayEnd,
      hasRepeatedMinutes: dayEnd - dayStart > 24 * 3_600_000,
      busyInstants: [],
      date: iso,
      dayLabel,
      isWeekend: weekend,
      isPast,
      freeRanges,
      plannedMinutes: 0,
      hasExerciseBlock: false,
      activeProtectedRanges,
    });
  }

  return days;
}

export function instantRangeIsFree(day: DayPlan, start: string, end: string, hard = false): boolean {
  const candidate = {start:Date.parse(start), end:Date.parse(end)};
  if (hard && day.recovery.workouts.some(other => recoveryConflict(candidate,other,day.recovery.hours))) return false;
  return !day.busyInstants.some((busy) => busy.start < Date.parse(end) && Date.parse(start) < busy.end);
}

function consumeSlot(day: DayPlan, slot: ElapsedSlot, hard: boolean) {
  if (hard) day.recovery.workouts.push({start:Date.parse(slot.startInstant),end:Date.parse(slot.endInstant)});
  if (!day.hasRepeatedMinutes) day.freeRanges = subtractRange(day.freeRanges, slot);
  day.busyInstants.push({ start: Date.parse(slot.startInstant), end: Date.parse(slot.endInstant) });
}

// Seeds a `days` array (from `computeFreeBlocksForWeek`) with time already
// occupied by blocks the caller already knows about — used by targeted
// single-activity replanning, where the week isn't blank the way it is for
// a full `generateWeeklySchedule` run. Mutates `days` in place, same as
// `placeOccurrence`.
export function seedExistingBookings(
  days: DayPlan[],
  bookings: { scheduledDate: string; startTime: string; endTime: string; isExercise: boolean; hard?: boolean; startInstant?: string | null; endInstant?: string | null }[],
): void {
  for (const booking of bookings) {
    const day = days.find((d) => d.date === booking.scheduledDate);
    if (!day) continue;

    if (booking.hard) {
      const interval = workoutInterval(booking,day.timezone);
      if (interval) day.recovery.workouts.push(interval);
    }
    const range = { start: timeToMinutes(booking.startTime), end: timeToMinutes(booking.endTime) };
    if (booking.startInstant && booking.endInstant) {
      const start = Date.parse(booking.startInstant);
      const end = Date.parse(booking.endInstant);
      day.busyInstants.push({ start, end });
      // On a fold day the two occurrences share the same wall minutes.
      // Absolute overlap checks distinguish them; subtracting wall ranges
      // would incorrectly make a busy earlier occurrence block the later one.
      if (!day.hasRepeatedMinutes) day.freeRanges = subtractRange(day.freeRanges, range);
      day.plannedMinutes += Math.max(0, Math.min(end, day.dayEnd) - Math.max(start, day.dayStart)) / 60_000;
    } else {
      day.freeRanges = subtractRange(day.freeRanges, range);
      day.plannedMinutes += range.end - range.start;
    }
    if (booking.isExercise) day.hasExerciseBlock = true;
  }
}

type ResolvedActivity = {
  activity: ActivityInput;
  priority: GoalPriority;
  linkedGoalTitle: string | null;
  weeklyCount: number;
  durationMinutes: number;
  isExercise: boolean;
  // Day labels this activity must not be placed on this run — used by
  // generateWeeklySchedule to keep a vacated day (one a locked/moved block
  // used to occupy) from being silently refilled by a fresh occurrence,
  // regardless of whether the activity uses preferredDays or frequency-only
  // "balance" placement (see candidateDaysForOccurrence).
  excludedDays?: Set<string>;
};

export function prioritizeActivities(input: EngineInput): ResolvedActivity[] {
  const goalsById = new Map<string, GoalInput>(input.goals.map((goal) => [goal.id, goal]));
  const workoutLengthPreference = input.preferences.find((p) => p.type === "preferred_workout_length");

  const resolved: ResolvedActivity[] = input.activities.map((activity) => {
    const linkedGoals = activity.goalIds
      .map((id) => goalsById.get(id))
      .filter((goal): goal is GoalInput => Boolean(goal));

    const topGoal =
      linkedGoals.length > 0
        ? linkedGoals.reduce((best, goal) => (PRIORITY_RANK[goal.priority] > PRIORITY_RANK[best.priority] ? goal : best))
        : null;

    const priority: GoalPriority = topGoal?.priority ?? "medium";
    const isExercise = exerciseClass(activity.name,activity.workoutKind);

    const weeklyCount = activity.oneTimeDate
      ? 1
      : activity.preferredDays.length > 0
        ? activity.preferredDays.length
        : FREQUENCY_TO_WEEKLY_COUNT[activity.preferredFrequency ?? ""] ?? 1;

    const durationMinutes =
      activity.defaultDurationMinutes ??
      (isExercise && workoutLengthPreference
        ? Number(workoutLengthPreference.value)
        : DEFAULT_ACTIVITY_DURATION_MINUTES);

    return {
      activity,
      priority,
      linkedGoalTitle: topGoal?.title ?? null,
      weeklyCount,
      durationMinutes,
      isExercise,
    };
  });

  resolved.sort((a, b) => {
    // Fixed-time activities are placed first, ahead of even priority
    // ordering — a hard exact-time constraint must never lose its slot to
    // a merely higher-priority flexible activity that happened to be
    // searched first (placeActivities mutates `days` as it goes, so
    // placement order decides who wins a contested slot).
    const aFixed = Boolean(a.activity.fixedStartTime);
    const bFixed = Boolean(b.activity.fixedStartTime);
    if (aFixed !== bFixed) return aFixed ? -1 : 1;

    if (PRIORITY_RANK[b.priority] !== PRIORITY_RANK[a.priority]) {
      return PRIORITY_RANK[b.priority] - PRIORITY_RANK[a.priority];
    }
    const aConstrained = a.activity.preferredDays.length > 0 || !a.activity.flexible;
    const bConstrained = b.activity.preferredDays.length > 0 || !b.activity.flexible;
    if (aConstrained !== bConstrained) return aConstrained ? -1 : 1;
    return a.activity.id.localeCompare(b.activity.id);
  });

  return resolved;
}

function rankDaysByBalance(days: DayPlan[], isExercise: boolean): DayPlan[] {
  return [...days].sort((a, b) => {
    if (isExercise && a.hasExerciseBlock !== b.hasExerciseBlock) {
      return a.hasExerciseBlock ? 1 : -1;
    }
    return a.plannedMinutes - b.plannedMinutes || a.date.localeCompare(b.date);
  });
}

function candidateDaysForOccurrence(
  resolved: ResolvedActivity,
  occurrenceIndex: number,
  days: DayPlan[],
): DayPlan[] {
  const { activity, isExercise, excludedDays } = resolved;
  const availableDays = excludedDays && excludedDays.size > 0 ? days.filter((day) => !excludedDays.has(day.dayLabel)) : days;

  if (activity.oneTimeDate) {
    const day = availableDays.find((d) => d.date === activity.oneTimeDate);
    return day ? [day] : [];
  }

  if (activity.preferredDays.length > 0) {
    const targetLabel = activity.preferredDays[occurrenceIndex % activity.preferredDays.length];
    const targetDay = availableDays.find((day) => day.dayLabel === targetLabel);
    const preferredFirst = targetDay ? [targetDay] : [];

    if (!activity.flexible) {
      return preferredFirst;
    }

    const rest = rankDaysByBalance(availableDays, isExercise).filter((day) => day.dayLabel !== targetLabel);
    return [...preferredFirst, ...rest];
  }

  return rankDaysByBalance(availableDays, isExercise);
}

function rangeMidpoint(range: MinuteRange): number {
  return (range.start + range.end) / 2;
}

// Ranges actually overlapping the preferred window always come first. When
// none do (that window is fully booked, protected, or was never configured
// as available), the remaining ranges are tried in order of how close they
// are to the preferred window rather than their arbitrary original order —
// otherwise a fallback always lands in whichever window happens to be
// listed first (morning), even when a closer, equally-free window (e.g.
// evening, for an "Afternoon" preference) is available.
function orderRangesByPreference(ranges: MinuteRange[], preferredTimeOfDay: string | null): MinuteRange[] {
  if (!preferredTimeOfDay || !TIME_OF_DAY_BOUNDS[preferredTimeOfDay]) return ranges;
  const bounds = TIME_OF_DAY_BOUNDS[preferredTimeOfDay];
  const preferredCenter = rangeMidpoint(bounds);
  const matches = ranges.filter((range) => range.start < bounds.end && range.end > bounds.start);
  const rest = [...ranges.filter((range) => !(range.start < bounds.end && range.end > bounds.start))].sort(
    (a, b) => Math.abs(rangeMidpoint(a) - preferredCenter) - Math.abs(rangeMidpoint(b) - preferredCenter),
  );
  return [...matches, ...rest];
}

function findSlotInDay(
  day: DayPlan,
  durationMinutes: number,
  preferredTimeOfDay: string | null,
  isExercise: boolean,
  exerciseCutoffMinutes: number | null,
  maxDailyMinutes: number | null,
  occurrence?: TimeOccurrence | null, hard = false,
): { slot: ElapsedSlot; matchedPreferredTime: boolean } | null {
  if (day.isPast) return null;
  if (maxDailyMinutes !== null && day.plannedMinutes + durationMinutes > maxDailyMinutes) return null;

  const cutoff = isExercise && exerciseCutoffMinutes !== null ? exerciseCutoffMinutes : null;
  const bounds = preferredTimeOfDay ? TIME_OF_DAY_BOUNDS[preferredTimeOfDay] : null;
  const orderedRanges = orderRangesByPreference(day.freeRanges, preferredTimeOfDay);

  for (const range of orderedRanges) {
    const effectiveEnd = cutoff !== null ? Math.min(range.end, cutoff) : range.end;
    for (let start = range.start; start < effectiveEnd; start += 15) {
      for (const choice of occurrence ? [occurrence] : ["earlier", "later"] as const) {
        const slot = elapsedSlot(day, start, durationMinutes, choice);
        if (!slot || slot.start < range.start || slot.end > effectiveEnd || !instantRangeIsFree(day, slot.startInstant, slot.endInstant, hard)) continue;
        if (!occurrence) slot.timeOccurrence = null;
        const matchedPreferredTime = !bounds || (slot.start < bounds.end && slot.end > bounds.start);
        return { slot, matchedPreferredTime };
      }
    }
  }
  return null;
}

// Sibling to findSlotInDay for fixed-time activities: no preference
// ordering, no exercise-cutoff interaction, no search — either the exact
// requested clock time fits, or it doesn't. Deliberately ignores
// exerciseCutoffMinutes: an explicit time the user set is authoritative,
// unlike the soft cutoff preference that only governs freely-placed
// exercise activities.
function findExactSlotInDay(day: DayPlan, startTime: string, durationMinutes: number, maxDailyMinutes: number | null, occurrence?: TimeOccurrence | null, hard = false): ElapsedSlot | null {
  if (day.isPast) return null;
  if (maxDailyMinutes !== null && day.plannedMinutes + durationMinutes > maxDailyMinutes) return null;
  for (const choice of occurrence ? [occurrence] : ["earlier", "later"] as const) {
    const slot = elapsedSlot(day, timeToMinutes(startTime), durationMinutes, choice);
    if (slot && instantRangeIsFree(day, slot.startInstant, slot.endInstant, hard) && day.freeRanges.some((range) => range.start <= slot.start && slot.end <= range.end)) {
      if (!occurrence) slot.timeOccurrence = null;
      return slot;
    }
  }
  return null;
}

function findNearbyProtectedLabel(day: DayPlan, slot: MinuteRange): string | null {
  const PROXIMITY_MINUTES = 60;
  const nearby = day.activeProtectedRanges.find(
    (range) => Math.abs(range.start - slot.end) <= PROXIMITY_MINUTES || Math.abs(slot.start - range.end) <= PROXIMITY_MINUTES,
  );
  return nearby?.label ?? null;
}

export function placeOccurrence(
  resolved: ResolvedActivity,
  occurrenceIndex: number,
  days: DayPlan[],
  exerciseCutoffMinutes: number | null,
  maxDailyMinutes: number | null,
): ScheduledBlockDraft | null {
  const { activity, durationMinutes, isExercise, linkedGoalTitle } = resolved;
  const candidates = candidateDaysForOccurrence(resolved, occurrenceIndex, days);

  if (activity.fixedStartTime) {
    for (const day of candidates) {
      const slot = findExactSlotInDay(day, activity.fixedStartTime, durationMinutes, maxDailyMinutes, activity.timeOccurrence, activity.workoutKind === "hard");
      if (!slot) continue;

      consumeSlot(day, slot, activity.workoutKind === "hard");
      day.plannedMinutes += durationMinutes;
      if (isExercise) day.hasExerciseBlock = true;

      const rationale = buildRationale({
        activityName: activity.name,
        dayLabel: day.dayLabel,
        placementReason: "fixed-time",
        linkedGoalTitle,
        cutoffTime: null,
        protectedLabel: findNearbyProtectedLabel(day, slot),
        shortenedToMinutes: null,
        preferredTimeOfDay: null,
        startTime: activity.fixedStartTime,
      });

      return {
        activityId: activity.id,
        activityName: activity.name,
        scheduledDate: day.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        startInstant: slot.startInstant,
        endInstant: slot.endInstant,
        timeOccurrence: slot.timeOccurrence,
        rationale,
      };
    }
    // No fallback to a different time or a shrunk duration — a fixed time
    // is a promise to the user, not a preference to trade off.
    return null;
  }

  const durationsToTry = [durationMinutes];
  if (activity.minimumDurationMinutes && activity.minimumDurationMinutes < durationMinutes) {
    durationsToTry.push(activity.minimumDurationMinutes);
  }

  for (const wantedDuration of durationsToTry) {
    for (const day of candidates) {
      const found = findSlotInDay(
        day,
        wantedDuration,
        activity.preferredTimeOfDay,
        isExercise,
        exerciseCutoffMinutes,
        maxDailyMinutes,
        activity.timeOccurrence, activity.workoutKind === "hard",
      );
      if (!found) continue;
      const { slot, matchedPreferredTime } = found;

      consumeSlot(day, slot, activity.workoutKind === "hard");
      day.plannedMinutes += wantedDuration;
      if (isExercise) day.hasExerciseBlock = true;

      const matchedPreferredDay = activity.preferredDays.includes(day.dayLabel);
      const placementReason: PlacementReason =
        activity.preferredDays.length === 0 ? "balance" : matchedPreferredDay ? "preferred-day" : "fallback-from-preferred-day";

      const rationale = buildRationale({
        activityName: activity.name,
        dayLabel: day.dayLabel,
        placementReason,
        linkedGoalTitle,
        cutoffTime: isExercise && exerciseCutoffMinutes !== null ? minutesToTime(exerciseCutoffMinutes) : null,
        protectedLabel: findNearbyProtectedLabel(day, slot),
        shortenedToMinutes: wantedDuration < durationMinutes ? wantedDuration : null,
        preferredTimeOfDay: !matchedPreferredTime ? activity.preferredTimeOfDay : null,
        startTime: null,
      });

      return {
        activityId: activity.id,
        activityName: activity.name,
        scheduledDate: day.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        startInstant: slot.startInstant,
        endInstant: slot.endInstant,
        timeOccurrence: slot.timeOccurrence,
        rationale,
      };
    }
  }

  return null;
}

// Non-mutating sibling of `placeOccurrence`, used to propose several
// alternative slots (e.g. for a user to pick from) instead of committing to
// one. Unlike `placeOccurrence`, it never writes to `days` — every
// candidate is evaluated against the same free/busy snapshot rather than
// sequential placement into a shrinking pool — and it returns at most one
// slot per candidate day (up to `limit` days), trying the duration fallback
// within each day before moving to the next, which is the right order for
// "here are your options" rather than "here is the one placement."
export function placeOccurrenceCandidates(
  resolved: ResolvedActivity,
  days: DayPlan[],
  occurrenceIndex: number,
  exerciseCutoffMinutes: number | null,
  maxDailyMinutes: number | null,
  limit: number,
): ScheduledBlockDraft[] {
  const { activity, durationMinutes, isExercise, linkedGoalTitle } = resolved;
  const candidates = candidateDaysForOccurrence(resolved, occurrenceIndex, days);

  const durationsToTry = [durationMinutes];
  if (activity.minimumDurationMinutes && activity.minimumDurationMinutes < durationMinutes) {
    durationsToTry.push(activity.minimumDurationMinutes);
  }

  const results: ScheduledBlockDraft[] = [];

  for (const day of candidates) {
    if (results.length >= limit) break;

    for (const wantedDuration of durationsToTry) {
      const found = findSlotInDay(
        day,
        wantedDuration,
        activity.preferredTimeOfDay,
        isExercise,
        exerciseCutoffMinutes,
        maxDailyMinutes,
        activity.timeOccurrence, activity.workoutKind === "hard",
      );
      if (!found) continue;
      const { slot, matchedPreferredTime } = found;

      const matchedPreferredDay = activity.preferredDays.includes(day.dayLabel);
      const placementReason: PlacementReason =
        activity.preferredDays.length === 0 ? "balance" : matchedPreferredDay ? "preferred-day" : "fallback-from-preferred-day";

      const rationale = buildRationale({
        activityName: activity.name,
        dayLabel: day.dayLabel,
        placementReason,
        linkedGoalTitle,
        cutoffTime: isExercise && exerciseCutoffMinutes !== null ? minutesToTime(exerciseCutoffMinutes) : null,
        protectedLabel: findNearbyProtectedLabel(day, slot),
        shortenedToMinutes: wantedDuration < durationMinutes ? wantedDuration : null,
        preferredTimeOfDay: !matchedPreferredTime ? activity.preferredTimeOfDay : null,
        startTime: null,
      });

      results.push({
        activityId: activity.id,
        activityName: activity.name,
        scheduledDate: day.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        startInstant: slot.startInstant,
        endInstant: slot.endInstant,
        timeOccurrence: slot.timeOccurrence,
        rationale,
      });
      break;
    }
  }

  return results;
}

export function placeActivities(
  input: EngineInput,
  days: DayPlan[],
  resolvedActivities: ResolvedActivity[],
): { blocks: ScheduledBlockDraft[]; unplacedCount: number; unplacedFixedTimeActivities: { activityId: string; activityName: string }[] } {
  const blocks: ScheduledBlockDraft[] = [];
  let unplacedCount = 0;
  const unplacedFixedTimeActivities: { activityId: string; activityName: string }[] = [];

  const latestExerciseConstraint = input.constraints.find((c) => c.type === "latest_exercise_time");
  const exerciseCutoffMinutes = latestExerciseConstraint ? timeToMinutes(latestExerciseConstraint.value) : null;
  const maxDailyMinutes = input.availability.maxDailyPlanningMinutes;

  for (const resolved of resolvedActivities) {
    for (let occurrence = 0; occurrence < resolved.weeklyCount; occurrence++) {
      const placed = placeOccurrence(resolved, occurrence, days, exerciseCutoffMinutes, maxDailyMinutes);
      if (placed) {
        blocks.push(placed);
      } else {
        unplacedCount++;
        if (resolved.activity.fixedStartTime) {
          unplacedFixedTimeActivities.push({ activityId: resolved.activity.id, activityName: resolved.activity.name });
        }
      }
    }
  }

  return { blocks, unplacedCount, unplacedFixedTimeActivities };
}

// A block confirmReplan.ts already placed on the user's behalf (e.g. a
// chat-driven move) that a full regeneration must carry forward untouched
// rather than re-placing from scratch — see generatePlan.ts.
// `originalScheduledDate`, set only for MOVE_ACTIVITY-derived blocks, is the
// date the activity moved FROM — needed to know which preferred day is
// already satisfied by this placement (see below).
export type LockedBlock = {
  activityId: string;
  scheduledDate: string;
  startTime: string;
  endTime: string;
  originalScheduledDate?: string | null;
  startInstant?: string | null;
  endInstant?: string | null;
};

export function generateWeeklySchedule(input: EngineInput, lockedBlocks: LockedBlock[] = []): EngineResult {
  const days = computeFreeBlocksForWeek(input);
  seedExistingBookings(
    days,
    input.commitments.flatMap((commitment) => commitmentSegments(commitment, toISODate(getWeekStart(input.today)))).map((commitment) => ({
      scheduledDate: commitment.scheduledDate,
      startTime: commitment.startTime,
      endTime: commitment.endTime,
      startInstant: commitment.startInstant,
      endInstant: commitment.endInstant,
      isExercise: false,
    })),
  );
  const activitiesById = new Map(input.activities.map((activity) => [activity.id, activity]));
  seedExistingBookings(days, lockedBlocks.flatMap((block) => {
    const ranges = block.startInstant && block.endInstant
      ? occupiedSegments(block.startInstant, block.endInstant, input.timezone ?? "UTC")
      : [block];
    return ranges.map((range) => ({ ...range, startInstant: block.startInstant, endInstant: block.endInstant,
      isExercise: exerciseClass(activitiesById.get(block.activityId)?.name ?? "",activitiesById.get(block.activityId)?.workoutKind),
      hard: activitiesById.get(block.activityId)?.workoutKind === "hard",
    }));
  }));

  const lockedCountByActivity = new Map<string, number>();
  const vacatedDaysByActivity = new Map<string, Set<string>>();
  for (const block of lockedBlocks) {
    lockedCountByActivity.set(block.activityId, (lockedCountByActivity.get(block.activityId) ?? 0) + 1);
    if (block.originalScheduledDate) {
      const vacatedDays = vacatedDaysByActivity.get(block.activityId) ?? new Set<string>();
      vacatedDays.add(dayOfWeekLabel(parseISODate(block.originalScheduledDate)));
      vacatedDaysByActivity.set(block.activityId, vacatedDays);
    }
  }

  // Reducing weeklyCount alone isn't enough: candidateDaysForOccurrence
  // would otherwise still be free to re-place a fresh occurrence right back
  // onto the vacated day — whether by preferredDays cycling starting at
  // index 0 again, or (frequency-only activities with no preferredDays) by
  // rankDaysByBalance actively preferring that day once it reads as freed
  // up. excludedDays closes both paths at once.
  const dayDates = new Set(days.map((day) => day.date));
  const resolvedActivities = prioritizeActivities(input).map((resolved) => ({
    ...resolved,
    excludedDays: vacatedDaysByActivity.get(resolved.activity.id),
    // A oneTimeDate outside this week's window isn't a placement failure —
    // it's simply not applicable this week (it either already happened or
    // hasn't arrived yet), so it must not count toward unplacedCount at
    // all. Forcing weeklyCount to 0 here (rather than letting
    // placeOccurrence run against zero candidate days and return null)
    // keeps that distinction visible to placeActivities.
    weeklyCount:
      resolved.activity.oneTimeDate && !dayDates.has(resolved.activity.oneTimeDate)
        ? 0
        : Math.max(0, resolved.weeklyCount - (lockedCountByActivity.get(resolved.activity.id) ?? 0)),
  }));
  const ruleWarnings: string[] = [];
  const priorHard: {label:string; interval:WorkoutInterval}[] = [];
  for (const block of lockedBlocks) {
    const activity = activitiesById.get(block.activityId);
    const label = (activity?.name ?? "Activity") + " on " + block.scheduledDate + " at " + block.startTime;
    const segments = block.startInstant && block.endInstant
      ? occupiedSegments(block.startInstant,block.endInstant,input.timezone ?? "UTC") : [block];
    for (const segment of segments) {
      const day = days.find(d => d.date === segment.scheduledDate);
      const hit = day?.activeProtectedRanges.find(r => timeToMinutes(segment.startTime) < r.end && timeToMinutes(segment.endTime) > r.start);
      if (hit) ruleWarnings.push("Kept locked " + label + " in place; it overlaps " + hit.label + ".");
    }
    if (activity?.workoutKind !== "hard") continue;
    const interval = workoutInterval(block,input.timezone ?? "UTC");
    if (!interval) continue;
    const hours = days[0].recovery.hours;
    for (const other of priorHard) {
      if (recoveryConflict(interval,other.interval,hours)) ruleWarnings.push("Kept both locked workouts in place: " + other.label + " and " + label + ". They are inside the " + hours + "-hour recovery gap.");
    }
    if (input.recoveryHistory?.some(other => recoveryConflict(interval,other,hours))) {
      ruleWarnings.push("Kept locked " + label + " in place. A Hard workout in another week is inside its " + hours + "-hour recovery gap.");
    }
    priorHard.push({label, interval});
  }
  for (const constraint of input.constraints.filter(c => c.type === "protected_time")) {
    const {label,window} = readWindow(constraint.value);
    if (!window) ruleWarnings.push("Set the days and hours for " + label + " in Settings. Planning continues until this window is configured.");
  }
  const { blocks, unplacedCount, unplacedFixedTimeActivities } = placeActivities(input, days, resolvedActivities);

  for (const missing of unplacedFixedTimeActivities) {
    const entry = resolvedActivities.find(r => r.activity.id === missing.activityId);
    if (!entry?.activity.fixedStartTime) continue;
    const start = timeToMinutes(entry.activity.fixedStartTime);
    const candidateDays = entry.activity.oneTimeDate ? days.filter(d => d.date === entry.activity.oneTimeDate)
      : days.filter(d => entry.activity.preferredDays.includes(d.dayLabel));
    for (const day of candidateDays.filter(d => !d.isPast)) {
      const slot = elapsedSlot(day,start,entry.durationMinutes,entry.activity.timeOccurrence ?? "earlier");
      const hit = slot && day.activeProtectedRanges.find(r => r.start < slot.end && slot.start < r.end);
      if (hit) ruleWarnings.push(entry.activity.name + " at " + entry.activity.fixedStartTime + " on " + day.date + " overlaps protected " + hit.label + ".");
    }
  }
  for (const entry of resolvedActivities.filter(r => r.activity.workoutKind === "hard")) {
    if (blocks.filter(b => b.activityId === entry.activity.id).length < entry.weeklyCount)
      ruleWarnings.push(entry.activity.name + ": no valid slot fits your windows and " + days[0].recovery.hours + "-hour Hard workout recovery rule.");
  }
  return {
    ruleWarnings: [...new Set(ruleWarnings)], weekStart: toISODate(getWeekStart(input.today)),
    blocks,
    unplacedCount,
    unplacedFixedTimeActivities,
  };
}
