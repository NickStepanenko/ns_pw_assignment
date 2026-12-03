import "dotenv/config";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import { getPrisma } from "../../src/lib/prisma";
import {
  createProject,
  listProjects,
  updateProject,
} from "../../src/features/visibility/projects";
import {
  createRun,
  getRun,
  listRuns,
  saveResponse,
  toJson,
} from "../../src/features/visibility/repository";
import {
  processDueSchedules,
  saveProjectSchedule,
} from "../../src/features/visibility/schedules";
import type {
  Project,
  ProviderResponse,
  RunInput,
  ScheduleInput,
} from "../../src/features/visibility/types";

// Scheduling scans all due projects. Use an isolated database without a worker.
const isolated = { skip: process.env.ISOLATED_INTEGRATION_TESTS !== "1" };
const db = getPrisma();
after(() => db.$disconnect());
const competitors = ["Cursor", "GitHub Copilot", "Perplexity"];

async function withProject(action: (project: Project) => Promise<void>) {
  const project = await createProject({
    brandName: "Acme",
    brandUrl: "https://example.com/",
    description: "Isolated competitor mention test",
    prompts: ["Compare coding assistants."],
    competitorBrands: [" Cursor ", "GitHub   Copilot", "cursor", "Perplexity"],
  });
  try {
    await action(project);
  } finally {
    await db.visibilityRun.deleteMany({ where: { projectId: project.id } });
    await db.visibilityProject.delete({ where: { id: project.id } });
  }
}

function manual(project: Project) {
  return createRun({
    projectId: project.id,
    prompts: project.prompts,
    providers: ["chatgpt"],
  });
}

function answer(): ProviderResponse {
  return {
    id: randomUUID(),
    provider: "chatgpt",
    prompt: "Compare Acme, Cursor, GitHub Copilot and Perplexity.",
    model: "mock",
    status: "succeeded",
    text: "Acme compares GitHub Copilot with Cursor. GITHUB COPILOT is mentioned again.",
    citations: [],
    sources: [
      {
        id: "source-1",
        url: "https://perplexity.example/",
        title: "Perplexity",
      },
    ],
    durationMs: 1,
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
      estimatedCost: 0,
    },
    error: null,
    searchEnabled: true,
  };
}

test(
  "project competitor lists normalize, preserve omitted updates, clear explicitly, and remain frozen on manual runs",
  isolated,
  () =>
    withProject(async (project) => {
      assert.deepEqual(project.competitorBrands, competitors);
      assert.deepEqual(
        (await listProjects()).find((item) => item.id === project.id)
          ?.competitorBrands,
        competitors,
      );
      const original = await manual(project);
      assert.deepEqual(
        (original.input as RunInput).competitorBrands,
        competitors,
      );
      await updateProject(project.id, {
        description: "Only description changes",
        prompts: project.prompts,
      });
      assert.deepEqual(
        (await listProjects()).find((item) => item.id === project.id)
          ?.competitorBrands,
        competitors,
      );
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        competitorBrands: ["Windsurf"],
      });
      const next = await manual(project);
      assert.deepEqual((next.input as RunInput).competitorBrands, ["Windsurf"]);
      assert.deepEqual(
        (await getRun(original.id))?.competitorBrands,
        competitors,
      );
      assert.deepEqual(
        (await listRuns(project.id)).find((item) => item.id === original.id)
          ?.competitorBrands,
        competitors,
      );
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        competitorBrands: [],
      });
      assert.deepEqual((await manual(project)).input, {
        brandName: project.brandName,
        brandUrl: project.brandUrl,
        prompts: project.prompts,
        providers: ["chatgpt"],
        competitorBrands: [],
        region: null,
      });
      assert.deepEqual((await getRun(next.id))?.competitorBrands, ["Windsurf"]);
    }),
);

