import type { QueueEntry, QueueStatus, ArrivalStatus } from "@/lib/supabase/types";

// ── Server-verified join actions (never call join_queue RPC from browser) ──

export class PhoneVerificationRequired extends Error {}

export async function joinRemoteQueue(
  customerName: string,
  serviceId: string
): Promise<QueueEntry> {
  const safeName = customerName.trim().slice(0, 50).replace(/<[^>]*>/g, "");
  if (!safeName) throw new Error("Name is required");

  const res = await fetch("/api/join/remote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ customerName: safeName, serviceId }),
  });

  const data = await res.json();
  if (res.status === 401 && data.code === "PHONE_VERIFICATION_REQUIRED") {
    throw new PhoneVerificationRequired(data.error || "Please verify your phone again.");
  }
  if (!res.ok) throw new Error(data.error || "Could not join queue");
  return data.entry as QueueEntry;
}

export async function joinKioskQueue(
  customerName: string,
  serviceId: string
): Promise<QueueEntry> {
  const safeName = customerName.trim().slice(0, 50).replace(/<[^>]*>/g, "");
  if (!safeName) throw new Error("Name is required");

  const res = await fetch("/api/join/kiosk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ customerName: safeName, serviceId }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not join queue");
  return data.entry as QueueEntry;
}

export interface TicketStatus {
  id: string;
  customer_name: string;
  status: QueueStatus;
  arrival_status: ArrivalStatus;
  service_name: string | null;
  barber_name: string | null;
  created_at: string;
}

export async function fetchTicketStatus(entryId: string): Promise<TicketStatus | null> {
  const res = await fetch(`/api/ticket/${encodeURIComponent(entryId)}`, {
    cache: "no-store",
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error("Ticket lookup is temporarily unavailable.");

  const { ticket } = await res.json();
  if (!ticket || ticket.id !== entryId) throw new Error("Unexpected ticket response.");
  return ticket as TicketStatus;
}

export async function logoutSession(scope: "staff" | "kiosk" | "all" = "staff") {
  await fetch("/api/logout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ scope }),
  });
}

// ── Staff actions (staff_session cookie verified server-side) ───────────

async function staffAction(action: string, payload: Record<string, unknown>) {
  const res = await fetch("/api/staff", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ action, ...payload }),
  });

  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Action failed");
  return data;
}

export async function callNext(entryId: string, barberId?: string | null) {
  await staffAction("call", { entryId, barberId: barberId ?? null });
}

export async function assignBarber(entryId: string, barberId: string | null) {
  await staffAction("assign-barber", { entryId, barberId });
}

export async function toggleWalkinBarber(
  barberId: string,
  onWalkins: boolean,
  settingsId: string
) {
  await staffAction("toggle-walkin-barber", { barberId, onWalkins, settingsId });
}

export async function completeCut(entryId: string) {
  await staffAction("complete", { entryId });
}

export async function returnToQueue(entryId: string) {
  await staffAction("return-to-queue", { entryId });
}

export async function markNoShow(entryId: string) {
  await staffAction("no-show", { entryId });
}

export async function skipEntry(entryId: string) {
  await staffAction("skip", { entryId });
}

export async function removeEntry(entryId: string) {
  await staffAction("remove", { entryId });
}

export async function markArrived(entryId: string) {
  await staffAction("mark-arrived", { entryId });
}

export async function toggleShopOpen(settingsId: string, isOpen: boolean) {
  await staffAction("toggle-shop", { settingsId, isOpen });
}

export async function setActiveBarbers(settingsId: string, count: number) {
  await staffAction("set-barbers", { settingsId, count });
}

export async function setQueueCap(settingsId: string, cap: number) {
  await staffAction("set-queue-cap", { settingsId, cap });
}

export async function autoCleanup() {
  await staffAction("auto-cleanup", {});
}
