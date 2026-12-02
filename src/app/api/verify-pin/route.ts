import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import {
  hashPin,
  isDemoMode,
  isModernPinHash,
  verifyPin,
  createSessionToken,
  type SessionScope,
} from "@/lib/pin-hash";
import { getCurrentPinVersion, hasValidSession } from "@/lib/staff-auth";
import { demoVerifyPin, getDemoState } from "@/lib/demo-store";

const MAX_ATTEMPTS = 10;
const WINDOW_MINUTES = 15;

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

async function checkRateLimit(
  supabase: ReturnType<typeof createServiceClient>,
  ip: string
): Promise<boolean> {
  const windowStart = new Date(
    Date.now() - WINDOW_MINUTES * 60 * 1000
  ).toISOString();

  const { data } = await supabase
    .from("pin_attempts")
    .select("count, window_start")
    .eq("ip", ip)
    .single();

  if (!data) return false;
  if (new Date(data.window_start).toISOString() < windowStart) return false;
  return data.count >= MAX_ATTEMPTS;
}

async function recordAttempt(
  supabase: ReturnType<typeof createServiceClient>,
  ip: string
): Promise<void> {
  const windowStart = new Date(
    Date.now() - WINDOW_MINUTES * 60 * 1000
  ).toISOString();

  const { data } = await supabase
    .from("pin_attempts")
    .select("count, window_start")
    .eq("ip", ip)
    .single();

  if (!data || new Date(data.window_start).toISOString() < windowStart) {
    await supabase
      .from("pin_attempts")
      .upsert({ ip, count: 1, window_start: new Date().toISOString() });
  } else {
    await supabase
      .from("pin_attempts")
      .update({ count: data.count + 1 })
      .eq("ip", ip);
  }
}

// Check if existing session cookie for requested scope is valid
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
    return NextResponse.json(
      { success: false, error: "Invalid request" },
      { status: 400 }
    );
  }

  const parsed = PinSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "Enter a valid 4–6 digit PIN" },
      { status: 400 }
    );
  }

  const { pin, scope } = parsed.data;
  const ip = getClientIp(request);

  if (isDemoMode()) {
    const state = getDemoState();
    const attempt = state.pinAttempts.get(ip);
    const now = Date.now();
    if (
      attempt &&
      now - attempt.windowStart < WINDOW_MINUTES * 60_000 &&
      attempt.count >= MAX_ATTEMPTS
    ) {
      return NextResponse.json(
        { success: false, error: "Too many attempts. Try again in 15 minutes." },
        { status: 429 }
      );
    }

    const { valid, pinVersion } = demoVerifyPin(pin);
    if (!valid) {
      if (!attempt || now - attempt.windowStart >= WINDOW_MINUTES * 60_000) {
        state.pinAttempts.set(ip, { count: 1, windowStart: now });
      } else {
        attempt.count += 1;
      }
      return NextResponse.json(
        { success: false, error: "Invalid PIN" },
        { status: 401 }
      );
    }

    state.pinAttempts.delete(ip);
    const token = createSessionToken(scope, pinVersion);
    const cookieName = scope === "kiosk" ? "kiosk_session" : "staff_session";
    const response = NextResponse.json({ success: true, scope });
    response.cookies.set(cookieName, token, {
      httpOnly: true,
      secure: false,
      sameSite: "strict",
      path: "/",
      maxAge: 8 * 60 * 60,
    });
    return response;
  }

  const supabase = createServiceClient();

  if (await checkRateLimit(supabase, ip)) {
    return NextResponse.json(
      { success: false, error: "Too many attempts. Try again in 15 minutes." },
      { status: 429 }
    );
  }

  const { data } = await supabase
    .from("shop_settings")
    .select("staff_pin_hash")
    .limit(1)
    .single();

  let valid = false;

  if (data?.staff_pin_hash) {
    valid = verifyPin(pin, data.staff_pin_hash);
    // Transparently upgrade legacy HMAC/SHA256 hash to scrypt on valid login
    if (valid && !isModernPinHash(data.staff_pin_hash)) {
      await supabase
        .from("shop_settings")
        .update({ staff_pin_hash: hashPin(pin) })
        .not("id", "is", null);
    }
  } else if (process.env.STAFF_PIN && pin === process.env.STAFF_PIN) {
    await supabase
      .from("shop_settings")
      .update({ staff_pin_hash: hashPin(pin) })
      .not("id", "is", null);
    valid = true;
  }

  if (!valid) {
    await recordAttempt(supabase, ip);
    return NextResponse.json(
      { success: false, error: "Invalid PIN" },
      { status: 401 }
    );
  }

  await supabase.from("pin_attempts").delete().eq("ip", ip);

  const pinVersion = await getCurrentPinVersion();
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
