import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { demoChangePin, getDemoState } from "@/lib/demo-store";
import { createSessionToken, hashPin, isDemoMode } from "@/lib/pin-hash";
import {
  matchesCurrentPin,
  readPinSnapshot,
  updatePinSnapshot,
  verifyStaffRequest,
} from "@/lib/staff-auth";
import { createServiceClient } from "@/lib/supabase/server";

const ChangePinSchema = z.object({
  currentPin: z.string().regex(/^\d{4,6}$/, "Current PIN must be 4–6 digits"),
  newPin: z.string().regex(/^\d{6}$/, "New PIN must be exactly 6 numeric digits"),
});

function changeError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

function updatedSession(pinVersion: number) {
  const token = createSessionToken("staff", pinVersion);
  const response = NextResponse.json({ success: true });
  response.cookies.set("staff_session", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 8 * 60 * 60,
  });
  return response;
}

export async function POST(request: NextRequest) {
  const { error: authError, body, pinVersion } = await verifyStaffRequest(request, "staff");
  if (authError) return authError;

  const parsed = ChangePinSchema.safeParse(body);
  if (!parsed.success) {
    return changeError("New PIN must be exactly 6 numeric digits", 400);
  }

  const { currentPin, newPin } = parsed.data;
  if (currentPin === newPin) {
    return changeError("New PIN must be different from current PIN", 400);
  }

  if (isDemoMode()) {
    if (getDemoState().settings.pin_version !== pinVersion) {
      return changeError("PIN settings changed. Please sign in again.", 409);
    }
    const result = demoChangePin(currentPin, newPin);
    if (!result.ok || result.pinVersion === undefined) {
      return changeError(result.error ?? "Could not change PIN", 401);
    }
    return updatedSession(result.pinVersion);
  }

  try {
    const supabase = createServiceClient();
    const snapshot = await readPinSnapshot(supabase);
    if (!snapshot) return changeError("PIN settings temporarily unavailable.", 503);
    if (snapshot.pin_version !== pinVersion) {
      return changeError("PIN settings changed. Please sign in again.", 409);
    }
    if (!matchesCurrentPin(currentPin, snapshot)) {
      return changeError("Current PIN is incorrect", 401);
    }

    const nextVersion = snapshot.pin_version + 1;
    const result = await updatePinSnapshot(supabase, snapshot, hashPin(newPin), nextVersion);
    if (result === "conflict") {
      return changeError("PIN settings changed. Please sign in again.", 409);
    }
    if (result === "unavailable") return changeError("Failed to update PIN", 503);

    return updatedSession(nextVersion);
  } catch {
    console.error("[change-pin] PIN update unavailable");
    return changeError("Failed to update PIN", 503);
  }
}
