"use client";

import { useState, useEffect, useCallback } from "react";
import { useQueue } from "@/hooks/use-queue";
import { useCountdown } from "@/hooks/use-countdown";
import { joinKioskQueue } from "@/lib/queue-actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import type { QueueEntry, Service } from "@/lib/supabase/types";
import Image from "next/image";
import { SHOP } from "@/lib/shop-config";

type Step = "name" | "service" | "confirmation";

const CONFIRM_AUTO_RESET_SECONDS = 15;
const IDLE_FORM_RESET_MS = 60_000;

export function KioskForm() {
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
    placeInLine,
    isBeingServed,
    estimateWait,
    refetch,
    retry,
  } = useQueue();
  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState("");
  const [selectedService, setSelectedService] = useState<Service | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<QueueEntry | null>(null);
  const [resetSecondsLeft, setResetSecondsLeft] = useState(
    CONFIRM_AUTO_RESET_SECONDS
  );

  const resetForNextCustomer = useCallback(() => {
    setStep("name");
    setName("");
    setSelectedService(null);
    setResult(null);
    setError("");
    setResetSecondsLeft(CONFIRM_AUTO_RESET_SECONDS);
  }, []);

  // Auto-reset confirmation screen after 15 seconds so Customer 1's info clears before Customer 2 starts
  useEffect(() => {
    if (step !== "confirmation") return;
    const interval = setInterval(() => {
      setResetSecondsLeft((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          resetForNextCustomer();
          return CONFIRM_AUTO_RESET_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [step, resetForNextCustomer]);

  // Clear abandoned partial input after 60s of inactivity
  useEffect(() => {
    if (step === "confirmation" || (!name && !selectedService)) return;
    const timeout = setTimeout(() => {
      resetForNextCustomer();
    }, IDLE_FORM_RESET_MS);
    return () => clearTimeout(timeout);
  }, [step, name, selectedService, resetForNextCustomer]);

  const place = result ? placeInLine(result.id) : 0;
  const waitMinutes = result ? estimateWait(result.id) : 0;
  const serving = result ? isBeingServed(result.id) : false;
  const liveEntry = result ? queue.find((e) => e.id === result.id) : null;
  const servingBarberName = getBarberName(
    liveEntry?.assigned_barber_id ?? result?.assigned_barber_id
  );
  const countdown = useCountdown(waitMinutes);

  if (loading && !shopSettings) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center">
        <p className="text-muted-foreground">Loading kiosk...</p>
      </main>
    );
  }

  if (queueError && !shopSettings) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-4 p-8 text-center"
      >
        <p role="alert" className="text-destructive font-semibold">
          Kiosk connection lost
        </p>
        <p className="text-sm text-muted-foreground">{queueError}</p>
        <Button className="h-12 px-8 btn-gold" onClick={() => retry()}>
          Reconnect
        </Button>
      </main>
    );
  }

  if (!shopSettings) return null;

  // Shop is closed (no link to / so lobby customers cannot escape kiosk mode)
  if (!shopSettings.is_open) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-6 px-8 py-8 text-center"
      >
        <Image
          src="/logo.jpeg"
          alt="The Chop Shop"
          width={140}
          height={140}
          className="rounded-full"
          priority
          sizes="140px"
        />
        <h1 className="text-3xl font-bold text-gold">The Chop Shop</h1>
        <p className="text-xl text-muted-foreground">
          Walk-in queue is currently closed
        </p>
        <div className="text-sm text-muted-foreground space-y-1 mt-2">
          <p className="font-semibold text-foreground">Hours</p>
          <p>{SHOP.hours.weekday}</p>
          <p>{SHOP.hours.saturday}</p>
          <p>{SHOP.hours.closed}</p>
        </div>
      </main>
    );
  }

  // Queue is full
  if (isFull && step !== "confirmation") {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-6 px-8 py-8 text-center"
      >
        <Image
          src="/logo.jpeg"
          alt="The Chop Shop"
          width={140}
          height={140}
          className="rounded-full"
          priority
          sizes="140px"
        />
        <h1 className="text-3xl font-bold text-gold">The Chop Shop</h1>
        <p className="text-xl text-muted-foreground">
          Queue is full right now
        </p>
        <p className="text-muted-foreground">
          {activeCount} / {shopSettings.queue_cap} spots taken. Check back
          shortly!
        </p>
      </main>
    );
  }

  // Confirmation screen after joining — auto-resets for next customer
  if (step === "confirmation" && result) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-5 px-6 py-8 text-center"
      >
        <Image
          src="/logo.jpeg"
          alt="The Chop Shop"
          width={96}
          height={96}
          className="rounded-full"
          sizes="96px"
        />
        <div aria-live="polite" aria-atomic="true" className="flex flex-col items-center gap-4 w-full">
          {serving ? (
            <>
              <h1 className="text-4xl font-bold text-gold">You&apos;re up next!</h1>
              <div className="space-y-1">
                <p className="text-xl font-semibold">{result.customer_name}</p>
                <p className="text-muted-foreground">{selectedService?.name}</p>
              </div>
              <Card className="bg-gold/10 border-gold/40 w-full max-w-xs">
                <CardContent className="p-6 text-center space-y-2">
                  {servingBarberName ? (
                    <>
                      <p className="text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                        Your barber
                      </p>
                      <p className="text-3xl font-bold text-gold">
                        {servingBarberName}
                      </p>
                      <p className="text-sm text-foreground font-medium">
                        Head to {servingBarberName}&apos;s chair — they&apos;re ready for you
                      </p>
                    </>
                  ) : (
                    <p className="text-lg text-gold font-semibold">
                      Head to the front — your barber is ready
                    </p>
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-bold text-gold">You&apos;re in!</h1>
              <div className="space-y-1">
                <p className="text-xl font-semibold">{result.customer_name}</p>
                <p className="text-muted-foreground">{selectedService?.name}</p>
              </div>
              <Card className="bg-card border-gold/30 w-full max-w-xs">
                <CardContent className="p-6 text-center space-y-3">
                  <div>
                    <p className="text-sm text-muted-foreground">Your position</p>
                    <p className="text-5xl font-bold text-gold">
                      {place > 0 ? place : "—"}
                    </p>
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
                </CardContent>
              </Card>
            </>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          Resetting for the next customer in {resetSecondsLeft}s...
        </p>

        <Button
          className="h-14 px-8 text-lg btn-gold"
          onClick={resetForNextCustomer}
        >
          Done — Next Customer
        </Button>
      </main>
    );
  }

  async function handleSubmit() {
    if (!selectedService || submitting) return;
    setSubmitting(true);
    setError("");

    try {
      const entry = await joinKioskQueue(name.trim(), selectedService.id);
      setResult(entry);
      setResetSecondsLeft(CONFIRM_AUTO_RESET_SECONDS);
      await refetch();
      setStep("confirmation");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main
      id="main-content"
      className="min-h-screen flex flex-col items-center justify-center gap-5 px-8 py-6"
    >
      <Image
        src="/logo.jpeg"
        alt="The Chop Shop"
        width={110}
        height={110}
        className="rounded-full"
        priority
        sizes="110px"
      />
      <h1 className="text-3xl font-bold text-gold text-center">
        The Chop Shop
        <span className="block text-base font-normal text-muted-foreground mt-1">
          Walk-in Check-In
        </span>
      </h1>
      <p className="text-sm text-muted-foreground">
        {activeCount} / {shopSettings.queue_cap} in queue
      </p>
      {walkinBarbers.length > 0 && (
        <div className="w-full max-w-md rounded-lg border border-gold/30 bg-card/80 px-4 py-2 text-center">
          <p className="text-sm text-muted-foreground">
            Taking walk-ins today:{" "}
            <span className="font-semibold text-foreground">
              {walkinBarbers.map((b) => b.name).join(" · ")}
            </span>
          </p>
        </div>
      )}

      {/* Step 1: Name */}
      {step === "name" && (
        <div className="w-full max-w-md space-y-4">
          <label
            htmlFor="kiosk-name"
            className="block text-sm font-medium text-muted-foreground"
          >
            What&apos;s your name?
          </label>
          <Input
            id="kiosk-name"
            type="text"
            autoComplete="off"
            maxLength={50}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Enter your first name"
            className="h-14 text-lg bg-secondary border-border text-center"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter" && name.trim()) setStep("service");
            }}
          />
          <Button
            className="w-full h-14 text-lg btn-gold"
            disabled={!name.trim()}
            onClick={() => setStep("service")}
          >
            Next
          </Button>
        </div>
      )}

      {/* Step 2: Service */}
      {step === "service" && (
        <div className="w-full max-w-md space-y-4">
          <p className="text-center text-lg">
            Hey <span className="text-gold font-semibold">{name.trim()}</span>,
            what are you here for?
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
              onClick={() => {
                setStep("name");
                setSelectedService(null);
                setError("");
              }}
            >
              Back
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
