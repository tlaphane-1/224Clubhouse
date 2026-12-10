/**
 * Shared plumbing for the live-DB contract suites (Layers 1 + 2).
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS — the flakiness this file fixes
 * ---------------------------------------------------------------------------
 * Every contract suite used to name its fixtures with FIXED, run-independent
 * identifiers: `vitest+cod@example.com`, slug `vitest-restock-product`, event
 * titles `Vitest Event —%`, code `VITEST-DISCOUNT`. Each suite then opened its
 * `beforeAll` by DELETING everything matching those names, to clear leftovers
 * from a previous crashed run.
 *
 * That is safe for one run at a time and catastrophic for two. If a second
 * vitest process is alive — a colleague running the suite, CI overlapping a
 * local run, or (the common case here) an ORPHANED worker left behind when a
 * previous run was Ctrl-C'd or killed by a CI/shell timeout — then run B's
 * `beforeAll` purge deletes run A's live fixtures mid-test: the auth user A is
 * signed in as, the product A is ordering, the events A is reserving. A then
 * fails in scattered, irreproducible ways, and because the two runs also block
 * each other on row locks, durations balloon from ~10s per file to 40-50s.
 * Orphaned workers survive for a long time (one was measured holding an open
 * `DELETE /events` for 46 minutes), so a single interrupted run poisons every
 * run after it — which is exactly why the failures showed up "back to back"
 * and never in a single file run on its own.
 *
 * The fix is namespacing, not retries: every mutable fixture a suite creates is
 * tagged with RUN_TAG, unique to this process. Two runs can no longer see, let
 * alone delete, each other's rows. Nothing is purged by prefix at suite start.
 *
 * Leftovers from crashed runs are reaped instead by `sweepStaleFixtures`, run
 * ONCE per vitest run from `test/globalSetup.mjs`, and only against rows older
 * than STALE_AFTER_MS. A live run finishes in ~70s, so the sweeper can never
 * race a concurrent run's fixtures.
 *
 * ---------------------------------------------------------------------------
 * WHAT WAS RULED OUT
 * ---------------------------------------------------------------------------
 * GoTrue rate limiting. Measured directly: 6 admin `createUser` + 14
 * consecutive `signInWithPassword` calls against this project all returned 200
 * in ~300ms each, with no 429 and no rate-limit headers. Auth throughput is not
 * the constraint. `createTestUser` still backs off on 429 because a shared
 * project could hit the limit later, but that is insurance, not the fix.
 */
import { describe, it } from 'vitest'
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'

export const URL =
  process.env.SUPABASE_URL ||
  process.env.VITE_SUPABASE_URL ||
  'https://aogdkqczvlffgydgxsmz.supabase.co'
export const ANON = process.env.VITE_SUPABASE_ANON_KEY
export const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY
export const KEYS_MISSING = !ANON || !SERVICE

/**
 * Unique per test process. Vitest gives every test file its own worker, so this
 * isolates suite-from-suite as well as run-from-run. Lowercase base36 + random
 * bytes: legal in an email local part, a slug, an event title and a coupon code
 * alike, so one tag can namespace every fixture type.
 */
