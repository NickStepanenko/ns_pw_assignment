# AI visibility dashboard

A single-page Next.js application that runs independent brand research prompts across
ChatGPT, Claude, Gemini and Perplexity, captures cited websites, and analyses factual
claims against verbatim website evidence. Runs, responses, snapshots, claims, claim
mentions and review overrides are stored in PostgreSQL.

## Run locally

Requirements: Node.js 26 (see `.nvmrc`, also supports Node.js 24.11+), npm, Docker.

```bash
cp .env.example .env  # fresh clone only; preserve an existing .env
npm ci
npm run db:up
npm run db:deploy
npm run dev
```

Open http://localhost:3000. The dev/start scripts run both Next.js and the database
worker, binding the web server to localhost by default. PostgreSQL uses port 5433
and a persistent Docker volume. `npm run db:down` stops it without deleting data.
For production, run `npm run build` then `npm start` in a persistent Node.js process.
Serverless-only deployments need a separately hosted `npm run worker` process.

This is a local, single-user application. Add authentication and authorization before
making the application available to other users or exposing it publicly.

## Credentials and model routes

All configuration is documented in `.env.example`; secrets stay in server processes.
The dashboard reports configured routes and explicit per-request failures.

| Provider                   | Route                               | Configuration                                                                                                        |
| -------------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Gemini                     | Vertex AI                           | Google project/location, Application Default Credentials, model access                                               |
| Claude                     | Vertex AI                           | Same, with Anthropic model enabled in the selected region                                                            |
| ChatGPT and final analysis | Vertex if enabled; otherwise OpenAI | `CHATGPT_ROUTE=auto`; opt into approved Vertex access with `VERTEX_OPENAI_ENABLED=true`, or provide `OPENAI_API_KEY` |
| Perplexity                 | Direct Agent API                    | `PERPLEXITY_API_KEY`, `PERPLEXITY_ENABLED=true`                                                                      |

Use `gcloud auth application-default login` locally or a service account file via
`GOOGLE_APPLICATION_CREDENTIALS`. Never commit credential files. Model IDs are
configurable. Set `CHATGPT_ROUTE=vertex` or `openai` to force a particular route.
A failed request is never silently replayed against another provider.

ChatGPT on Vertex requires the relevant Google Cloud/OpenAI preview entitlement;
its hosted web search is unavailable. Direct OpenAI, Gemini, Claude and Perplexity
use their supported search tools. Model/region permissions and tool support still
need to be enabled in the actual accounts. Installing dependencies does not grant
these permissions. See [OpenAI on Google Cloud](https://developers.openai.com/api/docs/guides/google-cloud),
[Vertex AI SDK integration](https://ai-sdk.dev/providers/ai-sdk-providers/google-vertex),
and [Perplexity SDK integration](https://ai-sdk.dev/providers/ai-sdk-providers/perplexity).

No paid AI request is needed to run the automated tests. Real model execution needs
your credentials and has provider charges.

## Execution and batches

The API validates brand name and website (maximum 400 characters), 1–10 nonempty
prompts (maximum 6,000 characters each), and at least one provider before creating
a queued run. A worker atomically claims it. Providers run concurrently; online
requests within each provider are sequential and have independent prompt context.
Each response is saved as it finishes, including individual failures.

`BATCH_MODE=auto` uses native batches for multiple prompts where the configured
route supports them. OpenAI direct uses its native batch API. Vertex Gemini/Claude
batches require an existing `VERTEX_BATCH_BUCKET`, region and storage permissions;
without a bucket they use independent online requests. Batch job references are
persisted before polling. Timeouts request cancellation and preserve available
completed outputs, without resubmitting online. Async batch turnaround can exceed
the default ten-minute polling limit; adjust `BATCH_TIMEOUT_MS` as appropriate.
GCS batch input/output objects remain in your bucket; configure a retention/lifecycle
policy appropriate for the research data.

A worker heartbeat detects interrupted runs; saved results remain visible and
interrupted paid work is not automatically repeated. Inspect saved batch job IDs
and the provider console before manually retrying an interrupted batch.

## Evidence and scores

- Cited URLs and the brand website form one deduplicated snapshot set per run.
- Cheerio extracts title, description, H1–H3, readable text, JSON-LD, canonical URL,
  Open Graph metadata, product/service text, internal links and robots directives.
- Requests reject private/reserved IPs, recheck redirects, and pin the validated
  DNS result. Limits: 20 fetched pages/run, 1.5 MB HTML/page, 20,000 text characters,
  12 seconds/request and four redirects. JavaScript-only pages are not rendered.
  Fetch failures and truncation remain visible. Websites are not repeatedly fetched
  for each prompt in the same run.
- ChatGPT returns a Zod-validated structured analysis. Website and model output are
  treated as untrusted evidence. Every retained evidence quote must be a verbatim
  substring of captured page text; every claim mention must be a verbatim substring
  of the identified provider response. Invalid references are discarded and reported.
- The analysis groups semantically equivalent, atomic factual claims. Scores count
  provider response mentions, not the number of supporting citations. Equivalent
  claims are grouped by the model; exact duplicates are also consolidated in code.
- Supports = 100%, Contradicts = 60%, Mixed = 30%, Nothing relevant = 0%, as specified.
  Supporting and contradicting evidence together produce Mixed/Conflicting.
  The provider accuracy score is the mention-weighted mean. The confirmed-mention
  percentage is separate: confirmed mentions divided by extracted mentions.
- Accurate overrides score 100%; Inaccurate overrides score 0%; clearing the override
  restores the evidence verdict. Original evidence and outcomes remain available.
- “Needs Update” means a brand-page quotation conflicts with corroborating evidence
  on another host and warrants human review. Missing citations never imply falsehood.
  Verbatim checking proves a quotation exists, not that a website or model is correct.
- Usage includes provider and final-analysis tokens. Provider durations exclude final
  analysis. Missing token counts and pricing remain unavailable rather than zero.
  Configure per-million input/output USD rates, including separate batch rates, for
  estimates. These estimates omit search/tool fees and infrastructure costs unless
  a provider explicitly reports an inclusive cost.

## Data and architecture

`src/features/visibility` separates provider adapters, website fetching, analysis,
scoring, input validation, persistence, execution and UI components. `src/theme`
is the shared Ant Design theme. Route handlers contain request validation and
transport concerns; application logic lives in the feature modules.

Prisma models: `VisibilityRun`, `ProviderResult`, `WebsiteSnapshot`, `VisibilityClaim`,
and `ClaimMention`. The mention table includes brand name, brand URL, cited URL,
prompt, provider and quoted response text. Hash indexes accommodate long URLs and
quotes. Snapshots and original provider outputs are JSON; claims and occurrences
have independent rows so review overrides persist reliably.

## Validation

```bash
npm run check              # TypeScript, ESLint, Prettier, architecture, Knip
npm test                   # provider, extraction, analysis and scoring tests; mocked AI
npm run test:integration    # real local database; cleans up its own test rows
npm run test:e2e            # Chromium UI tests; mocked API responses
npm run build
```

For browser tests install Chromium with `npx playwright install chromium`, or use
an existing Chrome installation with `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`.
The browser tests start an isolated Next.js server without the worker.

Prisma's `effect` dependency is pinned to a patched 3.x release for
[GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw).
