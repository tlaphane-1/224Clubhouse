# E420 cashier shop access, staff hours & sales, daily report — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let E420's active cashiers use Products, Orders, Dashboard and Labels with full rights; show hours worked and sales per person; add a printable/WhatsApp-able daily stock & sales report — with 224 unchanged.

**Architecture:** A per-store flag `tenants.staff_run_shop` (true only for `explosive420`) feeds a new SQL helper `can_run_shop()` = `is_admin() or (is_staff() and flag)`. Exactly the gates those pages hit swap `is_admin()`/`is_manager()` → `can_run_shop()`. Two new read RPCs (`staff_performance`, `daily_report`) back the new views. Client: `canRunShop` flag in `AuthContext` opens five admin routes and a cut-down admin menu.

**Tech Stack:** React 19 + Vite, Supabase (Postgres RLS, SECURITY DEFINER RPCs, Storage, Deno edge functions), TanStack Query, Tailwind, Vitest (`npm run test:local` runs contract tests against the local stack).

**Spec:** `docs/superpowers/specs/2026-12-10-e420-staff-access-and-reports-design.md`

## Global Constraints

- **224 Clubhouse must not change.** Flag defaults `false`; only `explosive420` is set `true`. For a store with the flag off, `can_run_shop()` must equal `is_admin()`.
- No shift required: `can_run_shop()` does **not** check for an open shift (owner, 2026-12-10).
- Money is integer cents; RPC sums return `bigint`.
- Days are South African days (UTC+2, no DST); use `Africa/Johannesburg`.
- When redefining an existing RPC, copy its **latest** definition (later migration filename wins) and change only the auth line.
- UI: tokens/classes from `docs/DESIGN_SYSTEM.md` only; 44px taps; no sideways scroll at 360px; loading/empty/error states. The report sheet follows the `Invoice.jsx` exception (white sheet, `neutral-*`).
- Keep store facts out of `src/` (`brandLiterals.unit.test.js`).
- Never commit to `master`; branch `feat/e420-staff-access-reports`.

## Review Focus

1. **Test-tenant interference:** other contract tests assert plain staff of `vitest-b` are refused admin writes. New tests must use their own tenant (`vitest-shop`), never flip the flag on `vitest-b`. Pinned in Task 1 (`ensureShopTenant`).
2. **Cashier of store A reaching store B:** flag on A must not open B's orders/products. Pinned in Task 1 (cross-store test).
3. **Disabled cashier:** `active = false` must lose access immediately. Pinned in Task 1.
4. **Forgotten clock-out spanning days:** must not add 24h per day; past days clip to day end and report `open_since`. Pinned in Task 3.
5. **Cashier signed in but flag off (224-style store):** admin routes still redirect to login; counter shows no new links. Pinned in Task 4 (route-guard unit test) and Task 1 (SQL negative control).

---

### Task 1: `can_run_shop()` and the swapped gates

**Files:**
- Create: `supabase/migrations/20261210100000_staff_run_shop.sql`
- Create: `src/__tests__/staffRunShop.contract.test.js`
- Modify: `src/__tests__/helpers/liveFixtures.js` (add `SHOP_TENANT = 'vitest-shop'`, `ensureShopTenant(admin)` which upserts that tenant like `ensureTestTenant` and sets `staff_run_shop = true`)
- Modify: `package.json` (`test:contract` and `predeploy` lists: add the new test)

**Interfaces:**
- Produces: `tenants.staff_run_shop boolean not null default false`; `public.can_run_shop() returns boolean` (stable, SECURITY DEFINER, `search_path = public`, granted to `authenticated`, revoked from `public, anon`).

