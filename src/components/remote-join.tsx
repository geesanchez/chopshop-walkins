"use client";

import { useState, useEffect, useCallback } from "react";
import { useQueue } from "@/hooks/use-queue";
import { useCountdown } from "@/hooks/use-countdown";
import {
  joinRemoteQueue,
  fetchTicketStatus,
  type TicketStatus,
} from "@/lib/queue-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import type { QueueEntry, Service } from "@/lib/supabase/types";
import Image from "next/image";
import Link from "next/link";
import { SHOP } from "@/lib/shop-config";
import { Turnstile } from "@/components/turnstile";

type Step = "name" | "phone" | "verify" | "service" | "confirmation";

const ACTIVE_TICKET_KEY = "chopshop_active_ticket_v1";

interface SavedTicket {
  id: string;
  customer_name: string;
  service_name?: string;
  savedAt: number;
}

function saveTicket(entry: QueueEntry, serviceName?: string) {
  try {
    const payload: SavedTicket = {
      id: entry.id,
      customer_name: entry.customer_name,
      service_name: serviceName,
      savedAt: Date.now(),
    };
    localStorage.setItem(ACTIVE_TICKET_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function clearSavedTicket() {
  try {
    localStorage.removeItem(ACTIVE_TICKET_KEY);
  } catch {
    // Ignore
  }
}

export function RemoteJoin() {
  const {
    queue,
    services,
    walkinBarbers,
    getBarberName,
    shopSettings,
    activeCount,
    isFull,
    loading,
    error: queueError,
    isStale,
    placeInLine,
    isBeingServed,
    estimateWait,
    refetch,
    retry,
  } = useQueue();

  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [verifiedPhone, setVerifiedPhone] = useState("");
  const [code, setCode] = useState("");
  const [sendingCode, setSendingCode] = useState(false);
  const [verifyingCode, setVerifyingCode] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<QueueEntry | null>(null);
  const [terminalTicket, setTerminalTicket] = useState<TicketStatus | null>(null);
  const [restoredBarberName, setRestoredBarberName] = useState<string | null>(null);
  const [checkingTicket, setCheckingTicket] = useState(false);
  const [justJoined, setJustJoined] = useState(false);
  const [turnstileToken, setTurnstileToken] = useState("");
  const [demoHint, setDemoHint] = useState<string | null>(null);

  // Restore active queue ticket across page refreshes / mobile tab eviction
  useEffect(() => {
    let active = true;
    async function restore() {
      let raw: string | null = null;
      try {
        raw = localStorage.getItem(ACTIVE_TICKET_KEY);
      } catch {
        return;
      }
      if (!raw) return;

      let saved: SavedTicket;
      try {
        saved = JSON.parse(raw) as SavedTicket;
      } catch {
        clearSavedTicket();
        return;
      }

      // Expire local saved tickets older than 6 hours
      if (!saved?.id || Date.now() - saved.savedAt > 6 * 60 * 60_000) {
        clearSavedTicket();
        return;
      }

      const ticket = await fetchTicketStatus(saved.id);
      if (!active) return;

      if (!ticket) {
        clearSavedTicket();
        return;
      }

      const restoredEntry: QueueEntry = {
        id: ticket.id,
        customer_name: ticket.customer_name,
        service_id: "",
        status: ticket.status,
        arrival_status: ticket.arrival_status,
        position: 0,
        source: "remote",
        phone: null,
        assigned_barber_id: null,
        created_at: ticket.created_at,
        called_at: null,
        completed_at: null,
      };
      setResult(restoredEntry);
      setRestoredBarberName(ticket.barber_name ?? null);
      setStep("confirmation");
      if (ticket.status !== "waiting" && ticket.status !== "in_progress") {
        setTerminalTicket(ticket);
      }
    }
    restore().catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Resend cooldown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [resendCooldown]);

  const place = result ? placeInLine(result.id) : 0;
  const waitMinutes = result ? estimateWait(result.id) : 0;
  const serving = result ? isBeingServed(result.id) : false;
  const stillWaiting = place > 0;
  const liveEntry = result ? queue.find((e) => e.id === result.id) : null;
  const isOnMyWay = liveEntry?.arrival_status === "on_my_way";
  const servingBarberName =
    getBarberName(liveEntry?.assigned_barber_id ?? result?.assigned_barber_id) ??
    terminalTicket?.barber_name ??
    restoredBarberName;
  const countdown = useCountdown(waitMinutes);

  // When an active confirmed ticket disappears from live queue, look up exact status (completed vs removed)
  useEffect(() => {
    if (
      step !== "confirmation" ||
      !result ||
      stillWaiting ||
      serving ||
      justJoined ||
      loading
    ) {
      return;
    }

    let active = true;
    async function resolveStatus() {
      setCheckingTicket(true);
      const ticket = await fetchTicketStatus(result!.id);
      if (!active) return;
      if (ticket) {
        setTerminalTicket(ticket);
        if (ticket.status === "completed") {
          clearSavedTicket();
        }
      }
      setCheckingTicket(false);
    }
    resolveStatus().catch(() => {
      if (active) setCheckingTicket(false);
    });
    return () => {
      active = false;
    };
  }, [step, result, stillWaiting, serving, justJoined, loading]);

  const resetAll = useCallback(() => {
    clearSavedTicket();
    setStep("name");
    setName("");
    setPhone("");
    setVerifiedPhone("");
    setCode("");
    setSelectedService(null);
    setResult(null);
    setTerminalTicket(null);
    setRestoredBarberName(null);
    setJustJoined(false);
    setError("");
    setTurnstileToken("");
    setDemoHint(null);
  }, []);

  if (loading && !shopSettings) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center p-6">
        <p className="text-muted-foreground">Loading live queue status...</p>
      </main>
    );
  }

  if (queueError && !shopSettings) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center"
      >
        <p role="alert" className="text-destructive font-semibold">
          Couldn&apos;t connect to the walk-in queue
        </p>
        <p className="text-sm text-muted-foreground max-w-xs">{queueError}</p>
        <div className="flex flex-col gap-3 w-full max-w-xs mt-2">
          <Button className="h-12 btn-gold" onClick={() => retry()}>
            Try Again
          </Button>
          <a
            href={SHOP.phoneTel}
            className="flex items-center justify-center h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
          >
            Call Shop — {SHOP.phone}
          </a>
        </div>
      </main>
    );
  }

  if (!shopSettings) return null;

  // Shop is closed
  if (!shopSettings.is_open && step !== "confirmation") {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center gap-5 px-6 pt-10 pb-8 text-center"
      >
        <Link href="/" className="inline-flex items-center">
          <Image
            src="/logo.jpeg"
            alt="The Chop Shop home"
            width={110}
            height={110}
            className="rounded-full"
            sizes="110px"
          />
        </Link>
        <h1 className="text-3xl font-bold text-gold">The Chop Shop</h1>
        <p className="text-lg text-muted-foreground">
          Walk-in queue is currently closed
        </p>
        <div className="text-sm text-muted-foreground space-y-1">
          <p className="font-semibold text-foreground">Shop Hours</p>
          <p>{SHOP.hours.weekday}</p>
          <p>{SHOP.hours.saturday}</p>
          <p>{SHOP.hours.closed}</p>
        </div>
        <div className="w-full max-w-xs space-y-3 mt-2">
          <a
            href={SHOP.bookingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center w-full h-12 rounded-lg btn-gold"
          >
            Book Appointment on Booksy
          </a>
          <a
            href={SHOP.mainSiteUrl}
            className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
          >
            &larr; Back to Main Website
          </a>
        </div>
      </main>
    );
  }

  // Queue is full
  if (isFull && step !== "confirmation") {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center gap-5 px-6 pt-10 pb-8 text-center"
      >
        <Link href="/" className="inline-flex items-center">
          <Image
            src="/logo.jpeg"
            alt="The Chop Shop home"
            width={110}
            height={110}
            className="rounded-full"
            sizes="110px"
          />
        </Link>
        <h1 className="text-3xl font-bold text-gold">The Chop Shop</h1>
        <p className="text-lg text-foreground font-semibold">
          Queue is full right now
        </p>
        <p className="text-sm text-muted-foreground">
          {activeCount} / {shopSettings.queue_cap} spots taken. Check back
          shortly or book an upcoming appointment.
        </p>
        <div className="w-full max-w-xs space-y-3 mt-2">
          <a
            href={SHOP.bookingUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-center w-full h-12 rounded-lg btn-gold"
          >
            Book Appointment on Booksy
          </a>
          <a
            href={SHOP.mainSiteUrl}
            className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
          >
            &larr; Back to Main Website
          </a>
        </div>
      </main>
    );
  }

  // Confirmation — live updating + refresh-safe
  if (step === "confirmation" && result) {
    const isCompleted = terminalTicket?.status === "completed";
    const syncingAfterJoin = justJoined && !stillWaiting && !serving;

    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center gap-5 px-6 pt-8 pb-8 text-center"
      >
        <Link href="/">
          <Image
            src="/logo.jpeg"
            alt="The Chop Shop home"
            width={88}
            height={88}
            className="rounded-full"
            sizes="88px"
          />
        </Link>

        {isStale && (
          <div
            role="status"
            aria-live="polite"
            className="w-full max-w-xs rounded-lg border border-yellow-500/40 bg-yellow-500/10 px-4 py-2 text-xs text-yellow-300"
          >
            Connection interrupted — reconnecting automatically...
          </div>
        )}

        <div aria-live="polite" aria-atomic="true" className="w-full flex flex-col items-center gap-5">
          {syncingAfterJoin || checkingTicket ? (
            <>
              <h1 className="text-2xl font-bold text-gold">You&apos;re in line!</h1>
              <p className="text-lg">{result.customer_name}</p>
              <p className="text-sm text-muted-foreground">
                Syncing your live position...
              </p>
            </>
          ) : stillWaiting ? (
            <>
              <h1 className="text-2xl font-bold text-gold">
                You&apos;re in line!
              </h1>
              <p className="text-lg">{result.customer_name}</p>

              <Card className="bg-card border-gold/30 w-full max-w-xs">
                <CardContent className="p-5 text-center space-y-3">
                  <div>
                    <p className="text-sm text-muted-foreground">Your position</p>
                    <p className="text-5xl font-bold text-gold">{place}</p>
                  </div>
                  <div>
                    <p className="text-sm text-muted-foreground">Estimated wait</p>
                    <p
                      className={`text-2xl font-semibold ${
                        countdown.isExpired
                          ? "text-gold"
                          : countdown.isUnderOneMinute
                            ? "text-gold animate-pulse"
                            : ""
                      }`}
                    >
                      {waitMinutes === 0
                        ? "Ready now"
                        : countdown.isExpired
                          ? "Almost there!"
                          : countdown.display}
                    </p>
                  </div>
                  {walkinBarbers.length > 0 && (
                    <div className="pt-2 border-t border-border/60">
                      <p className="text-xs text-muted-foreground">
                        Walk-in barbers today
                      </p>
                      <p className="text-sm font-medium text-foreground mt-0.5">
                        {walkinBarbers.map((b) => b.name).join(" · ")}
                      </p>
                    </div>
                  )}
                </CardContent>
              </Card>

              {isOnMyWay ? (
                <div className="bg-yellow-500/10 border border-yellow-500/30 rounded-lg p-4 w-full max-w-xs">
                  <p className="text-yellow-400 font-medium text-sm">
                    You&apos;re marked as &quot;On My Way&quot;
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Please arrive and check in with staff within 30 minutes so
                    your spot stays active. Safe to refresh or lock your phone.
                  </p>
                </div>
              ) : (
                <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-4 w-full max-w-xs">
                  <p className="text-emerald-400 font-medium text-sm">
                    You&apos;re checked in
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Hang tight — we&apos;ll call your name when your chair is ready.
                  </p>
                </div>
              )}

              <div className="w-full max-w-xs space-y-3 mt-1">
                <a
                  href={SHOP.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center w-full h-12 rounded-lg bg-secondary text-foreground font-medium hover:bg-secondary/80 transition-colors"
                >
                  Get Directions
                </a>
                <a
                  href={SHOP.phoneTel}
                  className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
                >
                  Call Shop — {SHOP.phone}
                </a>
              </div>
            </>
          ) : serving ? (
            <>
              <h1 className="text-3xl font-bold text-gold">You&apos;re up next!</h1>
              <p className="text-lg">{result.customer_name}</p>
              <Card className="bg-gold/10 border-gold/40 w-full max-w-xs">
                <CardContent className="p-5 text-center space-y-2">
                  {servingBarberName ? (
                    <>
                      <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                        Your barber
                      </p>
                      <p className="text-3xl font-bold text-gold">
                        {servingBarberName}
                      </p>
                      <p className="text-sm text-foreground font-medium">
                        Head to {servingBarberName}&apos;s chair — they&apos;re ready for you!
                      </p>
                    </>
                  ) : (
                    <p className="text-lg text-gold font-semibold">
                      Head to the chair — your barber is ready!
                    </p>
                  )}
                </CardContent>
              </Card>
              <div className="w-full max-w-xs space-y-3 mt-1">
                <a
                  href={SHOP.mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-center w-full h-12 rounded-lg btn-gold transition-colors"
                >
                  Get Directions
                </a>
                <a
                  href={SHOP.phoneTel}
                  className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
                >
                  Call Shop — {SHOP.phone}
                </a>
              </div>
            </>
          ) : isCompleted ? (
            <>
              <h1 className="text-2xl font-bold text-gold">
                Thanks for visiting!
              </h1>
              <p className="text-muted-foreground max-w-xs">
                Your cut
                {servingBarberName ? ` with ${servingBarberName}` : ""} at The
                Chop Shop is complete. See you next time,{" "}
                {result.customer_name}!
              </p>
              <div className="w-full max-w-xs space-y-3 mt-2">
                <Button className="w-full h-12 btn-gold" onClick={resetAll}>
                  Join Queue Another Time
                </Button>
                <a
                  href={SHOP.mainSiteUrl}
                  className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
                >
                  &larr; Back to Main Website
                </a>
              </div>
            </>
          ) : (
            <>
              <h1 className="text-2xl font-bold text-foreground">
                You&apos;re no longer in the queue
              </h1>
              <p className="text-muted-foreground max-w-xs">
                Your spot was removed or expired. If this was a mistake, join
                again or give the shop a call.
              </p>
              <div className="w-full max-w-xs space-y-3 mt-2">
                <Button className="w-full h-12 btn-gold" onClick={resetAll}>
                  Join Again
                </Button>
                <a
                  href={SHOP.phoneTel}
                  className="flex items-center justify-center w-full h-12 rounded-lg border border-border text-foreground font-medium hover:bg-secondary/50 transition-colors"
                >
                  Call Shop — {SHOP.phone}
                </a>
              </div>
            </>
          )}
        </div>
      </main>
    );
  }

  async function handleSendCode() {
    if (sendingCode || phone.replace(/\D/g, "").length < 10 || !turnstileToken) {
      return;
    }
    setSendingCode(true);
    setError("");

    try {
      const res = await fetch("/api/send-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, turnstileToken }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to send code");
        return;
      }

      setVerifiedPhone(data.phone);
      setDemoHint(data.demoCode ? `Demo SMS code: ${data.demoCode}` : null);
      setResendCooldown(30);
      setStep("verify");
    } catch {
      setError("Network error — please try again.");
    } finally {
      setSendingCode(false);
    }
  }

  async function handleVerifyCode() {
    if (verifyingCode || code.length < 6) return;
    setVerifyingCode(true);
    setError("");

    try {
      const res = await fetch("/api/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: verifiedPhone, code }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Invalid code");
        return;
      }

      setStep("service");
    } catch {
      setError("Network error — please try again.");
    } finally {
      setVerifyingCode(false);
    }
  }

  async function handleSubmit() {
    if (!selectedService || submitting) return;
    setSubmitting(true);
    setError("");

    try {
      const entry = await joinRemoteQueue(name.trim(), selectedService.id);
      saveTicket(entry, selectedService.name);
      setJustJoined(true);
      setResult(entry);
      setTerminalTicket(null);
      setStep("confirmation");
      await refetch();
      setJustJoined(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
      setJustJoined(false);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      id="main-content"
      className="min-h-screen flex flex-col items-center gap-4 px-6 pt-8 pb-8"
    >
      <Link href="/" className="inline-flex items-center">
        <Image
          src="/logo.jpeg"
          alt="The Chop Shop home"
          width={88}
          height={88}
          className="rounded-full"
          priority
          sizes="88px"
        />
      </Link>
      <h1 className="text-3xl font-bold text-gold text-center">
        The Chop Shop
        <span className="block text-base font-normal text-muted-foreground mt-0.5">
          Join the Queue
        </span>
      </h1>
      <p className="text-xs text-muted-foreground">
        {activeCount} / {shopSettings.queue_cap} in queue · SMS verification required
      </p>
      {walkinBarbers.length > 0 && (
        <div className="w-full max-w-sm rounded-lg border border-gold/30 bg-card/80 px-3.5 py-2 text-center">
          <p className="text-xs text-muted-foreground">
            Taking walk-ins today:{" "}
            <span className="font-semibold text-foreground">
              {walkinBarbers.map((b) => b.name).join(" · ")}
            </span>
          </p>
        </div>
      )}

      {/* Step 1: Name */}
      {step === "name" && (
        <div className="w-full max-w-sm space-y-4">
          <label
            htmlFor="remote-name"
            className="block text-sm font-medium text-muted-foreground"
          >
            What&apos;s your name?
          </label>
          <Input
            id="remote-name"
            type="text"
            autoComplete="given-name"
            maxLength={50}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter your first name"
            className="h-14 text-lg bg-secondary border-border text-center"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) {
                setStep(verifiedPhone ? "service" : "phone");
              }
            }}
          />
          <Button
            className="w-full h-14 text-lg btn-gold"
            disabled={!name.trim()}
            onClick={() => setStep(verifiedPhone ? "service" : "phone")}
          >
            Next
          </Button>
          <div className="text-center pt-1">
            <a
              href={SHOP.mainSiteUrl}
              className="inline-flex items-center min-h-11 px-2 text-sm text-muted-foreground hover:text-gold transition-colors"
            >
              &larr; Back to Main Website
            </a>
          </div>
        </div>
      )}

      {/* Step 2: Phone Number */}
      {step === "phone" && (
        <div className="w-full max-w-sm space-y-3.5">
          <p className="text-center text-lg">
            Hey <span className="text-gold font-semibold">{name.trim()}</span>,
            enter your phone number
          </p>
          <p className="text-xs text-muted-foreground text-center">
            We&apos;ll send a 6-digit SMS code to verify it&apos;s you
          </p>
          <label htmlFor="remote-phone" className="sr-only">
            Phone number
          </label>
          <Input
            id="remote-phone"
            type="tel"
            autoComplete="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(831) 555-1234"
            className="h-14 text-lg bg-secondary border-border text-center"
            autoFocus
            onKeyDown={(e) => {
              if (
                e.key === "Enter" &&
                !sendingCode &&
                phone.replace(/\D/g, "").length >= 10 &&
                turnstileToken
              ) {
                handleSendCode();
              }
            }}
          />

          <p className="text-xs text-muted-foreground text-center leading-relaxed">
            By entering your phone number, you agree to receive a verification
            code and a notification when it&apos;s your turn. Msg &amp; data rates
            may apply. Reply STOP to opt-out. See our{" "}
            <Link
              href="/privacy"
              className="underline text-foreground hover:text-gold inline-block py-1"
            >
              Privacy Policy
            </Link>{" "}
            and{" "}
            <Link
              href="/terms"
              className="underline text-foreground hover:text-gold inline-block py-1"
            >
              Terms
            </Link>
            .
          </p>

          <Turnstile
            onVerify={setTurnstileToken}
            onExpire={() => setTurnstileToken("")}
          />

          {error && (
            <p
              role="alert"
              aria-live="polite"
              className="text-destructive text-sm text-center font-medium"
            >
              {error}
            </p>
          )}

          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1 h-14 text-lg border-border"
              aria-label="Go back to name entry"
              onClick={() => {
                setStep("name");
                setError("");
                setTurnstileToken("");
              }}
            >
              Back
            </Button>
            <Button
              className="flex-1 h-14 text-lg btn-gold"
              disabled={
                phone.replace(/\D/g, "").length < 10 ||
                sendingCode ||
                !turnstileToken
              }
              onClick={handleSendCode}
            >
              {sendingCode ? "Sending..." : "Send Code"}
            </Button>
          </div>
        </div>
      )}

      {/* Step 3: Verify Code */}
      {step === "verify" && (
        <div className="w-full max-w-sm space-y-4">
          <p className="text-center text-lg">Enter the 6-digit code sent to</p>
          <p className="text-center text-gold font-semibold">{verifiedPhone}</p>
          {demoHint && (
            <p className="text-xs text-emerald-300 text-center">{demoHint}</p>
          )}
          <label htmlFor="remote-code" className="sr-only">
            6-digit verification code
          </label>
          <Input
            id="remote-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            placeholder="6-digit code"
            maxLength={6}
            className="h-14 text-2xl bg-secondary border-border text-center tracking-[0.5em]"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && !verifyingCode && code.length === 6) {
                handleVerifyCode();
              }
            }}
          />

          {error && (
            <p
              role="alert"
              aria-live="polite"
              className="text-destructive text-sm text-center font-medium"
            >
              {error}
            </p>
          )}

          <Button
            className="w-full h-14 text-lg btn-gold"
            disabled={code.length < 6 || verifyingCode}
            onClick={handleVerifyCode}
          >
            {verifyingCode ? "Verifying..." : "Verify"}
          </Button>

          <div className="flex items-center justify-between gap-2 pt-1">
            <button
              type="button"
              className="min-h-11 px-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
              onClick={() => {
                setCode("");
                setError("");
                setVerifiedPhone("");
                setStep("phone");
              }}
            >
              Change phone
            </button>
            <button
              type="button"
              disabled={resendCooldown > 0 || sendingCode}
              className="min-h-11 px-2 text-sm text-gold hover:underline disabled:text-muted-foreground disabled:no-underline transition-colors"
              onClick={() => {
                setCode("");
                setError("");
                if (turnstileToken) {
                  handleSendCode();
                } else {
                  setStep("phone");
                }
              }}
            >
              {resendCooldown > 0
                ? `Resend in ${resendCooldown}s`
                : "Resend code"}
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Service */}
      {step === "service" && (
        <div className="w-full max-w-sm space-y-4">
          <p className="text-center text-lg">
            Hey <span className="text-gold font-semibold">{name.trim()}</span>,
            what do you need?
          </p>
          <div className="grid gap-3">
            {services.map((service) => (
              <Button
                key={service.id}
                variant={
                  selectedService?.id === service.id ? "default" : "secondary"
                }
                className={`h-16 text-lg justify-between px-6 ${
                  selectedService?.id === service.id ? "btn-gold" : ""
                }`}
                aria-pressed={selectedService?.id === service.id}
                onClick={() => setSelectedService(service)}
              >
                <span>{service.name}</span>
                <span className="text-sm opacity-80">
                  {service.price != null ? `$${service.price} · ` : ""}~
                  {service.duration_minutes} min
                </span>
              </Button>
            ))}
          </div>

          {error && (
            <p
              role="alert"
              aria-live="polite"
              className="text-destructive text-sm text-center font-medium"
            >
              {error}
            </p>
          )}

          <div className="flex gap-3">
            <Button
              variant="outline"
              className="flex-1 h-14 text-lg border-border"
              aria-label="Go back to edit your name"
              onClick={() => {
                setStep("name");
                setError("");
              }}
            >
              Edit Name
            </Button>
            <Button
              className="flex-1 h-14 text-lg btn-gold"
              disabled={!selectedService || submitting}
              onClick={handleSubmit}
            >
              {submitting ? "Joining..." : "Join Queue"}
            </Button>
          </div>
        </div>
      )}
    </main>
  );
}
