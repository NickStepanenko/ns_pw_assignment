import { expect, test, type Page } from "@playwright/test";
import type {
  Project,
  ProjectSchedule,
  ProviderCapability,
  RunDetail,
  ScheduleInput,
} from "../../src/features/visibility/types";

const project: Project = {
  id: "schedule-project",
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  description: "Track answers about Northstar.",
  prompts: ["Describe Northstar features.", "What does Northstar cost?"],
  createdAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  runCount: 0,
};
const capabilities: ProviderCapability[] = ["chatgpt", "gemini"].map((id) => ({
  id: id as ProviderCapability["id"],
  configured: true,
  model: `${id}-test`,
  route: "Test adapter",
  search: true,
  batch: false,
  note: "Mock provider",
}));
const baseSchedule: ProjectSchedule = {
  id: "saved-schedule",
  projectId: project.id,
  enabled: true,
  frequency: "weekly",
  time: "09:30",
  timeZone: "Europe/Amsterdam",
  weekday: 1,
  monthDay: null,
  providers: ["chatgpt"],
  nextRunAt: "2099-12-07T08:30:00Z",
  lastRunAt: null,
  lastRunId: null,
  lastSkippedAt: null,
  lastSkipReason: null,
};

async function mockSchedule(
  page: Page,
  initial: ProjectSchedule | null = null,
  selectedProject = project,
  due = false,
) {
  let schedule = initial;
  let queued = false;
  let allowQueue = false;
  const saved: ScheduleInput[] = [];
  const requests: string[] = [];
  const scheduledRun: RunDetail = {
    id: "scheduled-run",
    projectId: project.id,
    brandName: project.brandName,
    brandUrl: project.brandUrl,
    status: "queued",
    createdAt: new Date().toISOString(),
    providers: ["chatgpt"],
    prompts: project.prompts,
    providerDurationsMs: {},
    responses: [],
    snapshots: [],
    analysis: null,
    error: null,
  };
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    requests.push(url.pathname);
    if (url.pathname === "/api/providers")
      return route.fulfill({ json: { providers: capabilities } });
    if (url.pathname === "/api/projects")
      return route.fulfill({ json: { projects: [selectedProject] } });
    if (url.pathname.endsWith("/schedule")) {
      if (route.request().method() === "PUT") {
        const input = route.request().postDataJSON() as ScheduleInput;
        saved.push(input);
        schedule = {
          ...baseSchedule,
          ...input,
          nextRunAt: input.enabled ? baseSchedule.nextRunAt : null,
        };
      } else if (due && allowQueue && schedule) {
        queued = true;
        schedule = {
          ...schedule,
          lastRunId: scheduledRun.id,
          lastRunAt: new Date().toISOString(),
          nextRunAt: baseSchedule.nextRunAt,
        };
      }
      return route.fulfill({ json: { schedule } });
    }
    if (url.pathname === "/api/runs")
      return route.fulfill({ json: { runs: queued ? [scheduledRun] : [] } });
    if (url.pathname === `/api/runs/${scheduledRun.id}`)
      return route.fulfill({ json: scheduledRun });
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected test request" },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("region", { name: "Project schedule" }),
  ).toBeVisible();
  return {
    saved,
    requests,
    queueOnNextCheck: () => {
      allowQueue = true;
    },
  };
}

