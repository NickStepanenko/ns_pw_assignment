# AI visibility dashboard

A single-page Next.js application that runs independent brand research prompts across
ChatGPT, Claude, Gemini and Perplexity, captures cited pages on the brand website,
and analyses factual claims against verbatim brand-page evidence. Projects own the
brand name, website, description, regional settings, prompt defaults and run history. Projects,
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

### Browse the database

Keep the app running and open another terminal in the project directory:

```bash
npm run db:studio
```

Prisma Studio opens at http://localhost:5555. It reads `DATABASE_URL` from `.env`
through `prisma.config.ts` and connects to the same PostgreSQL database as the app.
Only PostgreSQL needs to be running; Studio and the app can run independently.
If port 5555 is already in use, run `npm run db:studio -- --port 5556` instead.

| Table               | What to inspect                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------- |
| `VisibilityProject` | Brand details, prompts, competitors, regional settings and archive status.                    |
| `RunSchedule`       | Schedule settings, next run time and the last skip reason.                                    |
| `VisibilityRun`     | Run status, saved input, provider timings and native batch job references.                    |
| `ProviderResult`    | Original provider responses, sources, usage and detected brand/competitor mentions in `data`. |
| `AnalysisExecution` | Analysis history, token usage, costs, timings, snapshots and step diagnostics.                |
| `VisibilityClaim`   | Extracted claims, evidence and manual review overrides.                                       |
| `ClaimMention`      | Claim occurrences, provider response IDs and original quotations.                             |
| `WebsiteSnapshot`   | Captured website pages for the run; each analysis also retains its own snapshots.             |

Use the table filters to find a project or run by its ID. Refresh the table to see
new records as runs finish. Studio also allows editing and deleting records, so
changes made there affect the app's database directly. Press `Ctrl+C` in the Studio
terminal to close Studio without stopping the app.

# App description and explanation of design decisions

## Projects

Users can create a new project by filling in the following fields:

- Brand name - required, 400-character limit.
- Brand website - required, 400-character limit.
- Description - optional, 2000-character limit, helps users understand what information this project will collect and verify.
- Competitor brands - optional, up to 30 names separated by semicolons, a simple list of competitors to find mentions of within AI provider responses.
- Regional context - optional, fields: Target market, Response language, Preferred currency, values that will be used as a system context with every API request to the API providers.
- Project prompts - up to 10 prompts, 6000-character limit for each, a list of project-specific prompts. This list is used for default values for manual runs and scheduled runs.

Users might archive a project - to avoid losing the data, I made a decision to not delete projects and all the information linked to them in order to not lose potentially valuable information. Archived projects do not execute scheduled runs after archiving confirmation.

### Scheduled runs

Users can set a scheduled run for a project using project-specific prompts saved in the project settings. The schedule might be paused and resumed at any time.

Schedule settings allow users to set up a daily, weekly or monthly frequency, the time of the run, timezone and AI providers.

### Run details

Detailed description of the last run. Users can switch between different runs using the Run history select dropdown (runs are sorted by creation time, newest first). Saved runs preserve their settings, and historical analyses retain their own claims and captured evidence.

The Run details area contains all the information: brand and website, regional context, competitor brands list, selected AI providers and models, and the list of prompts used for this run.

## New run

Allows users to execute the AI visibility checkup manually. Manual runs and scheduled runs are separated by an extra field in the database - this might be helpful in the future for reports and analytics.

Each new run is queued into the list of runs to execute and waits for the previous run to complete.

Users can set AI providers for a manual run and replace the prompts list with their own prompts unique to this manual run. Project-specific prompts are set by default for each new run. Both the UI and API check for data completion before execution.

After the user clicks on the Run analysis button, a new execution job appears in the queue and starts working as soon as the previous active run completes.

The runs list updates every second while a run is active, which allows users to see the provisional execution results and detailed information about each step.

## Run steps

### Step 1 - Sending prompts to AI providers

