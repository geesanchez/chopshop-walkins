"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface ChangePinDialogProps {
  open: boolean;
  onClose: () => void;
}

export function ChangePinDialog({ open, onClose }: ChangePinDialogProps) {
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [confirmPin, setConfirmPin] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  function reset() {
    setCurrentPin("");
    setNewPin("");
    setConfirmPin("");
    setError("");
    setSuccess(false);
  }

  function handleClose() {
    reset();
    onClose();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (!/^\d{6}$/.test(newPin)) {
      setError("New PIN must be exactly 6 numeric digits");
      return;
    }

    if (newPin !== confirmPin) {
      setError("New PINs don't match");
      return;
    }

    if (newPin === currentPin) {
      setError("New PIN must be different from current PIN");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/change-pin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPin, newPin }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || "Failed to change PIN");
        return;
      }

      setSuccess(true);
    } catch {
      setError("Something went wrong");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(nextOpen) => { if (!nextOpen) handleClose(); }}>
      <DialogContent className="bg-card border-border max-w-sm">
        <DialogHeader>
          <DialogTitle className="text-gold">
            {success ? "PIN Updated" : "Change Staff PIN"}
          </DialogTitle>
        </DialogHeader>

        {success ? (
          <div className="space-y-4">
            <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-lg p-4">
              <p className="text-emerald-400 font-medium text-sm">
                PIN changed successfully
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                All other staff and kiosk sessions have been signed out and will
                require the new 6-digit PIN.
              </p>
            </div>
            <Button className="w-full h-11 btn-gold" onClick={handleClose}>
              Done
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <label
                htmlFor="change-pin-current"
                className="text-sm text-muted-foreground"
              >
                Current PIN
              </label>
              <Input
                id="change-pin-current"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="current-password"
                value={currentPin}
                onChange={(e) =>
                  setCurrentPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="Current PIN"
                className="h-12 text-center text-lg tracking-[0.3em] bg-secondary border-border"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="change-pin-new"
                className="text-sm text-muted-foreground"
              >
                New PIN (exactly 6 digits)
              </label>
              <Input
                id="change-pin-new"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="new-password"
                value={newPin}
                onChange={(e) =>
                  setNewPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="6-digit PIN"
                className="h-12 text-center text-lg tracking-[0.3em] bg-secondary border-border"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="change-pin-confirm"
                className="text-sm text-muted-foreground"
              >
                Confirm New PIN
              </label>
              <Input
                id="change-pin-confirm"
                type="password"
                inputMode="numeric"
                maxLength={6}
                autoComplete="new-password"
                value={confirmPin}
                onChange={(e) =>
                  setConfirmPin(e.target.value.replace(/\D/g, "").slice(0, 6))
                }
                placeholder="Re-enter 6-digit PIN"
                className="h-12 text-center text-lg tracking-[0.3em] bg-secondary border-border"
              />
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

            <Button
              type="submit"
              className="w-full h-12 btn-gold"
              disabled={loading || !currentPin || newPin.length < 6 || confirmPin.length < 6}
            >
              {loading ? "Saving..." : "Change PIN"}
            </Button>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