export const RUN_TAG = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`

// Prefixes the sweeper matches on. Deliberately narrow: no seeded product slug,
// event title or discount code begins with any of these (verified against the
// live project), so the sweeper can never touch real data.
export const EMAIL_PREFIX = 'vitest+'
export const SLUG_PREFIX = 'vitest-'
export const EVENT_TITLE_PREFIX = 'Vitest Event '
export const CODE_PREFIX = 'VITEST-'

/** A password that satisfies the project's minimum length. Not a secret. */
export const TEST_PASSWORD = 'vitest-fixture-7k2!Local'

export const testEmail = (label) => `${EMAIL_PREFIX}${label}-${RUN_TAG}@example.com`
export const testSlug = (label) => `${SLUG_PREFIX}${label}-${RUN_TAG}`
export const testEventTitle = (name) => `${EVENT_TITLE_PREFIX}${RUN_TAG} — ${name}`
export const testCode = (label) => `${CODE_PREFIX}${label}-${RUN_TAG}`.toUpperCase()

// ---------------------------------------------------------------------------
// Stalled-request guard
// ---------------------------------------------------------------------------

/**
 * WHY: the remaining contract-run flake was not load. Files already run
 * serially (vite.config.js `fileParallelism: false`). Measured 2026-10-02 with
 * ~5,000 anon calls to get_order_tracking (a one-row indexed lookup): p50
 * ~200ms, p99 <0.9s. Every few minutes, though, a network-path event freezes
 * EVERY in-flight request from this machine at once. Four independent probe
 * processes all stalled at the same moment. The frozen requests still reach the
 * server and complete, but only after 70-74s (seven samples, all successful).
 * The next request then opens a new connection and is fast again.
 * supabase-js sets no request timeout, so a frozen call sat there until vitest
 * killed the test (20s) or hook (30s). A 50-70s run usually overlaps one event,
 * which is the "one or two random timeouts" failure.
 *
 * Handling, per request:
 *   - Safe to repeat -> abandon after READ_TIMEOUT_MS and retry on a fresh
 *     request, which recovers in ~8s. READ_TIMEOUT_MS is 2x the slowest healthy
 *     response observed (3.9s, see vite.config.js), so real answers are never
 *     cut off. "Safe" means:
 *       * GET/HEAD/PUT/PATCH/DELETE: idempotent by HTTP semantics. PostgREST's
 *         filtered PATCH/DELETE converge on the same end state.
 *       * POST /auth/v1/token: a second sign-in mints a second session, no
 *         state the tests assert on.
 *       * POST /rest/v1/rpc/<fn> for functions declared STABLE/IMMUTABLE in
 *         the migrations (they cannot write).
 *   - Anything else (inserts, write RPCs like place_cod_order, admin
 *     createUser) is NEVER retried. A frozen write HAS reached the server:
 *     abandoning a frozen createUser and re-sending it returned email_exists.
 *     A retry would either fail spuriously or, in a NEGATIVE test, hand back a
 *     duplicate-key error that could pass for the denial the test expects and
 *     hide a regression. So writes wait the freeze out, capped at
 *     WRITE_TIMEOUT_MS so a true hang still fails with a legible TimeoutError.
 *     Most PostgREST freezes measured 63-74s, under the cap, but one write
 *     (reserve_event_seats) exceeded 90s. Auth freezes run longer (116s, and
 *     one >200s). A frozen createUser that hits the cap is made safe in
 *     createTestUser, which adopts its own account instead of failing on
 *     email_exists. Other writes that outlast the cap still fail: a KNOWN
 *     residual flake, rarer than before, now named by a [stall-guard] warning.
 *     vite.config.js sizes testTimeout/hookTimeout to fit one capped wait.
 * Retries only ever replace an attempt that got no response. They never touch
 * a response that arrived, so no assertion is weakened.
 */
const READ_TIMEOUT_MS = 8000
const WRITE_TIMEOUT_MS = 90000
const READ_ATTEMPTS = 3
const READ_ONLY_RPCS = new Set([
  'get_order_tracking', 'discount_newsletter_fixes_applied',
  // Phase-2 tenancy helpers, all STABLE/IMMUTABLE (20261102110000, 20261102130000).
  'current_tenant', 'default_tenant', 'tenant_min_age', 'tenant_order_prefix',
  'tenancy_applied', 'is_admin',
])
const IDEMPOTENT_METHODS = new Set(['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE'])

const safeToRepeat = (url, method) => {
  if (IDEMPOTENT_METHODS.has(method)) return true
  // globalThis: this module exports its own `URL` (the project URL string).
  const { pathname } = new globalThis.URL(url)
  if (pathname === '/auth/v1/token') return true
  const rpc = pathname.match(/^\/rest\/v1\/rpc\/([^/]+)$/)
  return Boolean(rpc && READ_ONLY_RPCS.has(rpc[1]))
}

async function stallGuardedFetch(input, init = {}) {
  const url = typeof input === 'string' ? input : input.url
  const method = (init.method ?? input.method ?? 'GET').toUpperCase()
  const repeatable = safeToRepeat(url, method)
  const attempts = repeatable ? READ_ATTEMPTS : 1
  const timeoutMs = repeatable ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS
  for (let i = 1; ; i++) {
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    const started = Date.now()
    const logIfSlow = (outcome) => {
      const ms = Date.now() - started
      if (ms >= READ_TIMEOUT_MS) {
        console.warn(`[stall-guard] ${method} ${new globalThis.URL(url).pathname} attempt ${i}: ${outcome} after ${(ms / 1000).toFixed(1)}s`)
      }
    }
    try {
      const res = await fetch(input, { ...init, signal })
      logIfSlow(`HTTP ${res.status}`)
      return res
    } catch (err) {
      logIfSlow(err.name)
      // Only OUR timeout is retried. A caller's abort or a real network error
      // goes straight back to supabase-js, unchanged.
      if (!timeout.aborted || init.signal?.aborted || i >= attempts) throw err
    }
  }
}

/** Client options for every live-DB suite: no session persistence, stall guard. */
export const liveClientOptions = {
  auth: { autoRefreshToken: false, persistSession: false },
  global: { fetch: stallGuardedFetch },
}
export const anonClient = () => createClient(URL, ANON, liveClientOptions)
export const serviceClient = () => createClient(URL, SERVICE, liveClientOptions)

// ---------------------------------------------------------------------------
// Error classification
// ---------------------------------------------------------------------------

/**
 * PostgREST/Postgres codes that mean "the thing this probe looked for is not
 * in the schema" — i.e. the migration genuinely has not been pushed yet. Codes
 * confirmed empirically against this project (see the probe transcript in the
 * flakiness investigation): PGRST205 missing table, PGRST202 missing function,
 * PGRST200 missing relationship, 42703 missing column, 42P01/42883 the raw
 * Postgres equivalents when the request reaches the database.
 *
 * Anything NOT in this set — a transport error, a 5xx, an invalid API key — is
 * a BROKEN probe, and must never be reported as "migration not applied".
 */
const MIGRATION_ABSENT_CODES = new Set([
  'PGRST200', 'PGRST202', 'PGRST205', '42703', '42P01', '42883',
])

const isTransient = (err) => {
  if (!err) return false
  const status = err.status ?? err.statusCode
  if (status === 429 || (status >= 500 && status < 600)) return true
  const msg = `${err.message ?? ''} ${err.cause?.message ?? ''}`
  return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|network|timeout|rate limit/i.test(msg)
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * Run a Supabase call with bounded exponential backoff, retrying ONLY transport
 * failures, 429s and 5xx. A clean application error (RLS denial, constraint
 * violation, missing table) is returned immediately — retrying those would hide
 * exactly the contract failures these suites exist to catch.
 *
 * `fn` is expected to resolve to a Supabase `{ data, error }` result; a thrown
 * transport error is caught and retried too.
 */
export async function withRetry(label, fn, { attempts = 4, baseDelayMs = 400 } = {}) {
  let last
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(baseDelayMs * 2 ** (i - 1))
    try {
      const result = await fn()
      if (!isTransient(result?.error)) return result
      last = result.error
    } catch (thrown) {
      if (!isTransient(thrown)) throw thrown
      last = thrown
    }
  }
  return { data: null, error: last, exhaustedRetries: true, label }
}

/**
 * Turn a Supabase `{ error }` result into a legible throw.
 *
 * `beforeAll` used to assert with `expect(err).toBeNull()`, which reports
 * "expected { code: '23505', ... } to be null" and leaves the reader to work
 * out which of a dozen setup calls blew up. In a deploy gate the hook that
 * failed and why has to be readable at a glance.
 */
export function mustSucceed(label, result) {
  if (result?.error) {
    const e = result.error
    throw new Error(
      `[setup] ${label} failed: ${e.message ?? e}` +
      `${e.code ? ` (code ${e.code})` : ''}${e.details ? ` — ${e.details}` : ''}` +
      `${result.exhaustedRetries ? ' [retries exhausted]' : ''}`,
    )
  }
  return result.data
}

// ---------------------------------------------------------------------------
// Migration gating
// ---------------------------------------------------------------------------

/**
 * Decide whether a migration is live, and — critically — tell "not pushed yet"
 * apart from "the probe itself broke".
 *
 * The old form was `MIGRATED = !error`, which collapsed both cases into a
 * silent skip. A transient network blip during module load therefore made a
 * whole suite report "skipped (migration not applied — run `supabase db push`)"
 * and the run go GREEN having tested nothing. In a deploy gate that is worse
 * than a failure: it is a false all-clear on the exact security contracts
 * (RLS, admin-only RPCs, server-side pricing) the gate exists to protect.
 *
 * Returns `{ applied, broken, reason }`. `broken` must be surfaced as a FAILING
 * test — see `describeGate`.
 */
export async function probeMigration({ migration, label, probe }) {
  if (KEYS_MISSING) {
    return {
      applied: false,
      broken: false,
      reason: 'need VITE_SUPABASE_ANON_KEY + SUPABASE_SERVICE_ROLE_KEY',
    }
  }
  return classifyProbeResult(await withRetry(`probe ${label}`, probe), { migration, label })
}

/**
 * The decision `probeMigration` turns a probe result into. Split out so the
 * three-way outcome can be regression-tested without a live database — see
 * `migrationGate.unit.test.js`. Getting this wrong is what let a broken probe
 * masquerade as a pending migration and pass a deploy gate.
 */
export function classifyProbeResult(result, { migration, label }) {
  if (!result.error) return { applied: true, broken: false, reason: '' }

  if (MIGRATION_ABSENT_CODES.has(result.error.code)) {
    return {
      applied: false,
      broken: false,
      reason: `migration ${migration} not applied — run \`supabase db push\` (probe: ${result.error.message})`,
    }
  }

  return {
    applied: false,
    broken: true,
    reason:
      `the ${label} migration probe could not be answered, so this suite could not ` +
      `establish whether migration ${migration} is live. This is NOT a "migration ` +
      `not pushed" skip — setup broke. Probe error: ${result.error.message}` +
      `${result.error.code ? ` (code ${result.error.code})` : ''}` +
      `${result.exhaustedRetries ? ' [retries exhausted]' : ''}`,
  }
}

