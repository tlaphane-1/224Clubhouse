/**
 * Live-DB contract test for 20261209200000_shisha_option_images.
 *
 *   Products can be in the "shisha" category; each option (flavour) can carry
 *   its own picture, which shoppers (anon) can read like the rest of the menu.
 *
 *   npm run test:local -- src/__tests__/shishaOptions.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT, testSlug, URL, ANON,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261209200000_shisha_option_images',
  label: 'product_variants.image_url',
  probe: () => serviceClient().from('product_variants').select('image_url').limit(1),
})
const SKIP = !gate.applied
describeGate('Shisha category + option pictures contract', gate)

describe.skipIf(SKIP)('Shisha category + option pictures contract', () => {
  const admin = SKIP ? null : serviceClient()
  let productId

  beforeAll(async () => {
    await ensureTestTenant(admin)
    productId = mustSucceed('shisha product', await admin.from('products').insert({
      name: 'Vitest Shisha', slug: testSlug('shisha'), price: 5000, category: 'shisha',
      stock_quantity: 0, is_available: true, tenant: TEST_TENANT,
    }).select('id').single()).id
    mustSucceed('flavour', await admin.from('product_variants').insert({
      product_id: productId, label: 'Mint', price: 5000, stock_quantity: 5, tenant: TEST_TENANT,
      image_url: 'https://example.com/mint.png',
    }))
  })

  afterAll(async () => {
    if (!admin || !productId) return
    await admin.from('stock_movements').delete().eq('product_id', productId)
    await admin.from('product_variants').delete().eq('product_id', productId)
    await admin.from('products').delete().eq('id', productId)
  })

  it('a shopper reads a flavour with its picture', async () => {
    const anon = createClient(URL, ANON, { global: { headers: { 'x-tenant': TEST_TENANT } }, auth: { persistSession: false } })
    const { data, error } = await anon.from('products').select('category, product_variants(label, image_url, stock_quantity)').eq('id', productId).single()
    expect(error).toBeNull()
    expect(data).toEqual({ category: 'shisha', product_variants: [{ label: 'Mint', image_url: 'https://example.com/mint.png', stock_quantity: 5 }] })
  })

  it('an unknown category is still refused', async () => {
    const r = await admin.from('products').insert({ name: 'Vitest Bad', slug: testSlug('badcat'), price: 100, category: 'vapes', stock_quantity: 0, tenant: TEST_TENANT })
    expect(r.error?.message).toMatch(/category/)
  })
})