- [ ] **Step 1: Write the failing contract test** (pattern: `managersAreAdmins.contract.test.js`; `probeMigration` on `20261210100000_staff_run_shop` probing `rpc('can_run_shop')`). Users: `owner` (admin_users, SHOP_TENANT), `cash` (staff, SHOP_TENANT), `off` (staff, SHOP_TENANT, then `active=false`), `b224` (staff of TEST_TENANT, flag off). Seed one product + one variant + one counter order per tenant. Assertions:
  - `cash`: `rpc('can_run_shop')` → `true`; `rpc('is_admin')` → `false`.
  - `cash` can insert/update/delete a product and a product_variant in SHOP_TENANT (rows affected = 1).
  - `cash` sees SHOP_TENANT orders (`from('orders').select('id')` includes the seeded order) and **not** TEST_TENANT's.
  - `cash` can `rpc('admin_update_order_status', …)`, `rpc('admin_set_eft_payment', …)`, `rpc('admin_daily_summary', {p_day: null})`, `rpc('product_movements', …)`, `rpc('adjust_stock', …)` without error.
  - `cash` can upload to and remove from `product-images` under SHOP_TENANT's folder; upload into another store's folder fails.
  - Negative controls: `cash` still gets `Not authorized` from `admin_add_staff`; cannot update `admin_users`/`staff_members`.
  - `off` (inactive): `can_run_shop` → `false`; product update affects 0 rows.
  - `b224` (flag off): `can_run_shop` → `false`; product update 0 rows; `admin_daily_summary` errors; orders select empty.
- [ ] **Step 2: Run** `npm run test:local -- src/__tests__/staffRunShop.contract.test.js` — expected: skipped/failing (migration absent).
- [ ] **Step 3: Write the migration.** Add the column; `update tenants set staff_run_shop = true where slug = 'explosive420'`; create `can_run_shop()` as `is_admin() or (is_staff() and coalesce((select staff_run_shop from tenants where slug = current_tenant()), false))`. Recreate with `can_run_shop()` in place of `is_admin()`:
  - policies `products_admin_insert/update/delete`, `product_variants_admin_insert/update/delete` (latest in `20261102130000_tenant_policies.sql:73-101`), `orders_admin_select` (`:180-182`), `payment_proofs_admin_select` (`:305-316`), `product_images_admin_upload/delete` (`20261109120000_store_image_folders.sql:67-73`) — same names, same other conditions.
  - RPCs (only the auth line changes): `admin_update_order_status` (latest `20261209100000_stocktake_sessions.sql:1213`), `admin_set_eft_payment` (`20261102140000_tenant_rpcs_orders.sql:520`), `admin_daily_summary` (`20261008160000_admin_daily_summary.sql:17`), `product_movements` and `adjust_stock` (`20261209100000_stocktake_sessions.sql:251,281`, from `is_manager()`). Before copying each, grep all migrations for later definitions.
  - Leave `orders_admin_update/delete` unchanged (pages write orders through RPCs).
- [ ] **Step 4: Run** the test again — expected: all pass. Also run `managersAreAdmins`, `stocktakeSessions`, `eftVerification`, `adminDailySummary`, `storeImageFolders` contract tests — expected: still pass.
- [ ] **Step 5: Commit** `feat(e420): cashiers run the shop — can_run_shop() gate`.

### Task 2: Edge functions accept `can_run_shop`

**Files:**
- Modify: `supabase/functions/_shared/supabaseClients.ts` (add `callerCanRunShop(client): Promise<boolean>` = `rpc('can_run_shop')`, next to `callerIsAdmin`)
- Modify: `supabase/functions/send-status-email/index.ts:64-73`, `supabase/functions/send-payment-email/index.ts:120-122` (replace `callerIsAdmin` with `callerCanRunShop`; tenant checks unchanged)
- Test: extend the existing Deno/vitest tests for these functions if present (grep `send-status-email` under `supabase/functions` and `src/__tests__`); otherwise add a case to `staffRunShop.contract.test.js` that invokes `send-status-email` as `cash` via the local functions server and expects not-403.

- [ ] Step 1: failing test (cashier invoke → currently 403). Step 2: run, see 403. Step 3: change. Step 4: pass. Step 5: commit `feat(e420): status/payment emails accept cashiers`.

### Task 3: `staff_performance` and `daily_report` RPCs

**Files:**
- Create: `supabase/migrations/20261210110000_staff_reports.sql`
- Create: `src/__tests__/staffReports.contract.test.js` (uses SHOP_TENANT; add to `test:contract` and `predeploy`)

**Interfaces:**
- Produces:
  - `staff_performance(p_from date, p_to date) returns table(user_id uuid, full_name text, shifts int, minutes_worked int, sales_count int, sales_cents bigint, open_since timestamptz)` — gate `can_run_shop()`, current store; rows ordered by `sales_cents desc, full_name`.
  - `daily_report(p_day date default null) returns jsonb` (null = today SAST), gate `can_run_shop()`:
    ```
    { day, ledger_from: '2026-12-09',
      sales: { count, total_cents, counter_cents, online_cents,
               by_method: [{method, count, cents}],
               items: [{name, option, qty, cents}] },        -- qty desc
      staff: [<staff_performance rows for the day>],
      stock: [{product_id, variant_id, name, option, opening, received, sold, adjusted, closing, low}] | null }
    ```
    `stock` is `null` when `p_day < ledger_from`.

