-- Apply before deploying the server-verified join routes. This migration is
-- idempotent and preserves the existing join_queue execute grants.
begin;

alter table public.shop_settings
  add column if not exists pin_version integer not null default 1;

alter table public.barbers
  add column if not exists on_walkins boolean not null default false;

alter table public.cut_history
  alter column barber_id drop not null;

do $$
begin
  alter publication supabase_realtime add table public.barbers;
exception
  when duplicate_object then null;
end;
$$;

-- Callers use HMAC digests as keys. The raw IPs and phone numbers stay
-- out of the new counters. Only the RPCs below can access these tables.
create table if not exists public.auth_attempt_counters (
  bucket text not null check (bucket in ('pin', 'sms_send', 'sms_verify')),
  key_digest text not null check (key_digest ~ '^[a-f0-9]{64}$'),
  attempt_count integer not null check (attempt_count > 0),
  expires_at timestamptz not null,
  primary key (bucket, key_digest)
);

create table if not exists public.consumed_sms_verifications (
  jti uuid primary key,
  expires_at timestamptz not null
);

alter table public.auth_attempt_counters enable row level security;
alter table public.consumed_sms_verifications enable row level security;
revoke all on table public.auth_attempt_counters, public.consumed_sms_verifications
  from public, anon, authenticated, service_role;

create index if not exists idx_auth_attempt_counters_expires_at
  on public.auth_attempt_counters (expires_at);
create index if not exists idx_consumed_sms_verifications_expires_at
  on public.consumed_sms_verifications (expires_at);

-- CREATE OR REPLACE retains the grants needed by deployed legacy clients.
-- The shared lock serializes joins with other joins and staff reordering.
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
set search_path = ''
as $$
declare
  v_is_open boolean;
  v_queue_cap integer;
  v_current_count integer;
  v_next_position integer;
  v_new_entry public.queue_entries;
begin
  perform pg_advisory_xact_lock(7391824);

  select is_open, queue_cap into v_is_open, v_queue_cap
  from public.shop_settings
  limit 1;

  if not coalesce(v_is_open, false) then
    raise exception 'Shop is currently closed';
  end if;

  -- Until cutover, legacy browsers can still call this RPC. A duplicate
  -- must never return somebody's current ticket to an unverified caller.
  if nullif(trim(p_phone), '') is not null and exists (
    select 1 from public.queue_entries
    where phone = p_phone and status in ('waiting', 'in_progress')
  ) then
    raise exception 'Unable to join the queue';
  end if;

  select count(*), coalesce(max(position), 0) + 1
    into v_current_count, v_next_position
  from public.queue_entries
  where status in ('waiting', 'in_progress');

  if v_current_count >= v_queue_cap then
    raise exception 'Queue is full (% / %)', v_current_count, v_queue_cap;
  end if;

  insert into public.queue_entries (
    customer_name, service_id, position, source, arrival_status, phone
  ) values (
    trim(p_customer_name), p_service_id, v_next_position, p_source, p_arrival_status, p_phone
  )
  returning * into v_new_entry;

  return v_new_entry;
end;
$$;

