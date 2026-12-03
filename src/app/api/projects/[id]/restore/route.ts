import { archiveProject } from "@/features/visibility/projects";
import { errorResponse, isSameOrigin } from "@/features/visibility/http";
export const runtime = "nodejs";
export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!isSameOrigin(request))
    return Response.json(
      { error: "Cross-origin requests are not allowed." },
      { status: 403 },
    );
  try {
    return Response.json(
      await archiveProject((await context.params).id, false),
    );
  } catch (error) {
    return errorResponse(
      error,
      "Cannot restore this project. Check the database connection.",
    );
  }
}
