import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const root = process.cwd();
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("Browser queue-actions never call supabase.rpc('join_queue') directly", () => {
  const actions = fs.readFileSync(path.join(root, "src/lib/queue-actions.ts"), "utf8");
  assert.doesNotMatch(actions, /supabase\.rpc\(["']join_queue["']/);
  assert.match(actions, /\/api\/join\/remote/);
  assert.match(actions, /\/api\/join\/kiosk/);
});

test("Pre-deploy schema preserves old joins and post-deploy lockdown revokes access and purges phones", () => {
  const pre = read("supabase/01-pre-deploy-schema.sql");
  const post = read("supabase/02-post-deploy-lockdown.sql");
  assert.doesNotMatch(pre, /revoke execute on function public\.join_queue\(/i);
  assert.match(pre, /pg_advisory_xact_lock/i);
  assert.match(pre, /add column if not exists pin_version/i);
  assert.match(pre, /alter column barber_id drop not null/i);
  assert.match(post, /revoke execute on function public\.join_queue\([^)]+\)\s+from public, anon, authenticated/i);
  assert.match(post, /set phone = null\s+where status in \('completed', 'skipped', 'removed'\)/i);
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
  assert.match(cleanup, /rpc\("cleanup_auth_records"/);
  assert.match(cleanup, /rpc\("complete_cut"/);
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
  const sql = read("supabase/01-pre-deploy-schema.sql");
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

test("Staff completion, roster updates, and Move Back use database transactions", () => {
  const staffApi = read("src/app/api/staff/route.ts");
  const sql = read("supabase/01-pre-deploy-schema.sql");
  for (const rpc of ["complete_cut", "toggle_walkin_barber", "move_back_queue_entry"]) {
    assert.ok(staffApi.includes(`rpc("${rpc}"`));
    assert.ok(sql.includes(`create or replace function public.${rpc}(`));
  }
  assert.doesNotMatch(staffApi, /\.from\("cut_history"\)/);
  const noShow = staffApi.slice(staffApi.lastIndexOf('case "no-show"'), staffApi.lastIndexOf('case "skip"'));
  assert.match(noShow, /\.eq\("status", "in_progress"\)\s+\.select\("id"\)/);
  assert.match(noShow, /if \(!removed\)[\s\S]+status: 409/);
});

test("PIN authentication and rotation use the same hash and version snapshot", () => {
  const staffAuth = read("src/lib/staff-auth.ts");
  assert.match(staffAuth, /\.select\("id, staff_pin_hash, pin_version"\)/);
  assert.match(staffAuth, /\.eq\("pin_version", prior\.pin_version\)/);
  assert.match(staffAuth, /\.eq\("staff_pin_hash", prior\.staff_pin_hash\)/);
  assert.doesNotMatch(staffAuth, /return 1;/);
});

test("Remote join consumes verification in SQL and SMS uses independent hashed rate limits", () => {
  const route = read("src/app/api/join/remote/route.ts");
  const send = read("src/app/api/send-code/route.ts");
  const verify = read("src/app/api/verify-code/route.ts");
  const sql = read("supabase/01-pre-deploy-schema.sql");
  assert.match(route, /rpc\("join_queue_verified"/);
  assert.match(sql, /on conflict \(jti\) do nothing/);
  assert.match(send, /consumeAuthAttempt\(supabase, "sms_send"/);
  assert.match(verify, /consumeAuthAttempt\([\s\S]+?"sms_verify"/);
  assert.match(read("src/lib/auth-rate-limit.ts"), /p_key: hashAuthAttemptKey\(bucket, value\)/);
  for (const caller of [send, verify, read("src/app/api/staff/route.ts")]) {
    assert.match(caller, /logTwilioError\(/);
  }
  const twilioLogger = read("src/lib/twilio-errors.ts");
  assert.doesNotMatch(twilioLogger, /\.message\b/);
});

test("Production client builds ignore the demo flag", () => {
  const gate = read("src/lib/demo-mode.ts");
  assert.match(gate, /NODE_ENV !== "production"\s*&&/);
  for (const file of ["hooks/use-queue", "components/staff-dashboard", "components/public-display", "components/turnstile"]) {
    assert.match(read(`src/${file}.${file.startsWith("hooks/") ? "ts" : "tsx"}`), /import \{ IS_DEMO_CLIENT \} from "@\/lib\/demo-mode"/);
  }
});

test("Ticket lookup distinguishes a missing ticket from a retryable failure", async (t) => {
  const { outputText } = ts.transpileModule(read("src/lib/queue-actions.ts"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  const { fetchTicketStatus } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`);
  const id = "a0000000-0000-4000-8000-000000000000";
  const ticket = { id, status: "waiting" };
  const fetchMock = t.mock.method(globalThis, "fetch", async () => Response.json({ ticket }));

  assert.deepEqual(await fetchTicketStatus(id), ticket);
  fetchMock.mock.mockImplementationOnce(async () => new Response(null, { status: 404 }));
  assert.equal(await fetchTicketStatus(id), null);
  fetchMock.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }));
  await assert.rejects(fetchTicketStatus(id), /temporarily unavailable/);
  fetchMock.mock.mockImplementationOnce(async () => { throw new Error("offline"); });
  await assert.rejects(fetchTicketStatus(id), /offline/);
});