In order to avoid potential context contamination, prompts will be executed separately for each provider. The trade-off here is focused on preserving the quality of the output in exchange for additional token usage.

Each prompt will be executed together with system information about the preferred currency, target market and response language to achieve better quality and authenticity of the AI provider response.

For each AI provider, the models chosen to keep costs down to avoid unnecessary resource allocation.

AI providers run simultaneously in independent queues for a faster response. Ordinary prompt requests within each provider run sequentially.

### Step 2 - Fetching brand website data

To validate the claims extracted from the AI providers' output, the app fetches data from the client website and any same-origin pages cited in the AI providers' output. Also, if the website contains an internal links list, those links will be added for data fetching. Internal links are fetched only one level deep in this app.

### Step 3 - Claim extraction

In order to filter claims from any irrelevant data - opinions, suggestions, other brand claims, questions asked in the output - the app sends the AI provider outputs to an analysis model (in this example, I'm using the ChatGPT API as the analysis provider). Only factual claims will be extracted from AI provider outputs.

Claim extraction requests will be sent for each prompt output separately, with up to two requests running at the same time. Each request has independent response context. The trade-off here is simple as well - better traceability, execution pipeline stability and quality of output in exchange for increased token usage and increased cost.

### Step 4 - Final analysis

For the final analysis, the app sends the fetched brand website and cited links data to the analysis model together with claims collected in the previous steps to check all the claims and detect any false claims, inconsistencies and information gaps on the client website.

Because the claims list might be long, I've made a decision to send claims in batch requests, with up to 10 candidates per analysis request. Analysis execution order will be displayed in the UI together with detailed information about each run (token usage, cost, execution time, result).

Successful responses and completed analysis batches remain available when another request fails.

## Results area

The Results area provides extended information about the execution results. At the top of the page, users can see the execution details - total tokens, estimated run cost, distinct claims and page snapshots fetched. Also, there is a separate area for run notices providing some additional valuable information collected during the analysis.

Below the run information, users can see a table with detailed information about each AI provider run - prompts completed, execution time, tokens spent for all requests, estimated costs in USD, outcome/verdict, final score and % of accurate mentions. Accurate mentions means confirmed or manually approved mentions divided by all evaluated claim mentions.

Also, a "Local price unverified" warning sign with a popup will appear if the requested regional prices cannot be verified from the captured website evidence.

The Final score is calculated separately for each AI provider:

$$
\text{Final score} =
\frac{\sum_{i=1}^{n}(m_i \times s_i)}
     {\sum_{i=1}^{n}m_i}
$$

Where:

- \(n\) is the number of evaluated claims.
- \(m_i\) is the number of mentions of claim \(i\) by this provider.
- \(s_i\) is the claim score: Supports = 100, Contradicts = 60,
  Mixed = 30, Nothing relevant = 0.

Manual reviews override the evidence score: Accurate = 100, Inaccurate = 0.
Clearing a review restores the evidence score.

Within each claim, identical quotations from the same response count once,
even when linked to multiple citations.

The result is rounded to two decimal places and displayed to one.
Incomplete coverage uses evaluated claims only and shows a Partial label.
With no evaluated claims, the interface displays "0% - No evaluated claims".
Regional-pricing warnings do not affect the score.

The last row of the table contains information about the analysis execution.

Below the table, users can find four tabs with information about the final analysis:

### Analysis & claims

Final analysis execution response.

- Analysis message provided with summary information about the collected analytics data. Might be empty in some cases (empty analysis data, no conflicts or inconsistencies found).
- Brand claims - a full list of claims extracted from model outputs represented as a dropdown element. Clicking on that element reveals information about the claim collected, its relevance, the number of times it was mentioned and the regional pricing verification message. Users can mark each claim Accurate or Inaccurate and evaluate the claim as correct or wrong, which will affect the final score for the model. The area below provides information about the website evidence found and mentions made in the AI provider outputs. Website links are added as well to help users find the information mentioned in the evidence.
- Prioritised recommendations - a list of recommendations address problems supported by website evidence. Provided with a priority evaluation to help users understand the significance of each recommendation.

### Responses

A list of each response for each prompt sent to AI providers with detailed information and execution status.

Each response is provided with extended information about the model used, tokens spent on the request, request time, estimated cost and brand/competitor brand mention counters.

Depending on the results, two collapse elements appear: brand and competitor brand mentions with line numbers from the response.

Below the brand mentions area, users can find the full output from the model formatted in Markdown.

### Website evidence

A list of data fetched from the brand website, collected internal links and cited same-origin resources.

Each list collapse item contains filtered information from the website in order to optimize the final analysis process and avoid spending input tokens on irrelevant information from the website, such as SVG images, cookie banners, scripts, stylesheets, tracking code, repetitive navigation and unrelated markup. Below the collected information, users can find extracted page text as well.

### Analysis history

A list of executions of steps 2, 3 and 4 in one process. Above the executions list, users have two elements: an option to include/exclude internal links from the brand website and a button to run the analysis again using the same original AI provider output.

The executions table provides extended information about the analysis process and updates the status and metrics during execution in live mode.

Each execution is provided with a detailed description of the analysis made, cost estimation, execution time, website fetching time and tokens spent overall on the analysis execution.

Each step appears in the list below the execution information. For each step, users can check the timestamps, total execution time, tokens spent (provided with a detailed token usage description in a popup message), estimated cost and status of the analysis step.

## Database

The database stores data in the `jsonb` format in the following fields:

- [AnalysisExecution] analysis - the result of each analysis execution.
- [AnalysisExecution] events - recorded events during the analysis execution, containing data about the claim extraction process and final evidence review.
- [AnalysisExecution] request - saved settings for each analysis execution, including the analysis version, brand, regional information, response IDs and internal-link setting.
- [AnalysisExecution] snapshots - an array of captured brand website pages, including cited pages from the same origin.
- [AnalysisExecution] usage - token usage and estimated cost for the analysis execution.
- [ProviderResult] data - the AI provider response in the app's format, including the original answer text, source references, usage and detected mentions.
- [VisibilityClaim] data - a claim analysis object with the information collected and processed during analysis.
- [VisibilityProject] region - regional information for the specific project.
- [VisibilityRun] analysis - the most recently published analysis result for the run; earlier results remain in their analysis execution records.
- [VisibilityRun] input - saved settings for each run, including the brand, prompts, AI providers, competitors and regional information.
- [VisibilityRun] providerDurations - execution time per AI provider.
- [VisibilityRun] batchJobs - native batch job references, including the provider, route and job ID.

The benefit of storing the original answer text and captured website data is having the ability to regenerate derived data for each run if we decide to change the data storage model. Old runs could be aligned with the new data format: missing entries could be generated from the saved data, and existing entries could be enriched with new data or regenerated. This would require a migration or reprocessing step and would be limited to the information we saved.

Also, in some cases, such as token usage, it's convenient to store this information in a single JSONB field instead of creating multiple fields with numeric data. The app currently reads this information per execution, so it doesn't need separate indexes for these values. JSONB supports indexing, and we can revisit the structure and indexes when adding token usage and cost analytics across runs.

## Future improvements

If I had one more week to work on the app, I would add the following:

- Model and reasoning effort selection - allow users to control the quality of checkups by choosing the model and reasoning effort where supported. Show estimated input and output costs per 10,000 tokens for each provider.
- Claim analytics - charts and tables to compare results over time:
  - Overall output quality per model for scheduled runs.
  - Number of claims per scheduled run, with clickable chart points to show the claims from the selected run.
  - A list and chart of claims made by AI providers, with the number of mentions per day.
  - Token usage per model and per run, grouped by day.
  - Cost per model and per run, grouped by day, with the final analysis cost shown separately.
  - Run duration per AI provider per day.
- Brand product alias mapping - connect different names of the same product to improve mention detection.
- Brand website fetching and caching - fetch all discoverable same-origin links from the brand website and cache the collected data for reuse between runs.
- Run queue management and cancellation - show queued runs and allow users to remove a queued run or stop an active run.
- Custom parameters for scheduled runs - allow each schedule to use its own prompts and competitor brands.
- Own analysis model - replace the current analysis model with my own model for claim extraction and final analysis.
- Clickable brand mentions - clicking on a detected brand mention should move the page to the exact part of the original response.

## Skipped functionality from technical assignment doc

- "Leans confirmed" / "leans conflicting" when related pages hint without stating it.
- Check hsitory per claim. That's one of the subjects for my future implementations list.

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

**Note**: following sections written by the AI (CODEX with GPT-6 Astra model Ultra effort) based on my initial note (attached to the email) and step-by-step improvements of the app throughout development process.

### Google Cloud quota troubleshooting

Gemini uses the `aiplatform.googleapis.com` service. Match this service ID if the
console labels differ between Agent Platform and Vertex AI. Confirm the failed
provider, model and location in the saved response before adjusting quotas.

- For an HTTP 429 quota/rate-limit failure, open **IAM & Admin → Quotas & System
  Limits**, select the application project, and filter by the
  `aiplatform.googleapis.com` service, model and location. Request an increase for
  an adjustable limit that is zero or insufficient. Some models use shared capacity
  instead of an adjustable quota; for those, use the global endpoint where supported and retry later with smoother
  request traffic. A missing quota-project setting is a different issue.
- Claude now uses Anthropic directly, so Google Cloud Claude quotas do not apply.
  Check Anthropic billing and rate limits for direct Claude failures.
- A service account, including an impersonated one, normally uses its owning
  project for quota unless a quota project is explicitly supplied. An absent
  `quota_project_id` in its credential file does not establish a quota error.
  Confirm the credential type, effective quota project and required permissions
  before changing credentials; quota-project configuration is separate from
  increasing model capacity.
- The application preserves a general error for a rejected request, so older saved
  failures may not include the exact quota metric. Use the provider console to
  check the relevant model's limits; do not assume every 429 means a zero limit.

See Google's [quota configuration](https://docs.cloud.google.com/docs/quotas/set-quota-project),
[model quotas](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/quotas),
and [429 troubleshooting](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/deploy/error-code-429).

## Execution and batches

The project API validates brand name and website (maximum 400 characters). Run
creation requires an active project, 1–10 nonempty prompts (maximum 6,000 characters
each), and at least one supported provider. Each worker processes queued runs one
at a time and atomically claims a run before execution. Providers run concurrently;
online requests within each provider are sequential and have independent prompt
context. Each response is saved as it finishes, including individual failures.

The worker checks for due schedules every 15 seconds, including while a provider
request is running. The browser does not need to stay open. Archiving a project
pauses its schedule and skips its queued scheduled runs, retaining those runs as
failed records with an explanation. Work already running can finish. Restoring a
project leaves its schedule paused until the user resumes it.

`BATCH_MODE=auto` uses native batches for multiple prompts where the configured
route supports them. OpenAI and Anthropic use their direct native batch APIs.
`BATCH_MODE=off` uses ordinary requests for every provider. Single-prompt runs and
Perplexity always use ordinary requests, including when batch mode is enabled.
Gemini Vertex batches require an existing `VERTEX_BATCH_BUCKET`, region and storage
permissions; without a bucket Gemini uses independent online requests. Batch job references are
persisted before polling. Timeouts request cancellation and preserve available
completed outputs, without resubmitting online. Async batch turnaround can exceed
the default ten-minute polling limit; adjust `BATCH_TIMEOUT_MS` as appropriate.
GCS batch input/output objects remain in your bucket; configure a retention/lifecycle
policy appropriate for the research data.

Native provider batches are separate from the final analysis, which groups up to
ten claim candidates into each ordinary review request.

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
- The configured OpenAI analysis model (`ANALYSIS_MODEL`) first extracts claim
  candidates independently from each successful provider response, including
  uncited product, feature and pricing claims. Extraction focuses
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
  Only candidates classified as factual and relevant by the review model enter
  the claims list and scoring. These classifications remain model judgments.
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
  at most two review requests running concurrently. Reported extraction and review
  usage is included in analysis totals; unavailable usage remains unknown. Each
  model call has a 300-second timeout and allows one SDK retry for retryable errors.
  If a batch fails, other completed batches are retained; only its unreviewed
  candidates remain unscored.
- Extraction requests use a 16,000-token output budget and medium reasoning effort
  to separate independent facts and retain material conditions. This can use more
  reasoning tokens and time than low effort; actual usage remains recorded per step.
  The budget includes both reasoning and structured output. Extraction asks for
  concise criteria and passage IDs rather than generated quotations. Length-limited
  results are never treated as complete, even if they contain parseable JSON. Analysis diagnostics
  retain text-output and reasoning-token counts when the provider supplies them;
  both are already included in output-token totals and cost estimates.
- Extraction is bounded to 24,000 characters and 40 claims per response. Evidence
  review covers up to 160 claims, shared fairly across responses. Limits and
  extraction failures are reported through per-response coverage; zero extracted
  claims does not establish that a failed or incomplete response has no claims.
- The configured OpenAI analysis model returns a Zod-validated structured analysis.
  Website and model output are treated as untrusted evidence. Every retained
  evidence quote must be a verbatim substring of captured page text; every claim
  mention must be a verbatim substring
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
  The structured review schema restricts claim references to the exact IDs in
  that batch, preventing abbreviated or invented identities. Invalid structured
  output fails that batch while preserving successful batches.
  Review output is bounded to that batch's candidate count, concise explanations,
  at most six evidence passages per claim, and three recommendations per batch.
  These limits leave room for structured results within the 16,000-token output
  allowance; an actual output-limit stop still produces an incomplete batch.
  Passages overlap at boundaries and share a 50,000-character budget, with a
  12,000-character cap per page. Both limits include overlapping text. Unused space
  from short pages is redistributed to longer ones. Different assertion wording
  retains independent evidence and provider-specific quantities, scope and
  qualifiers. Exact duplicate assertions are consolidated in code after review.
  Review also receives each involved provider answer's bounded original excerpts
  once per batch, so governing introductions and table headers remain available.
  This source context establishes the assertion, never website evidence. Captured
  page timestamps identify when an observed price was seen; an answer's own
  verification-date note is provenance, not a requirement for an on-page date.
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
- Claims isolate independently checkable facts, including prices, storage and tax
  inclusion. Subjective recommendations in a table row are omitted from its price
  claim, while conditions such as market, billing period and checkout-total scope
  are preserved. Missing proof of a separate VAT assertion does not contradict a
  supported advertised price.
- Each new evidence decision includes an explanation displayed beside its exact
  quotation. A contradiction requires an explicit incompatible fact under
  comparable conditions; silence or missing qualifiers remain inconclusive. An
  individual passage cannot receive `Mixed`: that verdict is derived only from
  supporting and contradicting evidence. Historical decisions remain readable.
  The review also identifies unsupported aspects of each full claim across its
  selected evidence, including asserted parentheticals and qualifications. If any
  remain, the server downgrades `Supports` to `Nothing relevant` and explains the
  missing proof. Genuine contradictions remain conflicts. This enforces consistency
  with identified gaps; identifying those gaps remains a model judgment.
- Provider requests default to five minutes (`PROVIDER_TIMEOUT_MS=300000`).
  ChatGPT answers have a 16,000-token output allowance, shared by reasoning and
  visible text; other providers retain their 4,096-token allowance. New responses
  record their finish reason and output allowance. Responses cut short by an
  output limit, filtering or another unfinished condition retain their partial
  text, sources and usage, but show an error and are excluded from claim analysis.
  Historical responses without finish metadata cannot be diagnosed retroactively.
- Price comparisons exclude evidence clearly belonging to a different market,
  using captured country context corroborated by the page's returned locale or
  regional URL. Explicit foreign-market claims retain their own factual scope.
  Matching captured factual support can establish regional coverage even when
  the model labels it incomplete; amount, currency, billing period and market
  checks still apply separately for each provider.
- Supports = 100%, Contradicts = 60%, Mixed = 30%, Nothing relevant = 0%, as specified.
  Supporting and contradicting evidence together produce Mixed/Conflicting.
  The provider final score is the mention-weighted mean, not a probability that
  the answer is correct or applicable to a requested market. Accurate mentions
  separately show the percentage of evaluated mentions confirmed by evidence or
  marked accurate, excluding those marked inaccurate.
- Accurate overrides score 100%; Inaccurate overrides score 0%; clearing the override
  restores the evidence-based score. Provider totals update after saving; original
  evidence and outcomes remain unchanged. Incomplete coverage shows the available
  score with a Partial label. Providers without evaluated claims display 0% with
  “No evaluated claims”; this is an empty-state display, not an accuracy assessment.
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
scoring, input validation, persistence, execution and UI components. The UI uses
Ant Design's default theme through `src/app/providers.tsx`. Route handlers contain
request validation and transport concerns; application logic lives in the feature
modules.

Prisma models: `VisibilityProject`, `RunSchedule`, `VisibilityRun`,
`AnalysisExecution`, `ProviderResult`, `WebsiteSnapshot`, `VisibilityClaim`, and
`ClaimMention`.
Detected brand and competitor mentions are stored inside `ProviderResult.data`.
`ClaimMention` stores extracted claim occurrences, including brand name, brand URL,
cited URL, prompt, provider and quoted response text. Hashed URLs and claim
fingerprints keep unique-index keys small; these are not PostgreSQL hash indexes.
Snapshots and original provider outputs are JSON; claims and occurrences have
independent rows so review overrides persist reliably. Analysis executions
retain the request configuration, captured page data, result, usage, durations and
per-step errors; historical claims and review overrides remain linked to their
execution. Archiving changes project availability without deleting these records.

## Validation

```bash
npm run check              # TypeScript, ESLint, Prettier, architecture, Knip
npm test                   # provider, extraction, analysis and scoring tests; mocked AI
npm run test:e2e            # Chromium UI tests; mocked API responses
npm run build
```

For browser tests install Chromium with `npx playwright install chromium`, or use
an existing Chrome installation with `PLAYWRIGHT_CHANNEL=chrome npm run test:e2e`.
The browser tests start or reuse a Next.js server on port 3100. The test command
does not launch the worker.

Integration tests require a separate disposable PostgreSQL database with no worker
connected to it. Scheduler and recovery tests scan shared queues, so do not point
them at the database used by the running app. Create the test database and set
`TEST_DATABASE_URL` to its connection string, then run:

```bash
DATABASE_URL="${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to a disposable database first}" npm run db:deploy
DATABASE_URL="$TEST_DATABASE_URL" ISOLATED_INTEGRATION_TESTS=1 \
  node --conditions=react-server --import tsx --test --test-concurrency=1 tests/integration/*.test.ts
```

The `DATABASE_URL` overrides above apply only to those commands. The direct test
command adds `--test-concurrency=1` to avoid different test files processing each
other's scheduled fixtures. Some integration cases are skipped unless
`ISOLATED_INTEGRATION_TESTS=1` is set. Tests clean up their fixtures, but that does
not make them safe to run against the app's database.

Prisma's `effect` dependency is pinned to a patched 3.x release for
[GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw).