Rules (from spec §3–§4):
- Range = `[p_from 00:00 SAST, p_to+1 00:00 SAST)`.
- Shift minutes: overlap of `[started_at, coalesce(ended_at, end)]` with the range, where an open shift ends at `least(now(), range end)`; `open_since = started_at` when `ended_at is null` and the range ends before now.
- Sales: `orders` `channel='counter'`, `status <> 'cancelled'`, `created_at` in range, grouped by `served_by`. Name: `staff_members.full_name` → `'Owner'` if in `admin_users` → `'Unknown'`.
- Report sales count all non-cancelled orders of the day (counter + online); `items` from `orders.items` jsonb.
- Stock per item (products without options, and each option): `closing = current stock − sum(qty_delta of movements after day end)`; `opening = closing − sum(qty_delta during day)`; `received` = type `receive`; `sold` = −(`sale` + `refund` + `void`); `adjusted` = `adjustment` + `stock_take`. Only items that are `is_available` or moved that day. `low = closing <= 5`.

- [ ] **Step 1: Failing tests:**
  - `cash` shift 09:00–17:00 today → `minutes_worked = 480`; two counter sales R100 + R50 → `sales_count 2, sales_cents 15000`; a cancelled sale is excluded.
  - Owner counter sale → row `full_name 'Owner'`; sum of `sales_cents` over rows = counter total.
  - Open shift started yesterday 20:00 (insert via service role), query yesterday → `minutes_worked = 240`, `open_since` set; query today → counts to now.
  - `daily_report` for today: `sales.total_cents` = sum of seeded non-cancelled orders; stock row for the seeded product: receive +10, sale −2 → `received 10, sold 2, closing = current`, `opening = closing − 8`.
  - `daily_report('2026-12-01')` → `stock` is `null`.
  - `b224` → both RPCs raise `Not authorized`; `cash` can't see SHOP_TENANT data from TEST_TENANT and vice versa.
- [ ] Step 2: run, fail. Step 3: migration (grants: revoke public/anon, grant authenticated). Step 4: pass. Step 5: commit `feat(e420): staff hours & sales and daily report RPCs`.

### Task 4: Client access for cashiers

**Files:**
- Modify: `src/context/AuthContext.jsx` (add `canRunShop` from `rpc('can_run_shop')`, only when `IN_STORE`, resolved alongside `isStaff`; expose in context value)
- Create: `src/utils/adminAccess.js` — `adminNavFor({ isAdmin, canRunShop }, items) → items` and `canOpenAdminRoute(path, { isAdmin, canRunShop }) → boolean`. Shop routes: `/admin/dashboard`, `/admin/products`, `/admin/orders`, `/admin/labels`, `/admin/report`.
- Create: `src/__tests__/adminAccess.unit.test.js`
- Modify: `src/App.jsx` (`ProtectedRoute` takes `shop` prop; shop routes allow `isAdmin || canRunShop`; add `/admin/report` and `/admin/report/:day` routes — page from Task 6, lazy)
- Modify: `src/components/admin/AdminLayout.jsx` (menu via `adminNavFor`; for non-admins append "Back to counter" → `/counter`; add Labels and Daily report items: Labels only `IN_STORE`)
- Modify: `src/pages/counter/Counter.jsx` (when `canRunShop`: a second row of links Products / Orders / Dashboard / Labels styled like the tabs; Admin button stays `isAdmin`)
- Modify: `src/pages/admin/Products.jsx:31,42` (check `error` on toggle/delete and toast it)
- Modify: `src/pages/admin/Dashboard.jsx` (hide links to admin-only pages — Reports, Stock, etc. — when `!isAdmin`)

