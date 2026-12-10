# E420: cashiers run the shop, staff hours & sales, daily report — design

Date: 2026-12-10. Store: **Explosive 420 only. 224 Clubhouse must not change** (owner, 2026-12-10).

## Intent

The owner wants E420's counter staff to run the shop from the counter screen: manage products, handle orders and
see the dashboard. They also want to know who worked how many hours and how much each person sold, and to get a
daily stock and sales report that someone can save as a PDF or send on WhatsApp.

## Owner decisions (2026-12-10)

1. Plain cashiers (not only managers) get **full access** to three pages: **Products, Orders, Dashboard**. They can
   view and edit there, the same as the owner.
2. Approach **B**: those three pages only. Cashiers do **not** get the rest of admin (Staff, Shifts, Stock ledger
   page, Discounts, Reports, Memberships, Alerts …).
3. Daily report: **Save as PDF** (the browser's print-to-PDF) + **Send on WhatsApp** as a *text* summary (no PDF
   attachment, no new library).
4. E420 only. 224 stays exactly as it is.
5. **No shift needed**: an active cashier can use the three pages any time they are signed in, including off shift /
   from home (owner chose this over "only when clocked in", aware it exposes customer details and prices off shift).

## Goals / non-goals / anti-goals

- Goal: an active E420 cashier (on shift or not) can add/edit/hide products (incl. photos, options, barcodes, stock adjust), see and
  update orders (status, EFT payment), and see the dashboard, without a manager.
- Goal: per-person hours worked + number of sales + rand sold, for a day or a date range.
- Goal: one-page daily report (sales + stock) with Save PDF and WhatsApp buttons.
- Non-goal: POS discounts / void / receipts (spec phase 2) — parked.
- Non-goal: drivers (E420 is collect-only; the driver picker is not shown there today).
- **Anti-goal:** any change to what 224's staff, admins or customers can see or do. Anti-goal: cashiers reaching
  Staff/Shifts/other admin pages, or other stores' data.

## Approaches considered

- **A. Make every cashier a manager** (Admin → Staff, no code). Rejected: managers = admins, so cashiers would get all
  of admin.
- **B. Store-level "staff run the shop" flag that opens exactly these three pages to staff (chosen).**
- **C. Turn on all of admin for E420 staff in code.** Rejected: same as A, and removes the per-person choice.

## Design

### 1. Server permission: `can_run_shop()`

- New column `tenants.staff_run_shop boolean not null default false`; migration sets it `true` for `explosive420`
  only. (Same pattern as `tenants.fulfilment`; only the service role can write `tenants`.)
- New SECURITY DEFINER helper `public.can_run_shop()` =
  `is_admin() or (is_staff() and (select staff_run_shop from tenants where slug = current_tenant()))`.
  `is_staff()` already means an **active** staff member of the current store.
- Swap `is_admin()` → `can_run_shop()` in exactly the gates the three pages hit (inventory of 2026-12-10):
  - RLS: `products` insert/update/delete; `product_variants` insert/update/delete; `orders` admin select;
    storage `product-images` upload/delete (keep the `image_path_in_my_store(name)` check);
    storage `payment-proofs` admin select (keep the order-belongs-to-store check).
  - RPCs: `admin_update_order_status`, `admin_set_eft_payment`, `admin_daily_summary`, `product_movements`,
    `adjust_stock` (these two currently `is_manager()`).
  - Edge functions `send-status-email`, `send-payment-email`: accept `rpc('can_run_shop')` where they now accept
    `rpc('is_admin')`.
- Everything else keeps `is_admin()`. Because the flag is false for 224, every swapped gate gives 224 the same answer
  as today (`can_run_shop() = is_admin()` there).
- Each redefined RPC is copied from its **latest** definition (later migrations win) and changes only the auth line.
- Not opened: `drivers`, `admin_assign_driver` (no drivers at E420).

### 2. Client

- `AuthContext`: add `canRunShop` from `rpc('can_run_shop')`, only when `IN_STORE` (same as `isStaff`).
- `App.jsx`: `/admin/dashboard`, `/admin/products`, `/admin/orders`, `/admin/labels` (and the new report route) accept
  `isAdmin || canRunShop`; every other admin route stays admin-only.
- `AdminLayout`: when the user is not an admin, the menu shows only Dashboard, Products, Orders, Labels, Daily report, and
  a **Back to counter** link. Admins see the menu as today.