test("schedule saves frequency, local time, timezone and providers, then pauses and resumes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const { saved } = await mockSchedule(page);
  const card = page.getByRole("region", { name: "Project schedule" });
  await card.getByRole("button", { name: "Set schedule", exact: true }).click();
  const dialog = page.getByRole("dialog", {
    name: "Run schedule",
    exact: true,
  });
  await expect(
    dialog.getByRole("switch", { name: "Schedule enabled" }),
  ).not.toBeChecked();
  await dialog.getByRole("switch", { name: "Schedule enabled" }).check();
  await dialog.getByRole("combobox", { name: "Repeat", exact: true }).click();
  await page.getByText("Every week", { exact: true }).click();
  await dialog
    .getByRole("combobox", { name: "Day of week", exact: true })
    .click();
  await page.getByText("Friday", { exact: true }).click();
  await dialog.getByLabel("Run time", { exact: true }).fill("18:45");
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .fill("America/New_York");
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .press("Enter");
  await dialog.getByRole("checkbox", { name: "ChatGPT", exact: true }).check();
  await dialog.getByRole("checkbox", { name: "Gemini", exact: true }).check();
  await expect(
    dialog.getByText(/makes 4 provider requests per run/),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Save schedule", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(saved).toEqual([
    {
      enabled: true,
      frequency: "weekly",
      time: "18:45",
      timeZone: "America/New_York",
      weekday: 5,
      monthDay: null,
      providers: ["chatgpt", "gemini"],
    },
  ]);
  await expect(
    card.getByText("Every Friday at 18:45", { exact: true }),
  ).toBeVisible();
  await expect(
    card.getByText("America/New_York", { exact: true }),
  ).toBeVisible();
  await card
    .getByRole("button", { name: "Pause schedule", exact: true })
    .click();
  await expect(card.getByText("Paused", { exact: true })).toBeVisible();
  expect(saved.at(-1)?.enabled).toBe(false);
  await card
    .getByRole("button", { name: "Resume schedule", exact: true })
    .click();
  await expect(card.getByText("Enabled", { exact: true })).toBeVisible();
  expect(saved.at(-1)?.enabled).toBe(true);
  await card
    .getByRole("button", { name: "Edit schedule", exact: true })
    .click();
  await dialog.getByRole("combobox", { name: "Repeat", exact: true }).click();
  await page.getByText("Every month", { exact: true }).click();
  await dialog
    .getByRole("combobox", { name: "Day of month", exact: true })
    .fill("31");
  await dialog
    .getByRole("combobox", { name: "Day of month", exact: true })
    .press("Enter");
  await expect(
    dialog.getByText("If the month is shorter, the run uses its last day.", {
      exact: true,
    }),
  ).toBeVisible();
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-schedule-desktop.png",
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await dialog
      .locator(".ant-modal-body")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-schedule-mobile.png",
    animations: "disabled",
  });
  await dialog
    .getByRole("button", { name: "Save schedule", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(saved.at(-1)).toMatchObject({
    frequency: "monthly",
    monthDay: 31,
    weekday: null,
  });
});

test("schedule cannot be enabled without saved project prompts and archived projects cannot resume", async ({
  page,
}) => {
  await mockSchedule(page, null, { ...project, prompts: [] });
  const card = page.getByRole("region", { name: "Project schedule" });
  await card.getByRole("button", { name: "Set schedule", exact: true }).click();
  await expect(
    page.getByRole("dialog").getByRole("switch", { name: "Schedule enabled" }),
  ).toBeDisabled();
  await expect(
    page.getByText("Save project prompts before enabling a schedule.", {
      exact: true,
    }),
  ).toBeVisible();
  await page.unrouteAll();
  await mockSchedule(
    page,
    { ...baseSchedule, enabled: false, nextRunAt: null },
    { ...project, archivedAt: "2026-12-03T12:00:00Z" },
  );
  await expect(
    card.getByRole("button", { name: "Edit schedule", exact: true }),
  ).toBeDisabled();
  await expect(
    card.getByRole("button", { name: "Resume schedule", exact: true }),
  ).toBeDisabled();
});

test("a due schedule discovers its queued run without polling provider configuration", async ({
  page,
}) => {
  const { requests, queueOnNextCheck } = await mockSchedule(
    page,
    { ...baseSchedule, nextRunAt: new Date(Date.now() + 1000).toISOString() },
    project,
    true,
  );
  await expect(
    page
      .getByRole("region", { name: "Project schedule" })
      .getByText(/Next run:/),
  ).toBeVisible();
  const providerRequests = requests.filter(
    (path) => path === "/api/providers",
  ).length;
  queueOnNextCheck();
  await expect(
    page.getByRole("heading", { name: project.brandName, exact: true }),
  ).toBeVisible({ timeout: 12_000 });
  await expect(
    page.getByText("Waiting for the first provider response.", { exact: true }),
  ).toHaveCount(0);
  expect(requests.filter((path) => path === "/api/providers")).toHaveLength(
    providerRequests,
  );
  expect(
    requests.filter((path) => path.endsWith("/schedule")).length,
  ).toBeGreaterThanOrEqual(2);
  expect(
    requests.filter((path) => path === "/api/runs").length,
  ).toBeGreaterThanOrEqual(2);
});
