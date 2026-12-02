"use client";

import { useEffect, useState } from "react";
import { PinGate } from "@/components/pin-gate";
import { StaffDashboard } from "@/components/staff-dashboard";

export function StaffClient() {
  const [authenticated, setAuthenticated] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    fetch("/api/verify-pin?scope=staff", { cache: "no-store" })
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
      <PinGate scope="staff" onAuthenticated={() => setAuthenticated(true)} />
    );
  }

  return <StaffDashboard onSignedOut={() => setAuthenticated(false)} />;
}