/**
 * Register the two diagnostic describe blocks every gated suite needs:
 *
 *   - a BROKEN block that FAILS, so a suite that skipped because setup broke is
 *     visibly different from one that skipped because a migration is pending;
 *   - a skipped-for-a-good-reason block that just states the reason.
 *
 * Call once per gated suite, alongside the real `describe.skipIf(SKIP)`.
 */
export function describeGate(suiteName, gate) {
  describe.skipIf(!gate.broken)(`${suiteName} — SETUP BROKEN`, () => {
    it('fails loudly rather than skipping silently', () => {
      throw new Error(gate.reason)
    })
  })

  describe.skipIf(gate.applied || gate.broken)(`${suiteName} skipped (${gate.reason})`, () => {
    it('reminds devs why this suite did not run', () => {})
  })
}

// ---------------------------------------------------------------------------
// Account provisioning
// ---------------------------------------------------------------------------

/**
 * Create a confirmed, run-tagged customer account and return its id + email.
 *
 * Email confirmation is ON in this project, so accounts are minted with the
 * service-role admin API rather than by clicking a link. The address carries
 * RUN_TAG, so a concurrent run cannot collide with or delete this account —
 * which is the whole point (see the file header).
 *
 * Backs off on 429 via `withRetry`. Measurement says this project does not rate
 * limit at the volume these suites generate, but the backoff costs nothing and
 * covers a busier project later.
 *
 * A retried createUser can come back `email_exists`. During a network freeze
 * (see the stalled-request guard) the first attempt reaches the server and
 * creates the account, but its response is lost. This was seen in 2 of 5
 * runs on 2026-10-02. The address carries this process's RUN_TAG, so after a
 * retry an existing account with exactly this email can only be our own first
 * attempt: adopt it. On a FIRST attempt, email_exists is still a hard failure.
 */
