/**
 * Live-DB contract test for 20261210110000_staff_reports.
 *
 *   staff_performance(from, to): hours worked + counter sales per person.
 *   daily_report(day): the day's sales, staff and stock, for Save PDF / WhatsApp.
 *   Both: can_run_shop() only, current store only.
 *
 *   npm run test:local -- src/__tests__/staffReports.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT,
  ensureShopTenant, SHOP_TENANT, createTenantUser, signInClient, deleteTestUsers, TEST_PASSWORD, testSlug,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261210110000_staff_reports',
  label: 'staff_performance',
  // The service role is not a can_run_shop() caller, so the function's own
  // 'Not authorized' proves it exists; "function not found" means not applied.
  probe: async () => {
    const r = await serviceClient().rpc('staff_performance', { p_from: '2026-12-10', p_to: '2026-12-10' })
    return r.error?.message === 'Not authorized' ? { ...r, error: null } : r
  },
})
const SKIP = !gate.applied
describeGate('Staff reports contract', gate)

const DAY_MS = 24 * 60 * 60 * 1000
const sastDay = (ms) => new Date(ms + 2 * 60 * 60 * 1000).toISOString().slice(0, 10)
const TODAY = sastDay(Date.now())
const YESTERDAY = sastDay(Date.now() - DAY_MS)
const at = (day, hhmm) => new Date(`${day}T${hhmm}:00+02:00`).toISOString()

describe.skipIf(SKIP)('Staff reports contract', () => {
  const admin = SKIP ? null : serviceClient()
  const u = {}
  const c = {}
  const orderIds = []
  let productId
  const extraProductIds = []

  const counterSale = async (servedBy, total, status = 'delivered') => {
    const row = mustSucceed('counter order', await admin.from('orders').insert({
      customer_name: 'Vitest Sr walk-in', customer_email: '', customer_phone: '1',
      items: [{ id: productId, name: 'Vitest Sr item', price: total, quantity: 1 }],
      subtotal: total, shipping_fee: 0, total, status, payment_method: 'cash_on_delivery',
      shipping_address: {}, tenant: SHOP_TENANT, channel: 'counter', served_by: servedBy,
    }).select('id').single())
    orderIds.push(row.id)
  }

  beforeAll(async () => {
    await ensureTestTenant(admin)
    await ensureShopTenant(admin)
    for (const label of ['cash', 'late', 'now', 'boss']) u[label] = await createTenantUser(admin, `sr-${label}`, SHOP_TENANT)
    u.b224 = await createTenantUser(admin, 'sr-b224', TEST_TENANT)
    for (const label of ['cash', 'late', 'now']) {
      mustSucceed(`staff ${label}`, await admin.from('staff_members').insert({ user_id: u[label].id, tenant: SHOP_TENANT, full_name: `Vitest Sr ${label}` }))
    }
    mustSucceed('owner', await admin.from('admin_users').insert({ id: u.boss.id, email: u.boss.email, tenant: SHOP_TENANT }))
    mustSucceed('staff b224', await admin.from('staff_members').insert({ user_id: u.b224.id, tenant: TEST_TENANT, full_name: 'Vitest Sr b224' }))
    c.cash = await signInClient(u.cash.email, TEST_PASSWORD, { tenant: SHOP_TENANT })
    c.b224 = await signInClient(u.b224.email, TEST_PASSWORD, { tenant: TEST_TENANT })

    mustSucceed('shift cash', await admin.from('shifts').insert({
      tenant: SHOP_TENANT, user_id: u.cash.id, started_at: at(TODAY, '09:00'), ended_at: at(TODAY, '17:00'), selfie_path: 'vitest/sr.jpg',
    }))
    mustSucceed('shift late (never clocked out)', await admin.from('shifts').insert({
      tenant: SHOP_TENANT, user_id: u.late.id, started_at: at(YESTERDAY, '08:00'), ended_at: null, selfie_path: 'vitest/sr.jpg',
    }))
    mustSucceed('shift now (on shift for 30 min)', await admin.from('shifts').insert({
      tenant: SHOP_TENANT, user_id: u.now.id, started_at: new Date(Date.now() - 30 * 60000).toISOString(), ended_at: null, selfie_path: 'vitest/sr.jpg',
    }))

    // Stock 8 now: received 10 and sold 2 today, so it opened the day at 0.
    productId = mustSucceed('product', await admin.from('products').insert({
      name: 'Vitest Sr item', slug: testSlug('sr'), price: 10000, category: 'merchandise',
      stock_quantity: 8, is_available: true, tenant: SHOP_TENANT,
    }).select('id').single()).id
    await admin.from('stock_movements').delete().eq('product_id', productId)
    mustSucceed('movements', await admin.from('stock_movements').insert([
      { tenant: SHOP_TENANT, product_id: productId, qty_delta: 10, qty_after: 10, type: 'receive', created_at: at(TODAY, '08:00') },
      { tenant: SHOP_TENANT, product_id: productId, qty_delta: -2, qty_after: 8, type: 'sale', created_at: at(TODAY, '10:00') },
    ]))

    await counterSale(u.cash.id, 10000)
    await counterSale(u.cash.id, 5000)
    await counterSale(u.cash.id, 7000, 'cancelled')
    await counterSale(u.boss.id, 3000)
  })

  afterAll(async () => {
    if (!admin) return
    const ids = Object.values(u).map(x => x.id)
    await admin.from('orders').delete().in('id', orderIds)
    for (const id of [productId, ...extraProductIds].filter(Boolean)) {
      await admin.from('stock_movements').delete().eq('product_id', id)
      await admin.from('products').delete().eq('id', id)
    }
    await admin.from('shifts').delete().in('user_id', ids)
    await admin.from('staff_members').delete().in('user_id', ids)
    await admin.from('admin_users').delete().in('id', ids)
    await deleteTestUsers(admin, ...ids)
  })

  const perf = async (from, to) => {
    const { data, error } = await c.cash.rpc('staff_performance', { p_from: from, p_to: to })
    expect(error).toBeNull()
    return data
  }

  it("counts a cashier's hours and non-cancelled counter sales for the day", async () => {
    const row = (await perf(TODAY, TODAY)).find(r => r.user_id === u.cash.id)
    expect(row).toMatchObject({ full_name: 'Vitest Sr cash', shifts: 1, minutes_worked: 480, sales_count: 2, open_since: null })
    expect(Number(row.sales_cents)).toBe(15000)
  })

  it("names the owner's counter sales 'Owner' so per-person sales add up to the counter total", async () => {
    const rows = await perf(TODAY, TODAY)
    const owner = rows.find(r => r.user_id === u.boss.id)
    expect(owner.full_name).toBe('Owner')
    expect(Number(owner.sales_cents)).toBe(3000)
    const sum = rows.reduce((s, r) => s + Number(r.sales_cents), 0)
    expect(sum).toBe(18000)
  })

  it('a forgotten clock-out counts at most 16 hours from clock-in and is flagged', async () => {
    const row = (await perf(YESTERDAY, YESTERDAY)).find(r => r.user_id === u.late.id)
    expect(row.minutes_worked).toBe(960)
    expect(row.open_since).not.toBeNull()
  })

  it('a forgotten clock-out from yesterday adds nothing today and is still flagged', async () => {
    const row = (await perf(TODAY, TODAY)).find(r => r.user_id === u.late.id)
    expect(row.minutes_worked).toBe(0)
    expect(row.open_since).not.toBeNull()
  })

  it('a forgotten clock-out does not grow over a multi-day range', async () => {
    const row = (await perf(YESTERDAY, TODAY)).find(r => r.user_id === u.late.id)
    expect(row.minutes_worked).toBe(960)
    expect(row.open_since).not.toBeNull()
  })

  it('someone on shift now counts up to now, unflagged', async () => {
    const row = (await perf(TODAY, TODAY)).find(r => r.user_id === u.now.id)
    expect(Math.abs(row.minutes_worked - 30)).toBeLessThanOrEqual(1)
    expect(row.open_since).toBeNull()
  })

  it("daily_report totals the day's non-cancelled orders and lists staff", async () => {
    const { data, error } = await c.cash.rpc('daily_report', { p_day: TODAY })
    expect(error).toBeNull()
    const { data: orders } = await admin.from('orders').select('total, channel')
      .eq('tenant', SHOP_TENANT).neq('status', 'cancelled')
      .gte('created_at', at(TODAY, '00:00')).lt('created_at', new Date(Date.parse(at(TODAY, '00:00')) + DAY_MS).toISOString())
    expect(Number(data.sales.total_cents)).toBe(orders.reduce((s, o) => s + o.total, 0))
    expect(Number(data.sales.counter_cents)).toBe(orders.filter(o => o.channel === 'counter').reduce((s, o) => s + o.total, 0))
    expect(data.day).toBe(TODAY)
    expect(data.staff.some(r => r.full_name === 'Vitest Sr cash')).toBe(true)
    expect(data.sales.by_method.some(m => m.method === 'cash_on_delivery')).toBe(true)
    expect(data.sales.items.find(i => i.name === 'Vitest Sr item').qty).toBe(3)
  })

  it('daily_report stock: opening, received, sold and closing from the ledger', async () => {
    const { data } = await c.cash.rpc('daily_report', { p_day: TODAY })
    const row = data.stock.find(s => s.product_id === productId)
    expect(row).toMatchObject({ opening: 0, received: 10, sold: 2, adjusted: 0, closing: 8, low: false })
  })

  const newProduct = async (tag, fields) => {
    const id = mustSucceed(`product ${tag}`, await admin.from('products').insert({
      name: `Vitest Sr ${tag}`, slug: testSlug(`sr-${tag}`), price: 10000, category: 'merchandise',
      tenant: SHOP_TENANT, ...fields,
    }).select('id').single()).id
    extraProductIds.push(id)
    return id
  }

  it('daily_report: an item not on sale is never marked low', async () => {
    const id = await newProduct('off', { stock_quantity: 2, is_available: false })
    await admin.from('stock_movements').delete().eq('product_id', id)
    mustSucceed('movement', await admin.from('stock_movements').insert(
      { tenant: SHOP_TENANT, product_id: id, qty_delta: -1, qty_after: 2, type: 'adjustment', created_at: at(TODAY, '09:30') },
    ))
    const { data, error } = await c.cash.rpc('daily_report', { p_day: TODAY })
    expect(error).toBeNull()
    expect(data.stock.find(s => s.product_id === id)).toMatchObject({ closing: 2, low: false })
  })

  it("daily_report: a deleted option's movements do not land on its product's row", async () => {
    const id = await newProduct('opt', { stock_quantity: 0, is_available: true })
    const vid = mustSucceed('option', await admin.from('product_variants').insert({
      product_id: id, label: 'Vitest 1g', price: 10000, stock_quantity: 4, is_available: true, tenant: SHOP_TENANT,
    }).select('id').single()).id
    await admin.from('stock_movements').delete().eq('product_id', id)
    mustSucceed('movement', await admin.from('stock_movements').insert(
      { tenant: SHOP_TENANT, product_id: id, variant_id: vid, qty_delta: -1, qty_after: 3, type: 'sale', created_at: at(TODAY, '10:00') },
    ))
    mustSucceed('delete option', await admin.from('product_variants').delete().eq('id', vid))
    const { data } = await c.cash.rpc('daily_report', { p_day: TODAY })
    expect(data.stock.find(s => s.product_id === id)).toMatchObject({ opening: 4, sold: 0, closing: 4 })
  })

  it('daily_report: an old order line with an odd quantity does not break the report', async () => {
    const row = mustSucceed('odd order', await admin.from('orders').insert({
      customer_name: 'Vitest Sr legacy', customer_email: '', customer_phone: '1',
      items: [{ id: productId, name: 'Vitest Sr legacy', price: 1000, quantity: '1.5' },
              { id: productId, name: 'Vitest Sr legacy', price: 1000, quantity: 'two' }],
      subtotal: 1500, shipping_fee: 0, total: 1500, status: 'delivered', payment_method: 'cash_on_delivery',
      shipping_address: {}, tenant: SHOP_TENANT, channel: 'counter', served_by: u.cash.id,
    }).select('id').single())
    orderIds.push(row.id)
    const { data, error } = await c.cash.rpc('daily_report', { p_day: TODAY })
    expect(error).toBeNull()
    expect(data.sales.items.find(i => i.name === 'Vitest Sr legacy')).toMatchObject({ qty: 1.5, cents: 1500 })
  })

  it('daily_report has no stock section before the ledger started (9 Dec 2026)', async () => {
    const { data } = await c.cash.rpc('daily_report', { p_day: '2026-12-01' })
    expect(data.stock).toBeNull()
    expect(data.ledger_from).toBe('2026-12-09')
  })

  it('NEGATIVE: staff of a store with the flag off get neither report', async () => {
    expect((await c.b224.rpc('staff_performance', { p_from: TODAY, p_to: TODAY })).error).not.toBeNull()
    expect((await c.b224.rpc('daily_report', { p_day: TODAY })).error).not.toBeNull()
  })
})
