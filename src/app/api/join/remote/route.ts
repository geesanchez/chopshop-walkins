import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { demoJoinQueue } from "@/lib/demo-store";
import { isDemoMode, verifyPhoneVerifiedToken } from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";

const RemoteJoinSchema = z.object({
  customerName: z.string().min(1).max(60),
  serviceId: z.string().uuid(),
});

function clearPhoneVerification(response: NextResponse) {
  response.cookies.set("phone_verified", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/",
    maxAge: 0,
  });
  return response;
}

function verificationRequired() {
  return clearPhoneVerification(NextResponse.json(
    {
      code: "PHONE_VERIFICATION_REQUIRED",
      error: "Phone verification is no longer valid. Please request a new SMS code.",
    },
    { status: 401 },
  ));
}

function joinError(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

export async function POST(request: NextRequest) {
  const token = request.cookies.get("phone_verified")?.value;
  const verification = token ? verifyPhoneVerifiedToken(token) : null;
  if (!verification) return verificationRequired();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return joinError("Invalid request", 400);
  }

  const parsed = RemoteJoinSchema.safeParse(body);
  if (!parsed.success) {
    return joinError("Name and valid service selection are required.", 400);
  }

  const customerName = parsed.data.customerName.trim().slice(0, 50).replace(/<[^>]*>/g, "").trim();
  if (!customerName) return joinError("Name is required", 400);
  const { serviceId } = parsed.data;
  const { phone, jti, expiresAt } = verification;

  if (isDemoMode()) {
    try {
      const entry = demoJoinQueue({
        customerName,
        serviceId,
        source: "remote",
        arrivalStatus: "on_my_way",
        phone,
      });
      return clearPhoneVerification(NextResponse.json({ entry }));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not join queue";
      return joinError(message, 409);
    }
  }

  try {
    const supabase = createServiceClient();
    const { data, error } = await supabase
      .rpc("join_queue_verified", {
        p_customer_name: customerName,
        p_service_id: serviceId,
        p_phone: phone,
        p_jti: jti,
        p_expires_at: new Date(expiresAt).toISOString(),
      })
      .select(
        "id, customer_name, service_id, status, arrival_status, position, source, assigned_barber_id, created_at, called_at, completed_at"
      )
      .single();

    if (!error && data) {
      return clearPhoneVerification(NextResponse.json({ entry: { ...data, phone: null } }));
    }

    if (error?.code === "P0001") {
      if (
        error.message === "Invalid SMS verification" ||
        error.message === "SMS verification expired" ||
        error.message === "SMS verification already used"
      ) {
        return verificationRequired();
      }
      if (error.message === "Shop is currently closed") {
        return joinError("The shop is currently closed.", 409);
      }
      if (error.message.startsWith("Queue is full")) {
        return joinError("Queue is full right now. Check back shortly!", 409);
      }
    }
    if (error?.code === "23503") return joinError("Choose an available service.", 400);

    console.error("[join/remote] Queue join unavailable");
  } catch {
    console.error("[join/remote] Queue join unavailable");
  }
  return joinError("Could not join the queue. Please try again.", 503);
}
