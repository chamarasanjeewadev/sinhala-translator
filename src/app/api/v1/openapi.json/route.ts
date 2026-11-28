import { NextResponse } from "next/server";
import { OPENAPI_SPEC } from "@/lib/api/openapi";

export function GET() {
  const res = NextResponse.json(OPENAPI_SPEC);
  res.headers.set("Cache-Control", "public, max-age=3600");
  return res;
}
