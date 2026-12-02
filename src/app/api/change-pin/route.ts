import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import {
  createSessionToken,
  hashPin,
  isDemoMode,
  verifyPin,
} from "@/lib/pin-hash";
import { getCurrentPinVersion, verifyStaffRequest } from "@/lib/staff-auth";
import { demoChangePin } from "@/lib/demo-store";

// Strictly 6 numeric digits so PinGate (6-digit keypad) can never be locked out
const ChangePinSchema = z.object({
  currentPin: z.string().regex(/^\d{4,6}$/, "Current PIN must be 4–6 digits"),
  newPin: z.string().regex(/^\d{6}$/, "New PIN must be exactly 6 numeric digits"),
});

export async function POST(request: NextRequest) {
  const { error: authError, body } = await verifyStaffRequest(request, "staff");
  if (authError) return authError;

  const parsed = ChangePinSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "New PIN must be exactly 6 numeric digits" },
      { status: 400 }
    );
  }

  const { currentPin, newPin } = parsed.data;
  if (currentPin === newPin) {
    return NextResponse.json(
      { error: "New PIN must be different from current PIN" },
      { status: 400 }
    );
  }

  if (isDemoMode()) {
    const res = demoChangePin(currentPin, newPin);
    if (!res.ok) {
      return NextResponse.json({ error: res.error }, { status: 401 });
    }
    const token = createSessionToken("staff", res.pinVersion ?? 1);
    const response = NextResponse.json({ success: true });
    response.cookies.set("staff_session", token, {
      httpOnly: true,
      secure: false,
      sameSite: "strict",
      path: "/",
      maxAge: 8 * 60 * 60,
    });
    return response;
  }

  const supabase = createServiceClient();
  const { data } = await supabase
    .from("shop_settings")
    .select("staff_pin_hash")
    .limit(1)
    .single();

  let currentValid = false;
  if (data?.staff_pin_hash) {
    currentValid = verifyPin(currentPin, data.staff_pin_hash);
  } else {
    currentValid = Boolean(process.env.STAFF_PIN) && currentPin === process.env.STAFF_PIN;
  }

  if (!currentValid) {
    return NextResponse.json(
      { error: "Current PIN is incorrect" },
      { status: 401 }
    );
  }

  const currentVersion = await getCurrentPinVersion();
  const nextVersion = currentVersion + 1;

  // Attempt update with pin_version; fall back cleanly if column migration hasn't run yet
  let updateErr = (
    await supabase
      .from("shop_settings")
      .update({
        staff_pin_hash: hashPin(newPin),
        pin_version: nextVersion,
        updated_at: new Date().toISOString(),
      })
      .not("id", "is", null)
  ).error;

  let effectiveVersion = nextVersion;
  if (updateErr && updateErr.message.includes("pin_version")) {
    effectiveVersion = currentVersion;
    updateErr = (
      await supabase
        .from("shop_settings")
        .update({
          staff_pin_hash: hashPin(newPin),
          updated_at: new Date().toISOString(),
        })
        .not("id", "is", null)
    ).error;
  }

  if (updateErr) {
    console.error(`[change-pin] DB error: ${updateErr.message}`);
    return NextResponse.json(
      { error: "Failed to update PIN" },
      { status: 500 }
    );
  }

  // Re-issue a fresh session cookie for this caller while invalidating all other sessions
  const token = createSessionToken("staff", effectiveVersion);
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
