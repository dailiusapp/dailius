import { revalidatePath } from "next/cache";
import { requireUser } from "@/features/auth/services/requireUser";
import { createClient } from "@/lib/supabase/server";
import { getCurrentPlan } from "@/features/planning/services/getCurrentPlan";
import { loadEngineInputs } from "@/features/planning/services/loadEngineInputs";
import { toISODate } from "@/features/planning/services/dateUtils";
import { parseUnavailability } from "./unavailability";
import { previewUnavailability } from "./previewUnavailability";

export async function confirmUnavailability(request: {
  message: string;
  signature: string;
}) {
  const user = await requireUser();
  const [plan, loaded] = await Promise.all([
    getCurrentPlan(user.id),
    loadEngineInputs(user.id),
  ]);
  const stale = {
    ok: false,
    reply:
      "Please request a new preview. Your plan or availability may have changed.",
    timeChoices: undefined,
  };
  if (!plan || !loaded.ok) return stale;
  const timezone = loaded.input.timezone ?? "UTC";
  const parsed = parseUnavailability(
    request.message,
    toISODate(loaded.input.today),
    timezone,
  );
  if (!parsed || !("interval" in parsed)) return stale;
  const preview = previewUnavailability(parsed.interval, plan, loaded.input);
  if (!preview.applied || preview.signature !== request.signature) return stale;
  const db = await createClient();
  const { error } = await db.rpc("confirm_unavailability", {
    p_plan_id: plan.id,
    p_title: parsed.interval.title,
    p_start: parsed.interval.start,
    p_end: parsed.interval.end,
    p_timezone: timezone,
    p_removed: preview.applied.removedBlockIds,
    p_new: preview.applied.newBlocks.map((b) => ({
      activity_id: b.activityId,
      scheduled_date: b.scheduledDate,
      start_time: b.startTime,
      end_time: b.endTime,
      start_instant: b.startInstant,
      end_instant: b.endInstant,
      rationale: b.rationale,
      original_scheduled_date: b.originalScheduledDate,
      time_occurrence: b.timeOccurrence,
    })),
  });
  if (error) return stale;
  revalidatePath("/dashboard");
  revalidatePath("/weekly-plan");
  return {
    ok: true,
    reply: "Done — your unavailable time and approved changes are saved.",
    timeChoices: undefined,
  };
}
