-- Barcode stock-taking (spec Phase 1; plan docs/superpowers/plans/2026-12-09-stocktake-sessions.md,
-- progress log docs/stock-pos-progress.md).
--
-- Extends what exists (owner decision 2026-12-09): stock stays in
-- products.stock_quantity / product_variants.stock_quantity (whole units).
--
--   1. Barcodes on products and options, unique per store across both.
--   2. staff_members.role (staff | manager); is_manager() = manager or the
--      store's admin (owner).
--   3. stock_movements: the ledger. A trigger logs EVERY change to the stock of
--      a product without options, or of an option (an optioned product's own
--      total is derived by sync_product_totals and not logged). Each RPC tags
--      its change with transaction-local settings (app.stock_move / _ref /
--      _reason); untagged changes (Admin → Products edits) log as an
--      'adjustment' "Admin edit". place_cod_order, record_counter_sale,
--      admin_update_order_status and counter_set_stock are re-created below,
--      copied verbatim, each with one added set_config block.
--   4. Stock-take sessions: snapshot → concurrent counting → review (expected
--      follows the ledger, so sales during counting are not variances) →
--      manager finalise (one transaction, once) → stock_take movements.

-- ---- 1. barcodes ------------------------------------------------------------------
alter table public.products add column if not exists barcode text;
alter table public.product_variants add column if not exists barcode text;
alter table public.products drop constraint if exists products_barcode_check;
alter table public.products add constraint products_barcode_check
  check (barcode is null or length(barcode) between 4 and 64);
alter table public.product_variants drop constraint if exists product_variants_barcode_check;
alter table public.product_variants add constraint product_variants_barcode_check
  check (barcode is null or length(barcode) between 4 and 64);
create unique index if not exists products_tenant_barcode_key
  on public.products (tenant, barcode) where barcode is not null;
create unique index if not exists product_variants_tenant_barcode_key
  on public.product_variants (tenant, barcode) where barcode is not null;

-- One barcode, one item, across products AND options of a store.
create or replace function public.enforce_barcode_unique()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Triggers use the ROW's store (service-role writes have no tenant context).
  v_tenant text := new.tenant;
begin
  if new.barcode is null then
    return new;
  end if;
  new.barcode := trim(new.barcode);
  if new.barcode = '' then
    new.barcode := null;
    return new;
  end if;
  if exists (select 1 from products where tenant = v_tenant and barcode = new.barcode
              and (tg_table_name <> 'products' or id <> new.id))
     or exists (select 1 from product_variants where tenant = v_tenant and barcode = new.barcode
              and (tg_table_name <> 'product_variants' or id <> new.id)) then
    raise exception 'Barcode % is already used by another product', new.barcode;
  end if;
  return new;
end;
$$;
drop trigger if exists products_barcode_unique on public.products;
create trigger products_barcode_unique before insert or update of barcode on public.products
  for each row execute function public.enforce_barcode_unique();
drop trigger if exists product_variants_barcode_unique on public.product_variants;
create trigger product_variants_barcode_unique before insert or update of barcode on public.product_variants
  for each row execute function public.enforce_barcode_unique();

-- ---- 2. manager role -------------------------------------------------------------------
alter table public.staff_members add column if not exists role text not null default 'staff';
alter table public.staff_members drop constraint if exists staff_members_role_check;
alter table public.staff_members add constraint staff_members_role_check check (role in ('staff', 'manager'));

create or replace function public.is_manager()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or exists (
    select 1 from staff_members
     where user_id = auth.uid() and active and role = 'manager' and tenant = public.current_tenant()
  );
$$;
revoke execute on function public.is_manager() from public;
grant execute on function public.is_manager() to anon, authenticated;

