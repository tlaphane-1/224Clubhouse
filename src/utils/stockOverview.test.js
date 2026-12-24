import { describe, it, expect } from 'vitest'
import {
  countMismatches, foldSoldOut, groupDailyStock, groupMoves, hiddenWithStock, lowEntryName, lowStockSummary,
  notSelling, optionCount, reorderList, reorderMessage, stockLines, unitsSold,
} from './stockOverview'

const NOW = Date.parse('2026-12-24T12:00:00Z')
const row = (o) => ({ product_id: 'a', name: 'Amaren Shisha', option: null, opening: 0, received: 0, sold: 0, adjusted: 0, closing: 0, low: false, ...o })
const v = (id, label, stock_quantity, is_available = true) => ({ id, label, stock_quantity, is_available })
const products = [
  { id: 'a', name: 'Amaren Shisha', is_available: true, created_at: '2026-12-01T00:00:00Z', product_variants: [
    v('1', 'Mint', 5), v('2', 'Bam', 0), v('3', 'Cherry', 0), v('4', 'Mango', 0), v('5', 'Peach', 0), v('6', 'Off', 0, false), v('7', 'Hidden', 3, false)] },
  { id: 'b', name: 'R20 Bankies', is_available: true, created_at: '2026-12-01T00:00:00Z', stock_quantity: 77, product_variants: [] },
  { id: 'c', name: 'Sour Diesel', is_available: true, created_at: '2026-12-01T00:00:00Z', stock_quantity: 3, product_variants: [] },
  { id: 'd', name: 'New Thing', is_available: true, created_at: '2026-12-20T00:00:00Z', stock_quantity: 9, product_variants: [] },
  { id: 'e', name: 'Old hidden', is_available: false, created_at: '2026-12-01T00:00:00Z', stock_quantity: 0, product_variants: [] },
]
const orders = [
  { status: 'delivered', created_at: '2026-12-20T10:00:00Z', items: [{ id: 'c', quantity: 4 }, { id: 'a', variant_label: 'Bam', quantity: 1 }] },
  { status: 'cancelled', created_at: '2026-12-20T10:00:00Z', items: [{ id: 'b', quantity: 9 }] },
  { status: 'delivered', created_at: '2026-12-01T10:00:00Z', items: [{ id: 'b', quantity: 9 }] },
]

describe('groupDailyStock', () => {
  it('totals a brand, lists what is in stock or moved, counts the rest', () => {
    const [a, b] = groupDailyStock([
      row({ option: 'Bam' }), row({ option: 'Cherry' }),
      row({ option: 'Mint', opening: 6, sold: 1, closing: 5, low: true }),
      row({ option: 'Peach', opening: 1, sold: 1, closing: 0, low: true }),
      row({ product_id: 'b', name: 'R20 Bankies', opening: 3, closing: 3, low: true }),
    ])
    expect(a).toMatchObject({ hasOptions: true, opening: 7, sold: 2, closing: 5, soldOut: 2, low: false })
    expect(a.options.map(o => o.option)).toEqual(['Mint', 'Peach'])
    expect(b).toMatchObject({ hasOptions: false, closing: 3, low: true, options: [], soldOut: 0 })
  })
})

describe('low stock', () => {
  const out = (option) => ({ name: 'Amaren Shisha', option, left: 0 })
  it('names up to three sold-out options and folds more', () => {
    expect(foldSoldOut(['a', 'b', 'c'].map(out))).toHaveLength(3)
    const folded = foldSoldOut([...['a', 'b', 'c', 'd'].map(out), { name: 'Amaren Shisha', option: 'Mint', left: 2 }])
    expect(folded.map(lowEntryName)).toEqual(['Amaren Shisha: 4 flavours', 'Amaren Shisha — Mint'])
  })
  it('summary leaves out switched-off options and hidden products, folded lines last', () => {
    expect(lowStockSummary(products).map(i => [i.name, i.stock])).toEqual([
      ['Sour Diesel', 3], ['Amaren Shisha — Mint', 5], ['Amaren Shisha: 4 flavours', 0]])
  })
  it('says flavours only for shisha', () => {
    expect(optionCount(1, 'Adalya Shisha')).toBe('1 flavour')
    expect(optionCount(2, 'OG Kush')).toBe('2 options')
  })
})

describe('stock page', () => {
  const lines = stockLines(products)
  const sold = unitsSold(orders, NOW)
  it('totals options including switched-off stock, and drops empty hidden products', () => {
    expect(lines.map(l => [l.name, l.qty])).toEqual([['Amaren Shisha', 8], ['New Thing', 9], ['R20 Bankies', 77], ['Sour Diesel', 3]])
  })
  it('counts sales in the window, not cancelled or older ones', () => {
    expect([sold.of('c'), sold.of('a'), sold.of('a', 'Bam'), sold.of('b')]).toEqual([4, 1, 1, 0])
  })
  it('reorders best sellers first, naming low options and sold-out ones people bought', () => {
    const list = reorderList(lines, sold)
    expect(list.map(r => [r.line.name, r.options.map(o => o.label)])).toEqual([['Sour Diesel', []], ['Amaren Shisha', ['Bam', 'Mint']]])
    expect(reorderMessage(list, 'E420')).toBe('Hi, please can we order:\n• Sour Diesel\n• Amaren Shisha: Bam, Mint\n\nThank you, E420')
  })
  it('not selling: skips new products, and says nothing when no sales were rung up', () => {
    expect(notSelling(lines, sold, NOW).map(l => l.name)).toEqual(['R20 Bankies'])
    expect(notSelling(lines, unitsSold([], NOW), NOW)).toEqual([])
  })
  it('finds stock customers cannot see', () => {
    expect(hiddenWithStock(lines).map(r => r.options.map(o => o.label))).toEqual([['Hidden']])
  })
})

describe('ledger', () => {
  const move = (o) => ({ id: o.variant_label ?? 'x', product_name: 'Amaren Shisha', variant_label: null, who: 'Owner', type: 'adjustment', reason: 'Admin edit', qty_delta: -5, qty_after: 0, created_at: '2026-12-20T10:00:00Z', ...o })
  it('folds a bulk edit but keeps sales and short runs apart', () => {
    const bulk = ['a', 'b', 'c', 'd'].map(l => move({ variant_label: l }))
    const sales = ['a', 'b', 'c', 'd'].map(l => move({ variant_label: l, type: 'sale', reason: 'Counter sale' }))
    const g = groupMoves([...bulk, ...sales, ...bulk.slice(0, 2)])
    expect(g).toHaveLength(7)
    expect(g[0]).toMatchObject({ bulk: true, setTo: 0, qty_delta: -20 })
    expect(g[0].rows).toHaveLength(4)
  })
  it('does not fold edits far apart', () => {
    expect(groupMoves(['16', '14', '12', '10'].map(h => move({ variant_label: h, created_at: `2026-12-20T${h}:00:00Z` })))).toHaveLength(4)
  })
  it('mismatches are recent counts that changed the number', () => {
    const m = countMismatches([
      move({ type: 'stock_take', qty_delta: -2 }), move({ reason: 'Counter: count', qty_delta: 3 }), move({}),
      move({ type: 'stock_take', qty_delta: -9, created_at: '2026-12-01T10:00:00Z' }), move({ type: 'stock_take', qty_delta: 0 })], NOW)
    expect(m.map(x => x.qty_delta)).toEqual([3, -2])
  })
})
