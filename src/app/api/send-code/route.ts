import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import twilio from "twilio";
import { consumeAuthAttempt } from "@/lib/auth-rate-limit";
import { DEMO_OTP_CODE, getDemoState } from "@/lib/demo-store";
import { isDemoMode } from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";
import { logTwilioError } from "@/lib/twilio-errors";

const SMS_LIMIT = 3;
const SMS_WINDOW_SECONDS = 15 * 60;

const SendCodeSchema = z.object({
  phone: z.string().min(1).max(20),
  turnstileToken: z.string().min(1).max(2048),
});
const TurnstileResponseSchema = z.object({ success: z.boolean() });

function sendError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

function serviceUnavailable() {
  return sendError("Service temporarily unavailable. Please try again.", 503);
}

function sendDemoCode(phone: string) {
  const state = getDemoState();
  if (!state.settings.is_open) {
    return sendError("The shop is currently closed.", 409);
  }
  const activeCount = state.entries.filter(
    (entry) => entry.status === "waiting" || entry.status === "in_progress"
  ).length;
  if (activeCount >= state.settings.queue_cap) {
    return sendError("Queue is full right now. Check back shortly!", 409);
  }
  return NextResponse.json({ success: true, phone, demoCode: DEMO_OTP_CODE });
}

async function validateTurnstile(request: NextRequest, token: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      console.error("[send-code] TURNSTILE_SECRET_KEY is not configured");
      return serviceUnavailable();
    }
    return null;
  }

  const body = new URLSearchParams({ secret, response: token });
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (ip) body.set("remoteip", ip);

  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return serviceUnavailable();
    const verification = TurnstileResponseSchema.safeParse(await response.json());
    if (!verification.success) return serviceUnavailable();
    return verification.data.success
      ? null
      : sendError("Bot verification failed. Please try again.", 403);
  } catch {
    return serviceUnavailable();
  }
}

async function sendVerificationCode(phone: string) {
  try {
    const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    await client.verify.v2
      .services(process.env.TWILIO_VERIFY_SERVICE_SID!)
      .verifications.create({ to: phone, channel: "sms" });

    return NextResponse.json({ success: true, phone });
  } catch (error) {
    logTwilioError("send-code", error);
    return sendError("Failed to send verification code. Try again.", 500);
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return sendError("Invalid request", 400);
  }

  const parsed = SendCodeSchema.safeParse(body);
  if (!parsed.success) {
    return sendError("Phone number and verification required", 400);
  }

  const digits = parsed.data.phone.replace(/\D/g, "");
  const phone = digits.startsWith("1") ? "+" + digits : "+1" + digits;
  if (phone.length !== 12) {
    return sendError("Enter a valid 10-digit US phone number", 400);
  }

  if (isDemoMode()) return sendDemoCode(phone);

  const turnstileError = await validateTurnstile(request, parsed.data.turnstileToken);
  if (turnstileError) return turnstileError;

  try {
    const supabase = createServiceClient();
    const { data: settings, error: settingsError } = await supabase
      .from("shop_settings")
      .select("is_open, queue_cap")
      .single();
    if (settingsError || !settings) return serviceUnavailable();
    if (!settings.is_open) return sendError("The shop is currently closed.", 409);

    // Avoid sending paid SMS if the queue is already full.
    const { count: activeCount, error: countError } = await supabase
      .from("queue_entries")
      .select("id", { count: "exact", head: true })
      .in("status", ["waiting", "in_progress"]);
    if (countError || activeCount === null) return serviceUnavailable();
    if (activeCount >= settings.queue_cap) {
      return sendError("Queue is full right now. Check back shortly!", 409);
    }

    const attempt = await consumeAuthAttempt(supabase, "sms_send", phone, SMS_LIMIT, SMS_WINDOW_SECONDS);
    if (attempt === "unavailable") return serviceUnavailable();
    if (attempt === "limited") {
      return sendError("Too many attempts. Try again in 15 minutes.", 429);
    }

    return await sendVerificationCode(phone);
  } catch {
    console.error("[send-code] SMS verification unavailable");
    return serviceUnavailable();
  }
}