test(
  "saved and returned response mentions use the run snapshot, never current project settings or source metadata",
  isolated,
  () =>
    withProject(async (project) => {
      const run = await manual(project);
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        competitorBrands: ["Windsurf"],
      });
      const response = answer();
      await saveResponse(run.id, response);
      const stored = await db.providerResult.findUniqueOrThrow({
        where: { id: response.id },
      });
      const saved = stored.data as ProviderResponse;
      assert.equal(saved.brandMentions?.nameCount, 1);
      assert.equal(saved.competitorMentions?.total, 3);
      assert.deepEqual(
        saved.competitorMentions?.brands.map((brand) => [
          brand.brandName,
          brand.total,
        ]),
        [
          ["Cursor", 1],
          ["GitHub Copilot", 2],
          ["Perplexity", 0],
        ],
      );
      const completeContextResponse = answer();
      await saveResponse(
        run.id,
        completeContextResponse,
        run.input as RunInput,
      );
      const legacyContextResponse = answer();
      await saveResponse(run.id, legacyContextResponse, {
        brandName: project.brandName,
        brandUrl: project.brandUrl,
      });
      // Read-time reconstruction ignores stale derived metadata and remains local.
      await db.providerResult.update({
        where: { id: response.id },
        data: {
          data: toJson({
            ...response,
            competitorMentions: { total: 999, brands: [] },
          }),
        },
      });
      const detail = await getRun(run.id);
      assert.equal(detail?.responses.length, 3);
      for (const result of detail!.responses) {
        assert.equal(result.competitorMentions?.total, 3);
        assert.equal(result.brandMentions?.nameCount, 1);
        assert.deepEqual(
          result.competitorMentions?.brands.map((brand) => brand.brandName),
          competitors,
        );
        for (const brand of result.competitorMentions!.brands)
          for (const match of brand.matches)
            assert.equal(result.text.slice(match.start, match.end), match.text);
      }
      const failed: ProviderResponse = {
        ...answer(),
        status: "failed",
        error: "The request failed after returning partial text.",
        competitorMentions: { total: 999, brands: [] },
      };
      await saveResponse(run.id, failed, run.input as RunInput);
      const savedFailure = await db.providerResult.findUniqueOrThrow({
        where: { id: failed.id },
      });
      assert.equal(
        Object.hasOwn(
          savedFailure.data as ProviderResponse,
          "competitorMentions",
        ),
        false,
      );
      const empty = { ...answer(), text: "" };
      await saveResponse(run.id, empty, run.input as RunInput);
      const updated = await getRun(run.id);
      assert.equal(
        updated?.responses.find((item) => item.id === failed.id)
          ?.competitorMentions,
        undefined,
      );
      assert.equal(
        updated?.responses.find((item) => item.id === empty.id)
          ?.competitorMentions?.total,
        0,
      );
    }),
);

test(
  "scheduled runs snapshot the competitor list at dispatch and retain earlier settings",
  isolated,
  () =>
    withProject(async (project) => {
      const config: ScheduleInput = {
        enabled: true,
        frequency: "daily",
        time: "09:00",
        timeZone: "Europe/Amsterdam",
        weekday: null,
        monthDay: null,
        providers: ["chatgpt"],
      };
      const schedule = await saveProjectSchedule(
        project.id,
        config,
        new Date("2027-01-01T07:00:00Z"),
      );
      assert.ok(schedule.nextRunAt);
      assert.equal(await processDueSchedules(new Date(schedule.nextRunAt)), 1);
      const first = await db.visibilityRun.findFirstOrThrow({
        where: { projectId: project.id },
      });
      assert.deepEqual((first.input as RunInput).competitorBrands, competitors);
      await db.visibilityRun.update({
        where: { id: first.id },
        data: { status: "completed" },
      });
      await updateProject(project.id, {
        description: project.description,
        prompts: project.prompts,
        competitorBrands: ["Windsurf"],
      });
      const nextSchedule = await saveProjectSchedule(
        project.id,
        config,
        new Date("2027-01-02T07:00:00Z"),
      );
      assert.ok(nextSchedule.nextRunAt);
      const nextTime = new Date(nextSchedule.nextRunAt);
      assert.equal(await processDueSchedules(nextTime), 1);
      assert.equal(await processDueSchedules(nextTime), 0);
      const second = await db.visibilityRun.findFirstOrThrow({
        where: { projectId: project.id, status: "queued" },
      });
      assert.deepEqual((second.input as RunInput).competitorBrands, [
        "Windsurf",
      ]);
      assert.deepEqual((await getRun(first.id))?.competitorBrands, competitors);
    }),
);

test(
  "legacy runs do not acquire a project's newly configured competitors",
  isolated,
  () =>
    withProject(async (project) => {
      const legacy = await db.visibilityRun.create({
        data: {
          projectId: project.id,
          brandName: project.brandName,
          brandUrl: project.brandUrl,
          input: toJson({
            brandName: project.brandName,
            brandUrl: project.brandUrl,
            prompts: project.prompts,
            providers: ["chatgpt"],
          }),
        },
      });
      await saveResponse(legacy.id, answer());
      const detail = await getRun(legacy.id);
      assert.deepEqual(detail?.competitorBrands, []);
      assert.deepEqual(detail?.responses[0].competitorMentions, {
        total: 0,
        brands: [],
      });
      assert.equal(detail?.responses[0].brandMentions?.nameCount, 1);
    }),
);

test(
  "the project's own brand cannot be saved as a competitor",
  isolated,
  async () => {
    await assert.rejects(
      () =>
        createProject({
          brandName: "Acme Studio",
          brandUrl: "https://example.com/",
          competitorBrands: [" ACME   studio "],
        }),
      /own brand cannot be listed as a competitor/,
    );
    await withProject(async (project) => {
      await assert.rejects(
        () =>
          updateProject(project.id, {
            description: project.description,
            prompts: project.prompts,
            competitorBrands: ["aCMe"],
          }),
        /own brand cannot be listed as a competitor/,
      );
      assert.deepEqual(
        (await listProjects()).find((item) => item.id === project.id)
          ?.competitorBrands,
        competitors,
      );
    });
  },
);
