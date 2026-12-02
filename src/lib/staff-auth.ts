import { NextRequest, NextResponse } from "next/server";
import {
  isDemoMode,
  verifySessionToken,
  type SessionScope,
} from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";
import { getDemoState } from "@/lib/demo-store";

export async function getCurrentPinVersion(): Promise<number> {
  if (isDemoMode()) {
    return getDemoState().settings.pin_version;
  }
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("shop_settings")
      .select("pin_version")
      .limit(1)
      .single();
    if (error || !data || typeof data.pin_version !== "number") {
      return 1;
    }
    return data.pin_version;
  } catch {
    return 1;
  }
}

export async function hasValidSession(
  request: NextRequest,
  scope: SessionScope = "staff"
): Promise<boolean> {
  const cookieName = scope === "kiosk" ? "kiosk_session" : "staff_session";
  const token = request.cookies.get(cookieName)?.value;
  if (!token) return false;
  const pinVersion = await getCurrentPinVersion();
  return verifySessionToken(token, scope, pinVersion);
}

// Verifies staff (or kiosk) session cookie and returns parsed JSON body
export async function verifyStaffRequest(
  request: NextRequest,
  requiredScope: SessionScope = "staff"
): Promise<{ error?: NextResponse; body?: Record<string, unknown> }> {
  const valid = await hasValidSession(request, requiredScope);

  if (!valid) {
    return {
      error: NextResponse.json(
        { error: "Not authenticated. Please log in again." },
        { status: 401 }
      ),
    };
  }

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return {
      error: NextResponse.json(
        { error: "Invalid request body" },
        { status: 400 }
      ),
    };
  }

  return { body };
}
