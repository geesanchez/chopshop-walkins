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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  callNext,
  assignBarber,
  toggleWalkinBarber,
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
const CALLING_BARBER_KEY = "chopshop_calling_barber_v1";

function readSavedCallingBarber(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem(CALLING_BARBER_KEY) || null;
  } catch {
    return null;
  }
}

function saveCallingBarber(barberId: string | null) {
  try {
    if (barberId) {
      localStorage.setItem(CALLING_BARBER_KEY, barberId);
    } else {
      localStorage.removeItem(CALLING_BARBER_KEY);
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

export function StaffDashboard({ onSignedOut }: StaffDashboardProps) {
  const {
    queue,
    barbers,
    walkinBarbers,
    getBarberName,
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
  const [callingEntry, setCallingEntry] =
    useState<QueueEntryWithService | null>(null);
  const [assigningEntry, setAssigningEntry] =
    useState<QueueEntryWithService | null>(null);
  const [showAllPickerBarbers, setShowAllPickerBarbers] = useState(false);
  const [callingAsBarberId, setCallingAsBarberId] = useState<string | null>(
    readSavedCallingBarber
  );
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
  const callingAsBarber =
    callingAsBarberId ? barbers.find((b) => b.id === callingAsBarberId) ?? null : null;

  function handleSelectCallingAs(barberId: string | null) {
    setCallingAsBarberId(barberId);
    saveCallingBarber(barberId);
  }

  function handleCallButtonClick(entry: QueueEntryWithService) {
    // 1. Barber locked into their own device -> 1-tap instant call
    if (callingAsBarber) {
      handleAction(
        () => callNext(entry.id, callingAsBarber.id),
        `call-${entry.id}`
      );
      return;
    }
    // 2. Only 1 barber taking walk-ins today -> auto-assign in 1 tap
    if (walkinBarbers.length === 1) {
      handleAction(
        () => callNext(entry.id, walkinBarbers[0].id),
        `call-${entry.id}`
      );
      return;
    }
    // 3. Multiple walk-in barbers on shift -> quick 1-tap picker
    if (walkinBarbers.length > 1) {
      setShowAllPickerBarbers(false);
      setCallingEntry(entry);
      return;
    }
    // 4. No walk-in barbers tagged yet -> call immediately (unassigned)
    handleAction(() => callNext(entry.id, null), `call-${entry.id}`);
  }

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

      {/* Active Barbers & Walk-in Roster Control */}
      <Card className="mb-4 bg-card border-border">
        <CardContent className="p-4 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="font-medium">Barbers on walk-ins</p>
              <p className="text-sm text-muted-foreground">
                Tap barbers taking walk-ins today — shown on TV &amp; join page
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
          </div>

          {barbers.length > 0 && (
            <div className="pt-3 border-t border-border/60">
              <div
                role="group"
                aria-label="Toggle barbers taking walk-ins today"
                className="flex flex-wrap gap-2"
              >
                {barbers.map((barber) => {
                  const isOn = Boolean(barber.on_walkins);
                  const isBusy = actionLoading === `walkin-${barber.id}`;
                  return (
                    <button
                      key={barber.id}
                      type="button"
                      aria-pressed={isOn}
                      disabled={isBusy}
                      onClick={() =>
                        handleAction(
                          () =>
                            toggleWalkinBarber(
                              barber.id,
                              !isOn,
                              shopSettings.id
                            ),
                          `walkin-${barber.id}`
                        )
                      }
                      className={`inline-flex items-center gap-1.5 min-h-11 px-3.5 rounded-full border text-sm font-medium transition-colors cursor-pointer disabled:opacity-60 ${
                        isOn
                          ? "bg-gold text-black border-gold font-semibold"
                          : "bg-secondary/60 text-foreground border-border hover:border-gold/60"
                      }`}
                    >
                      {isOn && <span aria-hidden="true">✓</span>}
                      <span>{barber.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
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

      {/* Sticky per-device "Calling as" selector for 1-tap barber calls */}
      {barbers.length > 0 && (
        <section
          aria-label="Calling as barber selector"
          className="mb-6 rounded-xl border border-border bg-card p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-foreground">
              Calling as{" "}
              <span className="text-gold font-semibold">
                {callingAsBarber ? callingAsBarber.name : "Front Desk (Ask)"}
              </span>
            </p>
            <p className="text-xs text-muted-foreground">
              {callingAsBarber
                ? `Tapping Call assigns ${callingAsBarber.name} in 1 tap (saved on this device)`
                : "Tap your name for 1-tap calls, or keep Front Desk to pick per call"}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={!callingAsBarber}
              onClick={() => handleSelectCallingAs(null)}
              className={`min-h-10 px-3.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                !callingAsBarber
                  ? "bg-gold text-black border-gold"
                  : "bg-secondary/60 text-foreground border-border hover:border-gold/60"
              }`}
            >
              Front Desk (Ask)
            </button>
            {(walkinBarbers.length > 0 ? walkinBarbers : barbers).map((barber) => {
              const selected = callingAsBarber?.id === barber.id;
              return (
                <button
                  key={barber.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectCallingAs(barber.id)}
                  className={`min-h-10 px-3.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                    selected
                      ? "bg-gold text-black border-gold"
                      : "bg-secondary/60 text-foreground border-border hover:border-gold/60"
                  }`}
                >
                  {barber.name}
                </button>
              );
            })}
            {callingAsBarber &&
              walkinBarbers.length > 0 &&
              !walkinBarbers.some((b) => b.id === callingAsBarber.id) && (
                <button
                  type="button"
                  aria-pressed={true}
                  onClick={() => handleSelectCallingAs(callingAsBarber.id)}
                  className="min-h-10 px-3.5 rounded-full border text-xs font-semibold bg-gold text-black border-gold cursor-pointer"
                >
                  {callingAsBarber.name}
                </button>
              )}
          </div>
        </section>
      )}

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
              const barberName = getBarberName(entry.assigned_barber_id);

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
                          <button
                            type="button"
                            aria-label={
                              barberName
                                ? `Change barber for ${entry.customer_name} (currently ${barberName})`
                                : `Assign barber for ${entry.customer_name}`
                            }
                            onClick={() => {
                              setShowAllPickerBarbers(false);
                              setAssigningEntry(entry);
                            }}
                            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold border transition-colors cursor-pointer ${
                              barberName
                                ? "bg-gold/20 text-gold border-gold/40 hover:bg-gold/30"
                                : "bg-secondary/60 text-muted-foreground border-border hover:border-gold/60 hover:text-foreground"
                            }`}
                          >
                            {barberName ? `with ${barberName}` : "+ Assign barber"}
                          </button>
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
                      aria-label={
                        callingAsBarber
                          ? `Call ${entry.customer_name} for ${callingAsBarber.name}`
                          : `Call ${entry.customer_name}`
                      }
                      onClick={() => handleCallButtonClick(entry)}
                      disabled={
                        actionLoading === `call-${entry.id}` ||
                        inProgressEntries.length >= shopSettings.active_barbers
                      }
                    >
                      {callingAsBarber ? `Call · ${callingAsBarber.name}` : "Call"}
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
              {completingEntry?.assigned_barber_id &&
                getBarberName(completingEntry.assigned_barber_id) && (
                  <>
                    {" "}
                    with{" "}
                    <span className="font-semibold text-foreground">
                      {getBarberName(completingEntry.assigned_barber_id)}
                    </span>
                  </>
                )}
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

      {/* Quick 1-Tap Barber Picker Dialog (Front Desk Call / Reassign Chair) */}
      <Dialog
        open={Boolean(callingEntry || assigningEntry)}
        onOpenChange={(open) => {
          if (!open) {
            setCallingEntry(null);
            setAssigningEntry(null);
            setShowAllPickerBarbers(false);
          }
        }}
      >
        <DialogContent className="bg-card border-border sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-gold">
              {callingEntry
                ? `Who's taking ${callingEntry.customer_name}?`
                : assigningEntry
                  ? `Who's serving ${assigningEntry.customer_name}?`
                  : "Select barber"}
            </DialogTitle>
            <DialogDescription>
              {callingEntry
                ? "The customer will see their barber's name on the TV board, join screen, and SMS."
                : "Update which barber is shown for this chair on the TV board and customer screen."}
            </DialogDescription>
          </DialogHeader>

          {(() => {
            const targetEntry = callingEntry ?? assigningEntry;
            const isCalling = Boolean(callingEntry);
            const pickerList =
              showAllPickerBarbers || walkinBarbers.length === 0
                ? barbers
                : walkinBarbers;

            return (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-2 gap-2.5">
                  {pickerList.map((barber) => {
                    const isCurrent =
                      !isCalling &&
                      targetEntry?.assigned_barber_id === barber.id;
                    return (
                      <Button
                        key={barber.id}
                        type="button"
                        variant={isCurrent ? "default" : "outline"}
                        className={`h-12 text-base font-semibold ${
                          isCurrent
                            ? "btn-gold"
                            : "border-gold/50 hover:bg-gold/15 hover:border-gold text-foreground"
                        }`}
                        disabled={actionLoading !== null}
                        onClick={async () => {
                          if (!targetEntry) return;
                          const ok = await handleAction(
                            () =>
                              isCalling
                                ? callNext(targetEntry.id, barber.id)
                                : assignBarber(targetEntry.id, barber.id),
                            isCalling
                              ? `call-${targetEntry.id}`
                              : `assign-${targetEntry.id}`
                          );
                          if (ok) {
                            setCallingEntry(null);
                            setAssigningEntry(null);
                            setShowAllPickerBarbers(false);
                          }
                        }}
                      >
                        {barber.name}
                      </Button>
                    );
                  })}
                </div>

                {walkinBarbers.length > 0 &&
                  walkinBarbers.length < barbers.length && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="w-full h-10 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setShowAllPickerBarbers((prev) => !prev)}
                    >
                      {showAllPickerBarbers
                        ? "Show only today's walk-in barbers"
                        : `Show all ${barbers.length} barbers`}
                    </Button>
                  )}

                <div className="flex gap-2 pt-2 border-t border-border/60">
                  <Button
                    type="button"
                    variant="outline"
                    className="flex-1 h-11 border-border"
                    disabled={actionLoading !== null}
                    onClick={async () => {
                      if (!targetEntry) return;
                      const ok = await handleAction(
                        () =>
                          isCalling
                            ? callNext(targetEntry.id, null)
                            : assignBarber(targetEntry.id, null),
                        isCalling
                          ? `call-${targetEntry.id}`
                          : `assign-${targetEntry.id}`
                      );
                      if (ok) {
                        setCallingEntry(null);
                        setAssigningEntry(null);
                        setShowAllPickerBarbers(false);
                      }
                    }}
                  >
                    {isCalling ? "Call Without Barber" : "Clear Barber"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 px-4"
                    onClick={() => {
                      setCallingEntry(null);
                      setAssigningEntry(null);
                      setShowAllPickerBarbers(false);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            );
          })()}
        </DialogContent>
      </Dialog>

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
