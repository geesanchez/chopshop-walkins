import { randomUUID } from "crypto";
import { hashPin, isDemoMode, verifyPin } from "@/lib/pin-hash";
import type {
  ArrivalStatus,
  Barber,
  QueueEntryWithService,
  Service,
  ShopSettings,
} from "@/lib/supabase/types";

interface DemoState {
  settings: ShopSettings & { staff_pin_hash: string; pin_version: number };
  services: Service[];
  barbers: Barber[];
  entries: QueueEntryWithService[];
  cutHistory: Array<{
    id: string;
    customer_name: string;
    service_id: string;
    barber_id: string | null;
    source: string;
    started_at: string | null;
    completed_at: string;
  }>;
  pinAttempts: Map<string, { count: number; windowStart: number }>;
  smsAttempts: Map<string, { count: number; windowStart: number }>;
}

const DEMO_DEFAULT_PIN = "123456";
export const DEMO_OTP_CODE = "123456";

function createInitialDemoState(): DemoState {
  const now = Date.now();
  const haircutId = "11111111-1111-4111-8111-111111111111";
  const kidsId = "22222222-2222-4222-8222-222222222222";
  const beardId = "33333333-3333-4333-8333-333333333333";

  const services: Service[] = [
    {
      id: haircutId,
      name: "Haircut",
      duration_minutes: 45,
      price: 35,
      is_active: true,
      created_at: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: kidsId,
      name: "Kids Cut",
      duration_minutes: 45,
      price: 35,
      is_active: true,
      created_at: new Date(now - 86_400_000).toISOString(),
    },
    {
      id: beardId,
      name: "Haircut + Beard",
      duration_minutes: 60,
      price: 45,
      is_active: true,
      created_at: new Date(now - 86_400_000).toISOString(),
    },
  ];

  const barberNames = [
    "Gavino",
    "Julio",
    "Beto",
    "Danny",
    "Francisco",
    "Nacho",
    "Luis",
    "Eduardo",
    "Jose \"Sleepy\"",
    "Emilio",
    "Jesus",
    "Jose",
    "Adrian",
    "Zeke",
  ];

  const defaultWalkinBarbers = new Set(["Beto", "Danny"]);

  const barbers: Barber[] = barberNames.map((name, idx) => ({
    id: `44444444-4444-4444-8444-${String(idx + 1).padStart(12, "0")}`,
    name,
    is_active: true,
    on_walkins: defaultWalkinBarbers.has(name),
    created_at: new Date(now - 86_400_000).toISOString(),
  }));

  const betoId = barbers.find((b) => b.name === "Beto")?.id ?? null;

  const entries: QueueEntryWithService[] = [
    {
      id: "aaaa1111-1111-4111-8111-111111111111",
      customer_name: "Marcus",
      service_id: haircutId,
      status: "in_progress",
      arrival_status: "here",
      position: 1,
      source: "kiosk",
      phone: null,
      assigned_barber_id: betoId,
      created_at: new Date(now - 30 * 60_000).toISOString(),
      called_at: new Date(now - 18 * 60_000).toISOString(),
      completed_at: null,
      services: services[0],
    },
    {
      id: "bbbb2222-2222-4222-8222-222222222222",
      customer_name: "Elena",
      service_id: beardId,
      status: "waiting",
      arrival_status: "here",
      position: 2,
      source: "kiosk",
      phone: null,
      assigned_barber_id: null,
      created_at: new Date(now - 14 * 60_000).toISOString(),
      called_at: null,
      completed_at: null,
      services: services[2],
    },
    {
      id: "cccc3333-3333-4333-8333-333333333333",
      customer_name: "Devon",
      service_id: haircutId,
      status: "waiting",
      arrival_status: "on_my_way",
      position: 3,
      source: "remote",
      phone: "+18315550199",
      assigned_barber_id: null,
      created_at: new Date(now - 8 * 60_000).toISOString(),
      called_at: null,
      completed_at: null,
      services: services[0],
    },
  ];

  return {
    settings: {
      id: "99999999-9999-4999-8999-999999999999",
      is_open: true,
      queue_cap: 7,
      active_barbers: 2,
      updated_at: new Date(now).toISOString(),
      staff_pin_hash: hashPin(DEMO_DEFAULT_PIN),
      pin_version: 1,
    },
    services,
    barbers,
    entries,
    cutHistory: [],
    pinAttempts: new Map(),
    smsAttempts: new Map(),
  };
}

