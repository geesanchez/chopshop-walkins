"use client";

import { useEffect, useState } from "react";
import { PinGate } from "@/components/pin-gate";
import { KioskForm } from "@/components/kiosk-form";

export function KioskClient() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    fetch("/api/verify-pin?scope=kiosk", { cache: "no-store" })
      .then((res) => setAuthenticated(res.ok))
      .catch(() => setAuthenticated(false))
      .finally(() => setChecking(false));
  }, []);

  if (checking) {
    return (
      <main id="main-content" className="min-h-screen flex items-center justify-center">
        <p className="text-muted-foreground">Loading...</p>
      </main>
    );
  }

  if (!authenticated) {
    return (
      <PinGate scope="kiosk" onAuthenticated={() => setAuthenticated(true)} />
    );
  }

  return <KioskForm />;
}
