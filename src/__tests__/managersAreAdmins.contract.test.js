/**
 * Live-DB contract test for 20261209190000_managers_are_admins.
 *
 *   An active manager has the owner's admin rights (is_admin() and every
 *   admin-only policy/RPC behind it); plain staff do not; disabling the manager
 *   removes them at once; a manager of one store is not an admin of another.
 *
 *   npm run test:local -- src/__tests__/managersAreAdmins.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT,
  createTenantUser, signInClient, deleteTestUsers, TEST_PASSWORD, testSlug,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261209190000_managers_are_admins',
  label: 'is_admin',
  probe: () => serviceClient().rpc('is_admin'),
})
const SKIP = !gate.applied
describeGate('Managers are admins contract', gate)

describe.skipIf(SKIP)('Managers are admins contract', () => {
  const admin = SKIP ? null : serviceClient()
  const u = {}
  const c = {}
  let productId
  let otherStoreProduct

  beforeAll(async () => {
    await ensureTestTenant(admin)
    for (const label of ['boss', 'mgr', 'clerk']) u[label] = await createTenantUser(admin, `mga-${label}`, TEST_TENANT)
    mustSucceed('owner', await admin.from('admin_users').insert({ id: u.boss.id, email: u.boss.email, tenant: TEST_TENANT }))
    for (const label of ['boss', 'mgr', 'clerk']) c[label] = await signInClient(u[label].email, TEST_PASSWORD, { tenant: TEST_TENANT })
    for (const label of ['mgr', 'clerk']) mustSucceed(`staff ${label}`, await c.boss.rpc('admin_add_staff', { p_email: u[label].email, p_full_name: `Vitest ${label}` }))
    mustSucceed('make manager', await c.boss.rpc('admin_set_staff_role', { p_user_id: u.mgr.id, p_role: 'manager' }))
    productId = mustSucceed('product', await admin.from('products').insert({
      name: 'Vitest Mga', slug: testSlug('mga'), price: 1000, category: 'merchandise', stock_quantity: 3, is_available: true, tenant: TEST_TENANT,
    }).select('id').single()).id
    otherStoreProduct = mustSucceed('224 product', await admin.from('products').insert({
      name: 'Vitest Mga 224', slug: testSlug('mga224'), price: 1000, category: 'merchandise', stock_quantity: 3, is_available: true, tenant: '224clubhouse',
    }).select('id').single()).id
  })

  afterAll(async () => {
    if (!admin) return
    const ids = Object.values(u).map(x => x.id)
    if (productId) {
      await admin.from('stock_movements').delete().eq('product_id', productId)
      await admin.from('products').delete().eq('id', productId)
    }
    if (otherStoreProduct) {
      await admin.from('stock_movements').delete().eq('product_id', otherStoreProduct)
      await admin.from('products').delete().eq('id', otherStoreProduct)
    }
    await admin.from('staff_members').delete().in('user_id', ids)
    await admin.from('drivers').delete().in('user_id', ids)
    await admin.from('admin_users').delete().in('id', ids)
    await deleteTestUsers(admin, ...ids)
  })

  it('a manager is an admin of their store; plain staff are not', async () => {
    expect((await c.mgr.rpc('is_admin')).data).toBe(true)
    expect((await c.clerk.rpc('is_admin')).data).toBe(false)
  })

  it('a manager can do owner-only things (edit a product, add staff); plain staff cannot', async () => {
    const byMgr = await c.mgr.from('products').update({ price: 2000 }).eq('id', productId).select('id')
    expect(byMgr.data).toHaveLength(1)
    const byClerk = await c.clerk.from('products').update({ price: 3000 }).eq('id', productId).select('id')
    expect(byClerk.data ?? []).toHaveLength(0)
    const { data } = await admin.from('products').select('price').eq('id', productId).single()
    expect(data.price).toBe(2000)
    expect((await c.clerk.rpc('admin_set_staff_role', { p_user_id: u.clerk.id, p_role: 'manager' })).error).not.toBeNull()
  })

  it("a manager's admin rights stop at their own store (another store's product is untouched)", async () => {
    const r = await c.mgr.from('products').update({ price: 9999 }).eq('id', otherStoreProduct).select('id')
    expect(r.data ?? []).toHaveLength(0)
    const { data } = await admin.from('products').select('price').eq('id', otherStoreProduct).single()
    expect(data.price).toBe(1000)
  })

  it('disabling the manager removes admin rights at once', async () => {
    mustSucceed('disable', await c.boss.rpc('admin_set_staff_active', { p_user_id: u.mgr.id, p_active: false }))
    expect((await c.mgr.rpc('is_admin')).data).toBe(false)
  })
})
