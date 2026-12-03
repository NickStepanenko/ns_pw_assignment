import { archiveProject, updateProject } from "@/features/visibility/projects";
import {
  errorResponse,
  isSameOrigin,
  readJson,
} from "@/features/visibility/http";
import { projectUpdateSchema } from "@/features/visibility/validation";
export const runtime = "nodejs";
export async function PATCH(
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
  const parsed = projectUpdateSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: parsed.error.issues.map((issue) => issue.message).join(" ") },
      { status: 400 },
    );
  try {
    return Response.json(
      await updateProject((await context.params).id, parsed.data),
    );
  } catch (error) {
    return errorResponse(
      error,
      "Cannot update this project. Check the database connection.",
    );
  }
}
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request))
    return Response.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
  try {
    return Response.json(await archiveProject((await context.params).id, true));
  } catch (error) {
    return errorResponse(
      error,
      "Cannot archive this project. Check the database connection.",
    );
  }
}
