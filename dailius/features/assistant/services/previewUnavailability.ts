import { createHash } from "node:crypto";
import type {
  WeeklyPlan,
  EngineInput,
  PlanningOperation,
} from "@/features/planning/types";
import { applyPlanningOperations } from "@/features/planning/services/applyPlanningOperations";
import {
  commitmentInput,
  commitmentSegments,
} from "@/features/planning/services/commitmentSegments";
import { prioritizeActivities } from "@/features/planning/services/engine";
import { timeToMinutes } from "@/features/planning/services/dateUtils";
import { validateSchedule } from "@/features/planning/services/planningValidator";
import { resolveScheduleTimes } from "@/features/planning/services/scheduleTimes";
import type { Interval } from "./unavailability";

export function previewUnavailability(
  interval: Interval,
  plan: WeeklyPlan,
  input: EngineInput,
) {
  if (
    input.commitments.some(
      (existing) =>
        existing.source === "Unavailability" &&
        Date.parse(existing.startInstant ?? "") ===
          Date.parse(interval.start) &&
        Date.parse(existing.endInstant ?? "") === Date.parse(interval.end),
    )
  ) {
    return {
      error: "That interval is already reserved on your plan.",
    } as const;
  }
  const commitment = commitmentInput(
    {
      id: "preview",
      title: interval.title,
      source: "Unavailability",
      start_time: interval.start,
      end_time: interval.end,
    },
    input.timezone ?? "UTC",
  );
  const segments = commitmentSegments(commitment, plan.weekStart);
  const overlaps = (block: {
    scheduledDate: string;
    startTime: string;
    endTime: string;
    startInstant?: string | null;
    endInstant?: string | null;
  }) => {
    if (block.startInstant && block.endInstant) {
      return (
        Date.parse(block.startInstant) < Date.parse(interval.end) &&
        Date.parse(block.endInstant) > Date.parse(interval.start)
      );
    }
    return segments.some(
      (segment) =>
        segment.scheduledDate === block.scheduledDate &&
        timeToMinutes(block.startTime) < timeToMinutes(segment.endTime) &&
        timeToMinutes(block.endTime) > timeToMinutes(segment.startTime),
    );
  };
  const changeDescriptions = [interval.label];
  for (const existing of input.commitments) {
    if (commitmentSegments(existing, plan.weekStart).some(overlaps))
      changeDescriptions.push(
        "Conflict — keep " + existing.title + " at its scheduled time.",
      );
  }
  const rank = prioritizeActivities(input).map((entry) => entry.activity.id);
  const affected = plan.blocks
    .filter(
      (block) =>
        block.status !== "cancelled" &&
        block.status !== "missed" &&
        overlaps(block),
    )
    .sort(
      (a, b) =>
        rank.indexOf(a.activityId) - rank.indexOf(b.activityId) ||
        a.id.localeCompare(b.id),
    );
  const movable = affected.filter((block) => {
    const activity = input.activities.find(
      (item) => item.id === block.activityId,
    );
    if (
      block.status === "scheduled" &&
      !block.locked &&
      activity?.flexible &&
      !activity.fixedStartTime
    )
      return true;
    changeDescriptions.push(
      "Conflict — keep " +
        block.activityName +
        " on " +
        block.scheduledDate +
        " at " +
        block.startTime +
        ".",
    );
    return false;
  });
  const busy = { ...input, commitments: [...input.commitments, commitment] };
  const operations: PlanningOperation[] = movable.map((block) => ({
    type: "REMOVE_ACTIVITY",
    blockId: block.id,
  }));
  for (const [index, block] of movable.entries()) {
    const tryMove = operations.slice();
    tryMove[index] = {
      type: "MOVE_ACTIVITY",
      blockId: block.id,
      targetDate: block.scheduledDate,
    };
    const attempt = applyPlanningOperations(tryMove, plan.blocks, busy);
    if (attempt.ok) operations[index] = tryMove[index];
  }
  const applied = applyPlanningOperations(operations, plan.blocks, busy);
  if (!applied.ok) return { error: applied.reason } as const;
  const times = resolveScheduleTimes(applied.newBlocks, busy, {});
  if (!times.ok) return { error: times.message } as const;
  // Placement already seeded all untouched blocks, including protected conflicts.
  // Validate the changed placements independently of historical/protected blocks.
  if (!validateSchedule(applied.newBlocks, busy).valid)
    return { error: "I couldn't validate these placements." } as const;
  let next = 0;
  for (const [i, block] of movable.entries()) {
    const from =
      block.activityName +
      " on " +
      block.scheduledDate +
      " at " +
      block.startTime;
    if (operations[i].type === "REMOVE_ACTIVITY")
      changeDescriptions.push(
        "Skip " + from + " this week — no valid slot remains.",
      );
    else {
      const dest = applied.newBlocks[next++];
      changeDescriptions.push(
        "Move " +
          from +
          " to " +
          dest.scheduledDate +
          " at " +
          dest.startTime +
          ".",
      );
    }
  }
  const signature = createHash("sha256")
    .update(
      JSON.stringify([
        plan.id,
        interval,
        operations,
        applied.newBlocks,
        changeDescriptions,
      ]),
    )
    .digest("hex");
  return { applied, signature, changeDescriptions } as const;
}
