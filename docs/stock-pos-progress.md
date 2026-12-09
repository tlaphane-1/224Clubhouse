# Explosive420 — Barcode stock-taking & POS: progress log

Spec: pasted by the owner on 2026-12-09 ("Explosive420 — Barcode Stock-Taking & POS Feature Spec").
Status: **Phase 1 in progress** — owner approved the fit on 2026-12-09.

## What already exists (built and live 2026-11-25, PRs #44–#50)

| Spec item | Already in the app | Gap |
|---|---|---|
| Stack | React 19 + Vite, Supabase (RLS, RPC, Storage), Firebase Hosting, TanStack Query, Tailwind | — |
| Products CRUD | `products` (+ `product_variants` with own price/stock), Admin → Products, `ProductForm.jsx` | no `barcode`, `sku`, `cost_price`, `min_stock`, `unit` |
| Stock on hand | `products.stock_quantity` / `product_variants.stock_quantity` (**integer**; a trigger keeps the product total = sum of its options) | — |
| Stock movement ledger | partial: `stock_adjustments` logs counter counts/deliveries; sales/cancels change stock with no ledger row; **Admin → Products edits `stock_quantity` directly** | full `stock_movements` ledger; product form must go through an RPC |
| Roles | `admin_users` (= owner) via `is_admin()`; `staff_members` via `is_staff()` (admins count as staff); per store (`tenant`) | no **manager** level |
| Scanning | camera QR scanning (`@zxing/browser`, `QrScanner.jsx`); labels encode the product URL | no hardware (HID) scanner hook, no EAN/UPC/Code 128 barcodes |
| Stock take | Counter → Stock: per-item count or delivery, logged; refuses a count if a sale changed stock meanwhile | no **sessions** (multi-person counting, review, variance, manager finalise, CSV) |
| POS / checkout | Counter → Sale: `record_counter_sale` (staff on shift, server prices, row locks), stored in `orders` with `channel='counter'`, paid + collected; cash/card/EFT labels; reports split online vs in store; invoice page | no cart/line discount, no card slip reference, no void-with-reason, no change-due, no thermal receipt |
| Low stock | Today panel + daily summary list items ≤ 5 | no per-product `min_stock` |
| Customers | accounts + membership card QR; last 10 orders at the counter | — |
| Labels | Admin → Products → Print QR labels (A4 3×8) | no Code 128 barcode labels |
| Locations | one store per tenant; E420 has one shop | — |

## Proposed fit (for approval)

1. **Reuse, don't duplicate.** Keep `products.stock_quantity` as "stock on hand" and keep counter sales in `orders`
   (reports, invoices, history and the customer memory already read from there). The spec's `sales`/`sale_items`
   become `orders` rows with `channel='counter'` plus new columns (`discount`, `card_reference`, `void_reason`).
2. **Add the ledger:** `stock_movements` written by *every* stock change (online order, counter sale, cancel,
   count, adjustment, stock-take finalise, product form). Admin → Products stock edits go through an RPC.
3. **Barcodes:** `barcode` (unique per store) on `products` and `product_variants`; hardware scanner hook +
   camera EAN/UPC/Code 128/QR. Existing QR labels keep working.
4. **Roles:** add `role` (`staff` | `manager`) to `staff_members`; owner = admin. Finalise / adjust / void =
   manager or owner.
5. **Stock-take sessions** exactly as spec §6–§7 (snapshot, concurrent scan RPC, review, finalise with sales-
   during-count correction, CSV), replacing the current one-item-at-a-time Stock tab.
6. Quantities stay **whole numbers** (E420 sells by option: 1 g, 3.5 g …) unless the owner needs grams/kg.

## Open questions (spec §10) — current answers

1. Barcodes stored? **No** — the first stock take (or product edit) captures them.
2. Locations? **One shop** (per store) — no `location_id` yet.
3. Scanner model? **Unknown** — ask the owner.
4. Staff see expected qty? **Hidden for staff** (spec default).
5. Sales during stock take? **Allowed** (spec default; variance corrected at finalise).

## Owner decisions (2026-12-09)
- **Extend what's there** (approach above) — no second sales system.
- **No hardware scanner**: staff phones' cameras are the scanners. The HID hook is still built (small) for later.
- **Whole units** per size (no decimal stock).

## Next
- [x] Owner approves the fit above.
- [x] Phase 1 plan: `docs/superpowers/plans/2026-12-09-stocktake-sessions.md`.
- [x] Task 1 DB (`20261209100000_stocktake_sessions.sql`): barcodes, ledger trigger + tags, manager role, stock-take RPCs. Contract test 11/11 incl. concurrent scans, idempotent finalise, roles, sales-during-count.
- [ ] Task 2 scanner input (HID hook + camera barcode formats).
- [ ] Task 3 stock-take screens.
- [ ] Task 4 admin: barcode fields, staff role, movement history + adjust.
- [ ] Task 5 verify, review, PR, go-live (needs owner OK).
