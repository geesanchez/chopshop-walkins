import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { clearPinAttempts, consumeAuthAttempt } from "@/lib/auth-rate-limit";
import { demoVerifyPin, getDemoState } from "@/lib/demo-store";
import {
  createSessionToken,
  hashPin,
  isDemoMode,
  isModernPinHash,
  type SessionScope,
} from "@/lib/pin-hash";
import {
  hasValidSession,
  matchesCurrentPin,
  readPinSnapshot,
  updatePinSnapshot,
} from "@/lib/staff-auth";
import { createServiceClient } from "@/lib/supabase/server";

const MAX_ATTEMPTS = 10;
const WINDOW_SECONDS = 15 * 60;

const PinSchema = z.object({
  pin: z.string().regex(/^\d{4,6}$/, "PIN must be 4–6 digits"),
  scope: z.enum(["staff", "kiosk"]).optional().default("staff"),
});

function getClientIp(request: NextRequest): string {
  return (
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "unknown"
  );
}

function pinError(error: string, status: number) {
  return NextResponse.json({ success: false, error }, { status });
}

function pinUnavailable() {
  return pinError("PIN verification temporarily unavailable. Please try again.", 503);
}

function withSession(scope: SessionScope, pinVersion: number) {
  const token = createSessionToken(scope, pinVersion);
  const cookieName = scope === "kiosk" ? "kiosk_session" : "staff_session";
  const response = NextResponse.json({ success: true, scope });
  response.cookies.set(cookieName, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 8 * 60 * 60,
  });
  return response;
}

function verifyDemoRequest(pin: string, scope: SessionScope, ip: string) {
  const state = getDemoState();
  const attempt = state.pinAttempts.get(ip);
  const now = Date.now();
  const windowActive = attempt && now - attempt.windowStart < WINDOW_SECONDS * 1000;
  if (windowActive && attempt.count >= MAX_ATTEMPTS) {
    return pinError("Too many attempts. Try again in 15 minutes.", 429);
  }

  const { valid, pinVersion } = demoVerifyPin(pin);
  if (!valid) {
    if (windowActive) {
      attempt.count += 1;
    } else {
      state.pinAttempts.set(ip, { count: 1, windowStart: now });
    }
    return pinError("Invalid PIN", 401);
  }

  state.pinAttempts.delete(ip);
  return withSession(scope, pinVersion);
}

// Check if existing session cookie for requested scope is valid.
export async function GET(request: NextRequest) {
  const scopeParam = request.nextUrl.searchParams.get("scope");
  const scope: SessionScope = scopeParam === "kiosk" ? "kiosk" : "staff";

  if (await hasValidSession(request, scope)) {
    return NextResponse.json({ authenticated: true, scope });
  }
  return NextResponse.json({ authenticated: false, scope }, { status: 401 });
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return pinError("Invalid request", 400);
  }

  const parsed = PinSchema.safeParse(body);
  if (!parsed.success) {
    return pinError("Enter a valid 4–6 digit PIN", 400);
  }

  const { pin, scope } = parsed.data;
  const ip = getClientIp(request);

  if (isDemoMode()) {
    return verifyDemoRequest(pin, scope, ip);
  }

  try {
    const supabase = createServiceClient();
    const attempt = await consumeAuthAttempt(supabase, "pin", ip, MAX_ATTEMPTS, WINDOW_SECONDS);
    if (attempt === "unavailable") return pinUnavailable();
    if (attempt === "limited") {
      return pinError("Too many attempts. Try again in 15 minutes.", 429);
    }

    const snapshot = await readPinSnapshot(supabase);
    if (!snapshot) return pinUnavailable();
    if (!matchesCurrentPin(pin, snapshot)) return pinError("Invalid PIN", 401);

    // Upgrade a legacy or bootstrap hash only if the validated PIN state is still current.
    if (snapshot.staff_pin_hash === null || !isModernPinHash(snapshot.staff_pin_hash)) {
      const result = await updatePinSnapshot(supabase, snapshot, hashPin(pin), snapshot.pin_version);
      if (result === "unavailable") return pinUnavailable();
      if (result === "conflict") return pinError("PIN settings changed. Please try again.", 409);
    }

    if (!(await clearPinAttempts(supabase, ip))) return pinUnavailable();
    return withSession(scope, snapshot.pin_version);
  } catch {
    console.error("[verify-pin] PIN verification unavailable");
    return pinUnavailable();
  }
}
