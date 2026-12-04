# AI visibility dashboard

A single-page Next.js application that runs independent brand research prompts across
ChatGPT, Claude, Gemini and Perplexity, captures cited pages on the brand website,
and analyses factual claims against verbatim brand-page evidence. Projects own the
brand name, website, description, prompt defaults and run history. Projects,
schedules, runs, responses, snapshots, claims, brand mentions, analysis executions
and review overrides are stored in PostgreSQL.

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

The dashboard loads on opening and after user actions. While a run or analysis
execution in the selected project is queued or running, it refreshes history every second and refreshes the
selected run if it is active, including its final result. Refreshing stops when
all work in that project reaches a terminal status. Provider configuration is never polled.
Use **Refresh** for an explicit reload; selecting a saved run loads its details.
On desktop, run context lives in the left sidebar and results in the wider right
column. Run notices expand to show ignored references and incomplete extraction.
**New run** opens a modal; cancelling preserves the draft and successful submission
closes it. Provider responses render Markdown headings, lists, tables, links and
code blocks using `react-markdown` and `remark-gfm`. Raw HTML is disabled and image
descriptions are retained without automatically loading external assets.

This is a local, single-user application. Add authentication and authorization before
making the application available to other users or exposing it publicly.

## Projects and analysis comparisons

1. Choose **New project** and enter its brand name, website, optional description
   and default prompts. Descriptions appear in the project list. **Edit project**
   updates its description and prompt list; project defaults can contain up to
   ten prompts or be left empty.
2. **New run** proposes **Use project prompts**. Choose **Customize for this run**
   to edit that run's list without changing the saved defaults, then select its
   providers. Runs require 1–10 nonempty prompts and retain copies of their prompts
   and brand details. Later project edits never change saved runs.
3. Use **Archive project** to remove a project from the active group without
   deleting its runs or analysis history. Archived projects remain selectable and
   readable; **Restore project** enables new runs and analyses again.
4. Open a run's **Analysis history** tab to compare saved executions. New runs
   include one level of internal links by default. Clear **Include one level of
   internal links**, then choose **Analyse saved responses** to create a comparison
   using direct pages only. Toggle it back on for another execution with links.
5. Choose **View results** on an execution to inspect its own claims, outcomes and
   captured pages. Expand the execution row for model, input/output tokens, website
   fetching time, claim-analysis time and per-step diagnostics.

Each project supports one schedule. Choose **Set schedule** to select daily,
weekly or monthly recurrence, local time, timezone and AI providers, then enable
it. Weekly schedules select a weekday; monthly schedules select a day number,
using the month's last day when that number does not exist. Daylight-saving gaps
shift the time forward by the gap; repeated clock times run once. Scheduled runs
use the project's current saved prompts, including later project edits, and make
billable provider and analysis requests.

Use **Pause** or **Resume** to control automatic runs. Archiving a project or
clearing its default prompts pauses its schedule; restoring the project or adding
prompts leaves it paused until explicitly resumed. After downtime, the worker
queues at most one overdue run per project and moves to the next future slot.
A due slot is skipped if that project already has a queued/running run or analysis.
The schedule panel shows the next run and the last skip reason.

Projects also have regional context: market (country/territory), response language,
currency and regional timezone. With no explicit project region, new manual and
scheduled runs use suggested defaults for a recognized schedule timezone (for
example, `Europe/Amsterdam` suggests Netherlands, `nl-NL` and EUR). UTC, fixed
offsets and unmapped zones have no inferred market. **Edit project → Set explicit
project region** overrides these suggestions; **Use timezone defaults** prefills
the editable fields. Changing the schedule's timezone never overwrites an explicit
project region. Scheduling timezone still determines when the run starts.