export async function createTestUser(admin, label) {
  const email = testEmail(label)
  let attempts = 0
  const result = await withRetry(`createUser ${email}`, () => {
    attempts++
    return admin.auth.admin.createUser({ email, password: TEST_PASSWORD, email_confirm: true })
  })
  if (attempts > 1 && result.error?.code === 'email_exists') {
    const id = await findUserIdByEmail(admin, email)
    if (id) {
      await giveAdultProfile(admin, id)
      return { id, email }
    }
  }
  const data = mustSucceed(`create test account ${email}`, result)
  await giveAdultProfile(admin, data.user.id)
  return { id: data.user.id, email }
}

/**
 * Since 20261008120000 place_cod_order refuses accounts without a 21+ date of
 * birth on record, so every fixture account gets one (the age-verification
 * suite deletes it where it needs a bare account). Before that migration is
 * pushed the table doesn't exist — only that error is ignored.
 */
export async function giveAdultProfile(admin, userId) {
  const { error } = await admin
    .from('customer_profiles')
    .upsert({ user_id: userId, date_of_birth: '1990-01-01' }, { onConflict: 'user_id' })
  if (error && !['PGRST205', '42P01'].includes(error.code)) {
    throw new Error(`adult profile for ${userId}: ${error.message}`)
  }
}