- Counter screen (`Counter.jsx`): when `canRunShop`, show **Products / Orders / Dashboard** links next to the
  Sale/Stock/Today/Shift tabs (they open the admin pages; the existing Admin button stays for admins).
- Pages that hide admin-only bits must not show controls that would fail for cashiers (e.g. links to Reports or
  Stock from the dashboard are hidden for non-admins).
- **Owner (2026-12-10): cashiers also get Print labels** (`/admin/labels`) — "they need the barcodes". The page
  only reads the public product list, so it needs no server change: add it to the `canRunShop` routes and the
  cashier menu.
- Products.jsx toggle/delete currently ignore the update error; fix so a refusal shows an error instead of nothing.

Counter header sketch (phone, 390px):

```
[logo] COUNTER                 [Admin] [Table mode] [Sign out]
[Sale] [Stock] [Today] [Shift]
[Products] [Orders] [Dashboard]      <- canRunShop only
```

### 3. Staff hours & sales

- New RPC `staff_performance(p_from date, p_to date)` (SAST days, inclusive), gate `can_run_shop()`, current store
  only. One row per person who had a shift or a counter sale in the range:
  `user_id, full_name, shifts, minutes_worked, sales_count, sales_cents, open_since`.
  - **Builder's call (mine):** the owner (in `admin_users`, not `staff_members`) gets a row named **"Owner"**, the
    same labelling `recent_stock_movements` uses, so per-person sales always add up to the day's counter total.
    A `served_by` that matches neither shows as "Unknown".
  - Minutes: each shift clipped to the range. **Builder's call (mine, revised after review 2026-12-10):** a
    shift still open counts up to now but never more than **16 hours from clock-in** (a late shift past midnight
    still counts in full). Past 16 hours it is a forgotten clock-out: capped, and flagged "not clocked out since
    <time>" (`open_since`) on every range it touches, including today.
  - Sales: `orders` with `channel = 'counter'`, `served_by = user`, not cancelled, created in the range.
    Totals in **cents** (`bigint`).
- Shown in: **Admin → Shifts** (new "Hours & sales" section with a from/to date picker; default today) and on the
  **Dashboard** (today) and in the **daily report**.
- Cashiers see everyone's figures (owner chose full Dashboard access).

### 4. Daily report

- Route `/admin/report/:day` (default today), bare printable page like `Invoice.jsx` (white sheet, `neutral-*`
  greys, print CSS). Toolbar (brand tokens, not printed): date picker, **Save PDF** (`window.print()`), **Send on
  WhatsApp** (`shareLink(dailyReportMessage(report))`).
- Data from new RPC `daily_report(p_day date)`, gate `can_run_shop()`, current store:
  - **Sales:** number of sales, total; split counter vs online; split by payment method; items sold (name + option,
    qty, rand) sorted by qty.
  - **Staff:** the `staff_performance` rows for that day.
  - **Stock:** for each product/option: opening, received (deliveries), sold, adjusted/stock-take, closing — from
    `stock_movements` (ledger live since 2026-12-09). Closing for a past day = current stock − movements after that
    day. Low/sold-out items flagged (≤ 5, same rule as the daily summary).
  - Days before the ledger started show sales only and a note that stock history starts 2026-12-09.
- WhatsApp text: header, sales totals, payment split, per-staff lines, top 10 items, low-stock list, link to the
  report page. Pure function in `src/utils/staffWhatsApp.js`, exact-string tested.
- Linked from the Dashboard (next to "Share today's summary") and from the counter Dashboard.

### 5. States

Every new view has loading (skeleton), empty ("No sales on this day"), and error (retry) states, using existing
classes. Phone-first: 44px taps, no sideways scroll at 360px; the report table scrolls inside its own box.

## Tests

- Contract test (local stack): an E420 plain cashier can do each swapped op; a 224 plain staff/customer cannot
  (negative controls); an E420 cashier still **cannot** use a non-swapped admin RPC (e.g. staff management) or read
  another store's orders; an inactive cashier gets nothing. `staff_performance` and `daily_report` math (clipped shift,
  open shift, cancelled sale excluded, closing stock from ledger).
- Unit: `dailyReportMessage` exact string; AdminLayout menu for non-admins; route guard.
- Add the new contract tests to `predeploy`. Lint, both store builds, `test:local`.

## Left to the builder

Component split, query keys, exact SQL. Whether `daily_report` calls `staff_performance` internally.
