-- ============================================================
-- Staff hours & sales, and the daily stock & sales report (E420, 2026-12-10)
-- ============================================================
-- staff_performance(from, to): per person, hours worked (from shifts) and
--   counter sales (orders.served_by), for South African days from..to.
-- daily_report(day): the day's sales, staff figures and per-item stock
--   movement, for the printable report and its WhatsApp text.
-- Both: can_run_shop() (admins, and cashiers of a run-the-shop store), and
-- only the caller's store. Money in cents (bigint).
-- Spec: docs/superpowers/specs/2026-12-10-e420-staff-access-and-reports-design.md
-- ============================================================

create or replace function public.staff_performance(p_from date, p_to date)
returns table(
  user_id uuid, full_name text, shifts int, minutes_worked int,
  sales_count int, sales_cents bigint, open_since timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
#variable_conflict use_column
declare
  v_tenant text := public.current_tenant();
  v_from   timestamptz;
  v_to     timestamptz;
begin
  if not public.can_run_shop() then raise exception 'Not authorized'; end if;
  if p_from is null or p_to is null or p_to < p_from then raise exception 'Choose a valid date range'; end if;
  if p_to - p_from > 366 then raise exception 'Choose at most a year'; end if;

  v_from := p_from::timestamp at time zone 'Africa/Johannesburg';
  v_to   := (p_to + 1)::timestamp at time zone 'Africa/Johannesburg';

  return query
  with sh as (
    -- Each shift clipped to the range. A shift still open counts up to now,
    -- but never more than 16 hours from clock-in (a late shift past midnight
    -- still counts in full). Past 16 hours it is a forgotten clock-out: it is
    -- flagged (open_since) on every range it touches, including today, instead
    -- of silently adding hours every day.
    select s.user_id as uid,
           count(*)::int as n,
           sum(greatest(0, extract(epoch from (
             least(coalesce(s.ended_at, least(now(), s.started_at + interval '16 hours')), v_to)
               - greatest(s.started_at, v_from)
           )))) / 60 as mins,
           min(case when s.ended_at is null and now() > s.started_at + interval '16 hours'
                    then s.started_at end) as open_from
      from public.shifts s
     where s.tenant = v_tenant
       and s.started_at < v_to
       and coalesce(s.ended_at, now()) > v_from
     group by s.user_id
  ), sa as (
    select o.served_by as uid, count(*)::int as n, sum(o.total)::bigint as cents
      from public.orders o
     where o.tenant = v_tenant and o.channel = 'counter' and o.status <> 'cancelled'
       and o.served_by is not null
       and o.created_at >= v_from and o.created_at < v_to
     group by o.served_by
  )
  select coalesce(sh.uid, sa.uid),
         coalesce(sm.full_name, case when a.id is not null then 'Owner' end, 'Unknown'),
         coalesce(sh.n, 0),
         coalesce(floor(sh.mins), 0)::int,
         coalesce(sa.n, 0),
         coalesce(sa.cents, 0)::bigint,
         sh.open_from
    from sh
    full join sa on sa.uid = sh.uid
    left join public.staff_members sm on sm.user_id = coalesce(sh.uid, sa.uid) and sm.tenant = v_tenant
    left join public.admin_users a on a.id = coalesce(sh.uid, sa.uid) and a.tenant = v_tenant
   order by 6 desc, 2;
end;
$$;

revoke execute on function public.staff_performance(date, date) from public, anon;
grant execute on function public.staff_performance(date, date) to authenticated;

create or replace function public.daily_report(p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tenant      text := public.current_tenant();
  v_day         date := coalesce(p_day, (now() at time zone 'Africa/Johannesburg')::date);
  -- The stock ledger (stock_movements) went live on 2026-12-09; earlier days
  -- have no stock history.
  v_ledger_from date := date '2026-12-09';
  v_from        timestamptz;
  v_to          timestamptz;
  v_stock       jsonb;
begin
  if not public.can_run_shop() then raise exception 'Not authorized'; end if;

  v_from := v_day::timestamp at time zone 'Africa/Johannesburg';
  v_to   := (v_day + 1)::timestamp at time zone 'Africa/Johannesburg';

  if v_day >= v_ledger_from then
    with items as (
      select p.id as pid, null::uuid as vid, p.name, null::text as opt,
             p.stock_quantity as cur, p.is_available as avail
        from public.products p
       where p.tenant = v_tenant
         and not exists (select 1 from public.product_variants v where v.product_id = p.id)
      union all
      select p.id, v.id, p.name, v.label, v.stock_quantity, p.is_available and v.is_available
        from public.product_variants v
        join public.products p on p.id = v.product_id
       where p.tenant = v_tenant
    ), mv as (
      select m.product_id, m.variant_id,
             sum(m.qty_delta) filter (where m.created_at >= v_to) as after_day,
             sum(m.qty_delta) filter (where m.created_at < v_to) as during,
             sum(m.qty_delta) filter (where m.created_at < v_to and m.type = 'receive') as received,
             sum(m.qty_delta) filter (where m.created_at < v_to and m.type in ('sale', 'refund', 'void')) as sold_delta,
             sum(m.qty_delta) filter (where m.created_at < v_to and m.type in ('adjustment', 'stock_take')) as adjusted,
             bool_or(m.created_at < v_to) as moved
        from public.stock_movements m
       where m.tenant = v_tenant and m.created_at >= v_from
       group by m.product_id, m.variant_id
    ), rows as (
      select i.pid, i.vid, i.name, i.opt,
             i.cur - coalesce(mv.after_day, 0) as closing,
             coalesce(mv.during, 0) as during,
             coalesce(mv.received, 0) as received,
             -coalesce(mv.sold_delta, 0) as sold,
             coalesce(mv.adjusted, 0) as adjusted
        from items i
        left join mv on mv.product_id = i.pid and mv.variant_id is not distinct from i.vid
       where i.avail or coalesce(mv.moved, false)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'product_id', pid, 'variant_id', vid, 'name', name, 'option', opt,
             'opening', closing - during, 'received', received, 'sold', sold,
             'adjusted', adjusted, 'closing', closing, 'low', closing <= 5
           ) order by name, opt), '[]'::jsonb)
      into v_stock
      from rows;
  end if;

  return jsonb_build_object(
    'day', v_day,
    'ledger_from', v_ledger_from,
    'sales', (
      select jsonb_build_object(
        'count', count(*),
        'total_cents', coalesce(sum(o.total), 0),
        'counter_cents', coalesce(sum(o.total) filter (where o.channel = 'counter'), 0),
        'online_cents', coalesce(sum(o.total) filter (where o.channel <> 'counter'), 0),
        'by_method', coalesce((
          select jsonb_agg(jsonb_build_object('method', method, 'count', n, 'cents', cents) order by cents desc, method)
            from (
              select o2.payment_method as method, count(*) as n, sum(o2.total)::bigint as cents
                from public.orders o2
               where o2.tenant = v_tenant and o2.status <> 'cancelled'
                 and o2.created_at >= v_from and o2.created_at < v_to
               group by o2.payment_method
            ) m
        ), '[]'::jsonb),
        'items', coalesce((
          select jsonb_agg(jsonb_build_object('name', name, 'option', opt, 'qty', qty, 'cents', cents) order by qty desc, name, opt)
            from (
              select i->>'name' as name, i->>'variant_label' as opt,
                     sum((i->>'quantity')::int) as qty,
                     sum((i->>'quantity')::int * (i->>'price')::bigint) as cents
                from public.orders o3, jsonb_array_elements(o3.items) i
               where o3.tenant = v_tenant and o3.status <> 'cancelled'
                 and o3.created_at >= v_from and o3.created_at < v_to
               group by 1, 2
            ) t
        ), '[]'::jsonb)
      )
        from public.orders o
       where o.tenant = v_tenant and o.status <> 'cancelled'
         and o.created_at >= v_from and o.created_at < v_to
    ),
    'staff', coalesce((
      select jsonb_agg(to_jsonb(s) order by s.sales_cents desc, s.full_name)
        from public.staff_performance(v_day, v_day) s
    ), '[]'::jsonb),
    'stock', v_stock
  );
end;
$$;

revoke execute on function public.daily_report(date) from public, anon;
grant execute on function public.daily_report(date) to authenticated;
