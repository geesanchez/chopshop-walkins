import { NextRequest, NextResponse } from "next/server";
import { timingSafeStringEqual } from "@/lib/pin-hash";
import { createServiceClient } from "@/lib/supabase/server";

const REMOTE_EXPIRE_MINUTES = 30;
const WAITING_EXPIRE_MINUTES = 120;

type ServiceClient = ReturnType<typeof createServiceClient>;

async function completeOverdueCuts(supabase: ServiceClient, now: number) {
  const { data: inProgress, error } = await supabase
    .from("queue_entries")
    .select("id, called_at, services(duration_minutes)")
    .eq("status", "in_progress")
    .not("called_at", "is", null);
  if (error) return { count: 0, failed: true };

  let count = 0;
  let failed = false;
  for (const entry of inProgress ?? []) {
    const service = entry.services as unknown as { duration_minutes: number } | null;
    const duration = service?.duration_minutes ?? 45;
    if (!entry.called_at) continue;
    const elapsed = (now - new Date(entry.called_at).getTime()) / 60_000;
    if (elapsed <= duration * 2) continue;

    const { data: completed, error: completionError } = await supabase.rpc("complete_cut", {
      p_entry_id: entry.id,
      p_called_at: entry.called_at,
    });
    if (completionError) {
      failed = true;
    } else if (completed === true) {
      count++;
    }
  }
  return { count, failed };
}

function cleanupUnavailable() {
  console.error("[cleanup] One or more cleanup operations failed");
  return NextResponse.json({ error: "Cleanup temporarily unavailable" }, { status: 503 });
}

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("[cleanup] CRON_SECRET environment variable is not configured");
    return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
  }

  const authHeader = request.headers.get("authorization") ?? "";
  if (!timingSafeStringEqual(authHeader, "Bearer " + cronSecret)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const supabase = createServiceClient();
    const now = Date.now();
    const expiredEntry = { status: "removed", completed_at: new Date(now).toISOString(), phone: null };
    const remoteCutoff = new Date(now - REMOTE_EXPIRE_MINUTES * 60_000).toISOString();
    const waitingCutoff = new Date(now - WAITING_EXPIRE_MINUTES * 60_000).toISOString();

    const { data: remoteExpired, error: remoteError } = await supabase
      .from("queue_entries")
      .update(expiredEntry)
      .eq("status", "waiting")
      .eq("source", "remote")
      .eq("arrival_status", "on_my_way")
      .lt("created_at", remoteCutoff)
      .select("id");

    const { data: waitingExpired, error: waitingError } = await supabase
      .from("queue_entries")
      .update(expiredEntry)
      .eq("status", "waiting")
      .lt("created_at", waitingCutoff)
      .select("id");

    const { count: overdueCompleted, failed: completionFailed } = await completeOverdueCuts(supabase, now);
    const { error: authCleanupError } = await supabase.rpc("cleanup_auth_records", {});
    if (remoteError || waitingError || completionFailed || authCleanupError) {
      return cleanupUnavailable();
    }

    return NextResponse.json({
      remoteExpired: remoteExpired?.length ?? 0,
      waitingExpired: waitingExpired?.length ?? 0,
      overdueCompleted,
    });
  } catch {
    return cleanupUnavailable();
  }
}
