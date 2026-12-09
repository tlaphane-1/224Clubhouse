/**
 * Live-DB contract test for 20261209100000_stocktake_sessions.
 *
 *   Barcodes: unique per store across products and options; staff can link an
 *   unknown barcode. Ledger: every stock change writes a stock_movements row
 *   (sale, cancel, adjustment, stock take). Stock-take sessions: concurrent
 *   scans never lose increments; sales during counting are not variances;
 *   only a manager (or the owner) finalises, once.
 *
 *   npm run test:local -- src/__tests__/stocktakeSessions.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT,
  createTenantUser, signInClient, deleteTestUsers, TEST_PASSWORD, testSlug,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261209100000_stocktake_sessions',
  label: 'stock_takes',
  probe: () => serviceClient().from('stock_takes').select('id').limit(1),
})
const SKIP = !gate.applied
describeGate('Stock-take sessions contract', gate)

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9])

describe.skipIf(SKIP)('Stock-take sessions contract', () => {
  const admin = SKIP ? null : serviceClient()
  const SLUG = testSlug('stk')
  const BC = `VT${Date.now().toString(36).toUpperCase()}`
  const u = {}
  const c = {}
  const p = {}
  let variantId
  const selfies = []
  const takes = []

  const stockOf = async (id) => (await admin.from('products').select('stock_quantity').eq('id', id).single()).data.stock_quantity

  beforeAll(async () => {
    await ensureTestTenant(admin)
    for (const label of ['boss', 'mgr', 'clerk', 'customer']) u[label] = await createTenantUser(admin, `stk-${label}`, TEST_TENANT)
    u.other = await createTenantUser(admin, 'stk-224', '224clubhouse')
    mustSucceed('admin', await admin.from('admin_users').insert({ id: u.boss.id, email: u.boss.email, tenant: TEST_TENANT }))
    for (const label of ['boss', 'mgr', 'clerk', 'customer']) c[label] = await signInClient(u[label].email, TEST_PASSWORD, { tenant: TEST_TENANT })
    c.other = await signInClient(u.other.email, TEST_PASSWORD)
    for (const label of ['mgr', 'clerk']) {
      mustSucceed(`staff ${label}`, await c.boss.rpc('admin_add_staff', { p_email: u[label].email, p_full_name: `Vitest ${label}` }))
      const selfie = `${TEST_TENANT}/${u[label].id}/${Date.now()}-${label}.jpg`
      mustSucceed('selfie', await c[label].storage.from('shift-selfies').upload(selfie, JPEG, { contentType: 'image/jpeg' }))
      selfies.push(selfie)
      mustSucceed('shift', await c[label].rpc('start_shift', { p_selfie_path: selfie }))
    }
    mustSucceed('make manager', await c.boss.rpc('admin_set_staff_role', { p_user_id: u.mgr.id, p_role: 'manager' }))

    for (const key of ['jar', 'spare', 'opts']) {
      p[key] = mustSucceed(`product ${key}`, await admin.from('products').insert({
        name: `Vitest Stk ${key}`, slug: `${SLUG}-${key}`, price: 10000, category: 'merchandise',
        stock_quantity: 10, is_available: true, tenant: TEST_TENANT,
      }).select('id').single()).id
    }
    variantId = mustSucceed('variant', await admin.from('product_variants').insert({
      product_id: p.opts, label: '3.5g', price: 30000, stock_quantity: 5, tenant: TEST_TENANT,
    }).select('id').single()).id
  })

  afterAll(async () => {
    if (!admin) return
    const ids = Object.values(u).map(x => x.id)
    await admin.from('stock_takes').delete().in('id', takes)
    await admin.from('unknown_barcodes').delete().like('barcode', 'VT%')
    await admin.from('orders').delete().in('served_by', ids)
    await admin.from('stock_movements').delete().in('product_id', Object.values(p))
    await admin.from('shifts').delete().in('user_id', ids)
    await admin.from('staff_members').delete().in('user_id', ids)
    await admin.from('drivers').delete().in('user_id', ids)
    await admin.from('admin_users').delete().in('id', ids)
    await admin.from('product_variants').delete().eq('product_id', p.opts)
    await admin.from('products').delete().in('id', Object.values(p))
    if (selfies.length) await admin.storage.from('shift-selfies').remove(selfies)
    await deleteTestUsers(admin, ...ids)
  })

  it('staff link a barcode; the same barcode cannot go on a second item, and a customer cannot link', async () => {
    expect((await c.customer.rpc('link_barcode', { p_product_id: p.jar, p_variant_id: null, p_barcode: BC })).error?.message).toMatch(/Not authorized/)
    mustSucceed('link jar', await c.clerk.rpc('link_barcode', { p_product_id: p.jar, p_variant_id: null, p_barcode: BC }))
    mustSucceed('link option', await c.clerk.rpc('link_barcode', { p_product_id: p.opts, p_variant_id: variantId, p_barcode: `${BC}V` }))
    const dup = await c.clerk.rpc('link_barcode', { p_product_id: p.spare, p_variant_id: null, p_barcode: BC })
    expect(dup.error?.message).toMatch(/already used/)
  })

  it('staff cannot replace a barcode an item already has (a mis-tap would break a working label); a manager can', async () => {
    const r = await c.clerk.rpc('link_barcode', { p_product_id: p.jar, p_variant_id: null, p_barcode: `${BC}Z` })
    expect(r.error?.message).toMatch(/already has a barcode/)
    mustSucceed('manager relinks', await c.mgr.rpc('link_barcode', { p_product_id: p.jar, p_variant_id: null, p_barcode: `${BC}Z` }))
    mustSucceed('manager restores', await c.mgr.rpc('link_barcode', { p_product_id: p.jar, p_variant_id: null, p_barcode: BC }))
  })

  it('every stock change is in the ledger: a counter sale writes a sale movement', async () => {
    const sale = await c.clerk.rpc('record_counter_sale', {
      p_customer: { name: 'Vitest Stk', phone: '0700000002' },
      p_items: [{ id: p.jar, quantity: 2 }], p_payment_method: 'cash_on_delivery', p_id_checked: true,
    })
    expect(sale.error).toBeNull()
    const { data } = await admin.from('stock_movements').select('qty_delta, type, ref_id').eq('product_id', p.jar)
    expect(data).toEqual(expect.arrayContaining([{ qty_delta: -2, type: 'sale', ref_id: sale.data.id }]))
  })

  it('the quick count (counter_set_stock) is for managers: staff on shift are refused', async () => {
    const r = await c.clerk.rpc('counter_set_stock', {
      p_product_id: p.spare, p_variant_id: null, p_counted: 3, p_reason: 'count', p_note: null, p_expected_old: null,
    })
    expect(r.error?.message).toMatch(/Managers only/)
    expect(await stockOf(p.spare)).toBe(10)
  })

  it('adjust_stock: manager only, reason required, logged', async () => {
    const byClerk = await c.clerk.rpc('adjust_stock', { p_product_id: p.spare, p_variant_id: null, p_qty_delta: -1, p_reason: 'damaged' })
    expect(byClerk.error?.message).toMatch(/Managers only/)
    const noReason = await c.mgr.rpc('adjust_stock', { p_product_id: p.spare, p_variant_id: null, p_qty_delta: -1, p_reason: '' })
    expect(noReason.error?.message).toMatch(/reason/i)
    mustSucceed('adjust', await c.mgr.rpc('adjust_stock', { p_product_id: p.spare, p_variant_id: null, p_qty_delta: -1, p_reason: 'damaged' }))
    expect(await stockOf(p.spare)).toBe(9)
    const { data } = await c.mgr.rpc('product_movements', { p_product_id: p.spare, p_limit: 10 })
    expect(data[0]).toMatchObject({ qty_delta: -1, type: 'adjustment', reason: 'damaged' })
  })

  it('recent_stock_movements names who made each change; managers only', async () => {
    expect((await c.clerk.rpc('recent_stock_movements', { p_limit: 5 })).error?.message).toMatch(/Managers only/)
    const { data, error } = await c.boss.rpc('recent_stock_movements', { p_limit: 50 })
    expect(error).toBeNull()
    const adj = data.find(r => r.product_name === 'Vitest Stk spare' && r.type === 'adjustment')
    expect(adj.who).toBe('Vitest mgr')
    const sale = data.find(r => r.product_name === 'Vitest Stk jar' && r.type === 'sale')
    expect(sale.who).toBe('Vitest clerk')
  })

  let take
  it('a stock take snapshots the items in scope; staff do not see expected quantities', async () => {
    const res = await c.clerk.rpc('stock_take_start', { p_name: 'Vitest count', p_scope: { categories: ['merchandise'] } })
    expect(res.error).toBeNull()
    take = res.data
    takes.push(take)
    const review = await c.clerk.rpc('stock_take_review', { p_stock_take_id: take })
    expect(review.error).toBeNull()
    const ours = review.data.filter(r => Object.values(p).includes(r.product_id))
    // jar, spare and the 3.5g option (the optioned product itself is not counted)
    expect(ours.map(r => r.variant_id ?? r.product_id).sort()).toEqual([p.jar, p.spare, variantId].sort())
    for (const row of review.data) expect(row.expected_qty).toBeNull()
  })

  it('staff cannot read expected quantities from the table directly either', async () => {
    const r = await c.clerk.from('stock_take_counts').select('expected_qty').eq('stock_take_id', take)
    expect(r.data ?? []).toEqual([])
  })

  it('two phones scanning the same barcode at once lose no increments', async () => {
    const scans = []
    for (let i = 0; i < 10; i++) scans.push(c.clerk.rpc('stock_take_scan', { p_stock_take_id: take, p_barcode: BC, p_qty: 1 }))
    for (let i = 0; i < 10; i++) scans.push(c.mgr.rpc('stock_take_scan', { p_stock_take_id: take, p_barcode: BC, p_qty: 1 }))
    const results = await Promise.all(scans)
    for (const r of results) expect(r.error).toBeNull()
    const { data: row } = await admin.from('stock_take_counts').select('counted_qty')
      .eq('stock_take_id', take).eq('product_id', p.jar).single()
    expect(row.counted_qty).toBe(20)
  })

  it('each count change reports what it actually applied (−1 at 0 applies 0), so undo is exact', async () => {
    const r = await c.clerk.rpc('stock_take_add', { p_stock_take_id: take, p_product_id: p.spare, p_variant_id: null, p_delta: -1 })
    expect(r.error).toBeNull()
    expect(r.data).toMatchObject({ counted_qty: 0, applied: 0 })
    const up = await c.clerk.rpc('stock_take_add', { p_stock_take_id: take, p_product_id: p.spare, p_variant_id: null, p_delta: 2 })
    expect(up.data).toMatchObject({ counted_qty: 2, applied: 2 })
  })

  it('an unknown barcode is logged and returned as unknown', async () => {
    const res = await c.clerk.rpc('stock_take_scan', { p_stock_take_id: take, p_barcode: `${BC}X`, p_qty: 1 })
    expect(res.error).toBeNull()
    expect(res.data.unknown).toBe(true)
    const { data } = await admin.from('unknown_barcodes').select('barcode, stock_take_id').eq('barcode', `${BC}X`)
    expect(data).toEqual([{ barcode: `${BC}X`, stock_take_id: take }])
  })

  const sell = async (id, quantity) => mustSucceed('sale', await c.clerk.rpc('record_counter_sale', {
    p_customer: { name: 'Vitest Stk', phone: '0700000002' },
    p_items: [{ id, quantity }], p_payment_method: 'cash_on_delivery', p_id_checked: true,
  }))

  it('a sale during counting, before the item is counted, is not a variance; set count overrides', async () => {
    // jar: snapshot 8 (10 − 2 sold earlier). Sell 1 more now → 7 on the shelf; counted 7 → no variance.
    await sell(p.jar, 1)
    mustSucceed('set jar', await c.clerk.rpc('stock_take_set_count', { p_stock_take_id: take, p_product_id: p.jar, p_variant_id: null, p_qty: 7 }))
    mustSucceed('scan option', await c.clerk.rpc('stock_take_scan', { p_stock_take_id: take, p_barcode: `${BC}V`, p_qty: 4 }))
    const { data } = await c.mgr.rpc('stock_take_review', { p_stock_take_id: take })
    const jar = data.find(r => r.product_id === p.jar)
    expect(jar).toMatchObject({ expected_snapshot: 8, expected_qty: 7, counted_qty: 7, variance: 0 })
    const opt = data.find(r => r.variant_id === variantId)
    expect(opt).toMatchObject({ expected_qty: 5, counted_qty: 4, variance: -1 })
  })

  it('a sale AFTER an item was counted is not a variance and is not undone by the finalise', async () => {
    // spare: 9 on the shelf, counted 9, then 1 sold → 8 left. Finalise must leave 8, not put back 9.
    mustSucceed('count spare', await c.clerk.rpc('stock_take_set_count', { p_stock_take_id: take, p_product_id: p.spare, p_variant_id: null, p_qty: 9 }))
    await sell(p.spare, 1)
    const { data } = await c.mgr.rpc('stock_take_review', { p_stock_take_id: take })
    expect(data.find(r => r.product_id === p.spare)).toMatchObject({ counted_qty: 9, variance: 0 })
  })

  it('staff cannot finalise', async () => {
    const r = await c.clerk.rpc('stock_take_finalise', { p_stock_take_id: take, p_uncounted_as_zero: false })
    expect(r.error?.message).toMatch(/Managers only/)
  })

  it('the manager finalises once: one movement per variance, stock corrected; a second finalise is refused', async () => {
    const r = await c.mgr.rpc('stock_take_finalise', { p_stock_take_id: take, p_uncounted_as_zero: false })
    expect(r.error).toBeNull()
    expect(r.data.items_changed).toBe(1) // only the option (jar and spare matched)
    const { data: v } = await admin.from('product_variants').select('stock_quantity').eq('id', variantId).single()
    expect(v.stock_quantity).toBe(4)
    expect(await stockOf(p.spare)).toBe(8) // the sale after the count is kept
    const { data: moves } = await admin.from('stock_movements').select('qty_delta, variant_id').eq('ref_id', take).eq('type', 'stock_take')
    expect(moves).toEqual([{ qty_delta: -1, variant_id: variantId }])
    const again = await c.mgr.rpc('stock_take_finalise', { p_stock_take_id: take, p_uncounted_as_zero: false })
    expect(again.error?.message).toMatch(/already finalised|not open/)
  })

  it('another store cannot see or scan this stock take', async () => {
    const r = await c.other.rpc('stock_take_scan', { p_stock_take_id: take, p_barcode: BC, p_qty: 1 })
    expect(r.error?.message).toMatch(/Not authorized|not found/)
  })
})
