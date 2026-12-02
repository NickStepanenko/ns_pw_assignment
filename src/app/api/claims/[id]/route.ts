import { getPrisma } from "@/lib/prisma";
import { overrideSchema } from "@/features/visibility/validation";
import { isSameOrigin, readJson } from "@/features/visibility/http";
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
    return Response.json({ error: "Invalid JSON request." }, { status: 400 });
  }
  const parsed = overrideSchema.safeParse(payload);
  if (!parsed.success)
    return Response.json(
      { error: "Choose Accurate, Inaccurate, or clear the override." },
      { status: 400 },
    );
  try {
    const result = await getPrisma().visibilityClaim.updateMany({
      where: { id: (await context.params).id },
      data: parsed.data,
    });
    return result.count
      ? Response.json({ ok: true })
      : Response.json({ error: "Claim not found." }, { status: 404 });
  } catch {
    return Response.json(
      { error: "Could not save claim override." },
      { status: 503 },
    );
  }
}
