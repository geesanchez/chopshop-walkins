-- Apply after the production app and kiosks are using server-verified joins.
-- This migration is idempotent. It is incompatible with the legacy client.
begin;

revoke execute on function public.join_queue(text, uuid, text, public.arrival_status, text)
  from public, anon, authenticated;
grant execute on function public.join_queue(text, uuid, text, public.arrival_status, text)
  to service_role;

-- The original schema had an overload without p_phone. An installation
-- upgraded with add-phone-column.sql can still have that older function.
do $$
begin
  if to_regprocedure('public.join_queue(text,uuid,text,public.arrival_status)') is not null then
    revoke execute on function public.join_queue(text, uuid, text, public.arrival_status)
      from public, anon, authenticated;
  end if;
end;
$$;

update public.queue_entries
set phone = null
where status in ('completed', 'skipped', 'removed')
  and phone is not null;

-- This legacy table contains only raw phone keys. The new app uses the
-- separate auth_attempt_counters table, untouched by this one-time purge.
delete from public.sms_attempts;

commit;
