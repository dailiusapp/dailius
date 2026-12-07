"use server";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/features/auth/services/requireUser";
import { preset, readWindow, validWindow } from "@/features/planning/services/protectedWindows";
import type { RuleFields } from "@/features/onboarding/components/PlanningRuleFields";

export async function getPlanningRules(): Promise<RuleFields> {
  const user = await requireUser();
  const db = await createClient();
  const {data,error} = await db.from("scheduling_constraints").select("type,value").eq("user_id",user.id).eq("enabled",true).in("type",["protected_time","recovery_hours"]);
  if(error) throw error;
  const windows = (data ?? []).filter(c=>c.type==="protected_time").map(c=>readWindow(c.value));
  return {protectedTimes:[...new Set(windows.map(w=>w.label))],windows:Object.fromEntries(windows.filter(w=>w.window).map(w=>[w.label,w.window!])),
    recoveryHours:Number(data?.find(c=>c.type==="recovery_hours")?.value ?? 24)};
}
export async function savePlanningRules(value:RuleFields) {
  await requireUser();
  const hours=value.recoveryHours ?? 24;
  if(!Number.isSafeInteger(hours)||hours<0) return "Enter a whole number of recovery hours, zero or greater.";
  const windows=value.protectedTimes.map(label=>{
    const w=value.windows?.[label] ?? preset(label);
    return w && validWindow(w)?JSON.stringify({...w,label}):JSON.stringify({label});
  });
  const db=await createClient();
  const {error}=await db.rpc("save_planning_rules",{p_windows:windows,p_hours:hours});
  return error?"Could not save scheduling rules. Please try again.":"Scheduling rules saved.";
}
