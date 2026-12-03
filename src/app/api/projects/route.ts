import { createProject, listProjects } from "@/features/visibility/projects";
import { projectInputSchema } from "@/features/visibility/validation";
import {
  errorResponse,
  isSameOrigin,
  readJson,
} from "@/features/visibility/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    return Response.json({ projects: await listProjects() });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot load projects. Check the database and migrations.",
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
  const parsed = projectInputSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: parsed.error.issues.map((issue) => issue.message).join(" ") },
      { status: 400 },
    );
  try {
    return Response.json(await createProject(parsed.data), { status: 201 });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot create this project. Check the database and migrations.",
    );
  }
}