const globalForDemo = globalThis as unknown as { __chopshopDemoState?: DemoState };

export function getDemoState(): DemoState {
  if (!isDemoMode()) {
    throw new Error("Demo store is only available in local demo mode");
  }
  if (!globalForDemo.__chopshopDemoState) {
    globalForDemo.__chopshopDemoState = createInitialDemoState();
  }
  return globalForDemo.__chopshopDemoState;
}

export function resetDemoState(): DemoState {
  if (!isDemoMode()) {
    throw new Error("Demo store is only available in local demo mode");
  }
  globalForDemo.__chopshopDemoState = createInitialDemoState();
  return globalForDemo.__chopshopDemoState;
}

export function getPublicDemoSnapshot(includeBarbers = false) {
  const state = getDemoState();
  const { id, is_open, queue_cap, active_barbers, updated_at } = state.settings;
  const activeEntries = state.entries
    .filter((e) => e.status === "waiting" || e.status === "in_progress")
    .sort((a, b) => a.position - b.position)
    .map((entry) => ({
      ...entry,
      phone: null, // Never expose phone in public queue snapshot
    }));

  return {
    shopSettings: { id, is_open, queue_cap, active_barbers, updated_at },
    services: state.services,
    barbers: includeBarbers ? state.barbers : [],
    queue: activeEntries,
  };
}

export function demoVerifyPin(pin: string): { valid: boolean; pinVersion: number } {
  const state = getDemoState();
  return {
    valid: verifyPin(pin, state.settings.staff_pin_hash),
    pinVersion: state.settings.pin_version,
  };
}

export function demoChangePin(
  currentPin: string,
  newPin: string
): { ok: boolean; error?: string; pinVersion?: number } {
  const state = getDemoState();
  if (!verifyPin(currentPin, state.settings.staff_pin_hash)) {
    return { ok: false, error: "Current PIN is incorrect" };
  }
  state.settings.staff_pin_hash = hashPin(newPin);
  state.settings.pin_version += 1;
  state.settings.updated_at = new Date().toISOString();
  return { ok: true, pinVersion: state.settings.pin_version };
}

export function demoJoinQueue(params: {
  customerName: string;
  serviceId: string;
  source: "kiosk" | "remote";
  arrivalStatus: ArrivalStatus;
  phone: string | null;
}): QueueEntryWithService {
  const state = getDemoState();
  if (!state.settings.is_open) {
    throw new Error("Shop is currently closed");
  }

  if (params.phone) {
    const existing = state.entries.find(
      (e) =>
        e.phone === params.phone &&
        (e.status === "waiting" || e.status === "in_progress")
    );
    if (existing) {
      return { ...existing, phone: null };
    }
  }

  const active = state.entries.filter(
    (e) => e.status === "waiting" || e.status === "in_progress"
  );
  if (active.length >= state.settings.queue_cap) {
    throw new Error(`Queue is full (${active.length} / ${state.settings.queue_cap})`);
  }

  const service = state.services.find((s) => s.id === params.serviceId);
  if (!service) {
    throw new Error("Invalid service selected");
  }

  const maxPos = active.reduce((max, e) => Math.max(max, e.position), 0);
  const newEntry: QueueEntryWithService = {
    id: randomUUID(),
    customer_name: params.customerName.trim().slice(0, 50),
    service_id: service.id,
    status: "waiting",
    arrival_status: params.arrivalStatus,
    position: maxPos + 1,
    source: params.source,
    phone: params.phone,
    assigned_barber_id: null,
    created_at: new Date().toISOString(),
    called_at: null,
    completed_at: null,
    services: service,
  };
  state.entries.push(newEntry);
  return { ...newEntry, phone: null };
}

export function demoGetTicket(id: string) {
  const state = getDemoState();
  const entry = state.entries.find((e) => e.id === id);
  if (!entry) return null;
  const barber = entry.assigned_barber_id
    ? state.barbers.find((b) => b.id === entry.assigned_barber_id)
    : null;
  return {
    id: entry.id,
    customer_name: entry.customer_name,
    status: entry.status,
    arrival_status: entry.arrival_status,
    service_name: entry.services?.name ?? null,
    barber_name: barber?.name ?? null,
    created_at: entry.created_at,
  };
}