create or replace function public.admin_set_staff_role(p_user_id uuid, p_role text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'Not authorized';
  end if;
  if p_role not in ('staff', 'manager') then
    raise exception 'Invalid role';
  end if;
  update staff_members set role = p_role where user_id = p_user_id and tenant = public.current_tenant();
  if not found then
    raise exception 'Staff member not found';
  end if;
end;
$$;

-- ---- 3. stock movement ledger -----------------------------------------------------------
create table if not exists public.stock_movements (
  id          uuid primary key default gen_random_uuid(),
  tenant      text not null default public.current_tenant() references public.tenants(slug),
  product_id  uuid not null references public.products(id) on delete cascade,
  variant_id  uuid references public.product_variants(id) on delete set null,
  qty_delta   integer not null,
  qty_after   integer not null,
  type        text not null check (type in ('sale', 'refund', 'receive', 'adjustment', 'stock_take', 'void')),
  reason      text,
  ref_id      uuid,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now()
);
alter table public.stock_movements enable row level security;
create index if not exists stock_movements_item_idx
  on public.stock_movements (tenant, product_id, variant_id, created_at desc);
create index if not exists stock_movements_ref_idx on public.stock_movements (ref_id) where ref_id is not null;

drop policy if exists stock_movements_manager_select on public.stock_movements;
create policy stock_movements_manager_select on public.stock_movements for select
  using (tenant = (select public.current_tenant()) and public.is_manager());

create or replace function public.log_stock_movement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  -- Triggers use the ROW's store (service-role writes have no tenant context).
  v_tenant    text := new.tenant;
  v_old       integer := case when tg_op = 'UPDATE' then old.stock_quantity else 0 end;
  v_product   uuid;
  v_variant   uuid;
  v_type      text := nullif(current_setting('app.stock_move', true), '');
  v_reason    text := nullif(current_setting('app.stock_reason', true), '');
  v_ref       text := nullif(current_setting('app.stock_ref', true), '');
begin
  if new.stock_quantity = v_old then
    return new;
  end if;
  if tg_table_name = 'products' then
    -- An optioned product's own stock is the sum of its options: derived, not logged.
    if exists (select 1 from product_variants where product_id = new.id and tenant = v_tenant) then
      return new;
    end if;
    v_product := new.id;
  else
    v_product := new.product_id;
    v_variant := new.id;
  end if;
  -- clock_timestamp(), not now(): a sale that waited on a stock-take snapshot's
  -- row locks must be timed after the snapshot, or it would count twice or not at all.
  insert into stock_movements (tenant, product_id, variant_id, qty_delta, qty_after, type, reason, ref_id, created_by, created_at)
  values (v_tenant, v_product, v_variant, new.stock_quantity - v_old, new.stock_quantity,
          coalesce(v_type, case when tg_op = 'INSERT' then 'receive' else 'adjustment' end),
          coalesce(v_reason, case when tg_op = 'INSERT' then 'Opening stock' else 'Admin edit' end),
          v_ref::uuid, auth.uid(), clock_timestamp());
  return new;
end;
$$;
drop trigger if exists products_stock_ledger on public.products;
create trigger products_stock_ledger after insert or update of stock_quantity on public.products
  for each row execute function public.log_stock_movement();
drop trigger if exists product_variants_stock_ledger on public.product_variants;
create trigger product_variants_stock_ledger after insert or update of stock_quantity on public.product_variants
  for each row execute function public.log_stock_movement();

-- Tag the stock changes of the rest of this transaction for the ledger.
create or replace function public.tag_stock_move(p_type text, p_ref uuid, p_reason text)
returns void
language sql
set search_path = public
as $$
  select set_config('app.stock_move', coalesce(p_type, ''), true),
         set_config('app.stock_ref', coalesce(p_ref::text, ''), true),
         set_config('app.stock_reason', coalesce(p_reason, ''), true);
$$;
revoke execute on function public.tag_stock_move(text, uuid, text) from public, anon, authenticated;

-- One item (a product without options, or an option) of this store: its row lock and stock.
create or replace function public.lock_stock_item(p_product_id uuid, p_variant_id uuid)
returns table(name text, label text, price integer, stock integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant text := public.current_tenant();
  v_prod   products%rowtype;
  v_var    product_variants%rowtype;
begin
  select * into v_prod from products where id = p_product_id and tenant = v_tenant for update;
  if not found then
    raise exception 'Product not found';
  end if;
  if p_variant_id is null then
    if exists (select 1 from product_variants where product_id = v_prod.id and tenant = v_tenant) then
      raise exception 'Choose an option for "%"', v_prod.name;
    end if;
    return query select v_prod.name, null::text, v_prod.price, v_prod.stock_quantity;
  else
    select * into v_var from product_variants
     where id = p_variant_id and product_id = v_prod.id and tenant = v_tenant for update;
    if not found then
      raise exception 'Product not found';
    end if;
    return query select v_prod.name, v_var.label, v_var.price, v_var.stock_quantity;
  end if;
end;
$$;
revoke execute on function public.lock_stock_item(uuid, uuid) from public, anon, authenticated;

create or replace function public.set_item_stock(p_product_id uuid, p_variant_id uuid, p_qty integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_variant_id is null then
    update products set stock_quantity = p_qty where id = p_product_id and tenant = public.current_tenant();
  else
    update product_variants set stock_quantity = p_qty where id = p_variant_id and tenant = public.current_tenant();
  end if;
end;
$$;
revoke execute on function public.set_item_stock(uuid, uuid, integer) from public, anon, authenticated;

create or replace function public.adjust_stock(p_product_id uuid, p_variant_id uuid, p_qty_delta integer, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item record;
  v_new  integer;
begin
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  if coalesce(trim(p_reason), '') = '' or length(trim(p_reason)) > 100 then
    raise exception 'Give a reason for the change';
  end if;
  if coalesce(p_qty_delta, 0) = 0 then
    raise exception 'Enter how many to add or remove';
  end if;
  select * into v_item from public.lock_stock_item(p_product_id, p_variant_id);
  v_new := v_item.stock + p_qty_delta;
  if v_new < 0 or v_new > 100000 then
    raise exception 'Stock cannot go below 0';
  end if;
  perform public.tag_stock_move(case when trim(p_reason) = 'received' then 'receive' else 'adjustment' end,
                                null, trim(p_reason));
  perform public.set_item_stock(p_product_id, p_variant_id, v_new);
  return jsonb_build_object('old_qty', v_item.stock, 'new_qty', v_new);
end;
$$;

create or replace function public.product_movements(p_product_id uuid, p_limit integer default 50)
returns table(created_at timestamptz, variant_label text, qty_delta integer, qty_after integer,
              type text, reason text, ref_id uuid, who text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  return query
  select m.created_at, v.label, m.qty_delta, m.qty_after, m.type, m.reason, m.ref_id,
         coalesce(s.full_name, case when a.id is not null then 'Owner' end, case when m.created_by is null then 'System' end, 'Customer')
    from stock_movements m
    left join product_variants v on v.id = m.variant_id
    left join staff_members s on s.user_id = m.created_by and s.tenant = m.tenant
    left join admin_users a on a.id = m.created_by and a.tenant = m.tenant
   where m.tenant = public.current_tenant() and m.product_id = p_product_id
   order by m.created_at desc
   limit least(greatest(coalesce(p_limit, 50), 1), 500);
end;
$$;

-- Admin → Stock: the latest changes across all products, with who made them
-- (names resolved here: admins can only read their own admin_users row).
create or replace function public.recent_stock_movements(p_limit integer default 100)
returns table(id uuid, created_at timestamptz, product_name text, variant_label text, qty_delta integer,
              qty_after integer, type text, reason text, who text)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  return query
  select m.id, m.created_at, p.name, v.label, m.qty_delta, m.qty_after, m.type, m.reason,
         coalesce(s.full_name, case when a.id is not null then 'Owner' end, case when m.created_by is null then 'System' end, 'Customer')
    from stock_movements m
    join products p on p.id = m.product_id
    left join product_variants v on v.id = m.variant_id
    left join staff_members s on s.user_id = m.created_by and s.tenant = m.tenant
    left join admin_users a on a.id = m.created_by and a.tenant = m.tenant
   where m.tenant = public.current_tenant()
   order by m.created_at desc
   limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;
revoke execute on function public.recent_stock_movements(integer) from public, anon;
grant execute on function public.recent_stock_movements(integer) to authenticated;

-- ---- barcode lookup / linking ----------------------------------------------------------------
create or replace function public.find_barcode_item(p_barcode text)
returns table(product_id uuid, variant_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select id, null::uuid from products where tenant = public.current_tenant() and barcode = trim(p_barcode)
  union all
  select product_id, id from product_variants where tenant = public.current_tenant() and barcode = trim(p_barcode)
  limit 1;
$$;
revoke execute on function public.find_barcode_item(text) from public, anon, authenticated;

create or replace function public.link_barcode(p_product_id uuid, p_variant_id uuid, p_barcode text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text := trim(coalesce(p_barcode, ''));
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if length(v_code) not between 4 and 64 then
    raise exception 'That barcode is too short or too long';
  end if;
  perform 1 from public.lock_stock_item(p_product_id, p_variant_id);
  -- A mis-tap in the unknown-barcode list must not break a working label.
  if not public.is_manager() and exists (
       select 1 from products where p_variant_id is null and id = p_product_id and tenant = public.current_tenant()
                                and barcode is not null and barcode <> v_code
       union all
       select 1 from product_variants where id = p_variant_id and tenant = public.current_tenant()
                                        and barcode is not null and barcode <> v_code) then
    raise exception 'This item already has a barcode. Ask a manager to change it.';
  end if;
  if p_variant_id is null then
    update products set barcode = v_code where id = p_product_id and tenant = public.current_tenant();
  else
    update product_variants set barcode = v_code where id = p_variant_id and tenant = public.current_tenant();
  end if;
  update unknown_barcodes set resolved = true
   where tenant = public.current_tenant() and barcode = v_code and not resolved;
end;
$$;

-- ---- 4. stock-take sessions ------------------------------------------------------------------
create table if not exists public.stock_takes (
  id                uuid primary key default gen_random_uuid(),
  tenant            text not null default public.current_tenant() references public.tenants(slug),
  name              text not null check (length(trim(name)) between 1 and 80),
  status            text not null default 'counting' check (status in ('counting', 'review', 'finalised', 'cancelled')),
  scope             jsonb,
  started_by        uuid references auth.users(id) on delete set null,
  started_at        timestamptz not null default now(),
  finalised_by      uuid references auth.users(id) on delete set null,
  finalised_at      timestamptz,
  uncounted_as_zero boolean,
  summary           jsonb
);
alter table public.stock_takes enable row level security;
create index if not exists stock_takes_tenant_started_idx on public.stock_takes (tenant, started_at desc);

create table if not exists public.stock_take_counts (
  id               uuid primary key default gen_random_uuid(),
  tenant           text not null default public.current_tenant() references public.tenants(slug),
  stock_take_id    uuid not null references public.stock_takes(id) on delete cascade,
  product_id       uuid not null references public.products(id) on delete cascade,
  variant_id       uuid references public.product_variants(id) on delete cascade,
  expected_qty     integer not null,
  counted_qty      integer not null default 0 check (counted_qty between 0 and 100000),
  counted          boolean not null default false,
  last_counted_by  uuid references auth.users(id) on delete set null,
  updated_at       timestamptz not null default now(),
  unique nulls not distinct (stock_take_id, product_id, variant_id)
);
alter table public.stock_take_counts enable row level security;

create table if not exists public.unknown_barcodes (
  id             uuid primary key default gen_random_uuid(),
  tenant         text not null default public.current_tenant() references public.tenants(slug),
  barcode        text not null check (length(barcode) between 1 and 64),
  context        text not null default 'stock_take',
  stock_take_id  uuid references public.stock_takes(id) on delete set null,
  seen_by        uuid references auth.users(id) on delete set null,
  seen_at        timestamptz not null default now(),
  resolved       boolean not null default false
);
alter table public.unknown_barcodes enable row level security;

drop policy if exists stock_takes_staff_select on public.stock_takes;
create policy stock_takes_staff_select on public.stock_takes for select
  using (tenant = (select public.current_tenant()) and public.is_staff());
-- stock_take_counts holds expected_qty, which plain staff must not see: no
-- table access at all; everything goes through the RPCs below, which hide it.
drop policy if exists stock_take_counts_staff_select on public.stock_take_counts;
revoke all on public.stock_take_counts from anon, authenticated;
drop policy if exists unknown_barcodes_manager_select on public.unknown_barcodes;
create policy unknown_barcodes_manager_select on public.unknown_barcodes for select
  using (tenant = (select public.current_tenant()) and public.is_manager());

-- Not published to Realtime (rows carry expected_qty); phones poll the review RPC.

-- The open session, locked; refuses one that is finalised, cancelled or another store's.
create or replace function public.open_stock_take(p_stock_take_id uuid)
returns stock_takes
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row stock_takes%rowtype;
begin
  select * into v_row from stock_takes
   where id = p_stock_take_id and tenant = public.current_tenant() for update;
  if not found then
    raise exception 'Stock take not found';
  end if;
  if v_row.status = 'finalised' then
    raise exception 'Stock take is already finalised';
  end if;
  if v_row.status <> 'counting' then
    raise exception 'Stock take is not open';
  end if;
  return v_row;
end;
$$;
revoke execute on function public.open_stock_take(uuid) from public, anon, authenticated;

create or replace function public.stock_take_start(p_name text, p_scope jsonb default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant text := public.current_tenant();
  v_cats   text[];
  v_id     uuid;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if coalesce(trim(p_name), '') = '' or length(trim(p_name)) > 80 then
    raise exception 'Give the stock take a name';
  end if;
  if p_scope ? 'categories' then
    select array_agg(x) into v_cats from jsonb_array_elements_text(p_scope->'categories') x;
  end if;
  -- Wait for in-flight sales on these items, and hold them off until the
  -- snapshot is taken; the start time is read after that, so every ledger row
  -- is either in the snapshot or after started_at, never both or neither.
  perform 1 from products p
   where p.tenant = v_tenant and p.is_available and (v_cats is null or p.category = any (v_cats))
   order by p.id for share;
  perform 1 from product_variants v join products p on p.id = v.product_id and p.tenant = v_tenant
   where v.tenant = v_tenant and p.is_available and (v_cats is null or p.category = any (v_cats))
   order by v.id for share of v;
  insert into stock_takes (tenant, name, scope, started_by, started_at)
  values (v_tenant, trim(p_name), p_scope, auth.uid(), clock_timestamp())
  returning id into v_id;

  -- Snapshot: each product without options, and each option.
  insert into stock_take_counts (tenant, stock_take_id, product_id, variant_id, expected_qty)
  select v_tenant, v_id, p.id, null, p.stock_quantity
    from products p
   where p.tenant = v_tenant and p.is_available
     and (v_cats is null or p.category = any (v_cats))
     and not exists (select 1 from product_variants v where v.product_id = p.id)
  union all
  select v_tenant, v_id, p.id, v.id, v.stock_quantity
    from product_variants v join products p on p.id = v.product_id and p.tenant = v_tenant
   where v.tenant = v_tenant and p.is_available
     and (v_cats is null or p.category = any (v_cats));
  return v_id;
end;
$$;

-- Add to (or, with a negative delta, take from) one item's count. Atomic: two
-- phones counting the same item never lose an increment.
create or replace function public.stock_take_add(p_stock_take_id uuid, p_product_id uuid, p_variant_id uuid, p_delta integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_take  stock_takes%rowtype;
  v_name  text;
  v_label text;
  v_stock integer;
  v_since integer;
  v_old   integer;
  v_row   stock_take_counts%rowtype;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if p_delta is null or abs(p_delta) > 100000 then
    raise exception 'Invalid quantity';
  end if;
  -- FOR SHARE: a finalise holds this row FOR UPDATE, so a scan waits and then sees it closed.
  select * into v_take from stock_takes where id = p_stock_take_id and tenant = public.current_tenant() for share;
  if not found then
    raise exception 'Stock take not found';
  end if;
  if v_take.status <> 'counting' then
    raise exception 'Stock take is not open';
  end if;
  -- The item, in this store (no row lock: counting does not change stock).
  select p.name, v.label, coalesce(v.stock_quantity, p.stock_quantity) into v_name, v_label, v_stock
    from products p left join product_variants v on v.id = p_variant_id and v.product_id = p.id and v.tenant = p.tenant
   where p.id = p_product_id and p.tenant = public.current_tenant()
     and (p_variant_id is null or v.id is not null);
  if v_name is null then
    raise exception 'Product not found';
  end if;
  if p_variant_id is null and exists (select 1 from product_variants where product_id = p_product_id) then
    raise exception 'Choose an option for "%"', v_name;
  end if;
  -- An item not in the snapshot (added after the start): expected = its stock at the start.
  select coalesce(sum(qty_delta), 0) into v_since from stock_movements
   where tenant = v_take.tenant and product_id = p_product_id and variant_id is not distinct from p_variant_id
     and created_at >= v_take.started_at;

  -- The count before this change (locked), so the phone can undo exactly what was applied.
  select counted_qty into v_old from stock_take_counts
   where stock_take_id = v_take.id and product_id = p_product_id and variant_id is not distinct from p_variant_id
   for update;

  insert into stock_take_counts (tenant, stock_take_id, product_id, variant_id, expected_qty, counted_qty, counted, last_counted_by, updated_at)
  values (v_take.tenant, v_take.id, p_product_id, p_variant_id, v_stock - v_since, greatest(p_delta, 0), true, auth.uid(), clock_timestamp())
  on conflict (stock_take_id, product_id, variant_id) do update
    set counted_qty = greatest(stock_take_counts.counted_qty + p_delta, 0),
        counted = true,
        last_counted_by = auth.uid(),
        -- When the shelf was last counted: stock changes after this are not variances.
        updated_at = clock_timestamp()
  returning * into v_row;

  return jsonb_build_object(
    'product_id', p_product_id, 'variant_id', p_variant_id, 'name', v_name, 'label', v_label,
    'counted_qty', v_row.counted_qty,
    'applied', v_row.counted_qty - coalesce(v_old, 0),
    'expected_qty', case when public.is_manager() then v_row.expected_qty end);
end;
$$;

create or replace function public.stock_take_scan(p_stock_take_id uuid, p_barcode text, p_qty integer default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_take stock_takes%rowtype;
  v_item record;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  select * into v_take from stock_takes where id = p_stock_take_id and tenant = public.current_tenant() for share;
  if not found then
    raise exception 'Stock take not found';
  end if;
  if v_take.status <> 'counting' then
    raise exception 'Stock take is not open';
  end if;
  select * into v_item from public.find_barcode_item(p_barcode);
  if v_item.product_id is null then
    insert into unknown_barcodes (tenant, barcode, context, stock_take_id, seen_by)
    select v_take.tenant, left(trim(p_barcode), 64), 'stock_take', v_take.id, auth.uid()
     where not exists (select 1 from unknown_barcodes
                        where stock_take_id = v_take.id and barcode = left(trim(p_barcode), 64) and not resolved);
    return jsonb_build_object('unknown', true, 'barcode', left(trim(p_barcode), 64));
  end if;
  return public.stock_take_add(p_stock_take_id, v_item.product_id, v_item.variant_id, coalesce(p_qty, 1));
end;
$$;

create or replace function public.stock_take_set_count(p_stock_take_id uuid, p_product_id uuid, p_variant_id uuid, p_qty integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_current integer;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if p_qty is null or p_qty < 0 or p_qty > 100000 then
    raise exception 'Enter a count from 0 to 100000';
  end if;
  select counted_qty into v_current from stock_take_counts
   where stock_take_id = p_stock_take_id and product_id = p_product_id
     and variant_id is not distinct from p_variant_id and tenant = public.current_tenant()
   for update;
  return public.stock_take_add(p_stock_take_id, p_product_id, p_variant_id, p_qty - coalesce(v_current, 0));
end;
$$;

-- Expected vs counted. For an item already counted, expected is the snapshot
-- plus the stock changes up to the moment it was last counted; changes after
-- that (a sale of an item already on the count sheet) are not variances and are
-- kept by the finalise. For an item not counted, expected is today's stock.
-- Expected and variance are for managers only, so staff counts are not biased.
-- A sale between two scans of the same item is ambiguous either way.
drop function if exists public.stock_take_review(uuid);
create or replace function public.stock_take_review(p_stock_take_id uuid)
returns table(product_id uuid, variant_id uuid, name text, label text, price integer, image text,
              expected_snapshot integer, changes_since integer, expected_qty integer,
              counted boolean, counted_qty integer, variance integer, variance_value bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_take stock_takes%rowtype;
  v_mgr  boolean := public.is_manager();
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  select * into v_take from stock_takes where id = p_stock_take_id and tenant = public.current_tenant();
  if not found then
    raise exception 'Stock take not found';
  end if;
  return query
  select c.product_id, c.variant_id, p.name, v.label, coalesce(v.price, p.price), p.images[1],
         case when v_mgr then c.expected_qty end,
         case when v_mgr then m.before end,
         case when v_mgr then c.expected_qty + m.before end,
         c.counted, c.counted_qty,
         case when v_mgr and c.counted then c.counted_qty - (c.expected_qty + m.before) end,
         case when v_mgr and c.counted then (c.counted_qty - (c.expected_qty + m.before))::bigint * coalesce(v.price, p.price) end
    from stock_take_counts c
    join products p on p.id = c.product_id
    left join product_variants v on v.id = c.variant_id
    cross join lateral (
      select coalesce(sum(sm.qty_delta), 0)::integer as before
        from stock_movements sm
       where sm.tenant = c.tenant and sm.product_id = c.product_id
         and sm.variant_id is not distinct from c.variant_id
         and sm.created_at >= v_take.started_at
         and (not c.counted or sm.created_at <= c.updated_at)
         and not (sm.type = 'stock_take' and sm.ref_id = v_take.id)
    ) m
   where c.stock_take_id = v_take.id
   order by p.name, v.label;
end;
$$;

create or replace function public.stock_take_finalise(p_stock_take_id uuid, p_uncounted_as_zero boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_take    stock_takes%rowtype;
  v_row     record;
  v_item    record;
  v_after   integer;
  v_target  integer;
  v_changed integer := 0;
  v_skipped integer := 0;
  v_value   bigint := 0;
  v_summary jsonb;
begin
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  -- Locks the session FOR UPDATE: scans in flight finish first, later ones are refused.
  v_take := public.open_stock_take(p_stock_take_id);
  perform public.tag_stock_move('stock_take', v_take.id, 'Stock take: ' || v_take.name);

  -- Items in a fixed order so two finalises (refused anyway) or a sale lock alike.
  for v_row in
    select * from stock_take_counts
     where stock_take_id = v_take.id and tenant = public.current_tenant()
       and (counted or coalesce(p_uncounted_as_zero, false))
     order by product_id, variant_id nulls first
  loop
    begin
      select * into v_item from public.lock_stock_item(v_row.product_id, v_row.variant_id);
    exception when raise_exception then
      v_skipped := v_skipped + 1; -- the item gained options or left the store since
      continue;
    end;
    if v_row.counted then
      -- Shelf count, plus what changed after it was counted (sales since, deliveries).
      select coalesce(sum(qty_delta), 0) into v_after from stock_movements
       where tenant = v_take.tenant and product_id = v_row.product_id
         and variant_id is not distinct from v_row.variant_id
         and created_at > v_row.updated_at;
      v_target := greatest(v_row.counted_qty + v_after, 0);
    else
      v_target := 0;
    end if;
    if v_target <> v_item.stock then
      perform public.set_item_stock(v_row.product_id, v_row.variant_id, v_target);
      v_changed := v_changed + 1;
      v_value := v_value + (v_target - v_item.stock)::bigint * v_item.price;
    end if;
  end loop;

  v_summary := jsonb_build_object('items_changed', v_changed, 'variance_value', v_value, 'items_skipped', v_skipped);
  update stock_takes
     set status = 'finalised', finalised_by = auth.uid(), finalised_at = now(),
         uncounted_as_zero = coalesce(p_uncounted_as_zero, false), summary = v_summary
   where id = v_take.id and tenant = public.current_tenant();
  return v_summary;
end;
$$;

create or replace function public.stock_take_cancel(p_stock_take_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  perform public.open_stock_take(p_stock_take_id);
  update stock_takes set status = 'cancelled', finalised_by = auth.uid(), finalised_at = now()
   where id = p_stock_take_id and tenant = public.current_tenant();
end;
$$;

revoke execute on function public.admin_set_staff_role(uuid, text), public.adjust_stock(uuid, uuid, integer, text),
  public.product_movements(uuid, integer), public.link_barcode(uuid, uuid, text),
  public.stock_take_start(text, jsonb), public.stock_take_add(uuid, uuid, uuid, integer),
  public.stock_take_scan(uuid, text, integer), public.stock_take_set_count(uuid, uuid, uuid, integer),
  public.stock_take_review(uuid), public.stock_take_finalise(uuid, boolean), public.stock_take_cancel(uuid)
  from public, anon;
grant execute on function public.admin_set_staff_role(uuid, text), public.adjust_stock(uuid, uuid, integer, text),
  public.product_movements(uuid, integer), public.link_barcode(uuid, uuid, text),
  public.stock_take_start(text, jsonb), public.stock_take_add(uuid, uuid, uuid, integer),
  public.stock_take_scan(uuid, text, integer), public.stock_take_set_count(uuid, uuid, uuid, integer),
  public.stock_take_review(uuid), public.stock_take_finalise(uuid, boolean), public.stock_take_cancel(uuid)
  to authenticated;

-- ---- 5. existing stock-changing RPCs, tagged for the ledger ----------------------------------


-- place_cod_order: from 20261124120000, plus the ledger tag.
create or replace function public.place_cod_order(p_customer jsonb, p_items jsonb, p_payment_method text, p_discount_code text DEFAULT NULL::text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  v_uid        uuid := auth.uid();
  v_tenant     text := public.current_tenant();
  v_min_age    int  := public.tenant_min_age();
  v_prefix     text := public.tenant_order_prefix();
  v_email      text;
  v_item       jsonb;
  v_prod       products%rowtype;
  v_var        product_variants%rowtype;
  v_var_id     uuid;
  v_price      int;
  v_qty        int;
  v_items      jsonb := '[]'::jsonb;
  v_subtotal   int := 0;
  v_shipping   int;
  v_total      int;
  v_number     text;
  v_id         uuid;
  v_code_in    text := nullif(trim(coalesce(p_discount_code, '')), '');
  v_eval       jsonb;
  v_disc_code  text := null;
  v_disc_cents int := 0;
  v_is_member  boolean;
  -- COLLECT (20261124120000): order online, collect at the club.
  v_collect    boolean := public.tenant_fulfilment() = 'collect';
begin
  if v_uid is null then
    raise exception 'Sign in required to place an order';
  end if;

  -- TENANT (20261102140000): fail closed on a store with no tenants row.
  if v_min_age is null or v_prefix is null then
    raise exception 'Unknown store';
  end if;

  -- THE ONE ADDITION over 20260814103000. Serialises this account's concurrent
  -- checkouts for the rest of the transaction; released automatically on
  -- commit or rollback. Taken here so the lock order is always
  -- account -> products -> discount_codes (see the header note).
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select email into v_email from auth.users where id = v_uid;
  if coalesce(trim(v_email), '') = '' then
    raise exception 'Account has no email address';
  end if;

  -- AGE CHECK (20261008120000): a date of birth at least the store's minimum
  -- age (tenant_min_age(), 21 for 224) must be on record in this store.
  if not exists (
    select 1 from customer_profiles
     where user_id = v_uid
       and tenant = v_tenant
       and date_of_birth <= (current_date - make_interval(years => v_min_age))::date
  ) then
    raise exception 'Age check: please confirm your date of birth before ordering';
  end if;

  if p_payment_method not in ('cash_on_delivery','card_on_delivery','eft') then
    raise exception 'Invalid payment method';
  end if;
  -- MEMBERSHIP REQUIRED AFTER THE FIRST ORDER. "Applied" is enough (pending
  -- or active-unexpired) — admins approve once payment is received. Race-free
  -- under the advisory lock above. The message is prefixed so the frontend
  -- can recognise it and show the become-a-member prompt.
  -- Both sides count only this store's orders and memberships.
  if exists (
    select 1 from orders o
     where o.user_id = v_uid and o.tenant = v_tenant and o.status <> 'cancelled'
  ) and not exists (
    select 1 from memberships m
     where m.user_id = v_uid
       and m.tenant = v_tenant
       and (m.status = 'pending'
            or (m.status = 'active' and m.expires_at > now()))
  ) then
    raise exception 'Membership required: please apply for membership to place another order';
  end if;

  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'No items in order';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Too many items in order';
  end if;
  if coalesce(trim(p_customer->>'name'), '') = ''
     or coalesce(trim(p_customer->>'phone'), '') = '' then
    raise exception 'Missing customer details';
  end if;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'quantity')::int, 0);
    if v_qty < 1 or v_qty > 100 then
      raise exception 'Invalid quantity';
    end if;
    -- lock the product row so concurrent orders can't both pass the stock check
    -- Another store's product id is "not found", exactly like a missing one.
    select * into v_prod from products
     where id = (v_item->>'id')::uuid and tenant = v_tenant
     for update;
    if not found then raise exception 'Product not found'; end if;
    if not v_prod.is_available then raise exception 'Product "%" is unavailable', v_prod.name; end if;
    -- VARIANTS (20261005140000). A product with options must be bought as one
    -- of them: price and stock come from the variant row, locked AFTER its
    -- product (lock order product -> variant -> discount_codes everywhere).
    v_var_id := nullif(v_item->>'variant_id', '')::uuid;
    if v_var_id is not null then
      select * into v_var from product_variants
       where id = v_var_id and product_id = v_prod.id and tenant = v_tenant
       for update;
      if not found then raise exception 'Option not found for "%"', v_prod.name; end if;
      if not v_var.is_available then
        raise exception 'Product "% — %" is unavailable', v_prod.name, v_var.label;
      end if;
      if v_var.stock_quantity < v_qty then
        raise exception 'Insufficient stock for "% — %"', v_prod.name, v_var.label;
      end if;
      v_price := v_var.price;
    else
      if exists (
        select 1 from product_variants where product_id = v_prod.id and tenant = v_tenant
      ) then
        raise exception 'Please choose an option for "%"', v_prod.name;
      end if;
      if v_prod.stock_quantity < v_qty then raise exception 'Insufficient stock for "%"', v_prod.name; end if;
      v_price := v_prod.price;
    end if;
    -- MEMBER-ONLY GATE (from 20260813150000 — unchanged)
    if v_prod.is_member_only and not exists (
      select 1 from memberships m
       where m.user_id = v_uid
         and m.tenant = v_tenant
         and m.status = 'active'
         and m.expires_at > now()
    ) then
      raise exception 'Product "%" is for members only', v_prod.name;
    end if;
    v_subtotal := v_subtotal + v_price * v_qty;
    -- jsonb_build_array: `array || object` would append, but being explicit
    -- keeps the variant fields inside the line object.
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_prod.id, 'name', v_prod.name, 'price', v_price,
        'quantity', v_qty, 'slug', v_prod.slug
      ) || case when v_var_id is null then '{}'::jsonb
                else jsonb_build_object('variant_id', v_var.id, 'variant_label', v_var.label) end
    );
  end loop;

  -- DISCOUNT (the one addition over 20260813150000).
  -- The client sends a CODE and nothing else. The value is re-derived here by
  -- discount_eval against v_subtotal, which was just computed from locked DB
  -- product rows — a client that lies about the amount has nothing to lie
  -- with. Re-validating (rather than trusting the earlier
  -- validate_discount_code preview) is what closes the gap where a code
  -- expires, runs out, or stops being the caller's first order between the
  -- Apply click and the Place Order click. Its first_order_only test is now
  -- also race-free: the advisory lock above means no other checkout for this
  -- account can be between its own check and its own commit.
  -- discount_eval scopes itself to current_tenant(), the same store as here.
  if v_code_in is not null then
    v_eval := discount_eval(v_code_in, v_subtotal, v_uid);
    if not coalesce((v_eval->>'valid')::boolean, false) then
      -- Prefixed so the frontend can recognise a discount rejection and clear
      -- the applied code instead of showing a bare database error.
      raise exception 'Discount code: %', v_eval->>'reason';
    end if;
    v_disc_code  := v_eval->>'code';
    v_disc_cents := (v_eval->>'discount_cents')::int;
    -- Clamp again at the point of use: even if a future edit to discount_eval
    -- loosened its own clamp, the total here can never go below zero.
    v_disc_cents := least(greatest(v_disc_cents, 0), v_subtotal);
  end if;

  -- FREE SHIPPING IS DECIDED ON THE **PRE-DISCOUNT** SUBTOTAL. Deliberate:
  -- if the threshold used the discounted figure, a customer with a R520 cart
  -- (free shipping) who applied WELCOME10 would drop to R468, lose free
  -- shipping, and have R80 added back — a "discount" that makes the order
  -- R28 MORE expensive than not using it. The threshold measures what the
  -- customer chose to buy; the discount is a reduction applied after that
  -- decision, so it can never silently take free shipping away.
  -- Members (active, unexpired) always get free delivery.
  v_is_member := exists (
    select 1 from memberships m
     where m.user_id = v_uid and m.tenant = v_tenant
       and m.status = 'active' and m.expires_at > now()
  );
  v_shipping := case when v_collect then 0
                     when v_is_member or v_subtotal >= 50000 then 0 else 3000 end;
  v_total := (v_subtotal - v_disc_cents) + v_shipping;

  -- Prefix from the tenants row ('224' for 224); suffix logic unchanged.
  -- order_number is still globally unique (orders_order_number_key), but
  -- order_prefix is unique per store, so another store can never hold a
  -- number with this prefix: checking this store's rows is enough.
  loop
    v_number := v_prefix || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (
      select 1 from orders where order_number = v_number and tenant = v_tenant
    );
  end loop;

  insert into orders (
    customer_name, customer_email, customer_phone, items, subtotal, shipping_fee,
    discount_code, discount_cents,
    total, status, payment_method, order_number, status_history, shipping_address, user_id,
    tenant
  ) values (
    p_customer->>'name', v_email, p_customer->>'phone', v_items, v_subtotal, v_shipping,
    v_disc_code, v_disc_cents,
    v_total, 'pending', p_payment_method, v_number,
    jsonb_build_array(jsonb_build_object('status', 'pending', 'at', now())),
    -- COLLECT: no address is stored, whatever the client sent.
    case when v_collect then '{}'::jsonb else jsonb_build_object(
      'street', p_customer->>'street', 'apartment', p_customer->>'apartment',
      'city', p_customer->>'city', 'province', p_customer->>'province',
      'postalCode', p_customer->>'postalCode'
    ) end,
    v_uid,
    v_tenant
  ) returning id into v_id;

  -- LEDGER (20261209100000): tag the stock decrements below.
  perform public.tag_stock_move('sale', v_id, 'Online order');

  -- guarded decrement: aborts (rolls back the whole order) if another txn won
  -- Variant lines decrement the VARIANT; the sync trigger then recomputes the
  -- product's total. Plain lines decrement the product as before.
  for v_item in select * from jsonb_array_elements(v_items) loop
    if v_item ? 'variant_id' then
      update product_variants
         set stock_quantity = stock_quantity - (v_item->>'quantity')::int
       where id = (v_item->>'variant_id')::uuid
         and tenant = v_tenant
         and stock_quantity >= (v_item->>'quantity')::int;
    else
      update products
         set stock_quantity = stock_quantity - (v_item->>'quantity')::int
       where id = (v_item->>'id')::uuid
         and tenant = v_tenant
         and stock_quantity >= (v_item->>'quantity')::int;
    end if;
    if not found then raise exception 'Insufficient stock'; end if;
  end loop;

  -- Redemption accounting, same shape as the guarded stock decrement above:
  -- take the row lock first, then increment behind a WHERE that re-checks the
  -- cap under that lock. discount_eval's earlier check is advisory — two
  -- concurrent checkouts can both pass it — so the last redemption of a
  -- capped code is settled here, and losing it rolls the whole order back
  -- rather than over-redeeming. Locked AFTER the product rows so every caller
  -- takes the same lock order (products, then discount_codes).
  -- Codes are unique per store (tenant, code): only this store's row counts.
  if v_disc_code is not null then
    perform 1 from discount_codes where code = v_disc_code and tenant = v_tenant for update;
    update discount_codes
       set times_redeemed = times_redeemed + 1
     where code = v_disc_code
       and tenant = v_tenant
       and (max_redemptions is null or times_redeemed < max_redemptions);
    if not found then
      raise exception 'Discount code: that code has just been fully redeemed';
    end if;
  end if;

  return jsonb_build_object(
    'id', v_id, 'order_number', v_number,
    'subtotal', v_subtotal, 'shipping_fee', v_shipping,
    'discount_code', v_disc_code, 'discount_cents', v_disc_cents,
    'total', v_total, 'status', 'pending'
  );
end;
$function$;

-- record_counter_sale: from 20261125120000, plus the ledger tag.
create or replace function public.record_counter_sale(
  p_customer jsonb, p_items jsonb, p_payment_method text, p_id_checked boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_tenant   text := public.current_tenant();
  v_prefix   text := public.tenant_order_prefix();
  v_user     uuid;
  v_email    text := '';
  v_item     jsonb;
  v_prod     products%rowtype;
  v_var      product_variants%rowtype;
  v_var_id   uuid;
  v_price    int;
  v_qty      int;
  v_items    jsonb := '[]'::jsonb;
  v_subtotal int := 0;
  v_number   text;
  v_id       uuid;
  v_member   boolean;
begin
  if v_uid is null or not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if v_prefix is null then
    raise exception 'Unknown store';
  end if;
  if not exists (select 1 from shifts where user_id = v_uid and tenant = v_tenant and ended_at is null) then
    raise exception 'Start your shift first';
  end if;
  if not coalesce(p_id_checked, false) then
    raise exception 'Confirm you checked their ID';
  end if;
  if p_payment_method not in ('cash_on_delivery', 'card_on_delivery') then
    raise exception 'Invalid payment method';
  end if;
  if coalesce(trim(p_customer->>'name'), '') = '' or coalesce(trim(p_customer->>'phone'), '') = '' then
    raise exception 'Missing customer details';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'No items in order';
  end if;
  if jsonb_array_length(p_items) > 50 then
    raise exception 'Too many items in order';
  end if;

  -- An account is linked only if it belongs to this store; otherwise walk-in.
  select u.id, coalesce(u.email, '') into v_user, v_email
    from auth.users u
   where u.id = nullif(p_customer->>'user_id', '')::uuid
     and coalesce(nullif(u.raw_app_meta_data->>'tenant', ''), public.default_tenant()) = v_tenant;
  if v_user is null then
    v_email := '';
  end if;
  v_member := v_user is not null and exists (
    select 1 from memberships m
     where m.user_id = v_user and m.tenant = v_tenant
       and m.status = 'active' and m.expires_at > now()
  );

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := coalesce((v_item->>'quantity')::int, 0);
    if v_qty < 1 or v_qty > 100 then
      raise exception 'Invalid quantity';
    end if;
    select * into v_prod from products
     where id = (v_item->>'id')::uuid and tenant = v_tenant
     for update;
    if not found then raise exception 'Product not found'; end if;
    if not v_prod.is_available then raise exception 'Product "%" is unavailable', v_prod.name; end if;
    v_var_id := nullif(v_item->>'variant_id', '')::uuid;
    if v_var_id is not null then
      select * into v_var from product_variants
       where id = v_var_id and product_id = v_prod.id and tenant = v_tenant
       for update;
      if not found then raise exception 'Option not found for "%"', v_prod.name; end if;
      if not v_var.is_available then
        raise exception 'Product "% — %" is unavailable', v_prod.name, v_var.label;
      end if;
      if v_var.stock_quantity < v_qty then
        raise exception 'Insufficient stock for "% — %"', v_prod.name, v_var.label;
      end if;
      v_price := v_var.price;
    else
      if exists (select 1 from product_variants where product_id = v_prod.id and tenant = v_tenant) then
        raise exception 'Please choose an option for "%"', v_prod.name;
      end if;
      if v_prod.stock_quantity < v_qty then raise exception 'Insufficient stock for "%"', v_prod.name; end if;
      v_price := v_prod.price;
    end if;
    if v_prod.is_member_only and not v_member then
      raise exception '"%" is for members only', v_prod.name;
    end if;
    v_subtotal := v_subtotal + v_price * v_qty;
    v_items := v_items || jsonb_build_array(
      jsonb_build_object(
        'id', v_prod.id, 'name', v_prod.name, 'price', v_price,
        'quantity', v_qty, 'slug', v_prod.slug
      ) || case when v_var_id is null then '{}'::jsonb
                else jsonb_build_object('variant_id', v_var.id, 'variant_label', v_var.label) end
    );
  end loop;

  loop
    v_number := v_prefix || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));
    exit when not exists (select 1 from orders where order_number = v_number and tenant = v_tenant);
  end loop;

  insert into orders (
    customer_name, customer_email, customer_phone, items, subtotal, shipping_fee,
    discount_cents, total, status, payment_method, order_number, status_history,
    shipping_address, user_id, tenant, channel, served_by,
    paid_at, paid_amount_cents, payment_confirmed_by
  ) values (
    trim(p_customer->>'name'), v_email, trim(p_customer->>'phone'), v_items, v_subtotal, 0,
    0, v_subtotal, 'delivered', p_payment_method, v_number,
    jsonb_build_array(jsonb_build_object('status', 'delivered', 'at', now(), 'actor', v_uid, 'channel', 'counter')),
    '{}'::jsonb, v_user, v_tenant, 'counter', v_uid,
    now(), v_subtotal, v_uid
  ) returning id into v_id;

  -- LEDGER (20261209100000): tag the stock decrements below.
  perform public.tag_stock_move('sale', v_id, 'Counter sale');

  for v_item in select * from jsonb_array_elements(v_items) loop
    if v_item ? 'variant_id' then
      update product_variants
         set stock_quantity = stock_quantity - (v_item->>'quantity')::int
       where id = (v_item->>'variant_id')::uuid
         and tenant = v_tenant
         and stock_quantity >= (v_item->>'quantity')::int;
    else
      update products
         set stock_quantity = stock_quantity - (v_item->>'quantity')::int
       where id = (v_item->>'id')::uuid
         and tenant = v_tenant
         and stock_quantity >= (v_item->>'quantity')::int;
    end if;
    if not found then raise exception 'Insufficient stock'; end if;
  end loop;

  return jsonb_build_object('id', v_id, 'order_number', v_number, 'total', v_subtotal);
end;
$$;

-- admin_update_order_status: from 20261102140000, plus the ledger tag.
create or replace function public.admin_update_order_status(p_order_id uuid, p_status text)
 returns jsonb
 language plpgsql
 security definer
 set search_path = public
as $function$
declare
  v_tenant   text := public.current_tenant();
  v_row      orders%rowtype;
  v_line     record;
  v_units    int := 0;   -- units returned to stock
  v_lines    int := 0;   -- distinct product/option lines credited
  v_missing  int := 0;   -- lines whose product no longer exists
  v_note     text;
  v_entry    jsonb;
begin
  if not is_admin() then raise exception 'Not authorized'; end if;
  if p_status not in ('pending','confirmed','preparing','out_for_delivery',
                      'paid','processing','shipped','delivered','cancelled') then
    raise exception 'Invalid status';
  end if;

  -- Lock the order FIRST: the current-status read, the restock and the status
  -- write all happen under this lock, which is what makes a double-cancel a
  -- no-op instead of a double credit (design note 2).
  select * into v_row from orders where id = p_order_id and tenant = v_tenant for update;
  if not found then raise exception 'Order not found'; end if;

  -- EFT PAYMENT GATE (20261007120000): an unpaid EFT order can be confirmed
  -- or cancelled, but not prepared, sent out or delivered.
  if v_row.payment_method = 'eft' and v_row.paid_at is null
     and p_status in ('preparing', 'out_for_delivery', 'delivered') then
    raise exception 'EFT payment not confirmed yet: mark the payment received first';
  end if;

  if p_status = 'cancelled' and v_row.status is distinct from 'cancelled' then
    -- LEDGER (20261209100000): stock returned by a cancel.
    perform public.tag_stock_move('void', p_order_id, 'Order cancelled');
    if v_row.status = 'delivered' then
      -- Design note 1: the goods left the building. Say so instead of
      -- inventing stock.
      v_note := 'stock NOT restored — order was already marked delivered; '
                || 'adjust product stock by hand if the goods came back';
    else
      -- Aggregate per product (a cart can list the same product twice) and
      -- walk them in id order so concurrent cancels lock in the same
      -- sequence. The regex filter keeps a malformed legacy line from
      -- aborting the cancellation on a uuid cast.
      for v_line in
        select (elem->>'id')::uuid as product_id,
               case when elem->>'variant_id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    then (elem->>'variant_id')::uuid end as variant_id,
               sum(greatest(0, coalesce((elem->>'quantity')::int, 0)))::int as qty
          from jsonb_array_elements(
                 case when jsonb_typeof(v_row.items) = 'array'
                      then v_row.items else '[]'::jsonb end
               ) as elem
         where elem->>'id' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         group by 1, 2
         order by 1, 2
      loop
        if v_line.qty <= 0 then
          continue;
        end if;
        -- Lock the product row so the credit can't race place_cod_order's
        -- guarded decrement of the same row.
        perform 1 from products where id = v_line.product_id and tenant = v_tenant for update;
        if not found then
          v_missing := v_missing + 1;   -- design note 4: skip, don't fail
          continue;
        end if;
        if v_line.variant_id is not null then
          -- Credit the option that was sold; the sync trigger recomputes the
          -- product total. A deleted option is skipped like a deleted product:
          -- crediting the product directly would be overwritten by the next sync.
          update product_variants
             set stock_quantity = stock_quantity + v_line.qty
           where id = v_line.variant_id and product_id = v_line.product_id
             and tenant = v_tenant;
          if not found then
            v_missing := v_missing + 1;
            continue;
          end if;
        else
          update products
             set stock_quantity = stock_quantity + v_line.qty
           where id = v_line.product_id and tenant = v_tenant;
        end if;
        v_units := v_units + v_line.qty;
        v_lines := v_lines + 1;
      end loop;

      v_note := 'stock restored: ' || v_units || ' unit(s) across '
                || v_lines || ' product(s)';
      if v_missing > 0 then
        v_note := v_note || '; ' || v_missing
                  || ' line(s) skipped — product or option no longer exists';
      end if;
    end if;
  end if;

  -- Same history idiom as admin_update_membership_status: {status, at, actor},
  -- plus a `note` on the entries where stock moved (or deliberately didn't).
  v_entry := jsonb_build_object('status', p_status, 'at', now(), 'actor', auth.uid());
  if v_note is not null then
    v_entry := v_entry || jsonb_build_object('note', v_note);
  end if;

  update orders
     set status         = p_status,
         status_history = coalesce(status_history, '[]'::jsonb) || v_entry
   where id = p_order_id and tenant = v_tenant
   returning * into v_row;

  return jsonb_build_object(
    'id', v_row.id, 'status', v_row.status, 'restocked_units', v_units
  );
end;
$function$;

-- counter_set_stock: from 20261125130000, plus the ledger tag and a manager check.
create or replace function public.counter_set_stock(
  p_product_id uuid, p_variant_id uuid, p_counted integer, p_reason text, p_note text,
  p_expected_old integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_tenant text := public.current_tenant();
  v_prod   products%rowtype;
  v_var    product_variants%rowtype;
  v_old    integer;
  v_new    integer;
  v_name   text;
begin
  if not public.is_staff() then
    raise exception 'Not authorized';
  end if;
  if not public.counter_on_shift() then
    raise exception 'Start your shift first';
  end if;
  -- SPEC (20261209100000): staff count through stock-take sessions; setting stock is for managers.
  if not public.is_manager() then
    raise exception 'Managers only';
  end if;
  if p_counted is null or p_counted < 0 or p_counted > 100000 then
    raise exception 'Enter a count from 0 to 100000';
  end if;
  if p_reason is null or p_reason not in ('count', 'received', 'damaged', 'other') then
    raise exception 'Invalid reason';
  end if;
  if length(coalesce(p_note, '')) > 200 then
    raise exception 'Note is too long (200 characters max)';
  end if;

  select * into v_prod from products where id = p_product_id and tenant = v_tenant for update;
  if not found then
    raise exception 'Product not found';
  end if;

  if p_variant_id is not null then
    select * into v_var from product_variants
     where id = p_variant_id and product_id = v_prod.id and tenant = v_tenant
     for update;
    if not found then
      raise exception 'Product not found';
    end if;
    v_old := v_var.stock_quantity;
  else
    if exists (select 1 from product_variants where product_id = v_prod.id and tenant = v_tenant) then
      raise exception 'Choose an option for "%"', v_prod.name;
    end if;
    v_old := v_prod.stock_quantity;
  end if;

  if p_reason = 'received' then
    v_new := v_old + p_counted;
    if v_new > 100000 then
      raise exception 'Enter a count from 0 to 100000';
    end if;
  else
    if p_expected_old is not null and p_expected_old <> v_old then
      raise exception 'Stock changed since you looked — it is now %. Check the shelf and count again.', v_old;
    end if;
    v_new := p_counted;
  end if;

  -- LEDGER (20261209100000).
  perform public.tag_stock_move(case when p_reason = 'received' then 'receive' else 'adjustment' end,
                                null, 'Counter: ' || p_reason);

  if p_variant_id is not null then
    -- The product_variants sync trigger recomputes the product's total.
    update product_variants set stock_quantity = v_new where id = v_var.id and tenant = v_tenant;
  else
    update products set stock_quantity = v_new where id = v_prod.id and tenant = v_tenant;
  end if;

  select full_name into v_name from staff_members where user_id = auth.uid() and tenant = v_tenant;
  if v_name is null and public.is_admin() then
    v_name := 'Admin';
  end if;

  insert into stock_adjustments (tenant, product_id, variant_id, product_name, variant_label,
                                 old_qty, new_qty, reason, note, user_id, user_name)
  values (v_tenant, v_prod.id, p_variant_id, v_prod.name,
          case when p_variant_id is null then null else v_var.label end,
          v_old, v_new, p_reason, nullif(trim(coalesce(p_note, '')), ''), auth.uid(), v_name);

  return jsonb_build_object('old_qty', v_old, 'new_qty', v_new);
end;
$$;
