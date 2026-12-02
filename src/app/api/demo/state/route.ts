import { NextRequest, NextResponse } from "next/server";
import { isDemoMode } from "@/lib/pin-hash";
import { getPublicDemoSnapshot, resetDemoState } from "@/lib/demo-store";

export async function GET(request: NextRequest) {
  if (!isDemoMode()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const includeBarbers =
    request.nextUrl.searchParams.get("includeBarbers") !== "false";
  return NextResponse.json(getPublicDemoSnapshot(includeBarbers), {
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: NextRequest) {
  if (!isDemoMode()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  try {
    const body = (await request.json()) as { action?: string };
    if (body.action === "reset") {
      resetDemoState();
      return NextResponse.json({ ok: true });
    }
  } catch {
    // ignore
  }
  return NextResponse.json({ error: "Invalid action" }, { status: 400 });
}
