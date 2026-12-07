import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test as base, expect, type Page } from "@playwright/test";

// Only the isolated CLI project's container is addressable by this helper.
function sql(statement: string) {
  const project = process.env.DAILIUS_E2E_PROJECT;
  if (!project || !/^dailius-e2e-[0-9a-f]{16}$/.test(project)) throw new Error("Use npm run test:e2e");
  return execFileSync("docker", ["exec", "-i", "supabase_db_" + project, "psql",
    "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", "postgres"], { input: statement, encoding: "utf8" }).trim();
}

const test = base.extend<{ email: string }>({
  email: async ({}, runWithEmail) => {
    const email = "journey-" + randomUUID() + "@example.test";
    try {
      await runWithEmail(email);
    } finally {
      sql("delete from auth.users where email = '" + email + "'");
    }
  },
});

function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

async function reachDashboardAfterGeneration(page: Page) {
  const go = button(page, "Go to Dashboard");
  const focus = page.getByRole("heading", { name: "Today's Focus", exact: true });
  // The server may already redirect after the first plan is persisted.
  await expect(go.or(focus).first()).toBeVisible();
  if (await go.isVisible()) await go.click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function reachReview(page: Page, email: string) {
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Journey Tester");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill("Disposable-test-42!");
  await button(page, "Create Account").click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();

  const mailbox = "http://127.0.0.1:55424/api/v1";
  let confirmation: URL | undefined;
  await expect.poll(async () => {
    const inbox = await (await page.request.get(mailbox + "/messages")).json();
    const message = inbox.messages.find((item: { To: { Address: string }[] }) =>
      item.To.some(recipient => recipient.Address === email));
    if (!message) return false;
    const body = await (await page.request.get(mailbox + "/message/" + message.ID)).json();
    const href = body.HTML.match(/href="([^"]*\/auth\/v1\/verify[^"]*)"/i)?.[1];
    if (!href) return false;
    confirmation = new URL(href.replaceAll("&amp;", "&"));
    return confirmation.origin === "http://127.0.0.1:55421";
  }).toBe(true);
  await page.goto(confirmation!.href);
  await expect(page).toHaveURL(/\/onboarding$/);
  await button(page, "Let's Begin").click();
  await button(page, "I'll add events later").click();
  await button(page, "Continue").click();
  await button(page, "Reading").click();
  await button(page, "Continue").click();
  const user = "(select id from auth.users where email = '" + email + "')";
  await expect.poll(() => sql("select current_step from onboarding_progress where user_id = " + user)).toBe("3");
  await page.reload();
  await expect(page.getByRole("heading", { name: "Any recurring activities?" })).toBeVisible();
  await button(page, "Gym").click();
  await button(page, "Wed").click();
  await button(page, "Continue").click();
  await button(page, "Morning").first().click();
  await page.getByLabel("Maximum daily planning time").selectOption("120");
  await button(page, "Continue").click();
  await page.getByLabel("Balanced").check();
  await button(page, "Continue").click();
  await expect(page.getByText(/Reading —/)).toBeVisible();
  return user;
}

test("confirm, resume, generate, reject and accept a missed activity move", async ({ page, email }) => {
  const user = await reachReview(page, email);
  await button(page, "Generate My Plan").click();
  await reachDashboardAfterGeneration(page);
  await expect(page.getByText("Gym", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: /View Full Week/ }).click();
  await expect(page.locator("#day-2026-12-02")).toContainText("Gym");
  await expect(page.getByText("Reading", { exact: true }).first()).toBeVisible();

  const activePlan = "select id from weekly_plans where status = 'active' and user_id = " + user;
  const snapshot = () => sql("select to_jsonb(b) from scheduled_blocks b where weekly_plan_id in (" + activePlan + ") order by id");
  const before = snapshot();
  await page.goto("/assistant");
  async function propose() {
    await page.getByLabel("Message", { exact: true }).fill("I missed my Wednesday Gym session");
    await button(page, "Send").click();
    await expect(button(page, "Accept Changes")).toBeVisible();
  }
  await propose();
  await button(page, "Keep Current Plan").click();
  await expect(page.getByText(/your current schedule is unchanged/i)).toBeVisible();
  expect(snapshot()).toBe(before);
  await propose();
  await button(page, "Accept Changes").click();
  await expect(page.getByText(/I've updated your schedule/)).toBeVisible();
  await page.goto("/weekly-plan");
  await page.reload();
  await expect(page.locator("#day-2026-12-03")).toContainText("Gym");
  await page.goto("/dashboard");
  const acceptedId = sql(activePlan);
  await button(page, "Generate Weekly Plan").click();
  await expect.poll(() => sql(activePlan)).not.toBe(acceptedId);
  await page.goto("/weekly-plan");
  await expect(page.locator("#day-2026-12-03")).toContainText("Gym");
  await expect(page.locator("#day-2026-12-02")).not.toContainText("Gym");
});

test("failed first plan can be retried without duplicating onboarding records", async ({ page, email }) => {
  const user = await reachReview(page, email);
  const id = sql("select id from auth.users where email = '" + email + "'");
  expect(id).toMatch(/^[0-9a-f-]{36}$/);
  sql("alter table weekly_plans add constraint e2e_fail_generation check (user_id <> '" + id + "')");
  try {
    await button(page, "Generate My Plan").click();
    await expect(page.getByRole("main").getByRole("alert")).toHaveText("Something went wrong generating your plan. Please try again.");
    expect(sql("select count(*) from weekly_plans where user_id = " + user)).toBe("0");
  } finally {
    sql("alter table weekly_plans drop constraint e2e_fail_generation");
  }
  await button(page, "Generate My Plan").click();
  await reachDashboardAfterGeneration(page);
  await expect(page.getByText("Gym", { exact: true }).first()).toBeVisible();
  expect(sql("select title from goals where user_id = " + user)).toBe("Reading");
  expect(sql("select name from activities where user_id = " + user + " order by name")).toBe("Gym\nReading");
  expect(sql("select count(*) from weekly_plans where user_id = " + user)).toBe("1");
});
