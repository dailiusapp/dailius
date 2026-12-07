"use client";
import { useState } from "react";
import { PlanningRuleFields, type RuleFields } from "@/features/onboarding/components/PlanningRuleFields";
import { PROTECT_OPTIONS } from "@/features/onboarding/constants";
import { savePlanningRules } from "../services/planningRules";

export function PlanningRulesForm({initial}:{initial:RuleFields}) {
  const [value,setValue]=useState(initial);
  const [message,setMessage]=useState("");
  const [pending,setPending]=useState(false);
  return <form onSubmit={async e=>{e.preventDefault();setPending(true);try{setMessage(await savePlanningRules(value));}catch{setMessage("Could not save scheduling rules.");}finally{setPending(false);}}}>
    <div className="flex flex-wrap gap-3">{[...new Set([...PROTECT_OPTIONS,...initial.protectedTimes])].map(label=><label key={label}>
      <input type="checkbox" checked={value.protectedTimes.includes(label)} onChange={e=>setValue({...value,protectedTimes:e.target.checked?[...value.protectedTimes,label]:value.protectedTimes.filter(x=>x!==label)})}/> {label}
    </label>)}</div>
    <PlanningRuleFields value={value} onChange={setValue}/>
    <button disabled={pending} className="rounded border px-3 py-2">Save scheduling rules</button><p role="status">{message}</p>
  </form>;
}
