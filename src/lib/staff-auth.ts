import { NextRequest, NextResponse } from "next/server";
import {
  isDemoMode,
  timingSafeStringEqual,
  verifyPin,
  verifySessionToken,
  type SessionScope,
} from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";
import { getDemoState } from "@/lib/demo-store";

type ServiceClient = ReturnType<typeof createServiceClient>;

interface PinSnapshot {
  id: string;
  staff_pin_hash: string | null;
  pin_version: number;
}

export async function readPinSnapshot(supabase: ServiceClient): Promise<PinSnapshot | null> {
  const { data, error } = await supabase
    .from("shop_settings")
    .select("id, staff_pin_hash, pin_version")
    .single();
  if (
    error ||
    !data ||
    typeof data.id !== "string" ||
    (data.staff_pin_hash !== null && typeof data.staff_pin_hash !== "string") ||
    !isPinVersion(data.pin_version)
  ) {
    console.error("[staff-auth] Could not read PIN state");
    return null;
  }
  return data;
}

export function matchesCurrentPin(pin: string, snapshot: PinSnapshot): boolean {
  if (snapshot.staff_pin_hash !== null) {
    return verifyPin(pin, snapshot.staff_pin_hash);
  }
  const bootstrapPin = process.env.STAFF_PIN;
  return Boolean(bootstrapPin && timingSafeStringEqual(pin, bootstrapPin));
}

export async function updatePinSnapshot(
  supabase: ServiceClient,
  prior: PinSnapshot,
  hash: string,
  pinVersion: number,
): Promise<"updated" | "conflict" | "unavailable"> {
  const update = supabase
    .from("shop_settings")
    .update({
      staff_pin_hash: hash,
      pin_version: pinVersion,
      updated_at: new Date().toISOString(),
    })
    .eq("id", prior.id)
    .eq("pin_version", prior.pin_version);
  const matching = prior.staff_pin_hash === null
    ? update.is("staff_pin_hash", null)
    : update.eq("staff_pin_hash", prior.staff_pin_hash);
  const { data, error } = await matching.select("id").maybeSingle();

  if (error) {
    console.error("[staff-auth] Could not update PIN state");
    return "unavailable";
  }
  return data ? "updated" : "conflict";
}

function isPinVersion(version: unknown): version is number {
  return typeof version === "number" && Number.isSafeInteger(version) && version >= 1;
}

async function getCurrentPinVersion(): Promise<number | null> {
  if (isDemoMode()) {
    return getDemoState().settings.pin_version;
  }
  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .from("shop_settings")
      .select("pin_version")
      .single();
    if (error || !data || !isPinVersion(data.pin_version)) {
      return null;
    }
    return data.pin_version;
  } catch {
    return null;
  }
}

export async function hasValidSession(
  request: NextRequest,
  scope: SessionScope = "staff"
): Promise<boolean> {
  return (await getValidSessionVersion(request, scope)) !== null;
}

async function getValidSessionVersion(
  request: NextRequest,
  scope: SessionScope,
): Promise<number | null> {
  const cookieName = scope === "kiosk" ? "kiosk_session" : "staff_session";
  const token = request.cookies.get(cookieName)?.value;
  if (!token) return null;
  const pinVersion = await getCurrentPinVersion();
  return pinVersion !== null && verifySessionToken(token, scope, pinVersion)
    ? pinVersion
    : null;
}

// Verifies staff (or kiosk) session cookie and returns parsed JSON body
export async function verifyStaffRequest(
  request: NextRequest,
  requiredScope: SessionScope = "staff"
): Promise<{ error?: NextResponse; body?: Record<string, unknown>; pinVersion?: number }> {
  const pinVersion = await getValidSessionVersion(request, requiredScope);

  if (pinVersion === null) {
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

  return { body, pinVersion };
}
