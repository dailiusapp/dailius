import { createClient } from "@/lib/supabase/server";
import type { Goal, GoalStatus } from "../types";

export async function getGoalsForUser(userId: string, options?: { status?: GoalStatus; requireComplete?: boolean }): Promise<(Goal & { linkedActivityIds: string[] })[]> {
  const supabase = await createClient();

  let query = supabase
    .from("goals")
    .select("id, title, description, priority, status")
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (options?.status) {
    query = query.eq("status", options.status);
  }

  const { data: goalRows, error: goalsError } = await query;
  if (goalsError && options?.requireComplete) throw goalsError;
  const goals = goalRows ?? [];

  const goalIds = goals.map((goal) => goal.id);
  const { data: linkRows, error: linksError } =
    goalIds.length > 0
      ? await supabase.from("activity_goals").select("goal_id, activity_id").in("goal_id", goalIds)
      : { data: [], error: null };

  if (linksError && options?.requireComplete) throw linksError;
  const linksByGoal = new Map<string, string[]>();
  for (const link of linkRows ?? []) {
    const ids = linksByGoal.get(link.goal_id) ?? [];
    ids.push(link.activity_id);
    linksByGoal.set(link.goal_id, ids);
  }

  return goals.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    priority: row.priority,
    status: row.status,
    linkedActivityCount: linksByGoal.get(row.id)?.length ?? 0,
    linkedActivityIds: linksByGoal.get(row.id) ?? [],
  }));
}
