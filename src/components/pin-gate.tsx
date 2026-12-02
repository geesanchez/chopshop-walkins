"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import Image from "next/image";
import Link from "next/link";

interface PinGateProps {
  scope?: "staff" | "kiosk";
  onAuthenticated: () => void;
}

const IS_DEMO_CLIENT = process.env.NEXT_PUBLIC_DEMO_MODE === "true";

export function PinGate({ scope = "staff", onAuthenticated }: PinGateProps) {
  const [pin, setPin] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!pin || loading) return;
    setError("");
    setLoading(true);

    try {
      const res = await fetch("/api/verify-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, scope }),
      });

      const data = await res.json();

      if (res.ok && data.success) {
        onAuthenticated();
      } else {
        setError(data.error || "Invalid PIN");
        setPin("");
      }
    } catch {
      setError("Something went wrong. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  function handlePadPress(digit: string) {
    if (pin.length < 6) {
      setPin((prev) => prev + digit);
    }
  }

  function handleBackspace() {
    setPin((prev) => prev.slice(0, -1));
  }

  return (
    <main
      id="main-content"
      className="min-h-screen flex items-center justify-center p-4"
    >
      <Card className="w-full max-w-sm bg-card border-border">
        <CardHeader className="text-center">
          <Link href="/" className="inline-block mx-auto mb-3">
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
          <CardTitle className="text-gold text-xl">
            <h1>{scope === "kiosk" ? "Kiosk Unlock" : "Staff Access"}</h1>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            {scope === "kiosk"
              ? "Unlock lobby kiosk mode (kiosk-only session)"
              : "Sign in with your 6-digit staff PIN"}
          </p>
          {IS_DEMO_CLIENT && (
            <p className="text-xs text-emerald-300 mt-1">
              Demo PIN: <strong>123456</strong>
            </p>
          )}
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <label htmlFor="staff-pin" className="sr-only">
              {scope === "kiosk" ? "Kiosk unlock PIN" : "Staff PIN"}
            </label>
            <Input
              id="staff-pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              maxLength={6}
              value={pin}
              onChange={(e) =>
                setPin(e.target.value.replace(/\D/g, "").slice(0, 6))
              }
              placeholder="Enter PIN"
              className="h-12 text-center text-2xl tracking-[0.5em] bg-secondary border-border"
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

            {/* Number pad for touchscreens; physical keyboard also supported above */}
            <div className="grid grid-cols-3 gap-2">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((digit) => (
                <Button
                  key={digit}
                  type="button"
                  variant="secondary"
                  className="h-14 text-xl font-bold"
                  aria-label={`Digit ${digit}`}
                  onClick={() => handlePadPress(digit)}
                >
                  {digit}
                </Button>
              ))}
              <Button
                type="button"
                variant="secondary"
                className="h-14 text-lg"
                aria-label="Delete last digit"
                onClick={handleBackspace}
              >
                Del
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="h-14 text-xl font-bold"
                aria-label="Digit 0"
                onClick={() => handlePadPress("0")}
              >
                0
              </Button>
              <Button
                type="submit"
                className="h-14 text-lg btn-gold"
                disabled={loading || pin.length < 4}
              >
                {loading ? "..." : "Go"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}