create or replace function public.complete_cut(
  p_entry_id uuid,
  p_called_at timestamptz default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
  v_entry public.queue_entries;
begin
  update public.queue_entries
  set status = 'completed', completed_at = v_now, phone = null
  where id = p_entry_id and status = 'in_progress'
    and (p_called_at is null or called_at = p_called_at)
  returning * into v_entry;

  if not found then
    return false;
  end if;

  insert into public.cut_history (
    customer_name, service_id, barber_id, source, started_at, completed_at
  ) values (
    v_entry.customer_name, v_entry.service_id, v_entry.assigned_barber_id,
    v_entry.source, v_entry.called_at, v_now
  );

  return true;
end;
$$;

create or replace function public.toggle_walkin_barber(
  p_barber_id uuid,
  p_on_walkins boolean,
  p_settings_id uuid
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_active_count integer;
begin
  if p_on_walkins is null then
    return null;
  end if;

  -- Lock the shared settings row before changing the roster so two toggles
  -- cannot persist different snapshots of the same roster.
  perform 1 from public.shop_settings where id = p_settings_id for update;
  if not found then
    return null;
  end if;

  update public.barbers
  set on_walkins = p_on_walkins
  where id = p_barber_id and is_active is true;

  if not found then
    return null;
  end if;

  select greatest(count(*), 1) into v_active_count
  from public.barbers
  where is_active is true and on_walkins;

  update public.shop_settings
  set active_barbers = v_active_count, updated_at = clock_timestamp()
  where id = p_settings_id;

  return v_active_count;
end;
$$;

create or replace function public.move_back_queue_entry(p_entry_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_waiting_ids uuid[];
  v_waiting_positions integer[];
  v_from integer;
  v_to integer;
begin
  perform pg_advisory_xact_lock(7391824);

  -- Returning to the queue keeps the position, so lock both active states.
  perform id from public.queue_entries
  where status in ('waiting', 'in_progress')
  order by id
  for update;

  if not exists (
    select 1 from public.queue_entries
    where id = p_entry_id and status = 'waiting'
  ) then
    raise exception 'Customer is no longer waiting.';
  end if;

  -- Repair previously tied positions while preserving a deterministic
  -- order across both active states. Leave the positions alone otherwise.
  if exists (
    select 1 from public.queue_entries
    where status in ('waiting', 'in_progress')
    group by position having count(*) > 1
  ) then
    with ranked as (
      select id, row_number() over (
        order by position, (status = 'in_progress') desc, created_at, id
      ) as new_position
      from public.queue_entries
      where status in ('waiting', 'in_progress')
    )
    update public.queue_entries entry
    set position = ranked.new_position
    from ranked
    where entry.id = ranked.id and entry.position <> ranked.new_position;
  end if;

  select array_agg(id order by position), array_agg(position order by position)
    into v_waiting_ids, v_waiting_positions
  from public.queue_entries
  where status = 'waiting';

  v_from := array_position(v_waiting_ids, p_entry_id);
  v_to := least(v_from + 2, cardinality(v_waiting_ids));
  if v_from = v_to then
    return false;
  end if;

  -- Rotate the existing waiting positions so no chair's slot is reused.
  update public.queue_entries entry
  set position = case
    when moving.slot = v_from then v_waiting_positions[v_to]
    else v_waiting_positions[moving.slot - 1]
  end
  from generate_series(v_from, v_to) as moving(slot)
  where entry.id = v_waiting_ids[moving.slot];

  return true;
end;
$$;

create or replace function public.consume_auth_attempt(
  p_bucket text,
  p_key text,
  p_limit integer,
  p_window_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  if p_bucket is null or p_bucket not in ('pin', 'sms_send', 'sms_verify')
    or p_key is null or p_key !~ '^[a-f0-9]{64}$'
    or p_limit is null or p_limit < 1
    or p_window_seconds is null or p_window_seconds < 1 then
    raise exception 'Invalid auth attempt parameters';
  end if;

  insert into public.auth_attempt_counters as counters (
    bucket, key_digest, attempt_count, expires_at
  ) values (
    p_bucket, p_key, 1, v_now + make_interval(secs => p_window_seconds)
  )
  on conflict (bucket, key_digest) do update
  set attempt_count = case
        when counters.expires_at <= v_now then 1
        else counters.attempt_count + 1
      end,
      expires_at = case
        when counters.expires_at <= v_now then excluded.expires_at
        else counters.expires_at
      end
  where counters.expires_at <= v_now or counters.attempt_count < p_limit;

  return found;
end;
$$;

create or replace function public.clear_auth_attempts(p_bucket text, p_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_bucket is distinct from 'pin' or p_key is null or p_key !~ '^[a-f0-9]{64}$' then
    raise exception 'Invalid auth attempt parameters';
  end if;

  delete from public.auth_attempt_counters where bucket = p_bucket and key_digest = p_key;
end;
$$;

create or replace function public.join_queue_verified(
  p_customer_name text,
  p_service_id uuid,
  p_phone text,
  p_jti uuid,
  p_expires_at timestamptz
)
returns public.queue_entries
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.queue_entries;
begin
  if p_jti is null or p_expires_at is null or not isfinite(p_expires_at)
    or p_phone is null or p_phone !~ '^\+[1-9][0-9]{1,14}$' then
    raise exception 'Invalid SMS verification';
  end if;

  perform pg_advisory_xact_lock(7391824);

  if p_expires_at <= clock_timestamp() then
    raise exception 'SMS verification expired';
  end if;

  insert into public.consumed_sms_verifications (jti, expires_at)
  values (p_jti, p_expires_at)
  on conflict (jti) do nothing;

  if not found then
    raise exception 'SMS verification already used';
  end if;

  -- The token was verified by the server before entering this RPC. The
  -- same phone may recover its active ticket without joining twice.
  select * into v_existing
  from public.queue_entries
  where phone = p_phone and status in ('waiting', 'in_progress')
  order by created_at desc, id
  limit 1;

  if found then
    return v_existing;
  end if;

  -- Any failure in join_queue rolls back the insert above.
  return public.join_queue(p_customer_name, p_service_id, 'remote', 'on_my_way', p_phone);
end;
$$;

create or replace function public.cleanup_auth_records()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := clock_timestamp();
begin
  delete from public.auth_attempt_counters where expires_at <= v_now;
  delete from public.consumed_sms_verifications where expires_at <= v_now;

  -- Preserve unexpired legacy limits during the two-deployment overlap.
  delete from public.sms_attempts where window_start <= v_now - interval '15 minutes';
end;
$$;

revoke execute on function
  public.complete_cut(uuid, timestamptz),
  public.toggle_walkin_barber(uuid, boolean, uuid),
  public.move_back_queue_entry(uuid),
  public.consume_auth_attempt(text, text, integer, integer),
  public.clear_auth_attempts(text, text),
  public.join_queue_verified(text, uuid, text, uuid, timestamptz),
  public.cleanup_auth_records()
from public, anon, authenticated;

grant execute on function
  public.complete_cut(uuid, timestamptz),
  public.toggle_walkin_barber(uuid, boolean, uuid),
  public.move_back_queue_entry(uuid),
  public.consume_auth_attempt(text, text, integer, integer),
  public.clear_auth_attempts(text, text),
  public.join_queue_verified(text, uuid, text, uuid, timestamptz),
  public.cleanup_auth_records()
to service_role;

commit;
