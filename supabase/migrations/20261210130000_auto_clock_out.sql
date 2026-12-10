-- ============================================================
-- Automatic clock-out (E420 owner, 2026-12-10: "do auto check-out at 4am").
--
-- Staff forget to end their shift when they close up. A store with
-- tenants.auto_clock_out_hour set (an hour of the day in South Africa) has
-- every shift still open at that hour closed AT that hour, marked
-- shifts.auto_closed so the owner can see it was not a real clock-out.
-- Explosive 420: 04:00. 224 and every other store: null, nothing changes.
--
-- The hourly cron job closes at the last hour mark, not at the time it ran,
-- so a late or missed run gives the same end time.
-- ============================================================

alter table public.tenants
  add column if not exists auto_clock_out_hour smallint
  check (auto_clock_out_hour between 0 and 23);

alter table public.shifts
  add column if not exists auto_closed boolean not null default false;

update public.tenants set auto_clock_out_hour = 4 where slug = 'explosive420';

-- One store: close its shifts that started before the last p_hour:00 (SAST)
-- at or before p_now. Returns how many were closed.
create or replace function public.auto_clock_out(p_tenant text, p_hour integer, p_now timestamptz default now())
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant text := p_tenant;
  v_cutoff timestamptz;
  v_closed integer;
begin
  if p_hour is null or p_hour not between 0 and 23 then
    raise exception 'Choose an hour from 0 to 23';
  end if;
  v_cutoff := ((p_now at time zone 'Africa/Johannesburg')::date + make_interval(hours => p_hour))
              at time zone 'Africa/Johannesburg';
  if v_cutoff > p_now then
    v_cutoff := v_cutoff - interval '1 day';
  end if;

  update shifts
     set ended_at = v_cutoff, auto_closed = true
   where tenant = v_tenant
     and ended_at is null
     and started_at < v_cutoff;
  get diagnostics v_closed = row_count;
  return v_closed;
end;
$$;

revoke execute on function public.auto_clock_out(text, integer, timestamptz) from public, anon, authenticated;
grant execute on function public.auto_clock_out(text, integer, timestamptz) to service_role;

-- Every store that has an hour set (the cron job).
create or replace function public.auto_clock_out_all()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant text;
  v_hour   integer;
  v_total  integer := 0;
begin
  for v_tenant, v_hour in
    select t.slug, t.auto_clock_out_hour from tenants t where t.auto_clock_out_hour is not null
  loop
    v_total := v_total + public.auto_clock_out(v_tenant, v_hour, now());
  end loop;
  return v_total;
end;
$$;

revoke execute on function public.auto_clock_out_all() from public, anon, authenticated;
grant execute on function public.auto_clock_out_all() to service_role;

-- Hourly at :05, so 04:00 is picked up by 04:05 at the latest.
select cron.unschedule(jobid) from cron.job where jobname = 'auto-clock-out';
select cron.schedule('auto-clock-out', '5 * * * *', $cron$ select public.auto_clock_out_all(); $cron$);
