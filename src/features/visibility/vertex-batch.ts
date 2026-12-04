import { randomUUID } from "node:crypto";
import type { Experimental_BatchProvider } from "ai";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";

type Configuration = {
  project: string;
  location: string;
  bucket: string;
};
type Transport = (url: string, init?: RequestInit) => Promise<Response>;
const jobSchema = z.object({
  name: z.string(),
  state: z.string(),
  outputInfo: z
    .object({ gcsOutputDirectory: z.string().optional() })
    .optional(),
});
const objectListSchema = z.object({
  items: z.array(z.object({ name: z.string() })).default([]),
  nextPageToken: z.string().optional(),
});
const rowSchema = z.object({
  request: z.unknown(),
  response: z.unknown().optional(),
  status: z.unknown().optional(),
});
const textPart = z
  .object({
    text: z.string().optional(),
    thought: z.boolean().optional(),
  })
  .passthrough();
const geminiSchema = z.object({
  candidates: z
    .array(
      z.object({
        finishReason: z.string().optional(),
        content: z.object({ parts: z.array(textPart) }).optional(),
        groundingMetadata: z
          .object({
            groundingChunks: z
              .array(
                z.object({
                  web: z
                    .object({ uri: z.string(), title: z.string().optional() })
                    .optional(),
                }),
              )
              .optional(),
          })
          .optional(),
      }),
    )
    .default([]),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().optional(),
      candidatesTokenCount: z.number().optional(),
      thoughtsTokenCount: z.number().optional(),
      totalTokenCount: z.number().optional(),
      toolUsePromptTokenCount: z.number().optional(),
      cachedContentTokenCount: z.number().optional(),
    })
    .optional(),
});

function finishReason(candidates: z.infer<typeof geminiSchema>["candidates"]): {
  unified: "stop" | "length" | "content-filter" | "error" | "other";
  raw: string | undefined;
} {
  // Every included candidate must have completed. A missing finish marker is
  // not proof of success, even when the batch row contains readable text.
  const raw =
    candidates.length &&
    candidates.every((item) => item.finishReason === "STOP")
      ? "STOP"
      : candidates.find((item) => item.finishReason !== "STOP")?.finishReason;
  switch (raw) {
    case "STOP":
      return { unified: "stop", raw };
    case "MAX_TOKENS":
    case "CONTINUATION":
      return { unified: "length", raw };
    case "IMAGE_SAFETY":
    case "RECITATION":
    case "SAFETY":
    case "BLOCKLIST":
    case "PROHIBITED_CONTENT":
    case "SPII":
      return { unified: "content-filter", raw };
    case "MALFORMED_FUNCTION_CALL":
      return { unified: "error", raw };
    default:
      return { unified: "other", raw };
  }
}

