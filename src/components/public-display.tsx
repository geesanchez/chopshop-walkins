"use client";

import { useQueue } from "@/hooks/use-queue";
import { useCountdown } from "@/hooks/use-countdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { SHOP } from "@/lib/shop-config";

const IS_DEMO_CLIENT = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

function CurrentTime() {
  const [time, setTime] = useState("");

  useEffect(() => {
    function tick() {
      setTime(
        new Date().toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
        })
      );
    }
    tick();
    const interval = setInterval(tick, 1_000);
    return () => clearInterval(interval);
  }, []);

  return <span>{time}</span>;
}

function WaitCell({
  estimateMinutes,
  position,
  compact,
}: {
  estimateMinutes: number;
  position: number;
  compact: boolean;
}) {
  const countdown = useCountdown(estimateMinutes);

  if (estimateMinutes === 0 || countdown.isExpired) {
    return (
      <div className="text-right">
        <p className={`font-bold text-gold ${compact ? "text-lg" : "text-2xl"}`}>
          {position === 1 ? "Up Next" : "Almost There"}
        </p>
      </div>
    );
  }

  return (
    <div className="text-right">
      <p className={`font-bold ${compact ? "text-lg" : "text-2xl"}`}>
        <span className={countdown.isUnderOneMinute ? "text-gold animate-pulse" : ""}>
          {countdown.display}
        </span>
      </p>
      <p className={`text-muted-foreground ${compact ? "text-xs" : "text-sm"}`}>
        est. wait
      </p>
    </div>
  );
}

