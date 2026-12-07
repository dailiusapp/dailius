import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineInput, WeeklyPlan } from "@/features/planning/types";
import { generateWeeklySchedule } from "@/features/planning/services/engine";
import { commitmentInput } from "@/features/planning/services/commitmentSegments";
import { sendChatMessage } from "./sendChatMessage";
import { confirmChatReplan } from "./confirmChatReplan";

const stubs = vi.hoisted(() => ({
  plan: vi.fn(),
  inputs: vi.fn(),
  rpc: vi.fn(),
  classifier: vi.fn(),
}));
vi.mock("@/features/auth/services/requireUser", () => ({
  requireUser: async () => ({ id: "sample" }),
}));
vi.mock("@/features/auth/services/getUserTimezone", () => ({
  getUserTimezone: async () => "America/Vancouver",
}));
vi.mock("@/features/planning/services/getCurrentPlan", () => ({
  getCurrentPlan: stubs.plan,
}));
vi.mock("@/features/planning/services/loadEngineInputs", () => ({
  loadEngineInputs: stubs.inputs,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ rpc: stubs.rpc }),
}));
vi.mock("@/features/planning/services/proposeReplan", () => ({
  proposeReplan: vi.fn(),
}));
vi.mock("./classifyIntent", () => ({ classifyIntent: stubs.classifier }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const message = "I have to work late Wednesday from 5 pm to 9 pm";
function fixtures() {
  const input: EngineInput = {
    today: new Date(2026, 10, 2),
    timezone: "America/Vancouver",
    goals: [],
    constraints: [],
    commitments: [],
    preferences: [],
    availability: {
      weekdayEvening: null,
      weekdayMorning: null,
      weekdayAfternoon: null,
      weekendEvening: null,
      weekendMorning: null,
      weekendAfternoon: null,
      maxDailyPlanningMinutes: null,
    },
    activities: [
      {
        id: "run",
        name: "Run",
        preferredDays: ["Wed"],
        flexible: true,
        preferredFrequency: null,
        preferredTimeOfDay: null,
        defaultDurationMinutes: 30,
        minimumDurationMinutes: null,
        maximumDurationMinutes: null,
        fixedStartTime: null,
        oneTimeDate: null,
        goalIds: [],
      },
    ],
  };
  const plan: WeeklyPlan = {
    id: "plan",
    weekStart: "2026-11-02",
    status: "active",
    commitments: [],
    unplacedFixedTimeWarnings: [],
    blocks: [
      {
        id: "one",
        activityId: "run",
        activityName: "Run",
        scheduledDate: "2026-11-04",
        startTime: "18:00",
        endTime: "18:30",
        rationale: "Exercise",
        status: "scheduled",
      },
    ],
  };
  stubs.plan.mockResolvedValue(plan);
  stubs.inputs.mockResolvedValue({ ok: true, input });
  return { input, plan };
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-03T01:00:00Z")); // still Monday in Vancouver
  fixtures();
  stubs.rpc.mockResolvedValue({ error: null });
});
afterEach(() => vi.useRealTimers());
it.each([
  "work late Wednesday",
  "vacation next week",
  "vacation 2026-11-06 through 2026-11-10",
  "work late tomorrow from 5 to 9",
  "I am not on vacation Wednesday",
])("clarifies or declines without writes: %s", async (text) => {
  expect((await sendChatMessage(text)).proposal).toBeNull();
  expect(stubs.classifier).not.toHaveBeenCalled();
  expect(stubs.rpc).not.toHaveBeenCalled();
});
it("previews the approved skip and saves only on acceptance", async () => {
  const { proposal } = await sendChatMessage(message);
  expect(proposal?.changeDescriptions).toEqual([
    "Work late · 2026-11-04 17:00–21:00 (America/Vancouver)",
    "Skip Run on 2026-11-04 at 18:00 this week — no valid slot remains.",
  ]);
  expect(stubs.rpc).not.toHaveBeenCalled();
  expect((await confirmChatReplan([], {}, proposal!.unavailability)).ok).toBe(
    true,
  );
  expect(stubs.rpc).toHaveBeenCalledExactlyOnceWith(
    "confirm_unavailability",
    expect.objectContaining({
      p_timezone: "America/Vancouver",
      p_removed: ["one"],
      p_new: [],
    }),
  );
});
it("moves flexible work when possible and regeneration observes the accepted interval", async () => {
  const { input } = fixtures();
  input.availability.weekdayEvening = { start: "17:00", end: "20:00" };
  const { proposal } = await sendChatMessage(
    "vacation Wednesday through Thursday",
  );
  expect(proposal?.changeDescriptions[1]).toMatch(/^Move Run/);
  await confirmChatReplan([], {}, proposal!.unavailability);
  const args = stubs.rpc.mock.calls[0][1];
  input.commitments.push(
    commitmentInput(
      {
        id: "vacation",
        title: "Vacation",
        source: "Unavailability",
        start_time: args.p_start,
        end_time: args.p_end,
      },
      input.timezone!,
    ),
  );
  const result = generateWeeklySchedule(input, []);
  expect(result.blocks.length).toBeGreaterThan(0);
  expect(
    result.blocks.every(
      (b) => !["2026-11-04", "2026-11-05"].includes(b.scheduledDate),
    ),
  ).toBe(true);
});
it("surfaces protected conflicts and rejects a stale preview", async () => {
  const { plan, input } = fixtures();
  const { proposal } = await sendChatMessage(message);
  plan.blocks[0].locked = true;
  plan.blocks.push({
    ...plan.blocks[0],
    id: "two",
    status: "completed",
    activityName: "Walk",
  });
  input.commitments.push({
    id: "import",
    title: "Dentist",
    source: "Google Calendar",
    scheduledDate: "2026-11-04",
    startTime: "18:15",
    endTime: "19:00",
    timezone: "America/Vancouver",
  });
  expect((await confirmChatReplan([], {}, proposal!.unavailability)).ok).toBe(
    false,
  );
  expect(stubs.rpc).not.toHaveBeenCalled();
  const fresh = await sendChatMessage(message);
  expect(
    fresh.proposal?.changeDescriptions.filter((line) =>
      line.startsWith("Conflict"),
    ),
  ).toHaveLength(3);
});

it.skipIf(!process.env.DAILIUS_CHAT_BROWSER)(
  "renders the real chat, rejects without writes, then accepts the previewed skip",
  async () => {
    vi.useRealTimers();
    const { plan, input } = fixtures();
    const now = new Date();
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "America/Vancouver",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
    const { parseISODate, toISODate, getWeekStart } =
      await import("@/features/planning/services/dateUtils");
    input.today = parseISODate(day);
    plan.weekStart = toISODate(getWeekStart(input.today));
    plan.blocks[0].scheduledDate = day;
    const { checkChat } =
      await import("../../../tests/unavailability-browser/check.mjs");
    await checkChat(
      day,
      sendChatMessage,
      confirmChatReplan,
      () => stubs.rpc.mock.calls.length,
    );
  },
  45000,
);
