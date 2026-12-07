import { possibleInstants } from "./dateUtils";

export type WorkoutKind = "non-exercise" | "exercise" | "easy" | "hard";
const legacy = new Set(["running", "cycling", "strength training", "walking", "gym", "soccer"]);

export function isExercise(name: string, kind?: WorkoutKind | null) {
  return kind ? kind !== "non-exercise" : legacy.has(name.trim().toLowerCase());
}

export type WorkoutInterval = { start: number; end: number };
export function recoveryConflict(candidate: WorkoutInterval, other: WorkoutInterval, hours: number) {
  const gap = Math.max(candidate.start - other.end, other.start - candidate.end);
  return gap < hours * 3_600_000;
}

export function workoutInterval(block: { scheduledDate: string; startTime: string; endTime: string; startInstant?: string | null; endInstant?: string | null }, timezone: string): WorkoutInterval | null {
  if (block.startInstant && block.endInstant) return { start: Date.parse(block.startInstant), end: Date.parse(block.endInstant) };
  const starts = possibleInstants(block.scheduledDate, block.startTime, timezone);
  const ends = possibleInstants(block.scheduledDate, block.endTime, timezone);
  if (!starts.length || !ends.length) return null;
  // Older records lack exact endpoints. Reserve both occurrences of a repeated hour.
  return { start: starts[0].getTime(), end: ends[ends.length - 1].getTime() };
}
