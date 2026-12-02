import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createServiceClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/pin-hash";
import { demoGetTicket } from "@/lib/demo-store";

const IdSchema = z.string().uuid();

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  if (!IdSchema.safeParse(id).success) {
    return NextResponse.json({ error: "Invalid ticket ID" }, { status: 400 });
  }

  if (isDemoMode()) {
    const ticket = demoGetTicket(id);
    if (!ticket) {
      return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
    }
    return NextResponse.json({ ticket });
  }

  const supabase = createServiceClient();
  const { data, error } = await supabase
    .from("queue_entries")
    .select(
      "id, customer_name, status, arrival_status, created_at, services(name), barbers(name)"
    )
    .eq("id", id)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: "Ticket lookup is temporarily unavailable." }, { status: 503 });
  }
  if (!data) {
    return NextResponse.json({ error: "Ticket not found" }, { status: 404 });
  }

  const serviceObj = data.services as unknown as { name?: string } | null;
  const barberObj = data.barbers as unknown as { name?: string } | null;
  return NextResponse.json({
    ticket: {
      id: data.id,
      customer_name: data.customer_name,
      status: data.status,
      arrival_status: data.arrival_status,
      service_name: serviceObj?.name ?? null,
      barber_name: barberObj?.name ?? null,
      created_at: data.created_at,
    },
  });
}
