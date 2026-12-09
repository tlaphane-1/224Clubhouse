import { describe, it, expect } from 'vitest'
import { reviewRows, reviewTotals, reviewCsv, itemKey } from './stockTakeReview'

const rows = [
  { product_id: 'a', variant_id: null, name: 'Gelato', label: null, price: 15000, expected_qty: 10, counted: true, counted_qty: 8, variance: -2, variance_value: -30000 },
  { product_id: 'b', variant_id: 'v', name: 'OG', label: '3.5g', price: 40000, expected_qty: 5, counted: true, counted_qty: 5, variance: 0, variance_value: 0 },
  { product_id: 'c', variant_id: null, name: 'Cali, "Lemon"', label: null, price: 10000, expected_qty: 3, counted: false, counted_qty: 0, variance: null, variance_value: null },
]

describe('itemKey', () => {
  it('is the option id, or the product id for a product without options', () => {
    expect(itemKey(rows[0])).toBe('a')
    expect(itemKey(rows[1])).toBe('b:v')
  })
})

describe('reviewRows', () => {
  it('biggest absolute variance first', () => {
    expect(reviewRows(rows, {}).map(r => r.product_id)).toEqual(['a', 'b', 'c'])
  })
  it('"variances only" hides matches and uncounted items', () => {
    expect(reviewRows(rows, { filter: 'variances' }).map(r => r.product_id)).toEqual(['a'])
  })
  it('"uncounted" shows only items nobody counted', () => {
    expect(reviewRows(rows, { filter: 'uncounted' }).map(r => r.product_id)).toEqual(['c'])
  })
  it('with "uncounted as zero", an uncounted item shows its full stock as the variance', () => {
    const c = reviewRows(rows, { uncountedAsZero: true, filter: 'variances' }).find(r => r.product_id === 'c')
    expect(c).toMatchObject({ variance: -3, variance_value: -30000 })
  })
})

describe('reviewTotals', () => {
  it('adds up items that will change and their Rand value', () => {
    expect(reviewTotals(rows, false)).toEqual({ items: 1, value: -30000, uncounted: 1 })
    expect(reviewTotals(rows, true)).toEqual({ items: 2, value: -60000, uncounted: 1 })
  })
})

describe('reviewCsv', () => {
  it('one line per item, values in rand, quotes escaped', () => {
    const csv = reviewCsv(rows, false).split('\n')
    expect(csv[0]).toBe('Product,Option,Expected,Counted,Variance,Variance (R)')
    expect(csv[1]).toBe('Gelato,,10,8,-2,-300.00')
    expect(csv[3]).toBe('"Cali, ""Lemon""",,3,,,')
  })
})
