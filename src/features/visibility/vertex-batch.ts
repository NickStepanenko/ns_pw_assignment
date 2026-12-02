import { randomUUID } from "node:crypto";
import type { Experimental_BatchProvider } from "ai";
import { GoogleAuth } from "google-auth-library";
import { z } from "zod";

type Configuration = {
  project: string;
  location: string;
  bucket: string;
  provider: "gemini" | "claude";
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
  custom_id: z.string().optional(),
  request: z.unknown(),
  response: z.unknown().optional(),
  status: z.unknown().optional(),
});
const textPart = z
  .object({
    text: z.string().optional(),
    thought: z.boolean().optional(),
    citations: z
      .array(z.object({ url: z.string().optional() }).passthrough())
      .optional(),
  })
  .passthrough();
const geminiSchema = z.object({
  candidates: z
    .array(
      z.object({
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
    })
    .optional(),
});
const claudeSchema = z.object({
  content: z.array(textPart).default([]),
  usage: z
    .object({
      input_tokens: z.number().optional(),
      output_tokens: z.number().optional(),
      cache_read_input_tokens: z.number().optional(),
      cache_creation_input_tokens: z.number().optional(),
    })
    .optional(),
});

// A supplied bucket is required. This adapter never creates cloud infrastructure.
export function createVertexBatchProvider(
  config: Configuration,
  transport?: Transport,
): Experimental_BatchProvider {
  if (!/^[a-z0-9][a-z0-9._-]{1,221}[a-z0-9]$/.test(config.bucket))
    throw new Error(
      "VERTEX_BATCH_BUCKET must be a bucket name without gs:// or a path.",
    );
  if (config.provider === "claude" && config.location === "global")
    throw new Error("Claude batch requires a regional VERTEX_BATCH_LOCATION.");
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
        messages: z.array(z.object({ content: z.string() })).optional(),
      })
      .safeParse(value);
    if (!parsed.success) return "";
    return (
      parsed.data.contents
        ?.flatMap((item) => item.parts.map((part) => part.text ?? ""))
        .join("\n") ??
      parsed.data.messages?.map((item) => item.content).join("\n") ??
      ""
    );
  }
  return {
    specificationVersion: "v4",
    provider: `vertex-${config.provider}-batch`,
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
        inputs.set(entry.id, { prompt, consumed: false });
        const native =
          config.provider === "gemini"
            ? {
                contents: [{ role: "user", parts: [{ text: prompt }] }],
                generationConfig: {
                  maxOutputTokens: entry.options.maxOutputTokens ?? 4096,
                },
                tools: [{ googleSearch: {} }],
              }
            : {
                anthropic_version: "vertex-2023-10-16",
                messages: [{ role: "user", content: prompt }],
                max_tokens: entry.options.maxOutputTokens ?? 4096,
                tools: [
                  {
                    type: "web_search_20250305",
                    name: "web_search",
                    max_uses: 5,
                  },
                ],
              };
        return JSON.stringify(
          config.provider === "claude"
            ? { custom_id: entry.id, request: native }
            : { request: native },
        );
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
            model: `publishers/${config.provider === "gemini" ? "google" : "anthropic"}/models/${requests[0].modelId}`,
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
                const id =
                  row.custom_id && inputs.has(row.custom_id)
                    ? row.custom_id
                    : [...inputs].find(
                        ([, input]) =>
                          !input.consumed &&
                          input.prompt === promptFrom(row.request),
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
                const geminiResult =
                  config.provider === "gemini"
                    ? geminiSchema.safeParse(row.response)
                    : null;
                const claudeResult =
                  config.provider === "claude"
                    ? claudeSchema.safeParse(row.response)
                    : null;
                if (
                  geminiResult?.success === false ||
                  claudeResult?.success === false
                ) {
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
                const gemini = geminiResult?.success ? geminiResult.data : null;
                const claude = claudeResult?.success ? claudeResult.data : null;
                const text = gemini
                  ? gemini.candidates
                      .flatMap(
                        (candidate) =>
                          candidate.content?.parts
                            .filter((part) => !part.thought)
                            .map((part) => part.text ?? "") ?? [],
                      )
                      .join("")
                  : claude!.content.map((part) => part.text ?? "").join("");
                const sources = gemini
                  ? gemini.candidates.flatMap(
                      (candidate) =>
                        candidate.groundingMetadata?.groundingChunks?.flatMap(
                          (chunk) => (chunk.web ? [chunk.web.uri] : []),
                        ) ?? [],
                    )
                  : claude!.content.flatMap(
                      (part) =>
                        part.citations?.flatMap((citation) =>
                          citation.url ? [citation.url] : [],
                        ) ?? [],
                    );
                const inputTokens = gemini
                  ? gemini.usageMetadata?.promptTokenCount
                  : claude!.usage?.input_tokens === undefined
                    ? undefined
                    : claude!.usage.input_tokens +
                      (claude!.usage.cache_read_input_tokens ?? 0) +
                      (claude!.usage.cache_creation_input_tokens ?? 0);
                const outputTokens = gemini
                  ? gemini.usageMetadata?.totalTokenCount !== undefined &&
                    inputTokens !== undefined
                    ? gemini.usageMetadata.totalTokenCount - inputTokens
                    : gemini.usageMetadata?.candidatesTokenCount === undefined
                      ? undefined
                      : gemini.usageMetadata.candidatesTokenCount +
                        (gemini.usageMetadata.thoughtsTokenCount ?? 0)
                  : claude!.usage?.output_tokens;
                controller.enqueue({
                  type: "text",
                  id,
                  status: "succeeded",
                  result: {
                    content: [
                      { type: "text", text },
                      ...sources.map((url) => ({
                        type: "source" as const,
                        sourceType: "url" as const,
                        id: randomUUID(),
                        url,
                      })),
                    ],
                    finishReason: { unified: "stop", raw: "stop" },
                    warnings: [],
                    usage: {
                      inputTokens: {
                        total: inputTokens,
                        noCache: claude?.usage?.input_tokens,
                        cacheRead: claude?.usage?.cache_read_input_tokens,
                        cacheWrite: claude?.usage?.cache_creation_input_tokens,
                      },
                      outputTokens: {
                        total: outputTokens,
                        text: undefined,
                        reasoning: gemini?.usageMetadata?.thoughtsTokenCount,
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
