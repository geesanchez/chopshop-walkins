-- ============================================================
-- Harden Queue Join, Session Revocation & Phone Retention
-- Run in Supabase SQL Editor (Dashboard > SQL Editor).
-- IDEMPOTENT: safe to run more than once.
-- ============================================================

-- 1. Add pin_version to shop_settings so changing the PIN revokes all existing sessions
alter table public.shop_settings
  add column if not exists pin_version integer not null default 1;

-- 2. Upgrade join_queue with transaction lock and active duplicate-phone guard
create or replace function public.join_queue(
  p_customer_name text,
  p_service_id uuid,
  p_source text default 'kiosk',
  p_arrival_status public.arrival_status default 'here',
  p_phone text default null
)
returns public.queue_entries
language plpgsql
security definer
set search_path = public
as $$
declare
  v_is_open boolean;
  v_queue_cap integer;
  v_current_count integer;
  v_next_position integer;
  v_existing public.queue_entries;
  v_new_entry public.queue_entries;
begin
  -- Serialize concurrent joins to prevent race conditions on queue_cap / position
  perform pg_advisory_xact_lock(7391824);

  -- Check if shop is open
  select is_open, queue_cap into v_is_open, v_queue_cap
  from public.shop_settings
  limit 1;

  if not coalesce(v_is_open, false) then
    raise exception 'Shop is currently closed';
  end if;

  -- Deduplicate active remote phone number (return existing active entry)
  if p_phone is not null and length(trim(p_phone)) > 0 then
    select * into v_existing
    from public.queue_entries
    where phone = p_phone
      and status in ('waiting', 'in_progress')
    order by created_at desc
    limit 1;

    if found then
      return v_existing;
    end if;
  end if;

  -- Count active queue entries (waiting or in_progress)
  select count(*) into v_current_count
  from public.queue_entries
  where status in ('waiting', 'in_progress');

  if v_current_count >= v_queue_cap then
    raise exception 'Queue is full (% / %)', v_current_count, v_queue_cap;
  end if;

  -- Get next position number
  select coalesce(max(position), 0) + 1 into v_next_position
  from public.queue_entries
  where status in ('waiting', 'in_progress');

  -- Insert the new entry
  insert into public.queue_entries (customer_name, service_id, position, source, arrival_status, phone)
  values (trim(p_customer_name), p_service_id, v_next_position, p_source, p_arrival_status, p_phone)
  returning * into v_new_entry;

  return v_new_entry;
end;
$$;

-- 3. Block direct browser/anon calls to join_queue — all joins must pass server API verification
revoke execute on function public.join_queue(text, uuid, text, public.arrival_status, text)
  from public, anon, authenticated;
grant execute on function public.join_queue(text, uuid, text, public.arrival_status, text)
  to service_role;

-- 4. Purge retained phone numbers from completed/skipped/removed entries (Privacy Policy alignment)
update public.queue_entries
set phone = null
where status in ('completed', 'skipped', 'removed')
  and phone is not null;

-- 5. Track which barbers are taking walk-ins today and push updates via Realtime
alter table public.barbers
  add column if not exists on_walkins boolean not null default false;

do $$
begin
  alter publication supabase_realtime add table public.barbers;
exception
  when duplicate_object then null;
end;
$$;
