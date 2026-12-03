import { expect, test, type Page } from "@playwright/test";
import type {
  Project,
  ProjectSchedule,
  RunDetail,
  RunRegion,
  ScheduleInput,
} from "../../src/features/visibility/types";

const us: RunRegion = {
  countryCode: "US",
  language: "en-US",
  currency: "USD",
  timeZone: "America/New_York",
};
const project: Project = {
  id: "regional-project",
  brandName: "Northstar",
  brandUrl: "https://northstar.example/",
  description: "Track regional prices.",
  prompts: ["What does Northstar cost?"],
  createdAt: "2026-12-03T10:00:00Z",
  archivedAt: null,
  runCount: 1,
  region: null,
  scheduleTimeZone: "Europe/Amsterdam",
};
const schedule: ProjectSchedule = {
  id: "regional-schedule",
  projectId: project.id,
  enabled: false,
  frequency: "daily",
  time: "09:00",
  timeZone: "Europe/Amsterdam",
  weekday: null,
  monthDay: null,
  providers: ["chatgpt"],
  nextRunAt: null,
  lastRunAt: null,
  lastRunId: null,
  lastSkippedAt: null,
  lastSkipReason: null,
};
const run: RunDetail = {
  id: "regional-run",
  projectId: project.id,
  brandName: project.brandName,
  brandUrl: project.brandUrl,
  createdAt: "2026-12-03T10:00:00Z",
  status: "completed",
  prompts: project.prompts,
  providers: ["chatgpt"],
  providerDurationsMs: {},
  responses: [],
  snapshots: [],
  analysis: null,
  error: null,
  region: us,
};

async function mockRegion(page: Page, initial = project, historical = run) {
  let savedProject = { ...initial };
  let savedSchedule = {
    ...schedule,
    timeZone: initial.scheduleTimeZone ?? "UTC",
  };
  const projectUpdates: unknown[] = [];
  const projectCreates: unknown[] = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === "/api/providers")
      return route.fulfill({
        json: {
          providers: [
            {
              id: "chatgpt",
              configured: true,
              model: "mock-model",
              route: "Mock provider",
              search: true,
              batch: false,
              note: "No external calls",
            },
          ],
        },
      });
    if (url.pathname === "/api/projects") {
      if (method === "POST") {
        const input = route.request().postDataJSON() as Partial<Project>;
        projectCreates.push(input);
        return route.fulfill({
          status: 201,
          json: { ...savedProject, ...input, id: "created-project" },
        });
      }
      return route.fulfill({ json: { projects: [savedProject] } });
    }
    if (url.pathname.endsWith("/schedule")) {
      if (method === "PUT") {
        const input = route.request().postDataJSON() as ScheduleInput;
        savedSchedule = { ...savedSchedule, ...input };
        savedProject = { ...savedProject, scheduleTimeZone: input.timeZone };
      }
      return route.fulfill({ json: { schedule: savedSchedule } });
    }
    if (url.pathname === `/api/projects/${project.id}` && method === "PATCH") {
      const input = route.request().postDataJSON() as Partial<Project>;
      projectUpdates.push(input);
      savedProject = { ...savedProject, ...input };
      return route.fulfill({ json: savedProject });
    }
    if (url.pathname === "/api/runs")
      return route.fulfill({ json: { runs: [historical] } });
    if (url.pathname === `/api/runs/${run.id}`)
      return route.fulfill({ json: historical });
    return route.fulfill({
      status: 404,
      json: { error: "Unexpected request" },
    });
  });
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Edit project", exact: true }),
  ).toBeVisible();
  return { projectUpdates, projectCreates };
}

