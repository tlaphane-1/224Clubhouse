/**
 * Live-DB contract test for 20261210130000_auto_clock_out.
 *
 *   A store with tenants.auto_clock_out_hour set (E420: 4, i.e. 04:00 in
 *   South Africa) has every shift still open at that hour closed AT that
 *   hour and marked auto_closed, so a forgotten clock-out never runs on.
 *   auto_clock_out(tenant, hour, now) does one store; the hourly cron job
 *   runs auto_clock_out_all(), which does every store that has an hour set.
 *
 *   Test shifts start in January 2026, so a run with a January "now" only
 *   ever reaches them, never another test file's shifts.
 *
 *   npm run test:local -- src/__tests__/autoClockOut.contract.test.js
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
  serviceClient, probeMigration, describeGate, mustSucceed, ensureTestTenant, TEST_TENANT,
  ensureShopTenant, SHOP_TENANT, createTenantUser, signInClient, deleteTestUsers, TEST_PASSWORD,
} from './helpers/liveFixtures.js'

const gate = await probeMigration({
  migration: '20261210130000_auto_clock_out',
  label: 'tenants.auto_clock_out_hour',
  probe: () => serviceClient().from('tenants').select('auto_clock_out_hour').limit(1),
})
const SKIP = !gate.applied
describeGate('Auto clock-out contract', gate)

const sast = (s) => new Date(`${s}+02:00`).toISOString()

describe.skipIf(SKIP)('Auto clock-out contract', () => {
  const admin = SKIP ? null : serviceClient()
  const u = {}
  let cashier

  const openShift = async (user, tenant, startedAt) => mustSucceed('shift', await admin.from('shifts').insert({
    tenant, user_id: user.id, started_at: startedAt, ended_at: null, selfie_path: 'vitest/ac.jpg',
  }).select('id').single()).id

  const shift = async (id) => mustSucceed('read shift', await admin.from('shifts')
    .select('ended_at, auto_closed').eq('id', id).single())

  beforeAll(async () => {
    await ensureTestTenant(admin)
    await ensureShopTenant(admin)
    for (const label of ['a', 'b', 'c']) u[label] = await createTenantUser(admin, `ac-${label}`, SHOP_TENANT)
    u.other = await createTenantUser(admin, 'ac-other', TEST_TENANT)
    mustSucceed('staff a', await admin.from('staff_members').insert({ user_id: u.a.id, tenant: SHOP_TENANT, full_name: 'Vitest Ac a' }))
    cashier = await signInClient(u.a.email, TEST_PASSWORD, { tenant: SHOP_TENANT })
  })

  afterAll(async () => {
    if (!admin) return
    const ids = Object.values(u).map(x => x.id)
    await admin.from('shifts').delete().in('user_id', ids)
    await admin.from('staff_members').delete().in('user_id', ids)
    await deleteTestUsers(admin, ...ids)
  })

  it('closes a shift still open at 04:00 at exactly 04:00, marked auto_closed', async () => {
    const id = await openShift(u.a, SHOP_TENANT, sast('2026-01-01T10:00:00'))
    const { data, error } = await admin.rpc('auto_clock_out', { p_tenant: SHOP_TENANT, p_hour: 4, p_now: sast('2026-01-02T05:00:00') })
    expect(error).toBeNull()
    expect(data).toBeGreaterThanOrEqual(1)
    const s = await shift(id)
    expect(Date.parse(s.ended_at)).toBe(Date.parse(sast('2026-01-02T04:00:00')))
    expect(s.auto_closed).toBe(true)
  })

  it('before 04:00 a shift that started after the last 04:00 stays open', async () => {
    const id = await openShift(u.b, SHOP_TENANT, sast('2026-01-05T22:00:00'))
    const { error } = await admin.rpc('auto_clock_out', { p_tenant: SHOP_TENANT, p_hour: 4, p_now: sast('2026-01-06T03:30:00') })
    expect(error).toBeNull()
    expect(await shift(id)).toMatchObject({ ended_at: null, auto_closed: false })
  })

  it('a missed run still closes at the 04:00 mark, not at the time it ran', async () => {
    const id = await openShift(u.c, SHOP_TENANT, sast('2026-01-10T12:00:00'))
    await admin.rpc('auto_clock_out', { p_tenant: SHOP_TENANT, p_hour: 4, p_now: sast('2026-01-11T09:15:00') })
    expect(Date.parse((await shift(id)).ended_at)).toBe(Date.parse(sast('2026-01-11T04:00:00')))
  })

  it("never touches another store's shifts", async () => {
    const id = await openShift(u.other, TEST_TENANT, sast('2026-01-01T10:00:00'))
    await admin.rpc('auto_clock_out', { p_tenant: SHOP_TENANT, p_hour: 4, p_now: sast('2026-01-02T05:00:00') })
    expect(await shift(id)).toMatchObject({ ended_at: null, auto_closed: false })
  })

  it('Explosive 420 closes at 04:00; 224 has no automatic clock-out', async () => {
    const { data } = await admin.from('tenants').select('slug, auto_clock_out_hour').in('slug', ['explosive420', '224clubhouse'])
    const hour = Object.fromEntries(data.map(t => [t.slug, t.auto_clock_out_hour]))
    if ('explosive420' in hour) expect(hour.explosive420).toBe(4)
    if ('224clubhouse' in hour) expect(hour['224clubhouse']).toBeNull()
  })

  it('NEGATIVE: a signed-in cashier cannot run the clock-out', async () => {
    expect((await cashier.rpc('auto_clock_out', { p_tenant: SHOP_TENANT, p_hour: 4, p_now: sast('2026-01-02T05:00:00') })).error).not.toBeNull()
    expect((await cashier.rpc('auto_clock_out_all')).error).not.toBeNull()
  })
})
