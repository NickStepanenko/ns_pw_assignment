import { getProviderCapabilities } from "@/features/visibility/providers";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET() {
  return Response.json({ providers: getProviderCapabilities() });
}
