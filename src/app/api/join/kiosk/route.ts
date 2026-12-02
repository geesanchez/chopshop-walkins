import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/pin-hash";
import { hasValidSession } from "@/lib/staff-auth";
import { demoJoinQueue } from "@/lib/demo-store";

const KioskJoinSchema = z.object({
  customerName: z.string().min(1).max(60),
  serviceId: z.string().uuid(),
});

export async function POST(request: NextRequest) {
  const isKiosk = await hasValidSession(request, "kiosk");
  const isStaff = !isKiosk && (await hasValidSession(request, "staff"));

  if (!isKiosk && !isStaff) {
    return NextResponse.json(
      { error: "Kiosk session expired. Please unlock with PIN." },
      { status: 401 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const parsed = KioskJoinSchema.safeParse(body);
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

  if (isDemoMode()) {
    try {
      const entry = demoJoinQueue({
        customerName: safeName,
        serviceId: parsed.data.serviceId,
        source: "kiosk",
        arrivalStatus: "here",
        phone: null,
      });
      return NextResponse.json({ entry });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not join queue";
      return NextResponse.json({ error: message }, { status: 409 });
    }
  }

  const supabase = createServiceClient();
  const { data, error } = await supabase.rpc("join_queue", {
    p_customer_name: safeName,
    p_service_id: parsed.data.serviceId,
    p_source: "kiosk",
    p_arrival_status: "here",
    p_phone: null,
  });

  if (error) {
    const status = /full|closed/i.test(error.message) ? 409 : 500;
    return NextResponse.json({ error: error.message }, { status });
  }

  const safeEntry = data ? { ...data, phone: null } : null;
  return NextResponse.json({ entry: safeEntry });
}