/** The id of the auth user with exactly this email, or null. Pages through listUsers. */
export async function findUserIdByEmail(admin, email) {
  for (let page = 1; ; page++) {
    const data = mustSucceed(`look up ${email}`, await withRetry(`listUsers ${page}`, () =>
      admin.auth.admin.listUsers({ page, perPage: 1000 }),
    ))
    const users = data?.users ?? []
    const hit = users.find((u) => u.email === email)
    if (hit || users.length < 1000) return hit?.id ?? null
  }
}

/** Sign a client in as a previously-created test account. */
/**
 * Give a test account a PENDING membership application. Since 20261001120000,
 * place_cod_order refuses a second (non-cancelled) order from an account that
 * hasn't applied for membership — suites that place several orders with one
 * buyer need this. Pending (not active) on purpose: an ACTIVE member gets free
 * delivery, which would change the totals those suites assert. Callers delete
 * memberships by email in afterAll (user_id is ON DELETE SET NULL).
 */
export async function grantPendingMembership(admin, user) {
  mustSucceed(`pending membership for ${user.email}`, await admin.from('memberships').insert({
    user_id: user.id,
    full_name: 'Vitest Member',
    email: user.email,
    phone: '0000000000',
    date_of_birth: '1990-01-01',
    tier: 'daily',
    amount: 1000,
    status: 'pending',
    starts_at: null,
  }))
}

export async function signInAs(client, email) {
  const result = await withRetry(`signIn ${email}`, () =>
    client.auth.signInWithPassword({ email, password: TEST_PASSWORD }),
  )
  mustSucceed(`sign in as ${email}`, result)
}

// ---------------------------------------------------------------------------
// Tenancy helpers (phase 2)
// ---------------------------------------------------------------------------

/**
 * The second tenant every phase-2 suite uses to prove isolation. It is created
 * by tests, never by a migration, and stays `active: false` so it can never
 * serve real traffic. Rows in later suites reference it by FK, so nothing
 * deletes it afterwards.
 */
export const TEST_TENANT = 'vitest-b'

/**
 * Idempotent: several describes call it. Upserts on the slug so a second call
 * (or a leftover row from an earlier run) converges on the same values.
 */
export async function ensureTestTenant(admin) {
  mustSucceed('ensure test tenant', await withRetry('ensureTestTenant', () =>
    admin.from('tenants').upsert({
      slug: TEST_TENANT,
      name: 'Vitest B',
      order_prefix: 'VTB',
      min_age: 18,
      active: false,
    }, { onConflict: 'slug' }),
  ))
}

