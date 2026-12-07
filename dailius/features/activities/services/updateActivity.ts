"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/auth/services/requireUser";
import { getUserTimezone } from "@/features/auth/services/getUserTimezone";
import { createClient } from "@/lib/supabase/server";
import { generatePlan } from "@/features/planning/services/generatePlan";
import { possibleInstants, toISODate, todayInTimezone } from "@/features/planning/services/dateUtils";
import { checkFixedTimeConflict } from "./checkFixedTimeConflict";
import type { UpdateActivityInput, UpdateActivityResult } from "../types";

const FREQUENCY_OPTIONS = ["Daily", "3 times per week", "2 times per week", "Once per week", "Twice per month"];
const MAX_NAME_LENGTH = 60;
const FIXED_TIME_PATTERN = /^([01]\d|2[0-3]):(00|15|30|45)$/;

export async function updateActivity(input: UpdateActivityInput): Promise<UpdateActivityResult> {
  const name = input.name.trim();
  if (!name) {
    return { ok: false, message: "Give this activity a name.", field: "name" };
  }
  if (name.length > MAX_NAME_LENGTH) {
    return { ok: false, message: `Keep the name under ${MAX_NAME_LENGTH} characters.`, field: "name" };
  }

  if (input.frequencyMode === "days") {
    if (input.preferredDays.length === 0) {
      return { ok: false, message: "Pick at least one day.", field: "preferredDays" };
    }
  } else if (input.frequencyMode === "timesPerWeek") {
    if (!input.preferredFrequency || !FREQUENCY_OPTIONS.includes(input.preferredFrequency)) {
      return { ok: false, message: "Pick how often this happens.", field: "preferredFrequency" };
    }
  } else if (!input.oneTimeDate) {
    return { ok: false, message: "Pick a date.", field: "oneTimeDate" };
  }

  if (input.fixedStartTime && !FIXED_TIME_PATTERN.test(input.fixedStartTime)) {
    return { ok: false, message: "Pick a valid time.", field: "fixedStartTime" };
  }

  const user = await requireUser();
  const timezone = (await getUserTimezone(user.id)) ?? "UTC";
  const supabase = await createClient();

  if (input.oneTimeDate && input.fixedStartTime && !possibleInstants(input.oneTimeDate, input.fixedStartTime, timezone).length) {
    return { ok: false, message: "That local time does not exist because the clocks change. Pick another time.", field: "fixedStartTime" };
  }
  if (input.oneTimeDate && input.fixedStartTime && possibleInstants(input.oneTimeDate, input.fixedStartTime, timezone).length > 1 && !input.timeOccurrence) {
    return { ok: false, message: "This time occurs twice. Choose earlier or later under the clock-change preference.", field: "fixedStartTime" };
  }
  if (input.timeOccurrence != null && input.timeOccurrence !== "earlier" && input.timeOccurrence !== "later") {
    return { ok: false, message: "Choose the earlier or later occurrence.", field: "fixedStartTime" };
  }

  if (input.frequencyMode === "oneTime") {
    const today = toISODate(todayInTimezone(timezone));
    if (input.oneTimeDate! < today) {
      return { ok: false, message: "Pick a date in the future.", field: "oneTimeDate" };
    }
  }

  if (input.fixedStartTime) {
    const conflict = await checkFixedTimeConflict(user.id, {
      id: input.id,
      name,
      defaultDurationMinutes: input.durationMinutes,
      preferredFrequency: input.frequencyMode === "timesPerWeek" ? input.preferredFrequency : null,
      preferredDays: input.frequencyMode === "days" ? input.preferredDays : [],
      preferredTimeOfDay: input.preferredTimeOfDay,
      minimumDurationMinutes: null,
      maximumDurationMinutes: null,
      flexible: input.flexible,
      goalIds: input.goalIds,
      workoutKind: input.workoutKind,
      fixedStartTime: input.fixedStartTime,
      timeOccurrence: input.timeOccurrence,
      oneTimeDate: input.frequencyMode === "oneTime" ? input.oneTimeDate : null,
    });
    if (!conflict.ok) {
      return { ok: false, message: conflict.message, field: "fixedStartTime" };
    }
  }

  const { error } = await supabase
    .from("activities")
    .update({
      name,
      default_duration_minutes: input.durationMinutes,
      preferred_frequency: input.frequencyMode === "timesPerWeek" ? input.preferredFrequency : null,
      preferred_days: input.frequencyMode === "days" ? input.preferredDays : [],
      preferred_time_of_day: input.preferredTimeOfDay,
      flexible: input.flexible,
      workout_kind: input.workoutKind,
      fixed_start_time: input.fixedStartTime,
      time_occurrence: input.timeOccurrence ?? null,
      one_time_date: input.frequencyMode === "oneTime" ? input.oneTimeDate : null,
    })
    .eq("id", input.id)
    .eq("user_id", user.id);

  if (error) {
    return { ok: false, message: "Something went wrong updating that activity. Please try again." };
  }

  const { error: unlinkError } = await supabase.from("activity_goals").delete().eq("activity_id", input.id);
  if (unlinkError) {
    console.error("Failed to clear existing goal links before relinking:", unlinkError);
  } else if (input.goalIds.length > 0) {
    const { error: linkError } = await supabase
      .from("activity_goals")
      .insert(input.goalIds.map((goalId) => ({ activity_id: input.id, goal_id: goalId })));
    if (linkError) {
      console.error("Failed to relink activity to goals:", linkError);
    }
  }
  revalidatePath("/goals");

  // Any field change (name, duration, frequency, days, time-of-day,
  // flexible, fixed time) can affect the schedule, so regenerate
  // unconditionally rather than trying to detect which specific fields
  // actually changed. generatePlan() already revalidates /weekly-plan and
  // /dashboard.
  const planResult = await generatePlan();
  if (!planResult.ok) {
    console.error("Failed to regenerate plan after updating activity:", planResult.message);
  }

  return { ok: true, timeChoices: planResult.ok ? undefined : planResult.timeChoices };
}