- [ ] **Step 1: Unit tests:** `adminNavFor({isAdmin:false, canRunShop:true}, navItems)` → exactly Dashboard, Products, Orders, Labels, Daily report; `{isAdmin:true}` → unchanged list; `{isAdmin:false, canRunShop:false}` → `[]`. `canOpenAdminRoute('/admin/staff', {canRunShop:true})` → false; `('/admin/orders', {canRunShop:true})` → true; `('/admin/orders', {})` → false; `('/admin/report/2026-12-09', {canRunShop:true})` → true.
- [ ] Step 2: run `npx vitest run src/__tests__/adminAccess.unit.test.js` — fail. Step 3: implement. Step 4: pass; `npm run lint`.
- [ ] Step 5: commit `feat(e420): cashiers open Products, Orders, Dashboard, Labels`.

### Task 5: Hours & sales view

**Files:**
- Create: `src/hooks/useStaffPerformance.js` — `useStaffPerformance(from: string, to: string)`; key `['staff-performance', from, to]`.
- Create: `src/components/admin/StaffPerformance.jsx` — props `{ from, to }`; table: Name · Shifts · Hours (`Xh YYm`) · Sales · Sold (formatZAR); footer totals; "Not clocked out since HH:MM" badge (yellow semantic pill) when `open_since`. Loading skeleton, empty "No shifts or sales in this period", error with Retry. Table scrolls inside `overflow-x-auto`.
- Create: `src/utils/staffPerformance.js` — `formatMinutes(min) → 'Xh YYm'`, `performanceTotals(rows) → {minutes, sales_count, sales_cents}`; test `src/__tests__/staffPerformance.unit.test.js` (`formatMinutes(485) === '8h 05m'`, totals sum).
- Modify: `src/pages/admin/Shifts.jsx` (new "Hours & sales" section with From/To `input-base` date fields, default today, `to >= from` enforced)
- Modify: `src/pages/admin/Dashboard.jsx` (`<StaffPerformance from={today} to={today} />` when `IN_STORE`)

- [ ] Steps: unit test → fail → implement → pass → lint → commit `feat(e420): hours and sales per person`.

### Task 6: Daily report page + WhatsApp text

**Files:**
- Create: `src/hooks/useDailyReport.js` — `useDailyReport(day: string)`; key `['daily-report', day]`.
- Create: `src/pages/admin/DailyReport.jsx` — bare page like `Invoice.jsx`. Toolbar (brand tokens, `print:hidden`): Back, date field, **Save PDF** (`window.print()`), **Send on WhatsApp** (`WhatsAppButton` → `shareLink(dailyReportMessage(data))`). Sheet (white, `neutral-*`): store name + day; Sales totals and payment split; Staff table; Items sold; Stock table (Item · Opening · In · Sold · Adj · Closing, low rows marked); note "Stock history starts 9 Dec 2026" when `stock === null`. Loading/empty/error states.
- Modify: `src/utils/staffWhatsApp.js` — `dailyReportMessage(r) → string`.
- Test: `src/__tests__/dailyReportMessage.unit.test.js` — exact string for a fixture: header `📊 *<shortName> daily report — <day>*`, `🧾 <count> sales · <total>` , `💵 By payment:` lines, `👥 *Staff*` lines `• Name: 8h 05m · 3 sales · R450.00`, `🔝 *Top items*` (max 10), `⚠️ *Low stock*` (only when `stock` present), last line `<siteUrl>/admin/report/<day>`.
- Modify: `src/pages/admin/Dashboard.jsx` (a "Daily report" link next to "Share today's summary")
- Modify: `src/index.css` print block only if the sheet needs it.

- [ ] Steps: message unit test → fail → implement → pass → lint → commit `feat(e420): daily stock and sales report`.

### Task 7: Verify, review, ship prep

- [ ] `npm run lint`; `npm run build`; `npm run build:e420`; `npm run test:local` (full) — all green; report counts.
- [ ] Chrome walkthrough on the local stack at 390px and 360px as an E420 cashier: counter links → Products edit + photo upload, Orders status change, Dashboard, Labels print, Shifts not reachable (redirect), Daily report Save PDF + WhatsApp link; as a 224 staff/admin: nothing new appears.
- [ ] `ui-reviewer` subagent; fix CRITICAL; justify skipped WARNINGs.
- [ ] Update `docs/stock-pos-progress.md` (new section) and `OPEN_ITEMS.md`.
- [ ] PR to `master`. **Deploy (DB push + E420 hosting) only after the owner's OK and the account checks in `CLAUDE.md`.**
