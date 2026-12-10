/**
 * Live-DB contract test for 20261210100000_staff_run_shop.
 *
 *   In a store with tenants.staff_run_shop = true (E420), an ACTIVE plain
 *   cashier can do what the Products, Orders and Dashboard pages need
 *   (can_run_shop()), and nothing else in admin. A store with the flag off
 *   (224, here vitest-b) is unchanged: can_run_shop() = is_admin().
 *
 *   npm run test:local -- src/__tests__/staffRunShop.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT,
  ensureShopTenant, SHOP_TENANT, createTenantUser, signInClient, deleteTestUsers, TEST_PASSWORD,
  testSlug, RUN_TAG,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261210100000_staff_run_shop',
  label: 'can_run_shop',
  probe: () => serviceClient().rpc('can_run_shop'),
})
const SKIP = !gate.applied
describeGate('Staff run the shop contract', gate)

const PNG = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: 'image/png' })

describe.skipIf(SKIP)('Staff run the shop contract', () => {
  const admin = SKIP ? null : serviceClient()
  const u = {}
  const c = {}
  const seed = {}

  const product = (tenant, label) => admin.from('products').insert({
    name: `Vitest Rs ${label}`, slug: testSlug(`rs-${label}`), price: 1000, category: 'merchandise',
    stock_quantity: 5, is_available: true, tenant,
  }).select('id').single()
  const order = (tenant, label) => admin.from('orders').insert({
    customer_name: `Vitest Rs ${label}`, customer_email: '', customer_phone: '1', items: [], subtotal: 5000,
    shipping_fee: 0, total: 5000, status: 'pending', payment_method: 'eft', shipping_address: {}, tenant,
  }).select('id').single()

  beforeAll(async () => {
    await ensureTestTenant(admin)
    await ensureShopTenant(admin)
    for (const label of ['cash', 'off']) u[label] = await createTenantUser(admin, `rs-${label}`, SHOP_TENANT)
    u.b224 = await createTenantUser(admin, 'rs-b224', TEST_TENANT)
    for (const label of ['cash', 'off']) {
      mustSucceed(`staff ${label}`, await admin.from('staff_members').insert({ user_id: u[label].id, tenant: SHOP_TENANT, full_name: `Vitest ${label}` }))
    }
    mustSucceed('staff b224', await admin.from('staff_members').insert({ user_id: u.b224.id, tenant: TEST_TENANT, full_name: 'Vitest b224' }))
    c.cash = await signInClient(u.cash.email, TEST_PASSWORD, { tenant: SHOP_TENANT })
    c.off = await signInClient(u.off.email, TEST_PASSWORD, { tenant: SHOP_TENANT })
    c.b224 = await signInClient(u.b224.email, TEST_PASSWORD, { tenant: TEST_TENANT })
    seed.shopProduct = mustSucceed('shop product', await product(SHOP_TENANT, 'shop')).id
    seed.bProduct = mustSucceed('b product', await product(TEST_TENANT, 'b')).id
    seed.shopOrder = mustSucceed('shop order', await order(SHOP_TENANT, 'shop')).id
    seed.bOrder = mustSucceed('b order', await order(TEST_TENANT, 'b')).id
  })

  afterAll(async () => {
    if (!admin) return
    const ids = Object.values(u).map(x => x.id)
    const productIds = [seed.shopProduct, seed.bProduct, seed.newProduct].filter(Boolean)
    await admin.from('stock_movements').delete().in('product_id', productIds)
    await admin.from('products').delete().in('id', productIds)
    await admin.from('orders').delete().in('id', [seed.shopOrder, seed.bOrder].filter(Boolean))
    await admin.storage.from('product-images').remove([`${SHOP_TENANT}/products/rs-${RUN_TAG}.png`])
    await admin.from('staff_members').delete().in('user_id', ids)
    await deleteTestUsers(admin, ...ids)
  })

  it('an active cashier of a run-the-shop store passes can_run_shop but is not an admin', async () => {
    expect((await c.cash.rpc('can_run_shop')).data).toBe(true)
    expect((await c.cash.rpc('is_admin')).data).toBe(false)
  })

  it('the cashier can add, edit and delete products and options in their store', async () => {
    seed.newProduct = mustSucceed('insert', await c.cash.from('products').insert({
      name: 'Vitest Rs new', slug: testSlug('rs-new'), price: 500, category: 'merchandise', stock_quantity: 0, tenant: SHOP_TENANT,
    }).select('id').single()).id
    const upd = await c.cash.from('products').update({ price: 2000 }).eq('id', seed.shopProduct).select('id')
    expect(upd.data).toHaveLength(1)
    const v = mustSucceed('variant insert', await c.cash.from('product_variants').insert({
      product_id: seed.newProduct, label: '1g', price: 700, stock_quantity: 2, tenant: SHOP_TENANT,
    }).select('id').single())
    const vu = await c.cash.from('product_variants').update({ price: 800 }).eq('id', v.id).select('id')
    expect(vu.data).toHaveLength(1)
    const vd = await c.cash.from('product_variants').delete().eq('id', v.id).select('id')
    expect(vd.data).toHaveLength(1)
    const del = await c.cash.from('products').delete().eq('id', seed.newProduct).select('id')
    expect(del.data).toHaveLength(1)
    seed.newProduct = null
  })

  it("the cashier sees their store's orders and not another store's", async () => {
    const { data } = await c.cash.from('orders').select('id').in('id', [seed.shopOrder, seed.bOrder])
    expect((data ?? []).map(r => r.id)).toEqual([seed.shopOrder])
  })

  it('the cashier can use the order, payment, summary and stock RPCs', async () => {
    expect((await c.cash.rpc('admin_set_eft_payment', { p_order_id: seed.shopOrder, p_received: true })).error).toBeNull()
    expect((await c.cash.rpc('admin_update_order_status', { p_order_id: seed.shopOrder, p_status: 'confirmed' })).error).toBeNull()
    expect((await c.cash.rpc('admin_daily_summary', { p_day: null })).error).toBeNull()
    expect((await c.cash.rpc('adjust_stock', { p_product_id: seed.shopProduct, p_variant_id: null, p_qty_delta: 1, p_reason: 'Vitest' })).error).toBeNull()
    expect((await c.cash.rpc('product_movements', { p_product_id: seed.shopProduct })).error).toBeNull()
  })

  it("the cashier can upload and remove product photos in their store's folder only", async () => {
    const mine = `${SHOP_TENANT}/products/rs-${RUN_TAG}.png`
    mustSucceed('upload', await c.cash.storage.from('product-images').upload(mine, PNG))
    const rm = await c.cash.storage.from('product-images').remove([mine])
    expect(rm.data).toHaveLength(1)
    const other = await c.cash.storage.from('product-images').upload(`products/rs-${RUN_TAG}.png`, PNG)
    expect(other.error).not.toBeNull()
  })

  it('NEGATIVE: the cashier still cannot manage staff', async () => {
    const r = await c.cash.rpc('admin_add_staff', { p_email: u.off.email, p_full_name: 'Nope' })
    expect(r.error).not.toBeNull()
    const s = await c.cash.from('staff_members').update({ full_name: 'Hacked' }).eq('user_id', u.off.id).select('user_id')
    expect(s.data ?? []).toHaveLength(0)
  })

  it("NEGATIVE: the cashier cannot touch another store's product", async () => {
    const r = await c.cash.from('products').update({ price: 9999 }).eq('id', seed.bProduct).select('id')
    expect(r.data ?? []).toHaveLength(0)
  })

  it('NEGATIVE: staff of a store with the flag off are unchanged (224)', async () => {
    expect((await c.b224.rpc('can_run_shop')).data).toBe(false)
    const r = await c.b224.from('products').update({ price: 9999 }).eq('id', seed.bProduct).select('id')
    expect(r.data ?? []).toHaveLength(0)
    expect((await c.b224.rpc('admin_daily_summary', { p_day: null })).error).not.toBeNull()
    const { data } = await c.b224.from('orders').select('id').eq('id', seed.bOrder)
    expect(data ?? []).toHaveLength(0)
  })

  it('NEGATIVE: a disabled cashier loses access at once', async () => {
    mustSucceed('disable', await admin.from('staff_members').update({ active: false }).eq('user_id', u.off.id))
    expect((await c.off.rpc('can_run_shop')).data).toBe(false)
    const r = await c.off.from('products').update({ price: 9999 }).eq('id', seed.shopProduct).select('id')
    expect(r.data ?? []).toHaveLength(0)
  })
})
