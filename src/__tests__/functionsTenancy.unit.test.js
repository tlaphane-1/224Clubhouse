/**
 * Static guards on Edge Functions that act for an admin's store.
 *
 * The service role carries no tenant claim, so with no x-tenant header
 * current_tenant() resolves to 224. A function that writes with a bare
 * serviceClient() on behalf of another store's admin therefore writes 224's
 * rows (OPEN_ITEMS.md, "must fix before a second store has an admin"). The
 * functions run on Deno and cannot be imported here, so these tests read the
 * source and pin the pattern that keeps each one in the caller's store.
 *
 *   npx vitest run src/__tests__/functionsTenancy.unit.test.js
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../..')
const source = (fn) =>
  readFileSync(path.join(ROOT, 'supabase/functions', fn, 'index.ts'), 'utf8').replace(/\r\n/g, '\n')

describe('admin-create-driver stays in the caller\'s store', () => {
  const src = source('admin-create-driver')

  it('resolves the caller\'s store from their JWT and refuses when it cannot', () => {
    expect(src).toMatch(/const tenant = await callerTenant\(authHeader\)/)
    expect(src).toMatch(/if \(!tenant\) return jsonResponse\(/)
  })

  it('creates the login in that store (user_metadata.tenant feeds stamp_user_tenant)', () => {
    expect(src).toMatch(/user_metadata: \{[^}]*\btenant\b[^}]*\}/)
    // app_metadata on createUser would replace the stamp (spec §11).
    expect(src).not.toMatch(/app_metadata:\s*\{/)
  })

  it('refuses to link an existing account that belongs to another store', () => {
    expect(src).toMatch(/existing\.tenant !== tenant/)
  })

  it('writes the drivers row for that store', () => {
    expect(src).toMatch(/const admin = serviceClient\(tenant\)/)
    expect(src).toMatch(/\.from\('drivers'\)[\s\S]*tenant \}/)
  })
})

describe("send-driver-welcome only emails a driver of the caller's store", () => {
  const src = source('send-driver-welcome')

  it("takes the store from an admin's JWT, or from the body only for the service-role key", () => {
    expect(src).toMatch(/if \(body\.tenant !== undefined\) \{\n\s+if \(!\(await callerIsServiceRole\(authHeader\)\)\) return jsonResponse\(\{ error: 'Not authorized' \}, 403\)/)
    expect(src).toMatch(/tenant = await callerTenant\(authHeader\)/)
    expect(src).toMatch(/if \(!tenant\) return jsonResponse\(/)
  })

  it('looks the driver up in that store and refuses a login stamped for another', () => {
    expect(src).toMatch(/\.from\('drivers'\)[\s\S]{0,120}\.eq\('tenant', tenant\)/)
    expect(src).toMatch(/if \(stamp !== tenant\) return jsonResponse\(/)
  })
})

describe('admin-create-driver emails the new driver', () => {
  const src = source('admin-create-driver')

  it('sends the welcome email for the caller\'s store and reports, not hides, a failure', () => {
    expect(src).toMatch(/storeFor\(tenant\)/)
    expect(src).toMatch(/sendDriverWelcome\(store, \{ email, fullName \}\)/)
    expect(src).toMatch(/return jsonResponse\(\{ success: true, userId, linkedExisting, welcomeEmail \}\)/)
  })
})

describe("admin-invite-staff stays in the caller's store", () => {
  const src = source('admin-invite-staff')

  it("resolves the caller's store from their JWT, admins only, and refuses when it cannot", () => {
    expect(src).toMatch(/callerIsAdmin\(authHeader\)/)
    expect(src).toMatch(/const tenant = await callerTenant\(authHeader\)/)
    expect(src).toMatch(/if \(!tenant\) return jsonResponse\(/)
  })

  it('creates the login in that store (user_metadata.tenant feeds stamp_user_tenant)', () => {
    expect(src).toMatch(/user_metadata: \{[^}]*\btenant\b[^}]*\}/)
    expect(src).not.toMatch(/app_metadata:\s*\{/)
  })

  it('refuses an existing account that belongs to another store', () => {
    expect(src).toMatch(/existing\.tenant !== tenant/)
  })

  it("adds the staff row and role through the CALLER's session, so the database's own admin + store checks apply", () => {
    expect(src).toMatch(/caller\.rpc\('admin_add_staff'/)
    expect(src).toMatch(/caller\.rpc\('admin_set_staff_role'/)
    expect(src).toMatch(/const caller = callerClient\(authHeader\)/)
    expect(src).not.toMatch(/\.from\('staff_members'\)/)
  })

  it('emails the invite in that store and reports, not hides, a failure', () => {
    expect(src).toMatch(/storeFor\(tenant\)/)
    expect(src).toMatch(/sendStaffInvite\(store, /)
    expect(src).toMatch(/return jsonResponse\(\{ success: true, userId, linkedExisting, inviteEmail \}\)/)
  })
})

describe('telegram-connect stays in the caller\'s store', () => {
  const src = source('telegram-connect')

  it('resolves the caller\'s store and refuses when it cannot', () => {
    expect(src).toMatch(/const tenant = await callerTenant\(authHeader\)/)
    expect(src).toMatch(/if \(!tenant\) return jsonResponse\(/)
  })

  it('never calls the Telegram RPCs without the store (that would be 224\'s settings)', () => {
    expect(src).not.toMatch(/serviceClient\(\)/)
    expect(src).toMatch(/serviceClient\(tenant\)\.rpc\('telegram_config'\)/)
    expect(src).toMatch(/const admin = serviceClient\(tenant\)/)
  })
})

// is_admin() only proves the caller administers THEIR store, so every function
// that lets an admin act on a record must also compare the caller's store.
describe('every admin-gated function checks the caller\'s store', () => {
  const fns = ['admin-create-driver', 'admin-invite-staff', 'geocode-order', 'send-driver-welcome', 'send-membership-email', 'send-payment-email', 'send-status-email', 'telegram-connect']

  // The Orders page sends these when a cashier of a run-the-shop store (E420)
  // changes an order, so they accept can_run_shop(); the rest stay admin-only.
  const shopFns = ['send-payment-email', 'send-status-email']

  it.each(fns)('%s resolves the caller\'s store', (fn) => {
    const src = source(fn)
    expect(src).toMatch(shopFns.includes(fn) ? /callerCanRunShop\(/ : /callerIsAdmin\(/)
    expect(src).toMatch(/callerTenant\(authHeader\)/)
  })

  it.each(shopFns)('%s no longer requires is_admin (cashiers of a run-the-shop store)', (fn) => {
    expect(source(fn)).not.toMatch(/callerIsAdmin\(/)
  })

  it('callerCanRunShop asks the database (can_run_shop) under the caller\'s JWT', () => {
    const shared = readFileSync(path.join(ROOT, 'supabase/functions/_shared/supabaseClients.ts'), 'utf8')
    expect(shared).toMatch(/export async function callerCanRunShop\(authHeader: string\)[\s\S]*?callerClient\(authHeader\)\.rpc\('can_run_shop'\)/)
  })

  it('geocode-order only lets an admin of the order\'s store read or write its map point', () => {
    const src = source('geocode-order')
    expect(src).toMatch(/\.select\('id, tenant,/)
    expect(src).toMatch(/\(await callerTenant\(authHeader\)\) === \(order\.tenant \|\| DEFAULT_STORE\)/)
  })
})
