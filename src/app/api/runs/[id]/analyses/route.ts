import { queueAnalysis } from "@/features/visibility/analysis-execution";
import { analysisInputSchema } from "@/features/visibility/validation";
import {
  errorResponse,
  isSameOrigin,
  readJson,
} from "@/features/visibility/http";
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
  let payload: unknown;
  try {
    payload = await readJson(request);
  } catch {
    return Response.json(
      { error: "Send a JSON request smaller than 100 KB." },
      { status: 400 },
    );
  }
  const parsed = analysisInputSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: "Choose whether to include internal links." },
      { status: 400 },
    );
  try {
    const execution = await queueAnalysis(
      (await context.params).id,
      parsed.data.includeInternalLinks,
    );
    return Response.json({ id: execution.id }, { status: 202 });
  } catch (error) {
    return errorResponse(
      error,
      "Cannot queue this analysis. Check the database connection.",
    );
  }
}
