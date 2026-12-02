import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

test("Browser queue-actions never call supabase.rpc('join_queue') directly", () => {
  const actions = fs.readFileSync(path.join(root, "src/lib/queue-actions.ts"), "utf8");
  assert.doesNotMatch(actions, /supabase\.rpc\(["']join_queue["']/);
  assert.match(actions, /\/api\/join\/remote/);
  assert.match(actions, /\/api\/join\/kiosk/);
});

test("SQL hardening migration revokes anon execute on join_queue and purges retained phones", () => {
  const sql = fs.readFileSync(
    path.join(root, "supabase/harden-join-and-sessions.sql"),
    "utf8"
  );
  assert.match(sql, /revoke execute on function public\.join_queue/i);
  assert.match(sql, /pg_advisory_xact_lock/i);
  assert.match(sql, /add column if not exists pin_version/i);
  assert.match(sql, /set phone = null/i);
});

test("Kiosk and staff sessions use separate scopes and cookies", () => {
  const verifyPin = fs.readFileSync(
    path.join(root, "src/app/api/verify-pin/route.ts"),
    "utf8"
  );
  const kioskClient = fs.readFileSync(
    path.join(root, "src/app/kiosk/kiosk-client.tsx"),
    "utf8"
  );
  const staffAuth = fs.readFileSync(path.join(root, "src/lib/staff-auth.ts"), "utf8");
  assert.match(verifyPin, /kiosk_session/);
  assert.match(verifyPin, /staff_session/);
  assert.match(kioskClient, /scope=kiosk/);
  assert.match(staffAuth, /pin_version/);
});

test("PinGate accepts keyboard input (not readOnly) and ChangePinDialog enforces 6 digits", () => {
  const pinGate = fs.readFileSync(path.join(root, "src/components/pin-gate.tsx"), "utf8");
  const changePin = fs.readFileSync(
    path.join(root, "src/app/api/change-pin/route.ts"),
    "utf8"
  );
  assert.doesNotMatch(pinGate, /\breadOnly\b/);
  assert.match(changePin, /\\d\{6\}/);
});

test("Cleanup cron fails closed when CRON_SECRET is unset and purges phone numbers", () => {
  const cleanup = fs.readFileSync(
    path.join(root, "src/app/api/cleanup/route.ts"),
    "utf8"
  );
  assert.match(cleanup, /if \(!cronSecret\)/);
  assert.match(cleanup, /phone:\s*null/);
});

test("RemoteJoin persists active ticket and KioskForm auto-resets without logo escape link", () => {
  const remoteJoin = fs.readFileSync(
    path.join(root, "src/components/remote-join.tsx"),
    "utf8"
  );
  const kioskForm = fs.readFileSync(
    path.join(root, "src/components/kiosk-form.tsx"),
    "utf8"
  );
  assert.match(remoteJoin, /localStorage\.setItem/);
  assert.match(kioskForm, /CONFIRM_AUTO_RESET_SECONDS/);
  assert.doesNotMatch(kioskForm, /<Link href="\/">/);
});

test("Google Maps URL searches for The Chop Shop Barbershop and dark contrast tokens pass WCAG AA", () => {
  const cfg = fs.readFileSync(path.join(root, "src/lib/shop-config.ts"), "utf8");
  const css = fs.readFileSync(path.join(root, "src/app/globals.css"), "utf8");
  assert.match(cfg, /The\+Chop\+Shop\+Barbershop/);
  assert.match(css, /--destructive:\s*#f87171/i);
  assert.match(css, /--border:\s*#5c5c5c/i);
});

test("Walk-in barber shift toggles and serving barber assignment are wired across SQL, API, and UI", () => {
  const sql = fs.readFileSync(
    path.join(root, "supabase/harden-join-and-sessions.sql"),
    "utf8"
  );
  const staffApi = fs.readFileSync(
    path.join(root, "src/app/api/staff/route.ts"),
    "utf8"
  );
  const display = fs.readFileSync(
    path.join(root, "src/components/public-display.tsx"),
    "utf8"
  );
  const remoteJoin = fs.readFileSync(
    path.join(root, "src/components/remote-join.tsx"),
    "utf8"
  );
  const staffUi = fs.readFileSync(
    path.join(root, "src/components/staff-dashboard.tsx"),
    "utf8"
  );
  assert.match(sql, /add column if not exists on_walkins/i);
  assert.match(staffApi, /toggle-walkin-barber/);
  assert.match(staffApi, /assign-barber/);
  assert.match(staffApi, /assigned_barber_id/);
  assert.match(display, /Taking Walk-ins Today/);
  assert.match(display, /with \{barberName\}/);
  assert.match(remoteJoin, /Taking walk-ins today/);
  assert.match(remoteJoin, /servingBarberName/);
  assert.match(staffUi, /Calling as/);
  assert.match(staffUi, /toggleWalkinBarber/);
});
