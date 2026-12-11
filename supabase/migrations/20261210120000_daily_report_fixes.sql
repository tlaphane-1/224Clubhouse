-- ============================================================
-- daily_report fixes (E420 review follow-ups, 2026-12-10)
--   1. An item not on sale is never marked low.
--   2. A deleted option's stock movements no longer land on its product's
--      row: stock_movements.variant_id is set null when an option is
--      deleted, which made those rows look like product-level movements.
--      A BEFORE DELETE trigger now marks them variant_removed first, and the
--      report leaves them out (the option no longer exists to report on).
--      Movements of options deleted before this migration cannot be told
--      apart and are not backfilled.
--   3. An old order line whose quantity or price is not a plain number
--      (e.g. "1.5", "two") no longer breaks the whole day's report: numbers
--      with a fraction count as they are, anything else counts as 0.
-- ============================================================

alter table public.stock_movements
  add column if not exists variant_removed boolean not null default false;

create or replace function public.mark_variant_movements_removed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The ROW's store (service-role deletes have no tenant context).
  v_tenant text := old.tenant;
begin
  update stock_movements set variant_removed = true
   where tenant = v_tenant and variant_id = old.id;
  return old;
end;
$$;

revoke execute on function public.mark_variant_movements_removed() from public, anon, authenticated;

drop trigger if exists product_variants_mark_movements on public.product_variants;
create trigger product_variants_mark_movements before delete on public.product_variants
  for each row execute function public.mark_variant_movements_removed();

-- A jsonb text value as a number: plain decimals only, anything else 0.
create or replace function public.jsonb_num_or_zero(p text)
returns numeric
language sql
immutable
set search_path = public
as $$
  select case when p ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then trim(p)::numeric else 0 end;
$$;

revoke execute on function public.jsonb_num_or_zero(text) from public, anon, authenticated;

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
         and not m.variant_removed
       group by m.product_id, m.variant_id
    ), rows as (
      select i.pid, i.vid, i.name, i.opt,
             i.cur - coalesce(mv.after_day, 0) as closing,
             coalesce(mv.during, 0) as during,
             coalesce(mv.received, 0) as received,
             -coalesce(mv.sold_delta, 0) as sold,
             coalesce(mv.adjusted, 0) as adjusted,
             i.avail
        from items i
        left join mv on mv.product_id = i.pid and mv.variant_id is not distinct from i.vid
       where i.avail or coalesce(mv.moved, false)
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'product_id', pid, 'variant_id', vid, 'name', name, 'option', opt,
             'opening', closing - during, 'received', received, 'sold', sold,
             'adjusted', adjusted, 'closing', closing, 'low', avail and closing <= 5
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
                     sum(public.jsonb_num_or_zero(i->>'quantity')) as qty,
                     round(sum(public.jsonb_num_or_zero(i->>'quantity') * public.jsonb_num_or_zero(i->>'price')))::bigint as cents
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
