"use server";

import { requireUser } from "@/features/auth/services/requireUser";
import { getCurrentPlan } from "@/features/planning/services/getCurrentPlan";
import { toISODate, todayInTimezone } from "@/features/planning/services/dateUtils";
import { getUserTimezone } from "@/features/auth/services/getUserTimezone";
import { getGoalsForUser } from "@/features/goals/services/getGoalsForUser";
import { isPlanQuestion, answerPlanQuestion } from "./planQuestions";
import type { SendChatMessageResult } from "../types";

import { parseUnavailability } from "./unavailability";
import { previewUnavailability } from "./previewUnavailability";
import { loadEngineInputs } from "@/features/planning/services/loadEngineInputs";

const COULD_NOT_UNDERSTAND_REPLY =
  "I couldn't tell what you meant. Try something like \"I missed my Tuesday workout,\" \"move Friday's run to Saturday,\" or \"prioritize running.\"";

export async function sendChatMessage(userMessage: string): Promise<SendChatMessageResult> {
  const user = await requireUser();
  const plan = await getCurrentPlan(user.id);

  if (!plan) {
    return {
      reply: "You don't have an active weekly plan yet — generate one from your dashboard first.",
      proposal: null,
    };
  }

  const timezone = await getUserTimezone(user.id);
  const todayIso = toISODate(todayInTimezone(timezone));
  const parsed = parseUnavailability(userMessage, todayIso, timezone ?? "UTC");
  if (parsed) {
    if ("reply" in parsed) return { reply: parsed.reply, proposal: null };
    const loaded = await loadEngineInputs(user.id);
    if (!loaded.ok) return { reply: loaded.message, proposal: null };
    const preview = previewUnavailability(parsed.interval, plan, loaded.input);
    if (!preview.applied) return { reply: preview.error, proposal: null };
    return { reply: "Review the interval and changes before accepting.", proposal: {
      operations: [], previewBlocks: preview.applied.resultingBlocks, changeDescriptions: preview.changeDescriptions,
      unavailability: { message: userMessage, signature: preview.signature },
    } };
  }
  if (isPlanQuestion(userMessage)) {
    const reply = await answerPlanQuestion(userMessage, plan, () => getGoalsForUser(user.id, {
      status: "active", requireComplete: true,
    }), todayIso, timezone ?? "UTC");
    return { reply, proposal: null };
  }

  const scheduledBlocks = plan.blocks.filter((block) => block.status === "scheduled");
  const pastCandidates = scheduledBlocks
    .filter((block) => block.scheduledDate <= todayIso)
    .map((block) => ({
      id: block.id,
      activityName: block.activityName,
      dayLabel: block.scheduledDate,
      scheduledDate: block.scheduledDate,
    }));
  const futureCandidates = scheduledBlocks
    .filter((block) => block.scheduledDate > todayIso)
    .map((block) => ({
      id: block.id,
      activityName: block.activityName,
      dayLabel: block.scheduledDate,
      scheduledDate: block.scheduledDate,
    }));

  const goals = await getGoalsForUser(user.id, { status: "active" });
  const goalCandidates = goals.map((goal) => ({ id: goal.id, title: goal.title, priority: goal.priority }));

  // Manually-added commitments (one-time entries from Add Activity) are real
  // candidates the chat can move, same as an activity. Everything else
  // (Google-synced, etc.) renders on the same calendar but is never
  // reschedulable through this feature — passed to the classifiers as a
  // "don't match" list instead, so a message naming one of these can't get
  // fuzzy-matched onto an unrelated real activity/commitment purely by name
  // similarity, silently rescheduling the wrong thing.
  const uniqueCommitments = [...new Map(plan.commitments.map((commitment) => [commitment.id, commitment])).values()];
  const manualCommitmentCandidates = uniqueCommitments
    .filter((commitment) => commitment.source === "Manual")
    .map((commitment) => ({ id: commitment.id, title: commitment.title, scheduledDate: commitment.scheduledDate }));
  const fixedCommitmentTitles = [
    ...new Set(plan.commitments.filter((commitment) => commitment.source !== "Manual").map((commitment) => commitment.title)),
  ];

  if (
    pastCandidates.length === 0 &&
    futureCandidates.length === 0 &&
    goalCandidates.length === 0 &&
    manualCommitmentCandidates.length === 0
  ) {
    return {
      reply: "You don't have any activities scheduled or goals set up this week yet.",
      proposal: null,
    };
  }

  const { classifyIntent } = await import("./classifyIntent");
  const trigger = await classifyIntent(
    userMessage,
    todayIso,
    pastCandidates,
    futureCandidates,
    goalCandidates,
    fixedCommitmentTitles,
    manualCommitmentCandidates,
  );

  if (trigger.type === "UNKNOWN") {
    return { reply: COULD_NOT_UNDERSTAND_REPLY, proposal: null };
  }

  const { proposeReplan } = await import("@/features/planning/services/proposeReplan");
  const proposal = await proposeReplan(trigger, userMessage);
  if (!proposal.ok) {
    return { reply: proposal.message, proposal: null };
  }

  return {
    reply: proposal.summary,
    proposal: {
      operations: proposal.operations,
      previewBlocks: proposal.previewBlocks,
      changeDescriptions: proposal.changeDescriptions,
    },
  };
}
