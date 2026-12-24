/** Helpers for the "Hours & sales" table (staff_performance RPC). */

/** 485 → '8h 05m'. Missing or negative counts as zero. */
export function formatMinutes(minutes) {
  const m = Math.max(0, Math.floor(Number(minutes) || 0))
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** Totals across people. sales_cents is bigint in SQL, so it may be a string. */
export function performanceTotals(rows) {
  return (rows ?? []).reduce((t, r) => ({
    minutes: t.minutes + (Number(r.minutes_worked) || 0),
    sales_count: t.sales_count + (Number(r.sales_count) || 0),
    sales_cents: t.sales_cents + (Number(r.sales_cents) || 0),
  }), { minutes: 0, sales_count: 0, sales_cents: 0 })
}

export const PERIODS = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This week' },
  { key: 'month', label: 'This month' },
  { key: 'year', label: 'Last 12 months' },
]

/** First day (YYYY-MM-DD) of a period ending on `today`. Weeks start on Monday. */
export function periodFrom(period, today) {
  const d = new Date(`${today}T00:00:00Z`)
  if (period === 'week') d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7))
  else if (period === 'month') d.setUTCDate(1)
  else if (period === 'year') d.setUTCDate(d.getUTCDate() - 365) // staff_performance allows 366 days
  return d.toISOString().slice(0, 10)
}
