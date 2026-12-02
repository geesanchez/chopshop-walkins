import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import twilio from "twilio";
import { verifyStaffRequest } from "@/lib/staff-auth";
import { createServiceClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/pin-hash";
import { getDemoState } from "@/lib/demo-store";

const CallSchema = z.object({
  action: z.literal("call"),
  entryId: z.string().uuid(),
  barberId: z.string().uuid().nullable().optional(),
});
const AssignBarberSchema = z.object({
  action: z.literal("assign-barber"),
  entryId: z.string().uuid(),
  barberId: z.string().uuid().nullable(),
});
const ToggleWalkinBarberSchema = z.object({
  action: z.literal("toggle-walkin-barber"),
  barberId: z.string().uuid(),
  onWalkins: z.boolean(),
  settingsId: z.string().uuid(),
});
const CompleteSchema = z.object({
  action: z.literal("complete"),
  entryId: z.string().uuid(),
  customerName: z.string().min(1).max(100),
  serviceId: z.string().uuid(),
  source: z.enum(["kiosk", "remote"]),
  calledAt: z.string().nullable(),
});
const EntryActionSchema = z.object({
  action: z.enum(["skip", "remove", "mark-arrived", "return-to-queue", "no-show"]),
  entryId: z.string().uuid(),
});
const ToggleShopSchema = z.object({
  action: z.literal("toggle-shop"),
  settingsId: z.string().uuid(),
  isOpen: z.boolean(),
});
const SetQueueCapSchema = z.object({
  action: z.literal("set-queue-cap"),
  settingsId: z.string().uuid(),
  cap: z.number().int().min(1).max(30),
});
const SetBarbersSchema = z.object({
  action: z.literal("set-barbers"),
  settingsId: z.string().uuid(),
  count: z.number().int().min(1).max(20),
});
const AutoCleanupSchema = z.object({ action: z.literal("auto-cleanup") });

const StaffActionSchema = z.discriminatedUnion("action", [
  CallSchema,
  AssignBarberSchema,
  ToggleWalkinBarberSchema,
  CompleteSchema,
  EntryActionSchema.extend({ action: z.literal("skip") }),
  EntryActionSchema.extend({ action: z.literal("remove") }),
  EntryActionSchema.extend({ action: z.literal("mark-arrived") }),
  EntryActionSchema.extend({ action: z.literal("return-to-queue") }),
  EntryActionSchema.extend({ action: z.literal("no-show") }),
  ToggleShopSchema,
  SetQueueCapSchema,
  SetBarbersSchema,
  AutoCleanupSchema,
]);

function dbErr(action: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  console.error(`[staff/${action}] DB error: ${msg}`);
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 }
  );
}

