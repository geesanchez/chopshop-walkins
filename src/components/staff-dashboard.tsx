"use client";

import { useState, useEffect } from "react";
import { useQueue } from "@/hooks/use-queue";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  callNext,
  completeCut,
  returnToQueue,
  markNoShow,
  skipEntry,
  removeEntry,
  markArrived,
  toggleShopOpen,
  setActiveBarbers,
  setQueueCap,
  autoCleanup,
  logoutSession,
} from "@/lib/queue-actions";
import { ChangePinDialog } from "@/components/change-pin-dialog";
import type { QueueEntryWithService } from "@/lib/supabase/types";
import Image from "next/image";
import Link from "next/link";

interface StaffDashboardProps {
  onSignedOut?: () => void;
}

const IS_DEMO_CLIENT = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export function StaffDashboard({ onSignedOut }: StaffDashboardProps) {
  const {
    queue,
    barbers,
    shopSettings,
    loading,
    activeCount,
    error,
    isStale,
    refetch,
    retry,
  } = useQueue({ includeBarbers: true });

  const [completingEntry, setCompletingEntry] =
    useState<QueueEntryWithService | null>(null);
  const [noShowEntry, setNoShowEntry] =
    useState<QueueEntryWithService | null>(null);
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showChangePin, setShowChangePin] = useState(false);
  const [removingEntry, setRemovingEntry] =
    useState<QueueEntryWithService | null>(null);
  const [skippingEntry, setSkippingEntry] =
    useState<QueueEntryWithService | null>(null);
  const [showCloseConfirm, setShowCloseConfirm] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Live 30s ticker for "In Chair" elapsed duration
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Run auto-cleanup every 60 seconds to expire stale entries (incl. 30-min On My Way)
  useEffect(() => {
    const interval = setInterval(() => {
      autoCleanup().catch(() => {});
    }, 60_000);
    return () => clearInterval(interval);
  }, []);

  if (loading && !error && !shopSettings) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center">
        <p className="text-muted-foreground">Loading dashboard...</p>
      </main>
    );
  }

  if ((error || !shopSettings) && !shopSettings) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center p-6">
        <div className="text-center space-y-4">
          <p role="alert" className="text-destructive font-medium">
            Failed to load dashboard
          </p>
          <p className="text-muted-foreground text-sm">
            {error || "Could not fetch shop settings"}
          </p>
          <Button className="btn-gold h-11 px-6" onClick={() => retry()}>
            Retry
          </Button>
        </div>
      </main>
    );
  }

  const waitingEntries = queue.filter((e) => e.status === "waiting");
  const inProgressEntries = queue.filter((e) => e.status === "in_progress");
  const maxBarbers = Math.min(Math.max(barbers.length, 14), 20);

  async function handleAction(
    action: () => Promise<void>,
    actionId: string
  ): Promise<boolean> {
    setActionLoading(actionId);
    setActionError(null);
    try {
      await action();
      await refetch();
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : "Something went wrong";
      setActionError(message);
      setTimeout(() => setActionError(null), 6000);
      return false;
    } finally {
      setActionLoading(null);
    }
  }

  async function handleCompleteCut() {
    if (!completingEntry) return;
    const ok = await handleAction(
      () =>
        completeCut(
          completingEntry.id,
          completingEntry.customer_name,
          completingEntry.service_id,
          completingEntry.source,
          completingEntry.called_at
        ),
      "complete"
    );
    if (ok) setCompletingEntry(null);
  }

  async function handleSignOut() {
    await logoutSession("staff");
    onSignedOut?.();
  }

  async function handleResetDemo() {
    await fetch("/api/demo/state", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "reset" }),
    });
    await refetch();
  }

  return (
    <main id="main-content" className="min-h-screen p-4 max-w-4xl mx-auto">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <Link href="/">
            <Image
              src="/logo.jpeg"
              alt="The Chop Shop home"
              width={48}
              height={48}
              className="rounded-full"
              sizes="48px"
            />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-gold">Staff Dashboard</h1>
            <p className="text-sm text-muted-foreground">
              {activeCount} / {shopSettings.queue_cap} in queue ·{" "}
              <span className={isStale ? "text-yellow-400" : "text-emerald-400"}>
                {isStale ? "Reconnecting..." : "Live"}
              </span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {IS_DEMO_CLIENT && (
            <Button
              size="sm"
              variant="outline"
              className="h-10 border-border text-foreground"
              onClick={handleResetDemo}
            >
              Reset Demo
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            className="h-10 border-border text-foreground"
            onClick={() => setShowChangePin(true)}
          >
            Change PIN
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="h-10 border-border text-foreground"
            onClick={handleSignOut}
          >
            Sign Out
          </Button>
          <Button
            onClick={() => {
              if (shopSettings.is_open && waitingEntries.length > 0) {
                setShowCloseConfirm(true);
              } else {
                handleAction(
                  () => toggleShopOpen(shopSettings.id, !shopSettings.is_open),
                  "toggle"
                );
              }
            }}
            disabled={actionLoading === "toggle"}
            className={
              shopSettings.is_open
                ? "h-10 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                : "h-10 bg-red-700 hover:bg-red-800 text-white font-semibold"
            }
          >
            {shopSettings.is_open ? "Open — Close Shop" : "Closed — Open Shop"}
          </Button>
        </div>
      </header>

      {/* Error Banner */}
      {actionError && (
        <div
          role="alert"
          aria-live="polite"
          className="mb-4 p-3 rounded-lg bg-destructive/15 border border-destructive/40 flex items-center justify-between gap-2"
        >
          <p className="text-destructive text-sm font-medium">{actionError}</p>
          <Button
            size="sm"
            variant="ghost"
            className="text-destructive h-8 px-2"
            onClick={() => setActionError(null)}
          >
            Dismiss
          </Button>
        </div>
      )}

      {/* Active Barbers Control */}
      <Card className="mb-4 bg-card border-border">
        <CardContent className="flex items-center justify-between p-4 gap-3">
          <div>
            <p className="font-medium">Barbers on walk-ins</p>
            <p className="text-sm text-muted-foreground">
              Affects wait time estimates &amp; chair capacity
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              variant="outline"
              aria-label="Decrease active barbers"
              className="h-11 w-11 text-lg border-border"
              disabled={
                shopSettings.active_barbers <= 1 ||
                actionLoading === "barbers"
              }
              onClick={() =>
                handleAction(
                  () =>
                    setActiveBarbers(
                      shopSettings.id,
                      shopSettings.active_barbers - 1
                    ),
                  "barbers"
                )
              }
            >
              -
            </Button>
            <span className="text-2xl font-bold text-gold w-8 text-center">
              {shopSettings.active_barbers}
            </span>
            <Button
              size="sm"
              variant="outline"
              aria-label="Increase active barbers"
              className="h-11 w-11 text-lg border-border"
              disabled={
                shopSettings.active_barbers >= maxBarbers ||
                actionLoading === "barbers"
              }
              onClick={() =>
                handleAction(
                  () =>
                    setActiveBarbers(
                      shopSettings.id,
                      shopSettings.active_barbers + 1
                    ),
                  "barbers"
                )
              }
            >
              +
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-6 bg-card border-border">
        <CardContent className="flex items-center justify-between p-4 gap-3">
          <div>
            <p className="font-medium">Queue capacity</p>
            <p className="text-sm text-muted-foreground">
              Max walk-ins allowed in line
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button
              size="sm"
              variant="outline"
              aria-label="Decrease queue capacity"
              className="h-11 w-11 text-lg border-border"
              disabled={
                shopSettings.queue_cap <= 1 ||
                actionLoading === "queue-cap"
              }
              onClick={() =>
                handleAction(
                  () =>
                    setQueueCap(
                      shopSettings.id,
                      shopSettings.queue_cap - 1
                    ),
                  "queue-cap"
                )
              }
            >
              -
            </Button>
            <span className="text-2xl font-bold text-gold w-8 text-center">
              {shopSettings.queue_cap}
            </span>
            <Button
              size="sm"
              variant="outline"
              aria-label="Increase queue capacity"
              className="h-11 w-11 text-lg border-border"
              disabled={
                shopSettings.queue_cap >= 30 ||
                actionLoading === "queue-cap"
              }
              onClick={() =>
                handleAction(
                  () =>
                    setQueueCap(
                      shopSettings.id,
                      shopSettings.queue_cap + 1
                    ),
                  "queue-cap"
                )
              }
            >
              +
            </Button>
          </div>
        </CardContent>
      </Card>

      <Separator className="mb-6" />

      {/* In Progress */}
      {inProgressEntries.length > 0 && (
        <section aria-label="In Chair" className="mb-6">
          <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
            In Chair ({inProgressEntries.length})
          </h2>
          <div className="grid gap-3">
            {inProgressEntries.map((entry) => {
              const duration = entry.services?.duration_minutes ?? 45;
              const elapsedMin = entry.called_at
                ? Math.max(0, (nowMs - new Date(entry.called_at).getTime()) / 60000)
                : 0;
              const isOverdue = elapsedMin > duration;

              return (
                <Card
                  key={entry.id}
                  className={`bg-card ${
                    isOverdue ? "border-yellow-500/60" : "border-gold/40"
                  }`}
                >
                  <CardContent className="p-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-semibold text-lg truncate max-w-[200px] sm:max-w-[280px]">
                          {entry.customer_name}
                        </p>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <Badge variant="secondary" className="text-xs">
                            {entry.services?.name}
                          </Badge>
                          <Badge className="bg-gold/20 text-gold border-gold/30 text-xs">
                            In Progress
                          </Badge>
                          <span className="text-xs text-muted-foreground">
                            {Math.floor(elapsedMin)} min
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-10 border-border text-foreground"
                          disabled={actionLoading === `return-${entry.id}`}
                          onClick={() =>
                            handleAction(
                              () => returnToQueue(entry.id),
                              `return-${entry.id}`
                            )
                          }
                        >
                          Return
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-10 border-destructive text-destructive hover:bg-destructive/10"
                          onClick={() => setNoShowEntry(entry)}
                        >
                          No-Show
                        </Button>
                        <Button
                          onClick={() => setCompletingEntry(entry)}
                          className="h-10 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold"
                        >
                          Done
                        </Button>
                      </div>
                    </div>
                    {isOverdue && (
                      <div className="mt-3 p-2 rounded-md bg-yellow-500/10 border border-yellow-500/30">
                        <p className="text-yellow-400 text-xs font-medium">
                          Over expected time ({duration} min) — mark as done?
                        </p>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      {/* Waiting Queue */}
      <section aria-label="Waiting Queue">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">
          Waiting ({waitingEntries.length})
        </h2>

        {waitingEntries.length === 0 ? (
          <Card className="bg-card border-border">
            <CardContent className="p-8 text-center">
              <p className="text-muted-foreground">Queue is empty</p>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3">
            {waitingEntries.map((entry, index) => (
              <Card key={entry.id} className="bg-card border-border">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-4 min-w-0">
                    <span className="text-2xl font-bold text-gold w-8 text-center shrink-0">
                      {index + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold truncate max-w-[160px] sm:max-w-[240px]">
                        {entry.customer_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <Badge variant="secondary" className="text-xs">
                          {entry.services?.name}
                        </Badge>
                        {entry.source === "remote" && (
                          <Badge
                            variant="outline"
                            className={
                              entry.arrival_status === "on_my_way"
                                ? "border-yellow-500 text-yellow-400 text-xs"
                                : "border-emerald-500 text-emerald-400 text-xs"
                            }
                          >
                            {entry.arrival_status === "on_my_way"
                              ? "On My Way"
                              : "Here"}
                          </Badge>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap justify-end">
                    {entry.source === "remote" &&
                      entry.arrival_status === "on_my_way" && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="h-10 border-emerald-500 text-emerald-400 hover:bg-emerald-500/10"
                          aria-label={`Mark ${entry.customer_name} as here`}
                          onClick={() =>
                            handleAction(
                              () => markArrived(entry.id),
                              `arrived-${entry.id}`
                            )
                          }
                          disabled={actionLoading === `arrived-${entry.id}`}
                        >
                          Here
                        </Button>
                      )}
                    <Button
                      size="sm"
                      className="h-10 btn-gold"
                      aria-label={`Call ${entry.customer_name}`}
                      onClick={() =>
                        handleAction(
                          () => callNext(entry.id),
                          `call-${entry.id}`
                        )
                      }
                      disabled={
                        actionLoading === `call-${entry.id}` ||
                        inProgressEntries.length >= shopSettings.active_barbers
                      }
                    >
                      Call
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-10 border-yellow-500 text-yellow-400 hover:bg-yellow-500/10"
                      aria-label={`Move ${entry.customer_name} back in line`}
                      disabled={waitingEntries.length <= 1}
                      onClick={() => setSkippingEntry(entry)}
                    >
                      Move Back
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-10 border-destructive text-destructive hover:bg-destructive/10"
                      aria-label={`Remove ${entry.customer_name}`}
                      onClick={() => setRemovingEntry(entry)}
                    >
                      Remove
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </section>

      {/* Change PIN Dialog */}
      <ChangePinDialog
        open={showChangePin}
        onClose={() => setShowChangePin(false)}
      />

      {/* Complete Cut Confirmation */}
      <AlertDialog
        open={!!completingEntry}
        onOpenChange={(open) => {
          if (!open && actionLoading !== "complete") setCompletingEntry(null);
        }}
      >
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>Mark cut as done?</AlertDialogTitle>
            <AlertDialogDescription>
              This will complete{" "}
              <span className="font-semibold text-foreground">
                {completingEntry?.customer_name}
              </span>
              &apos;s{" "}
              <span className="font-semibold text-foreground">
                {completingEntry?.services?.name}
              </span>
              , log the cut, and clear their phone number.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-border"
              disabled={actionLoading === "complete"}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-emerald-700 hover:bg-emerald-800 text-white"
              disabled={actionLoading === "complete"}
              onClick={(e) => {
                e.preventDefault();
                handleCompleteCut();
              }}
            >
              {actionLoading === "complete" ? "Completing..." : "Done"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* In-Chair No-Show Confirmation */}
      <AlertDialog
        open={!!noShowEntry}
        onOpenChange={(open) => {
          if (!open && actionLoading !== "no-show") setNoShowEntry(null);
        }}
      >
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>Mark as no-show?</AlertDialogTitle>
            <AlertDialogDescription>
              This will clear{" "}
              <span className="font-semibold text-foreground">
                {noShowEntry?.customer_name}
              </span>{" "}
              from the chair without logging a completed haircut.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-border"
              disabled={actionLoading === "no-show"}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-700 hover:bg-red-800 text-white"
              disabled={actionLoading === "no-show"}
              onClick={async (e) => {
                e.preventDefault();
                if (!noShowEntry) return;
                const ok = await handleAction(
                  () => markNoShow(noShowEntry.id),
                  "no-show"
                );
                if (ok) setNoShowEntry(null);
              }}
            >
              {actionLoading === "no-show" ? "Clearing..." : "Mark No-Show"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Move Back (Skip) Confirmation Dialog */}
      <AlertDialog
        open={!!skippingEntry}
        onOpenChange={(open) => {
          if (!open && actionLoading !== "skip") setSkippingEntry(null);
        }}
      >
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>Move back in line?</AlertDialogTitle>
            <AlertDialogDescription>
              This will move{" "}
              <span className="font-semibold text-foreground">
                {skippingEntry?.customer_name}
              </span>{" "}
              back 2 spots in the waiting queue so the next ready customer can
              go first.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-border"
              disabled={actionLoading === "skip"}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="btn-gold"
              disabled={actionLoading === "skip"}
              onClick={async (e) => {
                e.preventDefault();
                if (!skippingEntry) return;
                const ok = await handleAction(
                  () => skipEntry(skippingEntry.id),
                  "skip"
                );
                if (ok) setSkippingEntry(null);
              }}
            >
              {actionLoading === "skip" ? "Moving..." : "Move Back"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Remove Confirmation Dialog */}
      <AlertDialog
        open={!!removingEntry}
        onOpenChange={(open) => {
          if (!open && actionLoading !== "remove") setRemovingEntry(null);
        }}
      >
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>Remove from queue?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove{" "}
              <span className="font-semibold text-foreground">
                {removingEntry?.customer_name}
              </span>{" "}
              from the queue and clear their phone number. This can&apos;t be
              undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-border"
              disabled={actionLoading === "remove"}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-700 hover:bg-red-800 text-white"
              disabled={actionLoading === "remove"}
              onClick={async (e) => {
                e.preventDefault();
                if (!removingEntry) return;
                const ok = await handleAction(
                  () => removeEntry(removingEntry.id),
                  "remove"
                );
                if (ok) setRemovingEntry(null);
              }}
            >
              {actionLoading === "remove" ? "Removing..." : "Remove"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Close Shop Confirmation Dialog */}
      <AlertDialog
        open={showCloseConfirm}
        onOpenChange={(open) => {
          if (!open && actionLoading !== "toggle") setShowCloseConfirm(false);
        }}
      >
        <AlertDialogContent className="bg-card border-border">
          <AlertDialogHeader>
            <AlertDialogTitle>Close the walk-in queue?</AlertDialogTitle>
            <AlertDialogDescription>
              There{" "}
              {waitingEntries.length === 1 ? "is" : "are"} still{" "}
              <span className="font-semibold text-foreground">
                {waitingEntries.length}{" "}
                {waitingEntries.length === 1 ? "person" : "people"} waiting
              </span>
              . Closing the queue stops new walk-ins and clears the waiting
              list (cuts already in the chair stay active until marked Done).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              className="border-border"
              disabled={actionLoading === "toggle"}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-700 hover:bg-red-800 text-white"
              disabled={actionLoading === "toggle"}
              onClick={async (e) => {
                e.preventDefault();
                const ok = await handleAction(
                  () => toggleShopOpen(shopSettings.id, false),
                  "toggle"
                );
                if (ok) setShowCloseConfirm(false);
              }}
            >
              {actionLoading === "toggle" ? "Closing..." : "Close Queue"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </main>
  );
}