The project card and new-run modal preview the effective context. Each run saves
its own region snapshot, so later settings changes cannot relabel old responses.
All providers receive regional instructions; OpenAI and Claude also receive country
and timezone search hints, and Perplexity receives country and supported language
hints. Gemini uses the shared instructions, including in native batch requests.
Regional instructions ask for local offers and transparent currency, VAT/tax,
billing-period and date qualifications, without inventing or silently converting
prices. They guide model/search behavior; they do not relocate the API server or
guarantee local prices. Website requests send the saved language preference, but
IP-based localization and cookies can still affect returned content. Use a suitable
regional brand URL where available; same-origin fetching restrictions still apply.
With internal links enabled, the fetcher prioritizes an advertised same-origin
`hreflang` alternative for the requested market before ordinary child links. It
keeps the existing one-level crawl and 20-page budget; it never invents locale URLs
or fetches another origin. Snapshots record the requested language, returned HTML
and HTTP languages, final URL and advertised locale links. These are capture
diagnostics, not proof of local billing. Cheerio parses server HTML and cannot
execute a currency selector, authenticate at checkout or relocate the server.
Extraction and review retain the saved market context and are instructed not to
treat unlike-market prices as contradictions merely because their amounts differ.
Requested currency and language are audience preferences, not website requirements.
New recommendations must reference eligible claim IDs from their own review batch.
Website corrections require verified contradictory quotations corroborated by another
captured page on the brand origin. A captured USD page for an NL/EUR audience alone
cannot justify currency conversion, local-price or VAT changes. Regional uncertainty
uses fixed, conditional verification guidance, labelled **Verification needed**;
unsupported proposals are retained in ignored-reference diagnostics. These checks
add no analysis requests. Historical recommendations retain their saved wording;
rerun analysis of saved responses to generate recommendations under the new policy.

When a regional pricing request has no verified local offer, the interface shows
informational regional-pricing tags and a compact general notice. This does not
change factual scores, provider verdicts, or run/analysis completion status.
Provider and run incompleteness still reflects missing responses, extraction or
review failures, incomplete factual coverage, and failed website fetches.
The existing evidence-review request assesses regional
pricing separately; verification requires a captured, same-origin quotation for
the relevant offer that explicitly establishes the requested market and currency.
A country heading or market label can apply to the price card below it; country,
offer and price need not occur in a single sentence. The saved quotation retains
that surrounding context so later display checks can verify it too. Matching
language, a bare dollar sign or EUR elsewhere on a page is insufficient.
The model judges offer relevance; local checks verify the quote, origin, market
and currency signals. Ambiguous cases remain incomplete. This adds no model
requests. Legacy results without regional verification retain their factual scores
and receive the same informational regional tags; original saved outputs are
retained. Historical regional-only warnings are removed from derived error fields,
and a regional-only partial status becomes completed when the saved diagnostics
establish successful processing. Ambiguous histories keep their saved status.
Displayed regional flags and their informational notices are recomputed
using current validation rules; availability-only statements and unspecified VAT
disclosures do not invalidate a verified price. Actual free-offer claims still
require evidence. Reanalyse saved responses to produce a new model assessment.

**New project / Edit project → Competitor brands** accepts names separated by
semicolons, for example `OpenAI; Google; Perplexity`. Empty entries are ignored;
whitespace is normalized and duplicate names are removed case-insensitively.
Track up to 30 names of up to 400 characters each. The project's own brand cannot
also be a competitor. Clearing the field removes competitors from future runs.
Manual and scheduled runs snapshot the configured list, so editing a project never
changes an earlier run's tracked brands. Older runs without a list show no tracked
competitors.

Each response shows competitor mentions beside brand mentions, with per-brand
counts and the exact matched text/character positions. Matching is literal,
case-insensitive and tolerant of whitespace; it excludes longer-word substrings,
URLs, bare domains, email addresses, prompts and search-result metadata. Each
configured name is counted independently, including overlapping names. Successful
answers show zero for configured names that do not occur; failed answers show
unavailable. Detection runs locally on saved response text, adds no AI requests,
and does not inject competitor names into provider prompts or expand website fetching.

Scheduling runs inside the existing database worker. Keep the app/worker running
and the host machine awake; the browser tab can be closed. The local setup does
not install an OS service or deploy a cloud scheduler.

Reanalysis reuses the saved provider answers; it does not rerun their original
prompts. It fetches website pages again and makes new, billable analysis-model
requests. Website content and model output can change between executions, so
comparisons are not controlled experiments. Each execution retains its settings,
captured pages, analysis, usage, timings and errors. The displayed analysis time
includes page collection and claim analysis, excluding original provider requests.
Individual extraction calls and evidence-review batches can overlap, so their
times should not be added to estimate wall-clock execution time. Execution details
record each review batch's candidate count, duration, usage and any failure.