function handleDemoStaffAction(data: z.infer<typeof StaffActionSchema>) {
  const state = getDemoState();
  const now = new Date().toISOString();

  switch (data.action) {
    case "call": {
      const entry = state.entries.find(
        (e) => e.id === data.entryId && e.status === "waiting"
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Entry is no longer waiting." },
          { status: 409 }
        );
      }
      const validBarber = data.barberId
        ? state.barbers.find((b) => b.id === data.barberId)
        : null;
      entry.status = "in_progress";
      entry.called_at = now;
      entry.assigned_barber_id = validBarber?.id ?? null;
      return NextResponse.json({
        success: true,
        barberName: validBarber?.name ?? null,
      });
    }
    case "assign-barber": {
      const entry = state.entries.find(
        (e) => e.id === data.entryId && e.status === "in_progress"
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Entry is not currently in chair." },
          { status: 409 }
        );
      }
      const validBarber = data.barberId
        ? state.barbers.find((b) => b.id === data.barberId)
        : null;
      entry.assigned_barber_id = validBarber?.id ?? null;
      return NextResponse.json({
        success: true,
        barberName: validBarber?.name ?? null,
      });
    }
    case "toggle-walkin-barber": {
      const barber = state.barbers.find((b) => b.id === data.barberId);
      if (!barber) {
        return NextResponse.json({ error: "Barber not found." }, { status: 404 });
      }
      barber.on_walkins = data.onWalkins;
      const walkinCount = state.barbers.filter((b) => b.on_walkins).length;
      state.settings.active_barbers = Math.max(1, walkinCount);
      state.settings.updated_at = now;
      return NextResponse.json({
        success: true,
        activeBarbers: state.settings.active_barbers,
      });
    }
    case "complete": {
      const entry = state.entries.find(
        (e) => e.id === data.entryId && e.status === "in_progress"
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Entry is not currently in progress." },
          { status: 409 }
        );
      }
      entry.status = "completed";
      entry.completed_at = now;
      entry.phone = null; // Purge phone on terminal state
      state.cutHistory.push({
        id: entry.id,
        customer_name: entry.customer_name,
        service_id: entry.service_id,
        barber_id: entry.assigned_barber_id,
        source: entry.source,
        started_at: entry.called_at,
        completed_at: now,
      });
      return NextResponse.json({ success: true });
    }
    case "return-to-queue": {
      const entry = state.entries.find(
        (e) => e.id === data.entryId && e.status === "in_progress"
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Entry is not currently in chair." },
          { status: 409 }
        );
      }
      entry.status = "waiting";
      entry.called_at = null;
      entry.assigned_barber_id = null;
      return NextResponse.json({ success: true });
    }
    case "no-show": {
      const entry = state.entries.find(
        (e) => e.id === data.entryId && e.status === "in_progress"
      );
      if (!entry) {
        return NextResponse.json(
          { error: "Entry is not currently in chair." },
          { status: 409 }
        );
      }
      entry.status = "removed";
      entry.completed_at = now;
      entry.phone = null;
      return NextResponse.json({ success: true });
    }
    case "skip": {
      const waiting = state.entries
        .filter((e) => e.status === "waiting")
        .sort((a, b) => a.position - b.position);
      const idx = waiting.findIndex((e) => e.id === data.entryId);
      if (idx === -1) {
        return NextResponse.json({ error: "Entry not waiting" }, { status: 404 });
      }
      if (waiting.length <= 1) {
        return NextResponse.json({ success: true, moved: false });
      }
      // Move entry back 2 spots (or to the back of the waiting list)
      const [item] = waiting.splice(idx, 1);
      const targetIdx = Math.min(idx + 2, waiting.length);
      waiting.splice(targetIdx, 0, item);
      const minPos = waiting.reduce((min, e) => Math.min(min, e.position), 1);
      waiting.forEach((e, i) => {
        e.position = minPos + i;
      });
      return NextResponse.json({ success: true, moved: true });
    }
    case "remove": {
      const entry = state.entries.find((e) => e.id === data.entryId);
      if (entry) {
        entry.status = "removed";
        entry.completed_at = now;
        entry.phone = null;
      }
      return NextResponse.json({ success: true });
    }
    case "mark-arrived": {
      const entry = state.entries.find((e) => e.id === data.entryId);
      if (entry) entry.arrival_status = "here";
      return NextResponse.json({ success: true });
    }
    case "toggle-shop": {
      state.settings.is_open = data.isOpen;
      state.settings.updated_at = now;
      if (!data.isOpen) {
        for (const e of state.entries) {
          if (e.status === "waiting") {
            e.status = "removed";
            e.completed_at = now;
            e.phone = null;
          }
        }
      }
      return NextResponse.json({ success: true });
    }
    case "set-queue-cap": {
      state.settings.queue_cap = data.cap;
      state.settings.updated_at = now;
      return NextResponse.json({ success: true });
    }
    case "set-barbers": {
      state.settings.active_barbers = data.count;
      state.settings.updated_at = now;
      return NextResponse.json({ success: true });
    }
    case "auto-cleanup": {
      const remoteCutoff = Date.now() - 30 * 60_000;
      const waitingCutoff = Date.now() - 120 * 60_000;
      let remoteExpired = 0;
      let waitingExpired = 0;
      let overdueCompleted = 0;
      for (const e of state.entries) {
        const created = new Date(e.created_at).getTime();
        if (
          e.status === "waiting" &&
          e.source === "remote" &&
          e.arrival_status === "on_my_way" &&
          created < remoteCutoff
        ) {
          e.status = "removed";
          e.completed_at = now;
          e.phone = null;
          remoteExpired++;
        } else if (e.status === "waiting" && created < waitingCutoff) {
          e.status = "removed";
          e.completed_at = now;
          e.phone = null;
          waitingExpired++;
        } else if (e.status === "in_progress" && e.called_at) {
          const duration = e.services?.duration_minutes ?? 45;
          const elapsed = (Date.now() - new Date(e.called_at).getTime()) / 60_000;
          if (elapsed > duration * 2) {
            e.status = "completed";
            e.completed_at = now;
            e.phone = null;
            overdueCompleted++;
          }
        }
      }
      return NextResponse.json({ remoteExpired, waitingExpired, overdueCompleted });
    }
  }
}

