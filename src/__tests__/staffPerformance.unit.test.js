/**
 * Formatting and totals for the "Hours & sales" table (staff_performance RPC).
 *
 *   npx vitest run src/__tests__/staffPerformance.unit.test.js
 */
import { describe, it, expect } from 'vitest'
import { formatMinutes, performanceTotals, periodFrom } from '../utils/staffPerformance'

describe('periodFrom', () => {
  it('starts weeks on Monday, months on the 1st, and stays inside the 366-day limit', () => {
    expect(periodFrom('today', '2026-12-24')).toBe('2026-12-24')
    expect(periodFrom('week', '2026-12-24')).toBe('2026-12-21')
    expect(periodFrom('week', '2026-12-27')).toBe('2026-12-21')
    expect(periodFrom('week', '2026-12-21')).toBe('2026-12-21')
    expect(periodFrom('month', '2026-12-24')).toBe('2026-12-01')
    expect(periodFrom('year', '2026-12-24')).toBe('2025-12-24')
  })
})

describe('formatMinutes', () => {
  it('shows hours and two-digit minutes', () => {
    expect(formatMinutes(485)).toBe('8h 05m')
    expect(formatMinutes(0)).toBe('0h 00m')
    expect(formatMinutes(1500)).toBe('25h 00m')
  })

  it('treats missing or negative values as zero', () => {
    expect(formatMinutes(null)).toBe('0h 00m')
    expect(formatMinutes(-5)).toBe('0h 00m')
  })
})

describe('performanceTotals', () => {
  it('adds minutes, sales and cents across people (cents may arrive as strings)', () => {
    expect(performanceTotals([
      { minutes_worked: 480, sales_count: 2, sales_cents: 15000 },
      { minutes_worked: 0, sales_count: 1, sales_cents: '3000' },
    ])).toEqual({ minutes: 480, sales_count: 3, sales_cents: 18000 })
  })

  it('is all zeros for no rows', () => {
    expect(performanceTotals([])).toEqual({ minutes: 0, sales_count: 0, sales_cents: 0 })
  })
})
