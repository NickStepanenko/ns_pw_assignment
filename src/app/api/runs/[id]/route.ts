import { getRun } from "@/features/visibility/repository";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const run = await getRun((await context.params).id);
    return run
      ? Response.json(run)
      : Response.json({ error: "Run not found." }, { status: 404 });
  } catch {
    return Response.json(
      { error: "Cannot load run. Check the database connection." },
      { status: 503 },
    );
  }
}