export async function POST(request: NextRequest) {
  const { error, body } = await verifyStaffRequest(request, "staff");
  if (error) return error;

  const parsed = StaffActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const data = parsed.data;
  if (isDemoMode()) {
    return handleDemoStaffAction(data);
  }

  const supabase = createServiceClient();

  switch (data.action) {
    case "call": {
      let resolvedBarberId: string | null = null;
      let resolvedBarberName: string | null = null;

      if (data.barberId) {
        const { data: barberRow } = await supabase
          .from("barbers")
          .select("id, name")
          .eq("id", data.barberId)
          .eq("is_active", true)
          .maybeSingle();
        if (barberRow) {
          resolvedBarberId = barberRow.id;
          resolvedBarberName = barberRow.name;
        }
      }

      const { data: updatedEntry, error: updateErr } = await supabase
        .from("queue_entries")
        .update({
          status: "in_progress",
          called_at: new Date().toISOString(),
          assigned_barber_id: resolvedBarberId,
        })
        .eq("id", data.entryId)
        .eq("status", "waiting")
        .select("customer_name, phone")
        .maybeSingle();

      if (updateErr) return dbErr("call", updateErr);
      if (!updatedEntry) {
        return NextResponse.json(
          { error: "Customer is no longer waiting in line." },
          { status: 409 }
        );
      }

      // Send SMS notification (fire-and-forget — don't block the response)
      if (updatedEntry.phone && process.env.TWILIO_PHONE_NUMBER) {
        const twilioClient = twilio(
          process.env.TWILIO_ACCOUNT_SID,
          process.env.TWILIO_AUTH_TOKEN
        );
        const smsBody = resolvedBarberName
          ? `Hey ${updatedEntry.customer_name}! ${resolvedBarberName} is ready for you at The Chop Shop. Head to ${resolvedBarberName}'s chair!`
          : `Hey ${updatedEntry.customer_name}! You're up next at The Chop Shop. Head to the chair!`;
        twilioClient.messages
          .create({
            to: updatedEntry.phone,
            from: process.env.TWILIO_PHONE_NUMBER,
            body: smsBody,
          })
          .catch((smsErr: unknown) => {
            const msg = smsErr instanceof Error ? smsErr.message : "Unknown error";
            console.error(`[staff/call] SMS failed: ${msg}`);
          });
      }

      return NextResponse.json({
        success: true,
        barberName: resolvedBarberName,
      });
    }

    case "assign-barber": {
      let resolvedBarberId: string | null = null;
      let resolvedBarberName: string | null = null;

      if (data.barberId) {
        const { data: barberRow } = await supabase
          .from("barbers")
          .select("id, name")
          .eq("id", data.barberId)
          .eq("is_active", true)
          .maybeSingle();
        if (!barberRow) {
          return NextResponse.json(
            { error: "Selected barber was not found." },
            { status: 404 }
          );
        }
        resolvedBarberId = barberRow.id;
        resolvedBarberName = barberRow.name;
      }

      const { data: updated, error: assignErr } = await supabase
        .from("queue_entries")
        .update({ assigned_barber_id: resolvedBarberId })
        .eq("id", data.entryId)
        .eq("status", "in_progress")
        .select("id")
        .maybeSingle();

      if (assignErr) return dbErr("assign-barber", assignErr);
      if (!updated) {
        return NextResponse.json(
          { error: "Entry is no longer in chair." },
          { status: 409 }
        );
      }
      return NextResponse.json({
        success: true,
        barberName: resolvedBarberName,
      });
    }

    case "toggle-walkin-barber": {
      const { error: toggleErr } = await supabase
        .from("barbers")
        .update({ on_walkins: data.onWalkins })
        .eq("id", data.barberId);

      if (toggleErr) return dbErr("toggle-walkin-barber", toggleErr);

      const { count } = await supabase
        .from("barbers")
        .select("id", { count: "exact", head: true })
        .eq("is_active", true)
        .eq("on_walkins", true);

      const nextActiveBarbers = Math.max(1, count ?? 1);
      const { error: settingsErr } = await supabase
        .from("shop_settings")
        .update({
          active_barbers: nextActiveBarbers,
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.settingsId);

      if (settingsErr) return dbErr("toggle-walkin-barber/settings", settingsErr);
      return NextResponse.json({
        success: true,
        activeBarbers: nextActiveBarbers,
      });
    }

    case "complete": {
      const now = new Date().toISOString();
      const { data: completedEntry, error: updateErr } = await supabase
        .from("queue_entries")
        .update({
          status: "completed",
          completed_at: now,
          phone: null, // Purge customer phone on completion
        })
        .eq("id", data.entryId)
        .eq("status", "in_progress")
        .select("customer_name, service_id, assigned_barber_id, source, called_at")
        .maybeSingle();

      if (updateErr) return dbErr("complete", updateErr);
      if (!completedEntry) {
        return NextResponse.json(
          { error: "Cut was already completed or removed." },
          { status: 409 }
        );
      }

      const historyPayload: Record<string, unknown> = {
        customer_name: completedEntry.customer_name,
        service_id: completedEntry.service_id,
        source: completedEntry.source,
        started_at: completedEntry.called_at,
        completed_at: now,
      };
      if (completedEntry.assigned_barber_id) {
        historyPayload.barber_id = completedEntry.assigned_barber_id;
      }

      const { error: historyErr } = await supabase
        .from("cut_history")
        .insert(historyPayload);

      if (historyErr) return dbErr("complete/history", historyErr);

      return NextResponse.json({ success: true });
    }

    case "return-to-queue": {
      const { data: returned, error: e } = await supabase
        .from("queue_entries")
        .update({
          status: "waiting",
          called_at: null,
          assigned_barber_id: null,
        })
        .eq("id", data.entryId)
        .eq("status", "in_progress")
        .select("id")
        .maybeSingle();

      if (e) return dbErr("return-to-queue", e);
      if (!returned) {
        return NextResponse.json(
          { error: "Entry is no longer in chair." },
          { status: 409 }
        );
      }
      return NextResponse.json({ success: true });
    }

    case "no-show": {
      const { error: e } = await supabase
        .from("queue_entries")
        .update({
          status: "removed",
          completed_at: new Date().toISOString(),
          phone: null,
        })
        .eq("id", data.entryId)
        .eq("status", "in_progress");

      if (e) return dbErr("no-show", e);
      return NextResponse.json({ success: true });
    }

    case "skip": {
      // Move the waiting person back 2 spots (instead of permanently deleting them)
      const { data: waiting, error: fetchErr } = await supabase
        .from("queue_entries")
        .select("id, position")
        .eq("status", "waiting")
        .order("position", { ascending: true });

      if (fetchErr) return dbErr("skip", fetchErr);
      if (!waiting || waiting.length <= 1) {
        return NextResponse.json({ success: true, moved: false });
      }

      const idx = waiting.findIndex((e) => e.id === data.entryId);
      if (idx === -1) {
        return NextResponse.json({ error: "Customer is no longer waiting." }, { status: 409 });
      }

      const reordered = [...waiting];
      const [item] = reordered.splice(idx, 1);
      const targetIdx = Math.min(idx + 2, reordered.length);
      reordered.splice(targetIdx, 0, item);

      const basePos = waiting[0].position;
      for (let i = 0; i < reordered.length; i++) {
        const nextPos = basePos + i;
        if (reordered[i].position !== nextPos) {
          const { error: posErr } = await supabase
            .from("queue_entries")
            .update({ position: nextPos })
            .eq("id", reordered[i].id);
          if (posErr) return dbErr("skip", posErr);
        }
      }

      return NextResponse.json({ success: true, moved: true });
    }

    case "remove": {
      const { error: e } = await supabase
        .from("queue_entries")
        .update({
          status: "removed",
          completed_at: new Date().toISOString(),
          phone: null,
        })
        .eq("id", data.entryId);

      if (e) return dbErr("remove", e);
      return NextResponse.json({ success: true });
    }

    case "mark-arrived": {
      const { error: e } = await supabase
        .from("queue_entries")
        .update({ arrival_status: "here" })
        .eq("id", data.entryId);

      if (e) return dbErr("mark-arrived", e);
      return NextResponse.json({ success: true });
    }

    case "toggle-shop": {
      const now = new Date().toISOString();
      const { error: e } = await supabase
        .from("shop_settings")
        .update({ is_open: data.isOpen, updated_at: now })
        .eq("id", data.settingsId);

      if (e) return dbErr("toggle-shop", e);

      // When closing the shop, clear waiting entries (preserve active in_progress cuts so barbers can finish & log them)
      if (!data.isOpen) {
        await supabase
          .from("queue_entries")
          .update({ status: "removed", completed_at: now, phone: null })
          .eq("status", "waiting");
      }

      return NextResponse.json({ success: true });
    }

    case "set-queue-cap": {
      const { error: e } = await supabase
        .from("shop_settings")
        .update({
          queue_cap: data.cap,
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.settingsId);

      if (e) return dbErr("set-queue-cap", e);
      return NextResponse.json({ success: true });
    }

    case "set-barbers": {
      const { error: e } = await supabase
        .from("shop_settings")
        .update({
          active_barbers: data.count,
          updated_at: new Date().toISOString(),
        })
        .eq("id", data.settingsId);

      if (e) return dbErr("set-barbers", e);
      return NextResponse.json({ success: true });
    }

    case "auto-cleanup": {
      const now = new Date().toISOString();
      const remoteCutoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      const waitingCutoff = new Date(Date.now() - 120 * 60 * 1000).toISOString();

      // 1. Remove remote "on_my_way" entries older than 30 min
      const { data: remoteExpired } = await supabase
        .from("queue_entries")
        .update({ status: "removed", completed_at: now, phone: null })
        .eq("status", "waiting")
        .eq("source", "remote")
        .eq("arrival_status", "on_my_way")
        .lt("created_at", remoteCutoff)
        .select("id");

      // 2. Remove waiting entries older than 2 hours
      const { data: waitingExpired } = await supabase
        .from("queue_entries")
        .update({ status: "removed", completed_at: now, phone: null })
        .eq("status", "waiting")
        .lt("created_at", waitingCutoff)
        .select("id");

      // 3. Auto-complete in_progress entries past 2x their service duration
      const { data: inProgress } = await supabase
        .from("queue_entries")
        .select("id, called_at, services(duration_minutes)")
        .eq("status", "in_progress")
        .not("called_at", "is", null);

      let overdueCompleted = 0;
      if (inProgress) {
        for (const entry of inProgress) {
          const duration = (entry.services as unknown as { duration_minutes: number })?.duration_minutes ?? 45;
          const calledAt = new Date(entry.called_at!).getTime();
          const elapsed = (Date.now() - calledAt) / 60000;

          if (elapsed > duration * 2) {
            await supabase
              .from("queue_entries")
              .update({ status: "completed", completed_at: now, phone: null })
              .eq("id", entry.id);
            overdueCompleted++;
          }
        }
      }

      return NextResponse.json({
        remoteExpired: remoteExpired?.length ?? 0,
        waitingExpired: waitingExpired?.length ?? 0,
        overdueCompleted,
      });
    }

    default:
      return NextResponse.json({ error: "Unknown action" }, { status: 400 });
  }
}
