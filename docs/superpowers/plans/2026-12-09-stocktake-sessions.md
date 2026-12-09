# Stock-taking with barcodes (spec Phase 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use `- [ ]`.

**Goal:** Barcodes on products/options, phone-camera (+ HID) scanning, a full stock movement ledger, a Manager role, and stock-take sessions (multi-person count → review with sales-during-count correction → manager finalise → CSV), plus manager stock adjustments and per-product movement history.

**Architecture:** Extend the existing schema (owner decision 2026-12-09): stock stays in `products.stock_quantity` / `product_variants.stock_quantity` (whole units). A trigger writes a `stock_movements` row for every stock change on a product without options or on an option (product totals of optioned products are derived, not logged); each RPC tags its change with a transaction-local setting (`app.stock_move` = type, `app.stock_ref` = id, `app.stock_reason`), so existing code paths (online orders, counter sales, cancel restock, product form) are covered without rewriting them; untagged changes log as `adjustment` / "Admin edit". Roles: `staff_members.role` (`staff`|`manager`); owner = admin; `is_manager()` = manager or admin.

**Spec:** `docs/stock-pos-progress.md` (+ the pasted spec summarised there).

## Global Constraints
- Branch `feat/e420-stocktake-sessions`; store-scoped (`tenant`) everything; `IN_STORE` gates UI.
- Barcode: text, unique per store across products **and** options; trimmed; 4–64 chars.
- Never write stock from the client except via RPCs; every change has a `stock_movements` row.
- Staff: start/scan/set counts and link unknown barcodes. Manager+: finalise, cancel, adjust, see expected qty.
- Finalise: one transaction, idempotent (refuses unless status `counting`/`review`); expected_final = snapshot + Σ ledger deltas since `started_at` for that item; one `stock_take` movement per non-zero variance; optional "uncounted as zero".
- Camera formats: EAN-13/8, UPC-A/E, Code 128, Code 39, QR; native `BarcodeDetector` first, `@zxing/browser` fallback; beep + vibrate; ignore repeats < 1.5 s.
- HID hook: chars < 50 ms apart, emit on Enter with ≥ 4 chars, ignore normal inputs unless `data-scanner-input`, de-dupe same code < 300 ms.

## Review Focus
1. Two phones scanning the same item at once → no lost increments.
2. Finalise twice / finalise by staff → refused.
3. Sales during counting → not shown as variance.
4. A barcode already used by another product/option, or another store → refused.
5. Unknown barcode → logged, staff can link it; counting continues.

## Tasks
1. **DB** `20261209100000_stocktake_sessions.sql` + `stocktakeSessions.contract.test.js`: barcode columns + unique index; `staff_members.role`, `is_manager()`, `admin_set_staff_role`; `stock_movements` + trigger + tags in place_cod_order / record_counter_sale / admin_update_order_status / counter_set_stock (re-defined with one added `set_config` call each); `stock_takes`, `stock_take_counts`, `unknown_barcodes`; RPCs `stock_take_start`, `stock_take_scan`, `stock_take_set_count`, `stock_take_review`, `stock_take_finalise`, `stock_take_cancel`, `link_barcode`, `adjust_stock`, `product_movements`; Realtime on `stock_take_counts`.
2. **Scanner input**: `useBarcodeScanner` hook (+ unit tests with fake timers), `CameraScanner` (BarcodeDetector → zxing), `scanFeedback` (beep/vibrate), `ManualEntry`.
3. **Stock take screens** (counter → Stock tab becomes sessions): list/start, scan screen (last scan, +1/−1, set qty, undo, last 10, camera, manual entry, unknown-barcode link), review (variance qty + R value, filters, uncounted-as-zero), finalise (manager) + CSV.
4. **Admin**: barcode field (+ scan to fill) in ProductForm (product + each option), stock edits via `adjust_stock`; Admin → Staff role toggle; product movement history + adjust dialog (manager+).
5. Verify (lint, both builds, full local suite), Chrome walkthrough, fresh reviewer, docs, PR.
