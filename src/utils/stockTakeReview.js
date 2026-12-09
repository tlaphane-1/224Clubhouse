// Stock-take review: sorting, filtering, totals and the CSV export. Rows come
// from stock_take_review (expected/variance are null for staff).

export function itemKey(row) {
  return row.variant_id ? `${row.product_id}:${row.variant_id}` : row.product_id
}

// With "uncounted as zero", an uncounted item is treated as counted 0.
function withZero(row, uncountedAsZero) {
  if (row.counted || !uncountedAsZero || row.expected_qty == null) return row
  return { ...row, variance: -row.expected_qty, variance_value: -row.expected_qty * row.price }
}

/** Rows to show: optional filter ('variances' | 'uncounted'), biggest absolute variance first, uncounted last. */
export function reviewRows(rows, { filter = 'all', uncountedAsZero = false } = {}) {
  return rows
    .map(r => withZero(r, uncountedAsZero))
    .filter(r => {
      if (filter === 'uncounted') return !r.counted
      if (filter === 'variances') return r.variance != null && r.variance !== 0
      return true
    })
    // Biggest absolute variance first; items with no variance yet (uncounted) last.
    .sort((a, b) => (a.variance == null) - (b.variance == null)
      || Math.abs(b.variance ?? 0) - Math.abs(a.variance ?? 0)
      || a.name.localeCompare(b.name))
}

/** How many items the finalise will change, their Rand value (cents), and how many are uncounted. */
export function reviewTotals(rows, uncountedAsZero) {
  let items = 0
  let value = 0
  let uncounted = 0
  for (const raw of rows) {
    if (!raw.counted) uncounted++
    const r = withZero(raw, uncountedAsZero)
    if (r.variance) {
      items++
      value += r.variance_value ?? 0
    }
  }
  return { items, value, uncounted }
}

const cell = (v) => {
  const s = v == null ? '' : String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function reviewCsv(rows, uncountedAsZero) {
  const lines = [['Product', 'Option', 'Expected', 'Counted', 'Variance', 'Variance (R)'].join(',')]
  for (const raw of rows) {
    const r = withZero(raw, uncountedAsZero)
    lines.push([
      r.name, r.label, r.expected_qty, r.counted ? r.counted_qty : (uncountedAsZero ? 0 : null),
      r.variance, r.variance_value == null ? null : (r.variance_value / 100).toFixed(2),
    ].map(cell).join(','))
  }
  return lines.join('\n')
}
