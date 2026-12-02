import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import twilio from "twilio";
import { consumeAuthAttempt } from "@/lib/auth-rate-limit";
import { DEMO_OTP_CODE } from "@/lib/demo-store";
import { createPhoneVerifiedToken, isDemoMode } from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";
import { logTwilioError } from "@/lib/twilio-errors";

const VERIFY_LIMIT = 5;
const VERIFY_WINDOW_SECONDS = 15 * 60;

const VerifyCodeSchema = z.object({
  phone: z.string().min(1).max(20),
  code: z.string().regex(/^\d{4,10}$/, "Enter a valid numeric code"),
});

function verifyError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

function buildVerifiedResponse(phone: string) {
  const token = createPhoneVerifiedToken(phone);
  const response = NextResponse.json({ verified: true, phone });
  response.cookies.set("phone_verified", token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 10 * 60,
  });
  return response;
}

async function checkVerificationCode(phone: string, code: string): Promise<boolean | null> {
  try {
    const client = twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN);
    const check = await client.verify.v2
      .services(process.env.TWILIO_VERIFY_SERVICE_SID!)
      .verificationChecks.create({ to: phone, code });
    return check.status === "approved";
  } catch (error) {
    logTwilioError("verify-code", error);
    return null;
  }
}

export async function POST(request: NextRequest) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return verifyError("Invalid request", 400);
  }

  const parsed = VerifyCodeSchema.safeParse(body);
  if (!parsed.success) {
    return verifyError("Phone and numeric code required", 400);
  }

  const digits = parsed.data.phone.replace(/\D/g, "");
  const phone = digits.startsWith("1") ? "+" + digits : "+1" + digits;
  if (phone.length !== 12) return verifyError("Invalid phone number", 400);

  if (isDemoMode()) {
    if (parsed.data.code === DEMO_OTP_CODE) return buildVerifiedResponse(phone);
    return verifyError("Invalid code. In demo mode, enter " + DEMO_OTP_CODE + ".", 401);
  }

  try {
    const supabase = createServiceClient();
    const attempt = await consumeAuthAttempt(
      supabase,
      "sms_verify",
      phone,
      VERIFY_LIMIT,
      VERIFY_WINDOW_SECONDS,
    );
    if (attempt === "unavailable") {
      return verifyError("Verification temporarily unavailable. Please try again.", 503);
    }
    if (attempt === "limited") {
      return verifyError("Too many attempts. Try again in 15 minutes.", 429);
    }

    const approved = await checkVerificationCode(phone, parsed.data.code);
    if (approved === null) return verifyError("Verification failed. Request a new code.", 500);
    if (!approved) return verifyError("Invalid code. Try again.", 401);
    return buildVerifiedResponse(phone);
  } catch {
    console.error("[verify-code] SMS verification unavailable");
    return verifyError("Verification temporarily unavailable. Please try again.", 503);
  }
}
