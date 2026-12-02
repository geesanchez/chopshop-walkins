import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest) {
  let scope: "staff" | "kiosk" | "all" = "staff";
  try {
    const body = (await request.json()) as { scope?: string };
    if (body.scope === "kiosk" || body.scope === "all") {
      scope = body.scope;
    }
  } catch {
    // Default to clearing staff session
  }

  const response = NextResponse.json({ success: true });
  const clearOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict" as const,
    path: "/",
    maxAge: 0,
  };

  if (scope === "staff" || scope === "all") {
    response.cookies.set("staff_session", "", clearOpts);
  }
  if (scope === "kiosk" || scope === "all") {
    response.cookies.set("kiosk_session", "", clearOpts);
  }

  return response;
}