The database migration groups existing runs into projects by their stored brand
name and website and preserves their saved analysis as historical executions.
Project prompt defaults are initialized from each project's latest run without
changing that run or its history. Timings and step details that were never recorded
remain unavailable.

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

The project API validates brand name and website (maximum 400 characters). Run
creation requires an active project, 1–10 nonempty prompts (maximum 6,000 characters
each), and at least one provider. A worker atomically claims the queued run. Providers run concurrently; online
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
  same origin form the deduplicated direct-page seed set for each analysis. When
  enabled, internal links from successfully fetched seed pages are fetched in one
  additional pass. Links on those additional pages remain metadata and are never
  followed. Seeds have priority within the shared 20-page budget; duplicate child
  URLs are fetched once and retain their originating seed URLs. Snapshot depth
  distinguishes direct pages from one-level internal links. Origin includes scheme,
  hostname and port: subdomains, `www` variants and HTTP/HTTPS variants are separate
  origins. Third-party source mappings remain visible as ignored metadata but never
  enter page fetching or evidence analysis. Raw AI response text stays intact.
- The response view links known brand-origin citation markers and provides an
  expandable source list. External, unknown or ambiguous markers remain text.
  Older responses without saved mappings are identified explicitly; their original
  marker-to-URL associations cannot be reliably reconstructed from marker text.
- Every answer also has deterministic brand-mention counts and original text
  offsets. Brand names match literally, case-insensitively and with word boundaries;
  whitespace may vary. Website mentions match full URLs on the configured origin
  or its exact bare hostname. Names inside URLs, domains and email addresses are
  not counted again as name mentions. These are textual matches, not semantic
  entity recognition; prompts and source-list metadata do not create mentions.
- Cheerio extracts title, description, H1–H3, readable text, JSON-LD, canonical URL,
  Open Graph metadata, product/service text, internal links and robots directives.
- Requests reject private/reserved IPs, block redirects outside the brand origin,
  recheck allowed redirects, and pin the validated
  DNS result. Limits: 20 fetched pages/analysis, 1.5 MB HTML/page, 20,000 text characters,
  12 seconds/request and four redirects. JavaScript-only pages are not rendered.
  Fetch failures and truncation remain visible. Websites are not repeatedly fetched
  for each prompt in the same run.
- ChatGPT first extracts factual claims independently from each successful provider
  response, including uncited product, feature and pricing claims. Extraction focuses
  on the target brand and plausible related products; clearly unrelated competitors
  are excluded. Captured same-origin page URLs and titles provide naming context,
  without supplying page-body evidence. Uncertain product ownership is deferred to
  independent review. Extraction selects a supplied response-passage ID; the server
  resolves it to the original provider text, preserving Markdown, capitalization
  and qualifiers without asking the model to copy or abbreviate quotations.
  The original response context is preserved within the configured size limit;
  sections are not discarded merely because their product names omit the brand.
  Each candidate must identify a concrete, falsifiable verification criterion.
  Mixed sentences contribute only their factual assertions, without subjective
  praise or suitability judgments.
- The separate review pass independently checks each candidate ID for factual
  eligibility and target relevance, then compares it with captured brand pages.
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
  (at most two concurrently) plus review batches of at most ten candidates, with
  at most two review requests running concurrently. All calls are included in
  analysis usage. Each request has a 180-second timeout. If a batch fails, other
  completed batches are retained; only its unreviewed candidates remain unscored.
- Extraction requests use a 16,000-token output budget and low reasoning effort.
  The budget includes both reasoning and structured output, so it is larger than
  the provider answer being analysed. Extraction asks for concise criteria and
  passage IDs rather than generated quotations. Length-limited results are never
  treated as complete, even if they contain parseable JSON. Analysis diagnostics
  retain text-output and reasoning-token counts when the provider supplies them;
  both are already included in output-token totals and cost estimates.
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
  The provider-facing review schema requires every field, including regional
  pricing (use `not-applicable` for unrelated claims); historical results may omit
  newer fields. Adapter-level tests check the actual strict JSON schema sent to
  OpenAI. Schema rejections have a specific diagnostic without exposing raw
  provider error bodies or request contents.
