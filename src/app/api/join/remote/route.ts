import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import { isDemoMode, verifyPhoneVerifiedToken } from "@/lib/pin-hash";
import { demoJoinQueue } from "@/lib/demo-store";

const RemoteJoinSchema = z.object({
  customerName: z.string().min(1).max(60),
  serviceId: z.string().uuid(),
});

export async function POST(request: NextRequest) {
  const token = request.cookies.get("phone_verified")?.value;
  const verifiedPhone = token ? verifyPhoneVerifiedToken(token) : null;

  if (!verifiedPhone) {
    return NextResponse.json(
      { error: "Phone verification expired. Please request a new SMS code." },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = RemoteJoinSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Name and valid service selection are required." },
      { status: 400 }
    );
  }

  const safeName = parsed.data.customerName
    .trim()
    .slice(0, 50)
    .replace(/<[^>]*>/g, "");

  if (!safeName) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }

  const clearCookie = (res: NextResponse) => {
    res.cookies.set("phone_verified", "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: 0,
    });
    return res;
  };

  if (isDemoMode()) {
    try {
      const entry = demoJoinQueue({
        customerName: safeName,
        serviceId: parsed.data.serviceId,
        source: "remote",
        arrivalStatus: "on_my_way",
        phone: verifiedPhone,
      });
      return clearCookie(NextResponse.json({ entry }));
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not join queue";
      return NextResponse.json({ error: message }, { status: 409 });
    }
  }

  const supabase = createServiceClient();

  // Deduplicate active phone number even if DB migration hasn't been applied yet
  const { data: existing } = await supabase
    .from("queue_entries")
    .select(
      "id, customer_name, service_id, status, arrival_status, position, source, assigned_barber_id, created_at, called_at, completed_at"
    )
    .eq("phone", verifiedPhone)
    .in("status", ["waiting", "in_progress"])
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (existing) {
    return clearCookie(
      NextResponse.json({ entry: { ...existing, phone: null }, deduplicated: true })
    );
  }

  const { data, error } = await supabase.rpc("join_queue", {
    p_customer_name: safeName,
    p_service_id: parsed.data.serviceId,
    p_source: "remote",
    p_arrival_status: "on_my_way",
    p_phone: verifiedPhone,
  });

  if (error) {
    const status = /full|closed/i.test(error.message) ? 409 : 500;
    return NextResponse.json({ error: error.message }, { status });
  }

  const safeEntry = data ? { ...data, phone: null } : null;
  return clearCookie(NextResponse.json({ entry: safeEntry }));
}