export function PublicDisplay() {
  const [simulateOffline, setSimulateOffline] = useState(false);
  const {
    queue,
    walkinBarbers,
    getBarberName,
    shopSettings,
    loading,
    error,
    isStale,
    lastUpdatedAt,
    activeCount,
    estimateWait,
    retry,
  } = useQueue({ simulateOffline });

  if (loading && !shopSettings) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex items-center justify-center bg-black"
      >
        <p className="text-muted-foreground text-2xl">Loading live queue...</p>
      </main>
    );
  }

  if (error && !shopSettings) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-4 bg-black p-8 text-center"
      >
        <p role="alert" className="text-destructive text-2xl font-bold">
          Display connection lost
        </p>
        <p className="text-muted-foreground">{error}</p>
        <Button className="h-12 px-8 btn-gold" onClick={() => retry()}>
          Reconnect Now
        </Button>
      </main>
    );
  }

  if (!shopSettings) return null;

  const waitingEntries = queue.filter((e) => e.status === "waiting");
  const inProgressEntries = queue.filter((e) => e.status === "in_progress");
  const lastUpdatedStr = lastUpdatedAt
    ? new Date(lastUpdatedAt).toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";

  // Shop closed state
  if (!shopSettings.is_open) {
    return (
      <main
        id="main-content"
        className="min-h-screen flex flex-col items-center justify-center gap-6 md:gap-8 bg-black p-6 md:p-12"
      >
        <Link href="/">
          <Image
            src="/logo.jpeg"
            alt="The Chop Shop home"
            width={180}
            height={180}
            className="rounded-full"
            priority
            sizes="180px"
          />
        </Link>
        <h1 className="text-4xl md:text-6xl font-bold text-gold">
          The Chop Shop
        </h1>
        <p className="text-xl md:text-3xl text-muted-foreground">
          We&apos;re currently closed
        </p>
        <div className="text-lg md:text-xl text-muted-foreground space-y-2 mt-4 text-center">
          <p className="text-xl md:text-2xl font-semibold text-foreground mb-4">
            Hours
          </p>
          <p>{SHOP.hours.weekday}</p>
          <p>{SHOP.hours.saturday}</p>
          <p>{SHOP.hours.closed}</p>
        </div>
      </main>
    );
  }

  const useTwoColumns = waitingEntries.length >= 10;

  return (
    <main
      id="main-content"
      className="min-h-screen bg-black flex flex-col p-4 md:p-8"
    >
      {/* Stale-feed warning banner */}
      {isStale && (
        <div
          role="alert"
          aria-live="assertive"
          className="mb-6 rounded-xl border-2 border-yellow-500/70 bg-yellow-500/15 px-6 py-4 flex items-center justify-between gap-4"
        >
          <p className="text-yellow-300 text-lg md:text-xl font-semibold">
            Connection lost — reconnecting automatically (last updated{" "}
            {lastUpdatedStr})
          </p>
          <Button
            size="sm"
            variant="outline"
            className="border-yellow-400 text-yellow-200 hover:bg-yellow-500/20 shrink-0"
            onClick={() => {
              setSimulateOffline(false);
              retry();
            }}
          >
            Reconnect
          </Button>
        </div>
      )}

      {/* Header */}
      <header className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-5">
          <Link href="/">
            <Image
              src="/logo.jpeg"
              alt="The Chop Shop home"
              width={80}
              height={80}
              className="rounded-full"
              priority
              sizes="80px"
            />
          </Link>
          <div>
            <h1 className="text-2xl md:text-4xl font-bold text-gold">
              The Chop Shop
            </h1>
            <p className="text-lg md:text-xl text-muted-foreground mt-1 flex items-center gap-2">
              <span>Walk-in Queue</span>
              <span
                className={`inline-flex items-center gap-1.5 text-sm px-2.5 py-0.5 rounded-full border ${
                  isStale
                    ? "border-yellow-500/50 text-yellow-400 bg-yellow-500/10"
                    : "border-emerald-500/40 text-emerald-400 bg-emerald-500/10"
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 rounded-full ${
                    isStale ? "bg-yellow-400" : "bg-emerald-400"
                  }`}
                />
                {isStale ? "Stale" : "Live"}
              </span>
            </p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-3xl font-bold text-foreground">
            <CurrentTime />
          </p>
          <p className="text-lg text-muted-foreground mt-1">
            {activeCount} / {shopSettings.queue_cap} in queue
          </p>
        </div>
      </header>

      {/* Taking Walk-ins Today Banner */}
      {walkinBarbers.length > 0 && (
        <section
          aria-label="Barbers taking walk-ins today"
          className="mb-5 rounded-xl border border-gold/30 bg-card/80 px-5 py-3 flex flex-wrap items-center gap-3"
        >
          <span className="text-sm md:text-base font-semibold uppercase tracking-wider text-gold">
            Taking Walk-ins Today:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {walkinBarbers.map((barber) => (
              <span
                key={barber.id}
                className="inline-flex items-center rounded-full border border-gold/50 bg-gold/10 px-3.5 py-0.5 text-base md:text-lg font-semibold text-foreground"
              >
                {barber.name}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Main content */}
      <div className="flex-1 flex flex-col gap-6" aria-live="polite">
        {/* Now Serving */}
        {inProgressEntries.length > 0 && (
          <section aria-label="Now Serving">
            <h2 className="text-lg font-semibold text-gold uppercase tracking-widest mb-4">
              Now Serving
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {inProgressEntries.map((entry) => {
                const barberName = getBarberName(entry.assigned_barber_id);
                return (
                  <div
                    key={entry.id}
                    className="rounded-xl border-2 border-gold bg-gold/10 p-5 flex items-center gap-5"
                  >
                    <div className="h-14 w-14 rounded-full bg-gold flex items-center justify-center shrink-0">
                      <span className="text-2xl font-bold text-black">
                        {entry.customer_name.charAt(0).toUpperCase()}
                      </span>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-3xl font-bold truncate">
                        {entry.customer_name}
                      </p>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        <p className="text-lg text-gold">
                          {entry.services?.name}
                        </p>
                        {barberName && (
                          <span className="inline-flex items-center rounded-full bg-gold px-3 py-0.5 text-sm md:text-base font-bold text-black">
                            with {barberName}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Up Next */}
        <section aria-label="Up Next" className="flex-1">
          <h2 className="text-lg font-semibold text-muted-foreground uppercase tracking-widest mb-4">
            Up Next
          </h2>

          {waitingEntries.length === 0 ? (
            <div className="flex-1 flex items-center justify-center rounded-xl border border-border p-12">
              <p className="text-3xl text-muted-foreground">
                No one in line — walk right in!
              </p>
            </div>
          ) : (
            <div
              className={
                useTwoColumns
                  ? "grid grid-cols-1 lg:grid-cols-2 gap-3"
                  : "space-y-2"
              }
            >
              {waitingEntries.map((entry, index) => {
                const compact = waitingEntries.length > 5;
                return (
                  <div
                    key={entry.id}
                    className={`rounded-xl border flex items-center justify-between ${
                      compact ? "p-3" : "p-5"
                    } ${
                      index === 0
                        ? "border-gold/60 bg-card"
                        : "border-border bg-card/50"
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <span
                        className={`font-bold text-center shrink-0 ${
                          compact ? "text-3xl w-10" : "text-5xl w-14"
                        } ${
                          index === 0 ? "text-gold" : "text-muted-foreground"
                        }`}
                      >
                        {index + 1}
                      </span>
                      <div className="min-w-0">
                        <p
                          className={`font-semibold truncate ${
                            compact ? "text-xl" : "text-3xl"
                          }`}
                        >
                          {entry.customer_name}
                        </p>
                        <div className="flex items-center gap-3 mt-0.5">
                          <span
                            className={`text-muted-foreground ${
                              compact ? "text-sm" : "text-lg"
                            }`}
                          >
                            {entry.services?.name}
                          </span>
                          {entry.source === "remote" &&
                            entry.arrival_status === "on_my_way" && (
                              <Badge
                                className={`bg-yellow-500/20 text-yellow-400 border-yellow-500/40 ${
                                  compact ? "text-xs" : "text-sm"
                                }`}
                              >
                                On My Way
                              </Badge>
                            )}
                        </div>
                      </div>
                    </div>
                    <WaitCell
                      estimateMinutes={estimateWait(entry.id)}
                      position={index + 1}
                      compact={compact}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Footer */}
      <footer className="mt-8 pt-5 footer-border flex flex-col sm:flex-row items-center justify-between gap-2 text-muted-foreground">
        <p className="text-lg">{SHOP.hours.short}</p>
        <div className="flex items-center gap-4">
          <p className="text-lg">{SHOP.address}</p>
          {IS_DEMO_CLIENT && (
            <Button
              size="sm"
              variant="outline"
              className="border-border text-xs"
              onClick={() => setSimulateOffline((prev) => !prev)}
            >
              {simulateOffline ? "Restore Demo Wi-Fi" : "Simulate Stale Feed"}
            </Button>
          )}
        </div>
      </footer>
    </main>
  );
}
