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
