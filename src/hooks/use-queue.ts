"use client";

import { useEffect, useState, useCallback, useRef } from "react";
import { IS_DEMO_CLIENT } from "@/lib/demo-mode";
import { supabase } from "@/lib/supabase/client";
import type {
  QueueEntryWithService,
  Service,
  Barber,
  ShopSettings,
} from "@/lib/supabase/types";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

export interface UseQueueOptions {
  includeBarbers?: boolean;
  simulateOffline?: boolean;
}

const STALE_THRESHOLD_MS = 25_000;

export function useQueue(options: UseQueueOptions = {}) {
  const { includeBarbers = true, simulateOffline = false } = options;

  const [queue, setQueue] = useState<QueueEntryWithService[]>([]);
  const [services, setServices] = useState<Service[]>([]);
  const [barbers, setBarbers] = useState<Barber[]>([]);
  const [shopSettings, setShopSettings] = useState<ShopSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [queueUnavailable, setQueueUnavailable] = useState(false);
  const [connectionStatus, setConnectionStatus] =
    useState<ConnectionStatus>("connecting");
  const [lastUpdatedAt, setLastUpdatedAt] = useState<number | null>(null);
  const [nowTick, setNowTick] = useState<number>(() => Date.now());
  const simulateOfflineRef = useRef(simulateOffline);

  useEffect(() => {
    simulateOfflineRef.current = simulateOffline;
    if (simulateOffline) {
      setConnectionStatus("offline");
    }
  }, [simulateOffline]);

  const fetchDemoSnapshot = useCallback(async () => {
    if (simulateOfflineRef.current) {
      setConnectionStatus("offline");
      return;
    }
    try {
      const res = await fetch(
        `/api/demo/state?includeBarbers=${includeBarbers ? "true" : "false"}`,
        { cache: "no-store" }
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setQueue(data.queue ?? []);
      setServices(data.services ?? []);
      if (includeBarbers) setBarbers(data.barbers ?? []);
      setShopSettings(data.shopSettings ?? null);
      setError(null);
      setConnectionStatus("live");
      setLastUpdatedAt(Date.now());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Connection failed";
      setError(msg);
      setConnectionStatus("offline");
    }
  }, [includeBarbers]);

  const fetchQueue = useCallback(async () => {
    if (IS_DEMO_CLIENT) {
      await fetchDemoSnapshot();
      return;
    }
    if (simulateOfflineRef.current) {
      setConnectionStatus("offline");
      return;
    }
    const { data, error: qErr } = await supabase
      .from("queue_entries")
      .select(
        "id, customer_name, service_id, status, arrival_status, position, source, assigned_barber_id, created_at, called_at, completed_at, services(*)"
      )
      .in("status", ["waiting", "in_progress"])
      .order("position", { ascending: true });

    if (qErr) {
      console.error("fetchQueue error:", qErr.code);
      setQueueUnavailable(true);
      setConnectionStatus("reconnecting");
      return;
    }
    if (data) {
      setQueue(data as unknown as QueueEntryWithService[]);
      setQueueUnavailable(false);
      setLastUpdatedAt(Date.now());
      setConnectionStatus("live");
    }
  }, [fetchDemoSnapshot]);

  const fetchServices = useCallback(async () => {
    if (IS_DEMO_CLIENT) return;
    const { data, error: sErr } = await supabase
      .from("services")
      .select("id, name, duration_minutes, price")
      .eq("is_active", true)
      .order("name");

    if (sErr) console.error("fetchServices error:", sErr);
    if (data) setServices(data as Service[]);
  }, []);

  const fetchBarbers = useCallback(async () => {
    if (IS_DEMO_CLIENT || !includeBarbers) return;
    const { data, error: bErr } = await supabase
      .from("barbers")
      .select("id, name, on_walkins")
      .eq("is_active", true)
      .order("name");

    if (bErr) {
      // Graceful fallback if on_walkins column migration has not been applied yet
      const { data: fallbackData, error: fallbackErr } = await supabase
        .from("barbers")
        .select("id, name")
        .eq("is_active", true)
        .order("name");
      if (fallbackErr) {
        console.error("fetchBarbers error:", fallbackErr);
        return;
      }
      if (fallbackData) {
        setBarbers(
          (fallbackData as Barber[]).map((b) => ({ ...b, on_walkins: false }))
        );
      }
      return;
    }
    if (data) setBarbers(data as Barber[]);
  }, [includeBarbers]);

  const fetchShopSettings = useCallback(async () => {
    if (IS_DEMO_CLIENT) return;
    if (simulateOfflineRef.current) {
      setConnectionStatus("offline");
      return;
    }
    const { data, error: setErr } = await supabase
      .from("shop_settings")
      .select("id, is_open, queue_cap, active_barbers, updated_at")
      .limit(1)
      .single();

    if (setErr) {
      console.error("fetchShopSettings error:", setErr);
      setError(`Could not load shop status (${setErr.message})`);
      setConnectionStatus("offline");
      return;
    }
    if (data) {
      setShopSettings(data);
      setError(null);
    }
  }, []);

  const retry = useCallback(async () => {
    setLoading(true);
    setError(null);
    setConnectionStatus("connecting");
    if (IS_DEMO_CLIENT) {
      await fetchDemoSnapshot();
    } else {
      await Promise.all([
        fetchQueue(),
        fetchServices(),
        fetchBarbers(),
        fetchShopSettings(),
      ]);
    }
    setLoading(false);
  }, [fetchDemoSnapshot, fetchQueue, fetchServices, fetchBarbers, fetchShopSettings]);

  useEffect(() => {
    let active = true;

    async function init() {
      setLoading(true);
      if (IS_DEMO_CLIENT) {
        await fetchDemoSnapshot();
      } else {
        await Promise.all([
          fetchQueue(),
          fetchServices(),
          fetchBarbers(),
          fetchShopSettings(),
        ]);
      }
      if (active) setLoading(false);
    }
    init().catch(() => {
      if (active) setLoading(false);
    });

    if (IS_DEMO_CLIENT) {
      const demoPoll = setInterval(() => {
        fetchDemoSnapshot().catch(() => {});
      }, 2_000);
      return () => {
        active = false;
        clearInterval(demoPoll);
      };
    }

    const queueChannel = supabase
      .channel("queue-realtime")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "queue_entries" },
        () => {
          fetchQueue().catch(() => {});
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "shop_settings" },
        () => {
          fetchShopSettings().catch(() => {});
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "barbers" },
        () => {
          fetchBarbers().catch(() => {});
        }
      )
      .subscribe((status) => {
        if (!active || simulateOfflineRef.current) return;
        if (status === "SUBSCRIBED") {
          setConnectionStatus("live");
        } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
          setConnectionStatus("reconnecting");
        }
      });

    // Polling fallback — keeps data fresh if Realtime disconnects
    const pollInterval = setInterval(() => {
      fetchQueue().catch(() => {});
      fetchShopSettings().catch(() => {});
      fetchBarbers().catch(() => {});
    }, 10_000);

    return () => {
      active = false;
      supabase.removeChannel(queueChannel);
      clearInterval(pollInterval);
    };
  }, [fetchDemoSnapshot, fetchQueue, fetchServices, fetchBarbers, fetchShopSettings]);

  // Periodically evaluate staleness even if no events arrive
  useEffect(() => {
    const staleTimer = setInterval(() => setNowTick(Date.now()), 5_000);
    return () => clearInterval(staleTimer);
  }, []);

  const isStale =
    simulateOffline ||
    queueUnavailable ||
    error !== null ||
    connectionStatus === "offline" ||
    (lastUpdatedAt !== null && nowTick - lastUpdatedAt > STALE_THRESHOLD_MS);

  const activeCount = queue.length;
  const isFull = shopSettings ? activeCount >= shopSettings.queue_cap : false;

  const placeInLine = (entryId: string): number => {
    const waitingEntries = queue.filter((e) => e.status === "waiting");
    const index = waitingEntries.findIndex((e) => e.id === entryId);
    return index === -1 ? 0 : index + 1;
  };

  const isBeingServed = (entryId: string): boolean => {
    return queue.some((e) => e.id === entryId && e.status === "in_progress");
  };

  const estimateWait = (entryId: string): number => {
    const activeBarbers = Math.max(shopSettings?.active_barbers ?? 1, 1);
    const waitingEntries = queue.filter((e) => e.status === "waiting");
    const inProgressEntries = queue.filter((e) => e.status === "in_progress");
    const index = waitingEntries.findIndex((e) => e.id === entryId);
    if (index === -1) return 0;

    // If an active barber chair is currently open for this customer, wait is 0 min
    const freeBarbers = Math.max(0, activeBarbers - inProgressEntries.length);
    if (index < freeBarbers) return 0;

    // Sum durations of people ahead who still need chairs after free barbers are filled
    let totalMinutes = 0;
    for (let i = freeBarbers; i < index; i++) {
      totalMinutes += waitingEntries[i].services?.duration_minutes ?? 45;
    }

    // Add remaining time for customers currently in the chair
    for (const entry of inProgressEntries) {
      const duration = entry.services?.duration_minutes ?? 45;
      if (entry.called_at) {
        const elapsedMin = (Date.now() - new Date(entry.called_at).getTime()) / 60000;
        totalMinutes += Math.max(0, Math.ceil(duration - elapsedMin));
      } else {
        totalMinutes += duration;
      }
    }

    return Math.ceil(totalMinutes / activeBarbers);
  };

  const walkinBarbers = barbers.filter((b) => b.on_walkins);

  const getBarberName = useCallback(
    (barberId: string | null | undefined): string | null => {
      if (!barberId) return null;
      return barbers.find((b) => b.id === barberId)?.name ?? null;
    },
    [barbers]
  );

  return {
    queue,
    services,
    barbers,
    walkinBarbers,
    getBarberName,
    shopSettings,
    loading,
    error,
    connectionStatus,
    lastUpdatedAt,
    isStale,
    activeCount,
    isFull,
    placeInLine,
    isBeingServed,
    estimateWait,
    refetch: fetchQueue,
    retry,
  };
}