test("project region defaults can be overridden without changing a saved run and fit desktop and mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const { projectUpdates } = await mockRegion(page);
  const projects = page.getByRole("region", { name: "Projects", exact: true });
  const details = page.getByRole("complementary", {
    name: "Run details",
    exact: true,
  });
  await expect(projects).toContainText("nl-NL");
  await expect(projects).toContainText("Defaults from the schedule timezone");
  await expect(details).toContainText("en-US");
  await projects
    .getByRole("button", { name: "Edit project", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Edit project",
    exact: true,
  });
  const custom = dialog.getByRole("checkbox", {
    name: "Set explicit project region",
  });
  await expect(custom).not.toBeChecked();
  await expect(
    dialog.getByLabel("Response language", { exact: true }),
  ).toHaveValue("nl-NL");
  await expect(
    dialog.getByLabel("Response language", { exact: true }),
  ).toBeDisabled();
  await custom.check();
  await dialog
    .getByRole("combobox", { name: "Regional timezone", exact: true })
    .fill("America/New_York");
  await dialog
    .getByRole("combobox", { name: "Regional timezone", exact: true })
    .press("Enter");
  await expect(
    dialog.getByLabel("Response language", { exact: true }),
  ).toHaveValue("nl-NL");
  await dialog.getByRole("button", { name: "Use timezone defaults" }).click();
  await expect(
    dialog.getByLabel("Response language", { exact: true }),
  ).toHaveValue("en-US");
  await dialog.getByLabel("Response language", { exact: true }).fill("en-GB");
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-project-region-desktop.png",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await dialog
      .locator(".ant-modal-body")
      .evaluate((element) => element.scrollWidth <= element.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: "/private/tmp/ns-pw-project-region-mobile.png",
  });
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(projectUpdates).toEqual([
    {
      description: project.description,
      prompts: project.prompts,
      competitorBrands: [],
      region: { ...us, language: "en-GB" },
    },
  ]);
  await expect(projects).toContainText("en-GB");
  await expect(details).toContainText("en-US");
  await expect(details).not.toContainText("en-GB");
  await page.getByRole("button", { name: "New run", exact: true }).click();
  const runDialog = page.getByRole("dialog", {
    name: "New visibility run",
    exact: true,
  });
  await expect(runDialog).toContainText("en-GB");
  await expect(runDialog).toContainText("Uses the project region");
  expect(errors).toEqual([]);
});

test("unknown schedule timezone and historical records do not invent a market; new projects remain automatic by default", async ({
  page,
}) => {
  const { projectCreates } = await mockRegion(
    page,
    { ...project, scheduleTimeZone: "UTC" },
    { ...run, region: null },
  );
  const projects = page.getByRole("region", { name: "Projects", exact: true });
  await expect(projects).toContainText("Regional context: Not specified");
  await expect(
    page.getByRole("complementary", { name: "Run details", exact: true }),
  ).toContainText("Regional context: Not recorded");
  await projects
    .getByRole("button", { name: "Edit project", exact: true })
    .click();
  let dialog = page.getByRole("dialog", { name: "Edit project", exact: true });
  await dialog
    .getByRole("checkbox", { name: "Set explicit project region" })
    .check();
  await expect(
    dialog.getByRole("button", { name: "Use timezone defaults" }),
  ).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(
    dialog.getByText("Choose a target market.", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("Enter a response language.", { exact: true }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await projects
    .getByRole("button", { name: "New project", exact: true })
    .click();
  dialog = page.getByRole("dialog", { name: "New project", exact: true });
  await expect(
    dialog.getByRole("checkbox", { name: "Set explicit project region" }),
  ).not.toBeChecked();
  await dialog.getByLabel("Brand name", { exact: true }).fill("New brand");
  await dialog
    .getByLabel("Brand website", { exact: true })
    .fill("https://new.example/");
  await dialog
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  expect(projectCreates).toEqual([
    {
      brandName: "New brand",
      brandUrl: "https://new.example/",
      competitorBrands: [],
      description: "",
      prompts: [],
      region: null,
    },
  ]);
});

test("changing the schedule timezone refreshes automatic context without replacing an explicit project region", async ({
  page,
}) => {
  await mockRegion(page);
  const projects = page.getByRole("region", { name: "Projects", exact: true });
  const card = page.getByRole("region", {
    name: "Project schedule",
    exact: true,
  });
  await card
    .getByRole("button", { name: "Edit schedule", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Run schedule",
    exact: true,
  });
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .fill("America/New_York");
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .press("Enter");
  await dialog
    .getByRole("button", { name: "Save schedule", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(projects).toContainText("en-US");
  await projects
    .getByRole("button", { name: "Edit project", exact: true })
    .click();
  const projectDialog = page.getByRole("dialog", {
    name: "Edit project",
    exact: true,
  });
  await projectDialog
    .getByRole("checkbox", { name: "Set explicit project region" })
    .check();
  await projectDialog
    .getByLabel("Response language", { exact: true })
    .fill("en-GB");
  await projectDialog
    .getByRole("button", { name: "Save project", exact: true })
    .click();
  await expect(projectDialog).not.toBeVisible();
  await card
    .getByRole("button", { name: "Edit schedule", exact: true })
    .click();
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .fill("Europe/Amsterdam");
  await dialog
    .getByRole("combobox", { name: "Time zone", exact: true })
    .press("Enter");
  await dialog
    .getByRole("button", { name: "Save schedule", exact: true })
    .click();
  await expect(dialog).not.toBeVisible();
  await expect(projects).toContainText("en-GB");
  await expect(projects).toContainText("Uses the project region");
  await expect(projects).not.toContainText(
    "Defaults from the schedule timezone",
  );
});
