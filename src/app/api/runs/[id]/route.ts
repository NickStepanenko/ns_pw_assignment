import { getRun } from "@/features/visibility/repository";
import { errorResponse } from "@/features/visibility/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const run = await getRun(
      (await context.params).id,
      new URL(request.url).searchParams.get("executionId") ?? undefined,
    );
    return run
      ? Response.json(run)
      : Response.json({ error: "Run not found." }, { status: 404 });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot load run. Check the database connection.",
    );
  }
}