/**
 * A store whose cashiers run the shop (tenants.staff_run_shop = true), like E420.
 * Separate from TEST_TENANT on purpose: other suites assert that plain staff of
 * vitest-b are refused admin writes, which this flag would change.
 */
export const SHOP_TENANT = 'vitest-shop'

export async function ensureShopTenant(admin) {
  mustSucceed('ensure shop tenant', await withRetry('ensureShopTenant', () =>
    admin.from('tenants').upsert({
      slug: SHOP_TENANT,
      name: 'Vitest Shop',
      order_prefix: 'VTS',
      min_age: 18,
      active: false,
      upload_folder: SHOP_TENANT,
      staff_run_shop: true,
    }, { onConflict: 'slug' }),
  ))
}

/** An anonymous client that sends `x-tenant: <slug>` on every request. */
export const tenantClient = (slug) =>
  createClient(URL, ANON, {
    ...liveClientOptions,
    global: { ...liveClientOptions.global, headers: { 'x-tenant': slug } },
  })

/**
 * Write a user's customer_profiles row with an explicit tenant. Since
 * 20261102140000 place_cod_order reads only the CURRENT store's profile, so a
 * vitest-b user needs a vitest-b row; giveAdultProfile leaves the column to its
 * default (224clubhouse for the service role) and stays that way for the 224
 * suites. The service role bypasses RLS, so any date of birth can be written
 * (set_date_of_birth would refuse an under-age one).
 */
export async function giveTenantProfile(admin, userId, tenant, dateOfBirth = '1990-01-01') {
  mustSucceed(`profile for ${userId} in ${tenant}`, await withRetry(`profile ${userId}`, () =>
    admin.from('customer_profiles').upsert(
      { user_id: userId, date_of_birth: dateOfBirth, tenant },
      { onConflict: 'user_id' },
    ),
  ))
}

/** ISO date (YYYY-MM-DD) exactly `n` years before today, in UTC. */
export const yearsAgoIso = (n) => {
  const d = new Date()
  d.setUTCFullYear(d.getUTCFullYear() - n)
  return d.toISOString().slice(0, 10)
}

/**
 * Like createTestUser, but the account's `app_metadata.tenant` is set, so the
 * JWT it signs in with carries the claim `current_tenant()` trusts over any
 * header. Gets an adult profile in that same tenant (giveTenantProfile).
 *
 * The tenant goes in BOTH metadata objects. GoTrue's admin createUser inserts
 * the auth.users row with user_metadata but without the custom app_metadata
 * (that arrives in a later UPDATE), so the BEFORE INSERT stamp
 * (20261102160000) and profile_from_signup only see the store through
 * user_metadata.tenant. app_metadata must carry the tenant as well: when
 * createUser is given app_metadata at all, its later UPDATE rewrites the
 * column from GoTrue's own copy (which never saw the stamp) plus what was
 * passed, so a stamp the passed object does not repeat is lost.
 */
export async function createTenantUser(admin, label, tenant) {
  const email = testEmail(label)
  let attempts = 0
  const result = await withRetry(`createUser ${email}`, () => {
    attempts++
    return admin.auth.admin.createUser({
      email,
      password: TEST_PASSWORD,
      email_confirm: true,
      user_metadata: { tenant },
      app_metadata: { tenant },
    })
  })
  if (attempts > 1 && result.error?.code === 'email_exists') {
    // Same adoption rule as createTestUser: a retry that finds our own
    // RUN_TAG address means the first attempt landed and only its reply was lost.
    const id = await findUserIdByEmail(admin, email)
    if (id) {
      await giveTenantProfile(admin, id, tenant)
      return { id, email }
    }
  }
  const data = mustSucceed(`create tenant account ${email}`, result)
  await giveTenantProfile(admin, data.user.id, tenant)
  return { id: data.user.id, email }
}

/**
 * A new client signed in as `email`, optionally sending `x-tenant` on every
 * request (a signed-in user's JWT claim still wins over the header).
 */
