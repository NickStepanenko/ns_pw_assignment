# AI visibility dashboard

A single-page Next.js application that runs independent brand research prompts across
ChatGPT, Claude, Gemini and Perplexity, captures cited pages on the brand website,
and analyses factual claims against verbatim brand-page evidence. Runs, responses, snapshots, claims, claim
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

The dashboard loads on opening and after user actions. While any known run is
queued or running, it refreshes history every five seconds and refreshes the
selected run if it is active, including its final result. Refreshing stops when
all runs reach a terminal status. Provider configuration is never polled.
Use **Refresh** for an explicit reload; selecting a saved run loads its details.
On desktop, run context lives in the left sidebar and results in the wider right
column. Run notices expand to show ignored references and incomplete extraction.
**New run** opens a modal; cancelling preserves the draft and successful submission
closes it. Provider responses render Markdown headings, lists, tables, links and
code blocks using `react-markdown` and `remark-gfm`. Raw HTML is disabled and image
descriptions are retained without automatically loading external assets.

This is a local, single-user application. Add authentication and authorization before
making the application available to other users or exposing it publicly.

## Credentials and model routes

All configuration is documented in `.env.example`; secrets stay in server processes.
The dashboard reports configured routes and explicit per-request failures.

| Provider                   | Route                | Configuration                                                          |
| -------------------------- | -------------------- | ---------------------------------------------------------------------- |
| Gemini                     | Vertex AI            | Google project/location, Application Default Credentials, model access |
| Claude                     | Direct Anthropic API | `ANTHROPIC_API_KEY`, `CLAUDE_MODEL`                                    |
| ChatGPT and final analysis | Direct OpenAI API    | `OPENAI_API_KEY`, `CHATGPT_MODEL`, `ANALYSIS_MODEL`                    |
| Perplexity                 | Direct Agent API     | `PERPLEXITY_API_KEY`, `PERPLEXITY_ENABLED=true`                        |

Use `gcloud auth application-default login` locally or a service account file via
`GOOGLE_APPLICATION_CREDENTIALS`. Never commit credential files. Model IDs are
configurable. Google credentials are used only for Gemini; Claude and OpenAI no
longer have Vertex routes. `CHATGPT_ROUTE` and `VERTEX_OPENAI_ENABLED` are obsolete.
A failed request is never silently replayed against another provider.

