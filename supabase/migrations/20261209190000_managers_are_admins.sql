-- Owner request 2026-12-09: a manager sees and can do everything the owner can
-- (manager view = admin view). is_admin() is the single server-side gate for the
-- admin area (RLS on products, orders, staff, memberships, storage, and the
-- admin RPCs), so an active manager of this store now passes it too.
-- Managers are made in Admin → Staff (admin_set_staff_role); disabling a staff
-- member (active = false) removes it at once.
-- SECURITY DEFINER: reads staff_members without its RLS (which itself calls is_admin()).
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from admin_users
     where id = auth.uid()
       and tenant = public.current_tenant()
  ) or exists (
    select 1 from staff_members
     where user_id = auth.uid()
       and tenant = public.current_tenant()
       and active
       and role = 'manager'
  );
$$;