export async function signInClient(email, password, { tenant } = {}) {
  const client = createClient(URL, ANON, {
    ...liveClientOptions,
    global: {
      ...liveClientOptions.global,
      ...(tenant ? { headers: { 'x-tenant': tenant } } : {}),
    },
  })
  mustSucceed(`sign in as ${email}`, await withRetry(`signIn ${email}`, () =>
    client.auth.signInWithPassword({ email, password }),
  ))
  return client
}

/** Delete a run's accounts. Safe to call with nulls. */
export async function deleteTestUsers(admin, ...ids) {
  for (const id of ids) {
    if (id) await admin.auth.admin.deleteUser(id).catch(() => {})
  }
}

// ---------------------------------------------------------------------------
// Stale-fixture sweeper (runs once per vitest run, from test/globalSetup.mjs)
// ---------------------------------------------------------------------------

/**
 * A run completes in ~70s. Anything vitest-tagged and older than this is from a
 * crashed or killed run and is safe to delete; anything newer might belong to a
 * run happening right now, so it is left alone.
 */
export const STALE_AFTER_MS = 30 * 60 * 1000

/**
 * Reap fixtures left behind by crashed runs, so the live project does not
 * accumulate test rows. This replaces the per-suite prefix purges that caused
 * the cross-run interference — it is age-bounded, so it cannot touch a live
 * run's data, and it runs once per vitest run instead of six times.
 *
 * Test ORDERS in particular must never be left behind: admin/Dashboard.jsx
 * derives Total Orders, delivered revenue, outstanding total and pending count
 * straight from the orders table, so a stray test order would show up as a real
 * sale in the owner's dashboard.
 *
 * Returns a summary for logging. Never throws — housekeeping must not red a run.
 */
export async function sweepStaleFixtures(admin, { olderThanMs = STALE_AFTER_MS } = {}) {
  const cutoff = new Date(Date.now() - olderThanMs).toISOString()
  const swept = []

  const purge = async (name, build) => {
    try {
      const { error } = await build()
      if (error && !MIGRATION_ABSENT_CODES.has(error.code)) {
        swept.push(`${name}: ${error.message}`)
      }
    } catch (e) {
      swept.push(`${name}: ${e.message}`)
    }
  }

  // Child rows first where a cascade is not guaranteed.
  await purge('event_reservations', () =>
    admin.from('event_reservations').delete().like('email', `${EMAIL_PREFIX}%`).lt('created_at', cutoff))
  await purge('orders', () =>
    admin.from('orders').delete().like('customer_email', `${EMAIL_PREFIX}%`).lt('created_at', cutoff))
  await purge('memberships', () =>
    admin.from('memberships').delete().like('email', `${EMAIL_PREFIX}%`).lt('created_at', cutoff))
  await purge('events', () =>
    admin.from('events').delete().like('title', `${EVENT_TITLE_PREFIX}%`).lt('created_at', cutoff))
  await purge('products', () =>
    admin.from('products').delete().like('slug', `${SLUG_PREFIX}%`).lt('created_at', cutoff))
  await purge('discount_codes', () =>
    admin.from('discount_codes').delete().like('code', `${CODE_PREFIX}%`).lt('created_at', cutoff))
  await purge('newsletter_subscribers', () =>
    admin.from('newsletter_subscribers').delete().like('email', `${EMAIL_PREFIX}%`).lt('subscribed_at', cutoff))

  // Auth users last: admin_users.id cascades from auth.users, so deleting a
  // stale test admin also drops the grant the restock suite made.
  let users = 0
  try {
    const { data } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const cutoffMs = Date.now() - olderThanMs
    for (const u of data?.users ?? []) {
      if (!u.email?.startsWith(EMAIL_PREFIX)) continue
      if (new Date(u.created_at).getTime() >= cutoffMs) continue
      await admin.auth.admin.deleteUser(u.id)
      users++
    }
  } catch (e) {
    swept.push(`auth users: ${e.message}`)
  }

  return { cutoff, staleUsersDeleted: users, problems: swept }
}
