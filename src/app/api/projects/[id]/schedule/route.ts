import {
  getProjectSchedule,
  saveProjectSchedule,
} from "@/features/visibility/schedules";
import { scheduleInputSchema } from "@/features/visibility/validation";
import {
  errorResponse,
  isSameOrigin,
  readJson,
} from "@/features/visibility/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    return Response.json({
      schedule: await getProjectSchedule((await context.params).id),
    });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot load the project schedule. Check the database connection.",
    );
  }
}
export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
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
  const parsed = scheduleInputSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: parsed.error.issues.map((issue) => issue.message).join(" ") },
      { status: 400 },
    );
  try {
    return Response.json({
      schedule: await saveProjectSchedule(
        (await context.params).id,
        parsed.data,
      ),
    });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot save the project schedule. Check the database connection.",
    );
  }
}
