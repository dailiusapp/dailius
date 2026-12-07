export const weekdays = ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"];
export type ProtectedWindow = { label: string; days: string[]; start: string; end: string };
const presets: Record<string, Omit<ProtectedWindow,"label">> = {
  Sleep: { days: weekdays, start:"22:00", end:"06:00" },
  "Family Dinner": { days: weekdays, start:"18:00", end:"19:00" },
  "School Pickup": { days: weekdays.slice(0,5), start:"15:00", end:"15:30" },
  "Sunday Rest": { days:["Sun"], start:"00:00", end:"24:00" },
};
export function preset(label: string): ProtectedWindow | null {
  return Object.hasOwn(presets,label) ? {label,...presets[label]} : null;
}
export function validWindow(w: ProtectedWindow) {
  const clock = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  return typeof w?.label === "string" && w.label.trim() && Array.isArray(w.days) && w.days.length &&
    w.days.every(d => weekdays.includes(d)) && clock.test(w.start) && (clock.test(w.end) || w.end === "24:00") && w.start !== w.end;
}
export function readWindow(value: string): { label:string; window: ProtectedWindow | null } {
  if (value.startsWith("{")) {
    try {
      const w = JSON.parse(value);
      if (validWindow(w)) return {label:w.label, window:w};
      if (typeof w?.label === "string") return {label:w.label,window:null};
    } catch { /* Legacy labels are plain strings. */ }
  }
  return {label:value,window:preset(value)};
}
export function rangesForDay(w: ProtectedWindow, day: string) {
  const minutes = (clock:string) => Number(clock.slice(0,2))*60 + Number(clock.slice(3));
  const start=minutes(w.start), end=minutes(w.end);
  const ranges: {label:string;start:number;end:number}[]=[];
  if (w.days.includes(day)) ranges.push({label:w.label,start,end:end < start ? 1440 : end});
  if (end < start && end && w.days.includes(weekdays[(weekdays.indexOf(day)+6)%7])) ranges.push({label:w.label,start:0,end});
  return ranges;
}
