"use server";

import { staleCalendarNotice } from "@/features/calendar/syncMessages";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/auth/services/requireUser";
import type { GenerationRequest } from "./prepareGeneration";
import { getUserTimezone } from "@/features/auth/services/getUserTimezone";
import { createClient } from "@/lib/supabase/server";
import { isGoogleCalendarConnected } from "@/features/calendar/services/getConnectionStatus";
import { syncGoogleCalendarEvents } from "@/features/calendar/services/syncGoogleCalendarEvents";
import { generateWeeklySchedule, type LockedBlock } from "./engine";
import { getWeekStart, todayInTimezone, toISODate } from "./dateUtils";
import { loadEngineInputs } from "./loadEngineInputs";
import { resolveScheduleTimes, type TimeChoices } from "./scheduleTimes";
import type { GeneratePlanResult } from "../types";

const GENERIC_ERROR_MESSAGE = "Something went wrong generating your plan. Please try again.";

export async function generatePlan(timeChoices: TimeChoices = {}, request?: GenerationRequest): Promise<GeneratePlanResult> {
  const user = await requireUser();
  const supabase = await createClient();

  const requestId = request?.id;
  const stale = { ok: false as const, staleRequest: true, message: "Your active plan changed. Generate again to use the latest plan." };
  let requestWeek: string | undefined;
  if (request) {
    if (request.userId !== user.id || typeof requestId !== "string") return stale;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
      return { ok: false, message: "Invalid generation request." };
    }
    requestWeek = toISODate(getWeekStart(todayInTimezone(await getUserTimezone(user.id))));
    if (request.week !== requestWeek) return stale;
    const receipt = await supabase.from("weekly_plans").select("id, generation_blocks_placed")
      .eq("user_id", user.id).eq("week_start", requestWeek).eq("generation_request_id", requestId).maybeSingle();
    if (receipt.error) return { ok: false, message: GENERIC_ERROR_MESSAGE };
    if (receipt.data) {
      return { ok: true, weeklyPlanId: receipt.data.id, blocksPlaced: receipt.data.generation_blocks_placed };
    }
  }

  // Keep commitments fresh right before building off them. A failed sync
  // (e.g. revoked token) shouldn't block plan generation — fall back to
  // whatever commitments are already stored.
  let calendarWarning: string | undefined;
  if (await isGoogleCalendarConnected(user.id)) {
    const syncResult = await syncGoogleCalendarEvents(user.id);
    if (!syncResult.ok) {
      calendarWarning = staleCalendarNotice + " " + syncResult.message;
    }
  }

  const loaded = await loadEngineInputs(user.id);
  if (!loaded.ok) {
    return { ok: false, message: loaded.message };
  }

  const weekStart = toISODate(getWeekStart(loaded.input.today));

  if (requestWeek && requestWeek !== weekStart) return stale;

  // Carry forward blocks the user (or the AI on their behalf, via
  // confirmReplan.ts) deliberately placed — a full regeneration must not
  // silently undo a move the user already accepted. See engine.ts's
  // `LockedBlock` and docs/requirements/scheduling refactoring.md §16.
  const { data: currentPlanRow, error: currentPlanError } = await supabase
    .from("weekly_plans")
    .select("id")
    .eq("user_id", user.id)
    .eq("week_start", weekStart)
    .eq("status", "active")
    .maybeSingle();

  if (currentPlanError) {
    console.error("Failed to load current plan before regenerating:", currentPlanError);
    return { ok: false, message: GENERIC_ERROR_MESSAGE };
  }

  if (request && request.basePlanId !== (currentPlanRow?.id ?? null)) {
    // Another same-key call may have committed since our initial receipt read.
    const receipt = await supabase.from("weekly_plans").select("id, generation_blocks_placed")
      .eq("user_id", user.id).eq("week_start", weekStart).eq("generation_request_id", request.id).maybeSingle();
    if (receipt.error) return { ok: false, message: GENERIC_ERROR_MESSAGE };
    if (receipt.data) return { ok: true, weeklyPlanId: receipt.data.id, blocksPlaced: receipt.data.generation_blocks_placed };
    return stale;
  }

  let lockedRows: {
    id: string;
    activity_id: string;
    scheduled_date: string;
    start_time: string;
    end_time: string;
    original_scheduled_date: string | null;
    start_instant: string | null;
    end_instant: string | null;
  }[] = [];
  if (currentPlanRow) {
    const { data, error: lockedError } = await supabase
      .from("scheduled_blocks")
      .select("id, activity_id, scheduled_date, start_time, end_time, original_scheduled_date, start_instant, end_instant")
      .eq("weekly_plan_id", currentPlanRow.id)
      .eq("locked", true);

    if (lockedError) {
      console.error("Failed to load locked blocks before regenerating:", lockedError);
      return { ok: false, message: GENERIC_ERROR_MESSAGE };
    }
    lockedRows = data ?? [];
  }

  const lockedBlocks: LockedBlock[] = lockedRows.map((row) => ({
    activityId: row.activity_id,
    scheduledDate: row.scheduled_date,
    startTime: row.start_time.slice(0, 5),
    endTime: row.end_time.slice(0, 5),
    originalScheduledDate: row.original_scheduled_date,
    startInstant: row.start_instant,
    endInstant: row.end_instant,
  }));

  loaded.input.activities = loaded.input.activities.map((activity) => ({ ...activity, timeOccurrence: timeChoices[activity.id] ?? activity.timeOccurrence }));
  const result = generateWeeklySchedule(loaded.input, lockedBlocks);
  const times = resolveScheduleTimes(result.blocks, loaded.input, timeChoices);
  if (!times.ok) return times;

  if (result.unplacedCount > 0) {
    console.error(`generatePlan: ${result.unplacedCount} occurrence(s) could not be placed for user ${user.id}`);
  }

  const unplacedFixedTimeWarnings = result.unplacedFixedTimeActivities.map(
    (activity) => `"${activity.activityName}" couldn't be scheduled this week — its exact time is unavailable or does not exist because the clocks change.`,
  );

  const { data: saved, error: persistError } = await supabase.rpc("replace_weekly_plan", {
    p_week_start: result.weekStart,
    ...(requestId ? { p_request_id: requestId } : {}),
    p_expected_plan_id: currentPlanRow?.id ?? null,
    p_locked_block_ids: lockedRows.map((row) => row.id),
    p_warnings: [...(calendarWarning ? [calendarWarning] : []), ...unplacedFixedTimeWarnings, ...(result.ruleWarnings ?? [])],
    p_blocks: result.blocks.map((block) => ({
      activity_id: block.activityId,
      scheduled_date: block.scheduledDate,
      start_time: block.startTime,
      end_time: block.endTime,
      rationale: block.rationale,
      time_occurrence: block.timeOccurrence ?? null,
      start_instant: block.startInstant ?? null,
      end_instant: block.endInstant ?? null,
    })),
  });
  const planId = requestId ? saved?.[0]?.plan_id : saved;
  const blocksPlaced = requestId ? saved?.[0]?.blocks_placed : result.blocks.length + lockedRows.length;
  if (request && persistError?.code === "P0002") return stale;
  if (persistError || !planId) {
    console.error("Failed to replace weekly plan transaction:", persistError);
    return { ok: false, message: GENERIC_ERROR_MESSAGE };
  }

  revalidatePath("/weekly-plan");
  revalidatePath("/dashboard");

  return { ok: true, weeklyPlanId: planId, blocksPlaced };
}
