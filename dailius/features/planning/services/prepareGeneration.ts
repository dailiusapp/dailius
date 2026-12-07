"use server";

import { requireUser } from "@/features/auth/services/requireUser";
import { getUserTimezone } from "@/features/auth/services/getUserTimezone";
import { createClient } from "@/lib/supabase/server";
import { getWeekStart, todayInTimezone, toISODate } from "./dateUtils";

export type GenerationRequest = { id: string; userId: string; week: string; basePlanId: string | null };

export async function prepareGeneration(): Promise<GenerationRequest> {
  const user = await requireUser();
  const week = toISODate(getWeekStart(todayInTimezone(await getUserTimezone(user.id))));
  const supabase = await createClient();
  const { data, error } = await supabase.from("weekly_plans").select("id")
    .eq("user_id", user.id).eq("week_start", week).eq("status", "active").maybeSingle();
  if (error) throw new Error("Could not load the active weekly plan.");
  return { id: crypto.randomUUID(), userId: user.id, week, basePlanId: data?.id ?? null };
}
