import { hashAuthAttemptKey } from "@/lib/pin-hash";
import type { createServiceClient } from "@/lib/supabase/server";

type AuthBucket = "pin" | "sms_send" | "sms_verify";
type ServiceClient = ReturnType<typeof createServiceClient>;
type AttemptResult = "allowed" | "limited" | "unavailable";

export async function consumeAuthAttempt(
  supabase: ServiceClient,
  bucket: AuthBucket,
  value: string,
  limit: number,
  windowSeconds: number,
): Promise<AttemptResult> {
  const { data, error } = await supabase.rpc("consume_auth_attempt", {
    p_bucket: bucket,
    p_key: hashAuthAttemptKey(bucket, value),
    p_limit: limit,
    p_window_seconds: windowSeconds,
  });

  if (error || typeof data !== "boolean") {
    console.error(`[auth-rate-limit] Counter unavailable for ${bucket}`);
    return "unavailable";
  }
  return data ? "allowed" : "limited";
}

export async function clearPinAttempts(
  supabase: ServiceClient,
  value: string,
): Promise<boolean> {
  const { error } = await supabase.rpc("clear_auth_attempts", {
    p_bucket: "pin",
    p_key: hashAuthAttemptKey("pin", value),
  });

  if (error) {
    console.error("[auth-rate-limit] Could not reset PIN counter");
    return false;
  }
  return true;
}
