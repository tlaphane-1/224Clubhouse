/**
 * Pure helpers for the in-store stock pages and reports (Admin → Stock, the
 * Daily report, the Dashboard and Reports low-stock lists). A shisha brand is
 * one product with 100+ flavours, so everything here keeps a brand to one line
 * and counts its sold-out flavours instead of listing them.
 */
import { LOW_STOCK_THRESHOLD, lowStockItems } from './salesReport'

const DAY_MS = 24 * 60 * 60 * 1000
/** Popularity and "not selling" look at this many days of sales. */
export const SALES_WINDOW_DAYS = 14
/** Up to this many sold-out options are named; more become one line. */
const NAME_SOLD_OUT_UP_TO = 3
/** One person's bulk edit: rows no further apart than this are one entry. */
const BULK_GAP_MS = 5 * 60 * 1000
const BULK_MIN_ROWS = 4

export const MOVE_TYPES = {
  sale: 'Sale', refund: 'Refund', receive: 'Delivery', adjustment: 'Adjustment', stock_take: 'Stock take', void: 'Cancelled order',
}

/** "1 flavour", "36 flavours" for shisha; "options" for everything else. */
export function optionCount(n, productName = '') {
  const word = /shisha/i.test(productName) ? 'flavour' : 'option'
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

const qtyOf = (row) => Number(row?.stock_quantity) || 0
export const isLow = (qty) => qty <= LOW_STOCK_THRESHOLD

// ---- Daily report -----------------------------------------------------------

/**
 * daily_report's stock rows as one entry per product, in the same order. A
 * product with options totals them and lists only those in stock or changed
 * that day; `soldOut` counts the rest.
 */
export function groupDailyStock(rows = []) {
  const groups = new Map()
  for (const r of rows) {
    const g = groups.get(r.product_id) ?? { key: r.product_id, name: r.name, hasOptions: false, rows: [] }
    g.hasOptions ||= Boolean(r.option)
    g.rows.push(r)
    groups.set(r.product_id, g)
  }
  return [...groups.values()].map(({ key, name, hasOptions, rows: own }) => {
    const sum = (k) => own.reduce((t, r) => t + (Number(r[k]) || 0), 0)
    const quiet = (r) => Number(r.closing) <= 0 && Number(r.opening) <= 0
      && !Number(r.received) && !Number(r.sold) && !Number(r.adjusted)
    const totals = {
      opening: sum('opening'), received: sum('received'), sold: sum('sold'), adjusted: sum('adjusted'), closing: sum('closing'),
    }
    return {
      key, name, hasOptions, ...totals,
      low: !hasOptions && own.some(r => r.low),
      options: hasOptions ? own.filter(r => !quiet(r)) : [],
      soldOut: hasOptions ? own.filter(quiet).length : 0,
    }
  })
}

/**
 * Low-stock entries ({ name, option, left }) with a product's many sold-out
 * options folded into one: { name, soldOutCount }. Order is kept.
 */
export function foldSoldOut(entries = []) {
  const counts = new Map()
  for (const e of entries) {
    if (e.option && e.left <= 0) counts.set(e.name, (counts.get(e.name) ?? 0) + 1)
  }
  const done = new Set()
  const out = []
  for (const e of entries) {
    const n = counts.get(e.name) ?? 0
    if (!e.option || e.left > 0 || n <= NAME_SOLD_OUT_UP_TO) out.push(e)
    else if (!done.has(e.name)) {
      done.add(e.name)
      out.push({ key: `${e.name}::sold-out`, name: e.name, option: null, left: 0, soldOutCount: n })
    }
  }
  return out
}

/** "Amaren Shisha: 119 flavours", "Gelato — 1g" or "Runtz". */
export function lowEntryName(e) {
  if (e.soldOutCount) return `${e.name}: ${optionCount(e.soldOutCount, e.name)}`
  return e.option ? `${e.name} — ${e.option}` : e.name
}

/**
 * lowStockItems for an in-store shop: options that are switched off are left
 * out, what can still run out comes first, and sold-out options are folded.
 * Same row shape as lowStockItems ({ key, productId, name, stock }).
 */
export function lowStockSummary(products = []) {
  const onSale = products
    .map(p => ({ ...p, options: p.product_variants ?? [] }))
    .filter(p => p.options.length === 0 || p.options.some(v => v.is_available))
  const entries = onSale.flatMap(p => (p.options.length
    ? lowStockItems([{ ...p, product_variants: p.options.filter(v => v.is_available) }])
      .map(i => ({ key: i.key, productId: p.id, name: p.name, option: i.name.slice(p.name.length + 3), left: i.stock }))
    : lowStockItems([p]).map(i => ({ key: i.key, productId: p.id, name: p.name, option: null, left: i.stock }))))
  return foldSoldOut(entries)
    .map(e => ({ key: e.key, productId: e.productId, name: lowEntryName(e), stock: e.left, folded: Boolean(e.soldOutCount) }))
    .sort((a, b) => (a.folded - b.folded) || a.stock - b.stock || a.name.localeCompare(b.name))
}

// ---- Stock page -------------------------------------------------------------

/** Products as stock lines, by name. Hidden products with nothing left are dropped. */
export function stockLines(products = []) {
  return products
    .map(p => {
      const options = [...(p.product_variants ?? [])]
        .map(v => ({ id: v.id, label: v.label, qty: qtyOf(v), on: v.is_available !== false }))
        .sort((a, b) => b.qty - a.qty || a.label.localeCompare(b.label))
      return {
        id: p.id, name: p.name, createdAt: p.created_at, onSale: p.is_available !== false,
        hasOptions: options.length > 0, options,
        // Counted from the options, not products.stock_quantity: that leaves
        // out options that are switched off but still on the shelf.
        qty: options.length ? options.reduce((t, o) => t + o.qty, 0) : qtyOf(p),
      }
    })
    .filter(l => l.onSale || l.qty > 0)
    .sort((a, b) => a.name.localeCompare(b.name))
}

const soldKey = (productId, label) => `${productId}::${label ?? ''}`

/** Units sold per product and option over the last SALES_WINDOW_DAYS. */
export function unitsSold(orders = [], nowMs = Date.now()) {
  const since = nowMs - SALES_WINDOW_DAYS * DAY_MS
  const units = new Map()
  for (const o of orders) {
    if (o.status === 'cancelled' || Date.parse(o.created_at) < since || !Array.isArray(o.items)) continue
    for (const i of o.items) {
      const qty = Number(i.quantity) || 0
      units.set(soldKey(i.id), (units.get(soldKey(i.id)) ?? 0) + qty)
      if (i.variant_label) units.set(soldKey(i.id, i.variant_label), (units.get(soldKey(i.id, i.variant_label)) ?? 0) + qty)
    }
  }
  return { any: units.size > 0, of: (productId, label) => units.get(soldKey(productId, label)) ?? 0 }
}

/** What to reorder, best sellers first. A brand is one entry naming its low options. */
export function reorderList(lines, sold) {
  return lines
    .filter(l => l.onSale)
    .map(l => {
      const low = l.options.filter(o => o.on && o.qty > 0 && isLow(o.qty))
      const out = l.options.filter(o => o.on && o.qty <= 0)
      // A sold-out option is worth naming only if people were buying it.
      const wanted = out.filter(o => sold.of(l.id, o.label) > 0)
      return { line: l, sold: sold.of(l.id), options: [...wanted, ...low] }
    })
    .filter(r => (r.line.hasOptions ? r.options.length > 0 || r.line.qty <= 0 : isLow(r.line.qty)))
    .sort((a, b) => b.sold - a.sold || a.line.qty - b.line.qty || a.line.name.localeCompare(b.line.name))
}

/** In stock for the whole window without one sale. */
export function notSelling(lines, sold, nowMs = Date.now()) {
  if (!sold.any) return []
  return lines
    .filter(l => l.onSale && l.qty > 0 && sold.of(l.id) === 0 && Date.parse(l.createdAt) < nowMs - SALES_WINDOW_DAYS * DAY_MS)
    .sort((a, b) => b.qty - a.qty)
}

/** Options with stock that customers cannot see because they are switched off. */
export function hiddenWithStock(lines) {
  return lines
    .filter(l => l.onSale)
    .map(l => ({ line: l, options: l.options.filter(o => !o.on && o.qty > 0) }))
    .filter(r => r.options.length > 0)
}

/** A physical count that changed the number: a stock take, a counter count or a correction. */
const isCount = (m) => m.type === 'stock_take'
  || (m.type === 'adjustment' && ['Counter: count', 'correction'].includes(m.reason))

/** Counts from the window that did not match, biggest difference first. */
export function countMismatches(moves = [], nowMs = Date.now()) {
  return moves
    .filter(m => isCount(m) && m.qty_delta !== 0 && Date.parse(m.created_at) >= nowMs - SALES_WINDOW_DAYS * DAY_MS)
    .sort((a, b) => Math.abs(b.qty_delta) - Math.abs(a.qty_delta))
}

/** The supplier order as WhatsApp text. */
export function reorderMessage(list, shopName) {
  return [
    'Hi, please can we order:',
    ...list.map(r => `• ${r.line.name}${r.options.length ? `: ${r.options.map(o => o.label).join(', ')}` : ''}`),
    '',
    `Thank you, ${shopName}`,
  ].join('\n')
}

// ---- History ----------------------------------------------------------------

/**
 * Ledger rows (newest first) with one person's bulk edit of a product's
 * options folded into { bulk: true, rows }. Sales are never folded.
 */
export function groupMoves(moves = []) {
  const out = []
  let run = []
  const flush = () => {
    if (run.length >= BULK_MIN_ROWS) {
      const setTo = run.every(m => m.qty_after === run[0].qty_after) ? run[0].qty_after : null
      out.push({ ...run[0], bulk: true, rows: run, setTo, qty_delta: run.reduce((t, m) => t + m.qty_delta, 0) })
    } else out.push(...run)
    run = []
  }
  for (const m of moves) {
    const prev = run[run.length - 1]
    const same = prev && m.variant_label && m.type !== 'sale'
      && ['product_name', 'type', 'who', 'reason'].every(k => m[k] === prev[k])
      && Date.parse(prev.created_at) - Date.parse(m.created_at) <= BULK_GAP_MS
    if (!same) flush()
    run.push(m)
  }
  flush()
  return out
}
