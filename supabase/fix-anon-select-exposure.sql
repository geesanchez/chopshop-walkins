-- ============================================================
-- Limit what the browser's database key can read.
--
-- Row-level security works per row and can't hide a column, so this
-- uses column grants. It removes table-level SELECT, then grants back
-- only the columns the app reads in src/hooks/use-queue.ts. After it
-- runs, phone numbers and the PIN hash need the server key.
--
-- Run it in the Supabase SQL Editor. It is safe to run more than once.
-- ============================================================

-- ------------------------------------------------------------
-- A. shop_settings: the browser cannot read staff_pin_hash
-- ------------------------------------------------------------
revoke select on public.shop_settings from public, anon, authenticated;
grant select (id, is_open, queue_cap, active_barbers, updated_at)
  on public.shop_settings to anon, authenticated;

-- ------------------------------------------------------------
-- B. queue_entries: the browser cannot read phone.
--    The column list matches src/hooks/use-queue.ts.
-- ------------------------------------------------------------
revoke select on public.queue_entries from public, anon, authenticated;
grant select (id, customer_name, service_id, status, arrival_status,
              position, source, assigned_barber_id, created_at,
              called_at, completed_at)
  on public.queue_entries to anon, authenticated;

-- ------------------------------------------------------------
-- C. cut_history: nothing in the browser reads it. If a staff
--    report needs it later, read it through an API route.
-- ------------------------------------------------------------
revoke select on public.cut_history from public, anon, authenticated;

-- ------------------------------------------------------------
-- D. pin_attempts / sms_attempts: one policy each, server key only.
--    Postgres combines permissive policies with OR, so any older open
--    policy has to be dropped, not just replaced.
-- ------------------------------------------------------------
revoke all on public.pin_attempts from public, anon, authenticated;
revoke all on public.sms_attempts from public, anon, authenticated;

drop policy if exists "Service role manages pin_attempts" on public.pin_attempts;
drop policy if exists "Service role only on pin_attempts" on public.pin_attempts;
create policy "Service role only on pin_attempts"
  on public.pin_attempts for all
  using ((current_setting('request.jwt.claims', true)::json ->> 'role') = 'service_role');

drop policy if exists "Service role manages sms_attempts" on public.sms_attempts;
drop policy if exists "Service role only on sms_attempts" on public.sms_attempts;
create policy "Service role only on sms_attempts"
  on public.sms_attempts for all
  using ((current_setting('request.jwt.claims', true)::json ->> 'role') = 'service_role');

-- ============================================================
-- After applying, check that these still work: the landing page,
-- /join from start to finish, live updates on /display, the kiosk,
-- staff login, and calling a customer.
--
-- If live updates stop, move phone numbers to a table only the server
-- key can read. Do not grant table-level SELECT back.
-- ============================================================
