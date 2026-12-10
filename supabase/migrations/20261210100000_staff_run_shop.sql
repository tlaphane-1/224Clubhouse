-- ============================================================
-- Cashiers run the shop (E420 owner, 2026-12-10)
-- ============================================================
-- In a store with tenants.staff_run_shop = true, any ACTIVE staff member
-- (cashier) may use the admin Products, Orders and Dashboard pages with full
-- rights, on shift or not (owner's choice). Nothing else in admin opens.
--
-- can_run_shop() = is_admin() or (is_staff() and the store's flag). Only the
-- gates those pages hit switch from is_admin()/is_manager() to it. The flag
-- is false everywhere except explosive420, so for 224 every swapped gate gives
-- exactly the same answer as before (can_run_shop() = is_admin()).
-- Spec: docs/superpowers/specs/2026-12-10-e420-staff-access-and-reports-design.md
-- ============================================================

alter table public.tenants add column if not exists staff_run_shop boolean not null default false;
update public.tenants set staff_run_shop = true where slug = 'explosive420';

-- SECURITY DEFINER: reads tenants/staff_members regardless of the caller's RLS.
create or replace function public.can_run_shop()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_admin() or (
    public.is_staff()
    and coalesce((select t.staff_run_shop from tenants t where t.slug = public.current_tenant()), false)
  );
$$;
revoke execute on function public.can_run_shop() from public, anon;
grant execute on function public.can_run_shop() to authenticated;

-- ---- RLS: products and options (Products page) ------------------------------
drop policy if exists products_admin_insert on products;
create policy products_admin_insert on products for insert
  with check (can_run_shop() and tenant = (select public.current_tenant()));
drop policy if exists products_admin_update on products;
create policy products_admin_update on products for update
  using (can_run_shop() and tenant = (select public.current_tenant()))
  with check (can_run_shop() and tenant = (select public.current_tenant()));
drop policy if exists products_admin_delete on products;
create policy products_admin_delete on products for delete
  using (can_run_shop() and tenant = (select public.current_tenant()));

drop policy if exists product_variants_admin_insert on product_variants;
create policy product_variants_admin_insert on product_variants for insert
  with check (can_run_shop() and tenant = (select public.current_tenant()));
drop policy if exists product_variants_admin_update on product_variants;
create policy product_variants_admin_update on product_variants for update
  using (can_run_shop() and tenant = (select public.current_tenant()))
  with check (can_run_shop() and tenant = (select public.current_tenant()));
drop policy if exists product_variants_admin_delete on product_variants;
create policy product_variants_admin_delete on product_variants for delete
  using (can_run_shop() and tenant = (select public.current_tenant()));

-- ---- RLS: orders (Orders page + Dashboard). Writes stay RPC-only. ------------
drop policy if exists orders_admin_select on orders;
create policy orders_admin_select on orders for select
  using (can_run_shop() and tenant = (select public.current_tenant()));

-- ---- Storage: product photos, EFT proofs -------------------------------------
drop policy if exists "product_images_admin_upload" on storage.objects;
create policy "product_images_admin_upload" on storage.objects
  for insert with check (bucket_id = 'product-images' and public.can_run_shop() and public.image_path_in_my_store(name));
drop policy if exists "product_images_admin_delete" on storage.objects;
create policy "product_images_admin_delete" on storage.objects
  for delete using (bucket_id = 'product-images' and public.can_run_shop() and public.image_path_in_my_store(name));

drop policy if exists "payment_proofs_admin_select" on storage.objects;
create policy "payment_proofs_admin_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'payment-proofs'
    and public.can_run_shop()
    and exists (
      select 1 from public.orders o
       where o.id::text = (storage.foldername(name))[2]
         and o.tenant = (select public.current_tenant())
    )
  );

-- ---- RPCs: change only the authorization line --------------------------------
-- Each function is rewritten from its CURRENT definition (pg_get_functiondef),
-- replacing exactly one auth check; the migration fails if the expected text
-- is not there exactly once, so a later change to these functions can't be
-- silently overwritten. Grants survive create or replace.
do $mig$
declare
  r record;
  v_def text;
  v_new text;
begin
  for r in
    select * from (values
      ('public.admin_update_order_status(uuid,text)', 'if not is_admin() then'),
      ('public.admin_set_eft_payment(uuid,boolean,integer)', 'if not is_admin() then'),
      ('public.admin_daily_summary(date)', 'if not is_admin() then'),
      ('public.adjust_stock(uuid,uuid,integer,text)', 'if not public.is_manager() then'),
      ('public.product_movements(uuid,integer)', 'if not public.is_manager() then')
    ) as t(fn, old_check)
  loop
    v_def := pg_get_functiondef(r.fn::regprocedure);
    if (length(v_def) - length(replace(v_def, r.old_check, ''))) / length(r.old_check) <> 1 then
      raise exception 'staff_run_shop: expected exactly one "%" in %', r.old_check, r.fn;
    end if;
    v_new := replace(v_def, r.old_check, 'if not public.can_run_shop() then');
    execute v_new;
  end loop;
end
$mig$;
