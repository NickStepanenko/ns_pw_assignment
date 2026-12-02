import { createRun, listRuns } from "@/features/visibility/repository";
import { runInputSchema } from "@/features/visibility/validation";
import { isSameOrigin, readJson } from "@/features/visibility/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return Response.json({ runs: await listRuns() });
  } catch {
    return Response.json(
      {
        error:
          "Cannot load runs. Start PostgreSQL and apply database migrations.",
      },
      { status: 503 },
    );
  }
}
export async function POST(request: Request) {
  if (!isSameOrigin(request))
    return Response.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
  let payload: unknown;
  try {
    payload = await readJson(request);
  } catch {
    return Response.json(
      { error: "Send a JSON request smaller than 100 KB." },
      { status: 400 },
    );
  }
  const parsed = runInputSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: parsed.error.issues.map((issue) => issue.message).join(" ") },
      { status: 400 },
    );
  try {
    const run = await createRun(parsed.data);
    return Response.json({ id: run.id }, { status: 202 });
  } catch {
    return Response.json(
      {
        error:
          "Cannot save this run. Check the database connection and migrations.",
      },
      { status: 503 },
    );
  }
}