Direct OpenAI, Gemini, Claude and Perplexity
use their supported search tools. Model/region permissions and tool support still
need to be enabled in the actual accounts. Installing dependencies does not grant
these permissions. See [Anthropic SDK integration](https://ai-sdk.dev/providers/ai-sdk-providers/anthropic),
[Vertex AI SDK integration](https://ai-sdk.dev/providers/ai-sdk-providers/google-vertex),
and [Perplexity SDK integration](https://ai-sdk.dev/providers/ai-sdk-providers/perplexity).

No paid AI request is needed to run the automated tests. Real model execution needs
your credentials and has provider charges.

### Google Cloud quota troubleshooting

Google's current console calls `aiplatform.googleapis.com` **Agent Platform API**
and `roles/aiplatform.user` **Agent Platform User**. Confirm the failed provider,
model and location in the saved response before adjusting quotas.

- For an HTTP 429 quota/rate-limit failure, open **IAM & Admin → Quotas & System
  Limits**, select the application project, and filter by **Agent Platform API**,
  the model and location. Request an increase for an adjustable limit that is zero
  or insufficient. Some models use shared capacity instead of an adjustable quota;
  for those, use the global endpoint where supported and retry later with smoother
  request traffic. A missing quota-project setting is a different issue.
- Claude now uses Anthropic directly, so Google Cloud Claude quotas do not apply.
  Check Anthropic billing and rate limits for direct Claude failures.
- An impersonated service account normally uses its owning project for quota.
  An absent `quota_project_id` in its credential file does not establish a quota
  error. The installed Google Cloud CLI does not support adding a quota project to
  impersonated ADC with `gcloud auth application-default set-quota-project`.
  Keep the existing identity unless changing it intentionally.
- The application preserves a general error for a rejected request, so older saved
  failures may not include the exact quota metric. Use the provider console to
  check the relevant model's limits; do not assume every 429 means a zero limit.

See Google's [quota configuration](https://docs.cloud.google.com/docs/quotas/set-quota-project),
[model quotas](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/quotas),
and [429 troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deploy/error-code-429).

## Execution and batches

The API validates brand name and website (maximum 400 characters), 1–10 nonempty
prompts (maximum 6,000 characters each), and at least one provider before creating
a queued run. A worker atomically claims it. Providers run concurrently; online
requests within each provider are sequential and have independent prompt context.
Each response is saved as it finishes, including individual failures.

`BATCH_MODE=auto` uses native batches for multiple prompts where the configured
route supports them. OpenAI and Anthropic use their direct native batch APIs.
Gemini Vertex batches require an existing `VERTEX_BATCH_BUCKET`, region and storage
permissions; without a bucket Gemini uses independent online requests. Batch job references are
persisted before polling. Timeouts request cancellation and preserve available
completed outputs, without resubmitting online. Async batch turnaround can exceed
the default ten-minute polling limit; adjust `BATCH_TIMEOUT_MS` as appropriate.
GCS batch input/output objects remain in your bucket; configure a retention/lifecycle
policy appropriate for the research data.

A worker heartbeat detects interrupted runs; saved results remain visible and
interrupted paid work is not automatically repeated. Inspect saved batch job IDs
and the provider console before manually retrying an interrupted batch.

## Evidence and scores

- Provider source IDs, URLs, titles and known inline citation markers are preserved
  separately from fetch-eligible URLs. Perplexity search IDs resolve `[web:n]`
  references without guessing from array positions. Repeated IDs for one URL remain
  available, while page URLs are deduplicated. Sources can include retrieved results
  that were not explicitly cited in the answer; source metadata is not page evidence.
- The brand website, provider source URLs and inline Markdown links with the exact
  same origin form one deduplicated snapshot set per run. Origin includes scheme,
  hostname and port: subdomains, `www` variants and HTTP/HTTPS variants are separate
  origins. Third-party source mappings remain visible as ignored metadata but never
  enter page fetching or evidence analysis. Raw AI response text stays intact.
- The response view links known brand-origin citation markers and provides an
  expandable source list. External, unknown or ambiguous markers remain text.
  Older responses without saved mappings are identified explicitly; their original
  marker-to-URL associations cannot be reliably reconstructed from marker text.
- Cheerio extracts title, description, H1–H3, readable text, JSON-LD, canonical URL,
  Open Graph metadata, product/service text, internal links and robots directives.
- Requests reject private/reserved IPs, block redirects outside the brand origin,
  recheck allowed redirects, and pin the validated
  DNS result. Limits: 20 fetched pages/run, 1.5 MB HTML/page, 20,000 text characters,
  12 seconds/request and four redirects. JavaScript-only pages are not rendered.
  Fetch failures and truncation remain visible. Websites are not repeatedly fetched
  for each prompt in the same run.
- ChatGPT first extracts factual claims independently from each successful provider
  response, including uncited product, feature and pricing claims. Extraction focuses
  on the target brand and its products; competitor-only assertions are excluded.
  Clearly structured comparisons are narrowed to the target's sections while
  implicit single-subject answers retain their context. Each candidate must identify
  a concrete, falsifiable verification criterion. Mixed sentences contribute only
  their factual assertions, without subjective praise or suitability judgments.
- The separate review pass independently checks each candidate ID for factual
  eligibility before comparing it with brand pages or grouping equivalent claims.
  Only explicitly approved factual assertions enter the claims list and scoring.
  Unqualified praise, recommendation frequency, subjective rankings and vague
  comparisons are excluded with reasons. Named awards, measured benchmark results
  and bounded price comparisons remain eligible when the response actually states
  them; keywords such as “best” are not a blacklist.
- Missing, conflicting or unclear eligibility decisions, failed review, and
  candidates beyond the review budget are reported as incomplete and remain
  unscored. A positively reviewed factual assertion with no website evidence remains
  inconclusive, including when its evidence-review entry is omitted. Eligibility
  establishes checkability, not truth. This uses one extraction call per response
  (at most two concurrently) plus a joint review call, all included in analysis usage.
- Extraction is bounded to 24,000 characters and 40 claims per response. Evidence
  review covers up to 160 claims, shared fairly across responses. Limits and
  extraction failures are reported through per-response coverage; zero extracted
  claims does not establish that a failed or incomplete response has no claims.
- ChatGPT returns a Zod-validated structured analysis. Website and model output are
  treated as untrusted evidence. Every retained evidence quote must be a verbatim
  substring of captured page text; every claim mention must be a verbatim substring
  of the identified provider response. Presentation-only Markdown and whitespace
  differences resolve back to an original substring; paraphrases are rejected.
  Invalid references are retained as diagnostics with their reason, URL, quote,
  claim and provider where available. Older runs may have only a discarded count.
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
  on another page of the same brand origin and warrants human review. An AI claim
  alone cannot establish that the website is wrong. Missing citations never imply falsehood.
  Verbatim checking proves a quotation exists, not that a website or model is correct.
- Usage includes provider and all analysis-phase tokens. Provider durations exclude
  analysis. Known models use the dated price catalog in `pricing.ts`; per-million
  input/output/cache USD settings override catalog rates, including batch settings.
  Missing token counts or unknown model prices remain unavailable rather than zero.
  Saved runs with usage but no cost receive an estimate at read time. Assumptions
  about missing cache/location details are visible in cost tooltips. These estimates
  omit search/tool fees and infrastructure costs unless a provider explicitly reports
  an inclusive cost; they are not a billing statement.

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