- Evidence review returns one result per candidate ID. Each result references IDs
  of exact passages supplied from captured brand pages; the server resolves those
  references to the original URL and quotation. The model cannot abbreviate a
  quotation or combine several candidates into a shared verdict. Unknown passage
  IDs and duplicate candidate results are reported as incomplete review coverage.
  Passages overlap at boundaries and share a 50,000-character budget, with unused
  space from short pages redistributed to longer ones. Different assertion wording
  retains independent evidence and provider-specific quantities, scope and
  qualifiers. Exact duplicate assertions are consolidated in code after review.
  The independent review also classifies target-brand/product relevance from the
  provider's assertion and captured context. A product name need not literally
  contain the configured brand name; competitor-only assertions are excluded and
  uncertain ownership remains unreviewed. Website content cannot introduce a claim
  absent from the provider's original quotation.
- Claims retain outcomes and verdicts per provider as well as an overall result.
  Provider rollups show outcome/verdict counts and preserve each source's evidence.
  Conflicts take precedence over inconclusive results in the outcome rollup;
  differing claim verdicts produce a Mixed rollup. Providers with no claims or
  incomplete analysis have no aggregate verdict. Older claims without separate
  source assessments fall back to their saved claim evidence.
- Price comparisons exclude evidence clearly belonging to a different market,
  using captured country context corroborated by the page's returned locale or
  regional URL. Explicit foreign-market claims retain their own factual scope.
  Matching captured factual support can establish regional coverage even when
  the model labels it incomplete; amount, currency, billing period and market
  checks still apply separately for each provider.
- Supports = 100%, Contradicts = 60%, Mixed = 30%, Nothing relevant = 0%, as specified.
  Supporting and contradicting evidence together produce Mixed/Conflicting.
  The provider evidence score is the mention-weighted mean, not a probability that
  the answer is correct or applicable to a requested market. The confirmed-mention
  percentage is separate: confirmed mentions divided by extracted mentions.
- Accurate overrides score 100%; Inaccurate overrides score 0%; clearing the override
  restores the evidence verdict. Original evidence and outcomes remain available.
- “Needs Update” means a brand-page quotation conflicts with corroborating evidence
  on another page of the same brand origin and warrants human review. An AI claim
  alone cannot establish that the website is wrong. Missing citations never imply falsehood.
  Verbatim checking proves a quotation exists, not that a website or model is correct.
- Run totals combine provider usage with the selected analysis execution's tokens.
  Analysis history lists token usage and wall-clock time separately for each
  execution, including the extraction and evidence-review phases. Provider durations exclude
  analysis. Known models use the dated price catalog in `pricing.ts`; per-million
  input/output/cache USD settings override catalog rates, including batch settings.
  Missing token counts or unknown model prices remain unavailable rather than zero.
  Saved runs with usage but no cost receive an estimate at read time. Assumptions
  about missing cache/location details are visible in cost tooltips. These estimates
  omit search/tool fees and infrastructure costs unless a provider explicitly reports
  an inclusive cost; they are not a billing statement.
- Expand an analysis-history execution to see separate extraction and evidence-review
  cost summaries, descriptions of their inputs and outputs, and per-request token
  usage and estimated USD charges. Review sends the website excerpts with every
  batch, so additional page content can affect the cost of each review request.
  Stage totals include known charges for failed requests; incomplete costs show a
  known subtotal and a missing-cost count. Missing or legacy step records never
  imply free analysis. Stage elapsed time accounts for overlapping requests, and
  running executions show only finished requests. Viewing this breakdown uses saved
  records without rerunning the models or repricing historical estimates.

## Data and architecture

`src/features/visibility` separates provider adapters, website fetching, analysis,
scoring, input validation, persistence, execution and UI components. `src/theme`
is the shared Ant Design theme. Route handlers contain request validation and
transport concerns; application logic lives in the feature modules.

Prisma models: `VisibilityProject`, `VisibilityRun`, `AnalysisExecution`,
`ProviderResult`, `WebsiteSnapshot`, `VisibilityClaim`, and `ClaimMention`.
The claim-mention table includes brand name, brand URL, cited URL,
prompt, provider and quoted response text. Hash indexes accommodate long URLs and
quotes. Snapshots and original provider outputs are JSON; claims and occurrences
have independent rows so review overrides persist reliably. Analysis executions
retain the request configuration, captured page data, result, usage, durations and
per-step errors; historical claims and review overrides remain linked to their
execution. Archiving changes project availability without deleting these records.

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
