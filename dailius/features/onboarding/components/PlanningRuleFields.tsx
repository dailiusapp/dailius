"use client";

import { weekdays, preset, validWindow, type ProtectedWindow } from "@/features/planning/services/protectedWindows";

export type RuleFields = { protectedTimes:string[]; windows?: Record<string,ProtectedWindow>; recoveryHours?:number };
export function PlanningRuleFields({value,onChange}: {value:RuleFields; onChange:(next:RuleFields)=>void}) {
  return <div className="my-4 space-y-4">
    {value.protectedTimes.map(label => {
      const w = value.windows?.[label] ?? preset(label) ?? {label,days:[],start:"",end:""};
      function update(patch:Partial<ProtectedWindow>) {
        onChange({...value, windows:{...value.windows,[label]:{...w,...patch}}});
      }
      return <fieldset key={label} className="space-y-2 rounded border p-3">
        <legend>{label}</legend>
        <div className="flex flex-wrap gap-3">{weekdays.map(day=><label key={day}>
          <input type="checkbox" checked={w.days.includes(day)} onChange={e=>update({days:e.target.checked?[...w.days,day]:w.days.filter(d=>d!==day)})}/> {day}
        </label>)}</div>
        <label>Start <input type="time" value={w.start} onChange={e=>update({start:e.target.value})}/></label>{" "}
        <label>End <input type="time" value={w.end==="24:00"?"00:00":w.end} onChange={e=>update({end:e.target.value==="00:00"?"24:00":e.target.value})}/></label>
        {!validWindow(w) && <p role="status">Choose days and hours to protect {label}. Planning can continue while setup is pending.</p>}
      </fieldset>;
    })}
    <label className="block">Recovery between Hard workouts (elapsed hours)
      <input type="number" min="0" step="1" required className="ml-2 w-20 rounded border p-1" value={Number.isNaN(value.recoveryHours) ? "" : value.recoveryHours ?? 24}
        onChange={e=>onChange({...value,recoveryHours:e.target.valueAsNumber})}/>
    </label>
  </div>;
}
