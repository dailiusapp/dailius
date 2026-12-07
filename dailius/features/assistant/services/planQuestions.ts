import type { Goal } from "@/features/goals/types";
import type { WeeklyPlan } from "@/features/planning/types";
import { addDays, parseISODate, toISODate } from "@/features/planning/services/dateUtils";

type LinkedGoal = Pick<Goal, "title" | "priority"> & { linkedActivityIds: string[] };
const help = 'I can look up this week’s schedule, a saved placement reason, or an active goal. Try “What’s planned tomorrow?”, “Why is Gym scheduled on Friday?” or “How does my plan support Reading?”';
const weekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const dayPattern = new RegExp("\\b(today|tomorrow|yesterday|" + weekdays.join("|") + "|\\d{4}-\\d{2}-\\d{2})$", "i");

function normalize(text: string) {
  return text.toLowerCase().replaceAll("’", "'").trim().replace(/\s+/g, " ");
}

export function isPlanQuestion(message: string) {
  const text = normalize(message).replace(/^please /, "");
  if (/^(?:please |(?:can|could|would|will) you (?:please )?)?(?:move|reschedule|prioriti[sz]e|deprioriti[sz]e)\b/.test(text)) return false;
  return /\?/.test(text) || /^(?:what|why|when|how|which|where|who|is|are|do|does|can|could|would|will|show|tell|explain|list)\b/.test(text);
}

export async function answerPlanQuestion(message: string, plan: WeeklyPlan, loadGoals: () => Promise<LinkedGoal[]>, today: string, timezone: string) {
  const text = normalize(message).replace(/[?.!]+$/, "").replace(/^(?:please |(?:can|could) you (?:please )?tell me )/, "");
  const goalAnswer = await answerGoalQuestion(text, plan, loadGoals, timezone);
  if (goalAnswer !== null) return goalAnswer;

  return answerScheduleQuestion(text, plan, today, timezone);
}

async function answerGoalQuestion(text: string, plan: WeeklyPlan, loadGoals: () => Promise<LinkedGoal[]>, timezone: string) {
  const goalMatch = /^(?:how does (?:my|the|this)(?: weekly)? plan support|what(?:'s| is) the priority (?:of|for)) (?:my )?(?:goal of )?(.+?)(?: goal)?$/.exec(text);
  if (goalMatch) {
    const matches = (await loadGoals()).filter(goal => normalize(goal.title) === goalMatch[1]);
    if (!matches.length) return "I couldn’t match that name to an active goal. What is its exact title?";
    if (matches.length > 1) return "Several active goals have that title, so I can’t identify one by name.";
    const [goal] = matches;
    if (text.startsWith("what")) return goal.title + " has " + goal.priority + " priority.";
    const linked = plan.blocks.filter(block => block.status === "scheduled" && goal.linkedActivityIds.includes(block.activityId));
    return linked.length
      ? "Scheduled for " + goal.title + " (" + timezone + "):\n" + linked.map(block => block.scheduledDate + " " + block.startTime + " " + block.activityName).join("\n")
      : "This plan has no scheduled activities linked to " + goal.title + ".";
  }
  if (/^(?:what are my (?:goal )?priorities|list my (?:goal )?priorities)$/.test(text)) {
    const goals = await loadGoals();
    return goals.length ? goals.map(goal => goal.title + ": " + goal.priority).join("\n") : "You have no active goals.";
  }

  return null;
}

function answerScheduleQuestion(text: string, plan: WeeklyPlan, today: string, timezone: string) {
  const time = text.match(/ at ([01]\d|2[0-3]):([0-5]\d)$/);
  const requestedTime = time ? time[1] + ":" + time[2] : undefined;
  const subject = time ? text.slice(0, time.index) : text;
  const day = subject.match(dayPattern)?.[1];
  let date: string | undefined;
  let question = subject;
  if (day) {
    const offsets: Record<string, number> = { yesterday: -1, today: 0, tomorrow: 1 };
    if (day in offsets) date = toISODate(addDays(parseISODate(today), offsets[day]));
    else if (weekdays.includes(day)) date = toISODate(addDays(parseISODate(plan.weekStart), weekdays.indexOf(day)));
    else {
      if (toISODate(parseISODate(day)) !== day) return "Please use a valid calendar date.";
      date = day;
    }
    question = subject.slice(0, -day.length).replace(/\s+(?:(?:on|for)\s+)?$/, "");
    if (date < plan.weekStart || date > toISODate(addDays(parseISODate(plan.weekStart), 6))) {
      return "I can only see the active week beginning " + plan.weekStart + ".";
    }
  }

  const blocks = plan.blocks.filter(block => block.status === "scheduled" && (!date || block.scheduledDate === date));
  if (date && !requestedTime && /^(?:what(?:'s| is) (?:planned|scheduled|on my (?:plan|schedule|calendar))|what do i have(?: planned| scheduled)?|show (?:me )?my (?:plan|schedule))$/.test(question)) {
    const items = [
      ...blocks.map(block => ({ start: block.startTime, range: block.startTime + "–" + block.endTime, name: block.activityName })),
      ...plan.commitments.filter(item => item.scheduledDate === date).map(item => ({
        start: item.startTime, range: item.timeRangeLabel ?? item.startTime + "–" + item.endTime, name: item.title,
      })),
    ].sort((a, b) => a.start.localeCompare(b.start));
    return items.length ? date + " (" + timezone + "):\n" + items.map(item => item.range + " " + item.name).join("\n")
      : "Your plan has no scheduled activities or commitments on " + date + " (" + timezone + ").";
  }
  const activity = /^(why (?:is|was)|when is|what time is) (?:my )?(.+?)(?: (?:scheduled|planned)(?: there)?)?$/.exec(question);
  if (!activity) return help;
  const matches = blocks.filter(block => normalize(block.activityName) === activity[2] && (!requestedTime || block.startTime === requestedTime));
  if (!matches.length) return "I couldn’t find a scheduled activity matching that name and date. Which activity in your weekly plan do you mean?";
  const slots = matches.map(block => block.scheduledDate + " " + block.startTime + "–" + block.endTime);
  if (matches.length > 1) return "Which occurrence do you mean? " + slots.join(", ") + " (" + timezone + "). Include the date and start time, for example “on " + matches[0].scheduledDate + " at " + matches[0].startTime + "”.";
  const [block] = matches;
  const slot = block.activityName + ": " + slots[0] + " (" + timezone + ").";
  if (!activity[1].startsWith("why")) return slot;
  return slot + " " + (block.rationale?.trim() || "No placement reason was saved for this activity.");
}
