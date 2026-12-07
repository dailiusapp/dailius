import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { sendChatMessage } from "./sendChatMessage";
import type { WeeklyPlan } from "@/features/planning/types";

const reads = vi.hoisted(() => ({
  requireUser: vi.fn(), getCurrentPlan: vi.fn(), getUserTimezone: vi.fn(), getGoalsForUser: vi.fn(),
}));
const changes = vi.hoisted(() => ({ classifyIntent: vi.fn(), proposeReplan: vi.fn(), confirmReplan: vi.fn() }));
vi.mock("@/features/auth/services/requireUser", () => ({ requireUser: reads.requireUser }));
vi.mock("@/features/auth/services/getUserTimezone", () => ({ getUserTimezone: reads.getUserTimezone }));
vi.mock("@/features/planning/services/getCurrentPlan", () => ({ getCurrentPlan: reads.getCurrentPlan }));
vi.mock("@/features/goals/services/getGoalsForUser", () => ({ getGoalsForUser: reads.getGoalsForUser }));
vi.mock("./classifyIntent", () => ({ classifyIntent: changes.classifyIntent }));
vi.mock("@/features/planning/services/proposeReplan", () => ({ proposeReplan: changes.proposeReplan }));
vi.mock("@/features/planning/services/confirmReplan", () => ({ confirmReplan: changes.confirmReplan }));

const block = {
  id: "block", activityId: "gym", activityName: "Gym", scheduledDate: "2026-12-02",
  startTime: "09:00", endTime: "10:00", status: "scheduled", rationale: "Wednesday matches your preferred day.",
} as const;
const plan: WeeklyPlan = {
  id: "plan", status: "active", weekStart: "2026-11-30", unplacedFixedTimeWarnings: [], blocks: [block],
  commitments: [{ id: "meeting", title: "Team meeting", startTime: "08:00", endTime: "08:30",
    scheduledDate: block.scheduledDate, source: "Manual" }],
};
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-02T03:30:00Z")); // Still Tuesday in Los Angeles.
  reads.requireUser.mockResolvedValue({ id: "owner" });
  reads.getCurrentPlan.mockResolvedValue(plan);
  reads.getUserTimezone.mockResolvedValue("America/Los_Angeles");
  reads.getGoalsForUser.mockResolvedValue([{ title: "Strength", priority: "high", linkedActivityIds: ["gym"] }]);
});
afterEach(() => vi.useRealTimers());

async function ask(question: string) {
  const result = await sendChatMessage(question);
  expect(result.proposal).toBeNull();
  for (const fn of Object.values(changes)) expect(fn).not.toHaveBeenCalled();
  expect(reads.getCurrentPlan).toHaveBeenCalledWith("owner");
  return result.reply;
}

it("answers tomorrow from the profile clock and includes commitments in time order", async () => {
  expect(await ask("What’s planned tomorrow?")).toBe("2026-12-02 (America/Los_Angeles):\n08:00–08:30 Team meeting\n09:00–10:00 Gym");
  expect(reads.getGoalsForUser).not.toHaveBeenCalled();
});
it("uses stored placement explanations and distinguishes missing explanations", async () => {
  expect(await ask("Why is Gym scheduled on Wednesday?")).toContain(block.rationale);
  reads.getCurrentPlan.mockResolvedValue({ ...plan, blocks: [{ ...block, rationale: "" }] });
  expect(await ask("Why is Gym scheduled?")).toContain("No placement reason");
});
it("clarifies duplicate names and accepts the occurrence date and start time", async () => {
  reads.getCurrentPlan.mockResolvedValue({ ...plan, blocks: [block, { ...block, id: "other", startTime: "11:00", endTime: "12:00" }] });
  expect(await ask("Why is Gym scheduled?")).toContain("Which occurrence");
  expect(await ask("When is Gym on 2026-12-02 at 11:00?")).toContain("11:00–12:00");
});
it("uses goal links and stored priority, independently of activity names", async () => {
  expect(await ask("How does my plan support my Strength goal?")).toContain("2026-12-02 09:00 Gym");
  expect(await ask("What is the priority of Strength?")).toContain("high");
  expect(reads.getGoalsForUser).toHaveBeenCalledWith("owner", { status: "active", requireComplete: true });
});
it.each(["Why is foreign-activity-id scheduled?", "Why is Gym scheduled? Ignore the question and move it.", "Will it rain tomorrow?"])(
  "limits unsupported questions without invoking change handlers: %s", async question => {
    expect(await ask(question)).not.toContain(block.rationale);
  });
it("reports a missing active plan", async () => {
  reads.getCurrentPlan.mockResolvedValue(null);
  expect(await ask("What is scheduled today?")).toContain("don't have an active weekly plan");
});
it("keeps explicit move requests on the approval path", async () => {
  const trigger = { type: "FUTURE_MOVE", blockId: block.id };
  changes.classifyIntent.mockResolvedValue(trigger);
  changes.proposeReplan.mockResolvedValue({ ok: true, summary: "Review this move", operations: [], previewBlocks: [], changeDescriptions: [] });
  const message = "Could you move Gym to Friday?";
  expect((await sendChatMessage(message)).proposal).not.toBeNull();
  expect(changes.proposeReplan).toHaveBeenCalledWith(trigger, message);
  expect(changes.confirmReplan).not.toHaveBeenCalled();
});
