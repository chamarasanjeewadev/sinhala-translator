import { protectedResourceMetadata } from "@/lib/api/oauth";

// RFC 9728: clients try /.well-known/oauth-protected-resource/api/mcp first, then the root form.
export async function GET(request: Request, { params }: { params: Promise<{ path?: string[] }> }) {
  const { path } = await params;
  if (path && path.join("/") !== "api/mcp") return new Response(null, { status: 404 });
  return Response.json(protectedResourceMetadata(new URL(request.url).origin), {
    headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=3600" },
  });
}