// A supplied bucket is required. This adapter never creates cloud infrastructure.
export function createVertexBatchProvider(
  config: Configuration,
  transport?: Transport,
): Experimental_BatchProvider {
  if (!/^[a-z0-9][a-z0-9._-]{1,221}[a-z0-9]$/.test(config.bucket))
    throw new Error(
      "VERTEX_BATCH_BUCKET must be a bucket name without gs:// or a path.",
    );
  const endpoint = `https://${config.location === "global" ? "" : `${config.location}-`}aiplatform.googleapis.com/v1`;
  const prefix = `visibility/${randomUUID()}`;
  let outputPrefix = `${prefix}/output/`;
  const inputs = new Map<string, { prompt: string; consumed: boolean }>();
  const auth = new GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/cloud-platform"],
  });
  const request: Transport =
    transport ??
    (async (url, init = {}) => {
      const token = await auth.getAccessToken();
      if (!token)
        throw new Error("Google credentials could not supply an access token.");
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      return fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.any([
          AbortSignal.timeout(30_000),
          ...(init.signal ? [init.signal] : []),
        ]),
      });
    });
  async function checked(url: string, init?: RequestInit) {
    const response = await request(url, init);
    if (!response.ok)
      throw new Error(
        `Vertex batch request failed with HTTP ${response.status}.`,
      );
    return response;
  }
  async function job(batchId: string, signal?: AbortSignal) {
    if (
      !batchId.startsWith(
        `projects/${config.project}/locations/${config.location}/batchPredictionJobs/`,
      )
    )
      throw new Error("Unexpected Vertex job reference.");
    const data = jobSchema.parse(
      await (await checked(`${endpoint}/${batchId}`, { signal })).json(),
    );
    const directory = data.outputInfo?.gcsOutputDirectory;
    if (directory?.startsWith(`gs://${config.bucket}/`))
      outputPrefix = `${directory.slice(`gs://${config.bucket}/`.length).replace(/\/$/, "")}/`;
    return data;
  }
  function state(value: string): "pending" | "completed" | "failed" {
    if (
      value === "JOB_STATE_SUCCEEDED" ||
      value === "JOB_STATE_PARTIALLY_SUCCEEDED"
    )
      return "completed";
    if (
      [
        "JOB_STATE_FAILED",
        "JOB_STATE_CANCELLED",
        "JOB_STATE_EXPIRED",
        "JOB_STATE_PAUSED",
      ].includes(value)
    )
      return "failed";
    return "pending";
  }
  function promptFrom(value: unknown): string {
    if (!value || typeof value !== "object") return "";
    const parsed = z
      .object({
        contents: z
          .array(
            z.object({
              parts: z.array(z.object({ text: z.string().optional() })),
            }),
          )
          .optional(),
      })
      .safeParse(value);
    if (!parsed.success) return "";
    return (
      parsed.data.contents
        ?.flatMap((item) => item.parts.map((part) => part.text ?? ""))
        .join("\n") ?? ""
    );
  }
  return {
    specificationVersion: "v4",
    provider: "vertex-gemini-batch",
    supportedUrls: {},
    doStartBatch: async ({ requests, abortSignal }) => {
      const rows = requests.map((entry) => {
        if (entry.type !== "text")
          throw new Error("Only independent text prompts are supported.");
        const prompt = entry.options.prompt
          .flatMap((message) =>
            message.role === "user"
              ? message.content.flatMap((part) =>
                  part.type === "text" ? [part.text] : [],
                )
              : [],
          )
          .join("\n");
        const systemParts = entry.options.prompt.flatMap((message) =>
          message.role === "system" ? [{ text: message.content }] : [],
        );
        inputs.set(entry.id, { prompt, consumed: false });
        return JSON.stringify({
          request: {
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            ...(systemParts.length
              ? { systemInstruction: { parts: systemParts } }
              : {}),
            generationConfig: {
              maxOutputTokens: entry.options.maxOutputTokens ?? 4096,
            },
            tools: [{ googleSearch: {} }],
          },
        });
      });
      const inputName = `${prefix}/input.jsonl`;
      await checked(
        `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(config.bucket)}/o?uploadType=media&name=${encodeURIComponent(inputName)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/jsonl" },
          body: `${rows.join("\n")}\n`,
          signal: abortSignal,
        },
      );
      const response = await checked(
        `${endpoint}/projects/${encodeURIComponent(config.project)}/locations/${encodeURIComponent(config.location)}/batchPredictionJobs`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: abortSignal,
          body: JSON.stringify({
            displayName: `visibility-${randomUUID()}`,
            model: `publishers/google/models/${requests[0].modelId}`,
            inputConfig: {
              instancesFormat: "jsonl",
              gcsSource: { uris: [`gs://${config.bucket}/${inputName}`] },
            },
            outputConfig: {
              predictionsFormat: "jsonl",
              gcsDestination: {
                outputUriPrefix: `gs://${config.bucket}/${outputPrefix}`,
              },
            },
          }),
        },
      );
      const created = jobSchema.parse(await response.json());
      return {
        batchId: created.name,
        status: state(created.state),
        warnings: [],
      };
    },
    doGetBatchStatus: async ({ batchId, abortSignal }) => ({
      status: state((await job(batchId, abortSignal)).state),
    }),
    doCancelBatch: async ({ batchId, abortSignal }) => {
      await job(batchId, abortSignal);
      await checked(`${endpoint}/${batchId}:cancel`, {
        method: "POST",
        signal: abortSignal,
      });
      return {};
    },
    doGetBatchResults: async ({ batchId, abortSignal }) => {
      await job(batchId, abortSignal);
      const objects: string[] = [];
      let pageToken: string | undefined;
      do {
        const url = new URL(
          `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(config.bucket)}/o`,
        );
        url.searchParams.set("prefix", outputPrefix);
        url.searchParams.set("maxResults", "100");
        if (pageToken) url.searchParams.set("pageToken", pageToken);
        const listing = objectListSchema.parse(
          await (await checked(url.href, { signal: abortSignal })).json(),
        );
        objects.push(
          ...listing.items
            .map((item) => item.name)
            .filter((name) => name.endsWith(".jsonl")),
        );
        pageToken = listing.nextPageToken;
        if (objects.length > 100)
          throw new Error("Unexpected number of batch output files.");
      } while (pageToken);
      return new ReadableStream({
        async start(controller) {
          try {
            for (const name of objects) {
              const response = await checked(
                `https://storage.googleapis.com/storage/v1/b/${encodeURIComponent(config.bucket)}/o/${encodeURIComponent(name)}?alt=media`,
                { signal: abortSignal },
              );
              // Up to ten short prompts; bound unexpected output before parsing.
              const reader = response.body?.getReader();
              if (!reader) continue;
              const chunks: Uint8Array[] = [];
              let bytes = 0;
              try {
                while (true) {
                  const next = await reader.read();
                  if (next.done) break;
                  bytes += next.value.byteLength;
                  if (bytes > 16_000_000)
                    throw new Error(
                      "Batch output exceeded the configured size limit.",
                    );
                  chunks.push(next.value);
                }
              } finally {
                await reader.cancel();
              }
              for (const line of Buffer.concat(chunks)
                .toString("utf8")
                .split("\n")
                .filter(Boolean)) {
                let parsed;
                try {
                  parsed = rowSchema.safeParse(JSON.parse(line));
                } catch {
                  continue;
                }
                if (!parsed.success) continue;
                const row = parsed.data;
                const id = [...inputs].find(
                  ([, input]) =>
                    !input.consumed && input.prompt === promptFrom(row.request),
                )?.[0];
                if (!id || inputs.get(id)?.consumed) continue;
                inputs.get(id)!.consumed = true;
                if (row.status && row.status !== "") {
                  controller.enqueue({
                    type: "text",
                    id,
                    status: "failed",
                    error: { message: "Vertex returned a failed batch row." },
                  });
                  continue;
                }
                const geminiResult = geminiSchema.safeParse(row.response);
                if (!geminiResult.success) {
                  controller.enqueue({
                    type: "text",
                    id,
                    status: "failed",
                    error: {
                      message:
                        "Vertex returned an invalid response for this prompt.",
                    },
                  });
                  continue;
                }
                const gemini = geminiResult.data;
                const text = gemini.candidates
                  .flatMap(
                    (candidate) =>
                      candidate.content?.parts
                        .filter((part) => !part.thought)
                        .map((part) => part.text ?? "") ?? [],
                  )
                  .join("");
                const sources = gemini.candidates.flatMap(
                  (candidate) =>
                    candidate.groundingMetadata?.groundingChunks?.flatMap(
                      (chunk) => (chunk.web ? [chunk.web] : []),
                    ) ?? [],
                );
                const metadata = gemini.usageMetadata;
                const inputTokens =
                  metadata?.promptTokenCount === undefined
                    ? undefined
                    : metadata.promptTokenCount +
                      (metadata.toolUsePromptTokenCount ?? 0);
                const outputTokens =
                  metadata?.candidatesTokenCount !== undefined
                    ? metadata.candidatesTokenCount +
                      (metadata.thoughtsTokenCount ?? 0)
                    : metadata?.totalTokenCount !== undefined &&
                        inputTokens !== undefined
                      ? metadata.totalTokenCount - inputTokens
                      : undefined;
                const cachedTokens = metadata?.cachedContentTokenCount ?? 0;
                controller.enqueue({
                  type: "text",
                  id,
                  status: "succeeded",
                  result: {
                    content: [
                      { type: "text", text },
                      ...sources.map((source) => ({
                        type: "source" as const,
                        sourceType: "url" as const,
                        id: randomUUID(),
                        url: source.uri,
                        ...(source.title ? { title: source.title } : {}),
                      })),
                    ],
                    finishReason: finishReason(gemini.candidates),
                    warnings: [],
                    usage: {
                      inputTokens: {
                        total: inputTokens,
                        noCache:
                          inputTokens === undefined
                            ? undefined
                            : inputTokens - cachedTokens,
                        cacheRead: cachedTokens,
                        cacheWrite: undefined,
                      },
                      outputTokens: {
                        total: outputTokens,
                        text: undefined,
                        reasoning: gemini.usageMetadata?.thoughtsTokenCount,
                      },
                    },
                  },
                });
              }
            }
            controller.close();
          } catch (error) {
            controller.error(error);
          }
        },
      });
    },
  };
}
