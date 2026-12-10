import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { CART_KEY, CART_CLEAR_EVENT } from './cartReducer'
import { AuthContext } from './useAuth'
import { tenant, IN_STORE } from '../tenant'
import { accountBelongsHere, wrongStoreError } from '../utils/accountStore'

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [session, setSession] = useState(null)
  const [isAdmin, setIsAdmin] = useState(false)
  // Driver portal access (is_driver() — the drivers table under RLS). Like
  // isAdmin it only drives UI; the driver RPCs enforce it server-side.
  const [isDriver, setIsDriver] = useState(false)
  // Counter / shift access (is_staff() — staff_members, or the store's admin).
  // UI only; the shift and counter RPCs enforce it server-side.
  const [isStaff, setIsStaff] = useState(false)
  // Cashiers of a run-the-shop store (E420) may use Products, Orders, Dashboard,
  // Labels and the daily report (can_run_shop()). UI only; RLS enforces it.
  const [canRunShop, setCanRunShop] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let active = true

    // Resolve a promise to a fallback value if it doesn't settle in time, so a
    // stalled network request (common on mobile) can never hang the app.
    const withTimeout = (promise, ms, fallback) =>
      Promise.race([
        promise,
        new Promise(resolve => setTimeout(() => resolve(fallback), ms)),
      ])

    // Admin status is a SERVER-side boundary: the is_admin() RPC checks the
    // admin_users table under RLS. The client value only drives UI — RLS is
    // the real enforcement. Never trust a client-only allowlist.
    async function resolveAdmin(session) {
      if (!session?.user) return false
      try {
        const { data, error } = await supabase.rpc('is_admin')
        return !error && data === true
      } catch {
        return false
      }
    }

    async function resolveDriver(session) {
      if (!session?.user) return false
      try {
        const { data, error } = await supabase.rpc('is_driver')
        return !error && data === true
      } catch {
        return false
      }
    }

    // Only stores with the in-store system have staff; elsewhere skip the call.
    async function resolveStaff(session) {
      if (!session?.user || !IN_STORE) return false
      try {
        const { data, error } = await supabase.rpc('is_staff')
        return !error && data === true
      } catch {
        return false
      }
    }

    async function resolveShop(session) {
      if (!session?.user || !IN_STORE) return false
      try {
        const { data, error } = await supabase.rpc('can_run_shop')
        return !error && data === true
      } catch {
        return false
      }
    }

    // Initial load. `loading` is ALWAYS cleared (finally), and the admin check
    // is time-boxed, so the ProtectedRoute spinner can never spin forever — a
    // failed/slow check just falls back to "not admin" (bounce to login).
    async function init() {
      try {
        let { data: { session } } = await supabase.auth.getSession()
        // A stored session from another store's account (see accountStore.js)
        // is dropped on this site only: scope 'local' keeps it signed in on
        // its own store's site.
        if (session?.user && !accountBelongsHere(session.user, tenant.slug)) {
          await supabase.auth.signOut({ scope: 'local' })
          session = null
        }
        const [admin, driver, staff, shop] = await Promise.all([
          withTimeout(resolveAdmin(session), 8000, false),
          withTimeout(resolveDriver(session), 8000, false),
          withTimeout(resolveStaff(session), 8000, false),
          withTimeout(resolveShop(session), 8000, false),
        ])
        if (!active) return
        setSession(session)
        setUser(session?.user ?? null)
        setIsAdmin(admin)
        setIsDriver(driver)
        setIsStaff(staff)
        setCanRunShop(shop)
      } catch {
        if (active) setIsAdmin(false)
      } finally {
        if (active) setLoading(false)
      }
    }
    init()

    // This callback must NOT await Supabase calls. supabase-js runs some
    // callbacks (e.g. USER_UPDATED from updateUser) while holding its auth
    // lock, and any REST call needs that lock to read the token — awaiting
    // is_admin here deadlocked "set new password" forever. So: update the
    // session synchronously, and resolve admin status on the next tick.
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return
      // Another store's account (e.g. arriving from an email link): treat it
      // as signed out and drop it on the next tick (no awaiting in here).
      if (session?.user && !accountBelongsHere(session.user, tenant.slug)) {
        setSession(null)
        setUser(null)
        setIsAdmin(false)
        setIsDriver(false)
        setIsStaff(false)
        setCanRunShop(false)
        setTimeout(() => { supabase.auth.signOut({ scope: 'local' }) }, 0)
        return
      }
      setSession(session)
      // Token refreshes keep the same identity — no need to re-check admin.
      if (event === 'TOKEN_REFRESHED') return
      setUser(session?.user ?? null)
      if (!session?.user) {
        setIsAdmin(false)
        setIsDriver(false)
        setIsStaff(false)
        setCanRunShop(false)
        return
      }
      setTimeout(async () => {
        const [admin, driver, staff, shop] = await Promise.all([resolveAdmin(session), resolveDriver(session), resolveStaff(session), resolveShop(session)])
        if (active) {
          setIsAdmin(admin)
          setIsDriver(driver)
          setIsStaff(staff)
          setCanRunShop(shop)
        }
      }, 0)
    })

    return () => {
      active = false
      subscription.unsubscribe()
    }
  }, [])

  const signIn = async (email, password) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) throw error
    if (!accountBelongsHere(data.user, tenant.slug)) {
      await supabase.auth.signOut({ scope: 'local' })
      throw wrongStoreError(tenant.name)
    }
    setSession(data.session)
    setUser(data.user)
    // Resolve admin before returning so callers can navigate without racing
    // the async onAuthStateChange handler. Time-boxed + guarded so a slow/failed
    // admin check can't leave the login button hanging on "Signing In…".
    const timeBoxed = (rpc) => Promise.race([
      supabase.rpc(rpc),
      new Promise(resolve => setTimeout(() => resolve({ data: false }), 8000)),
    ]).then(res => res?.data === true, () => false)
    const [admin, driver, staff, shop] = await Promise.all([
      timeBoxed('is_admin'), timeBoxed('is_driver'),
      IN_STORE ? timeBoxed('is_staff') : false, IN_STORE ? timeBoxed('can_run_shop') : false,
    ])
    setIsAdmin(admin)
    setIsDriver(driver)
    setIsStaff(staff)
    setCanRunShop(shop)
    return { ...data, isAdmin: admin, isDriver: driver, isStaff: staff, canRunShop: shop }
  }

  // Email confirmation is ON in Supabase Auth, so signUp returns NO session —
  // the caller shows a "check your email" state. The confirmation link lands on
  // redirectTo with tokens in the URL hash; detectSessionInUrl (default) picks
  // them up and onAuthStateChange fires SIGNED_IN. Callers detect an
  // already-registered email via data.user?.identities?.length === 0 (Supabase
  // obfuscates that case to prevent account enumeration).
  // `data` becomes user metadata (e.g. date_of_birth, which a DB trigger copies
  // into customer_profiles for the server-side minimum-age check).
  // `tenant` is always sent: the stamp_user_tenant trigger reads
  // user_metadata.tenant to fix the account's store at creation (migration
  // 20261102160000); without it the account would belong to the default store.
  const signUp = async (email, password, { redirectTo, data: metadata } = {}) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        emailRedirectTo: redirectTo ?? window.location.origin + '/checkout',
        data: { ...metadata, tenant: tenant.slug },
      },
    })
    if (error) throw error
    return data
  }

  const resendConfirmation = async (email, { redirectTo } = {}) => {
    const { error } = await supabase.auth.resend({
      type: 'signup',
      email,
      options: { emailRedirectTo: redirectTo ?? window.location.origin + '/checkout' },
    })
    if (error) throw error
  }

  // Sends a password-recovery email. The link uses the default implicit flow:
  // it lands on /reset-password with tokens in the URL hash, which supabase-js
  // (detectSessionInUrl) exchanges for a recovery session automatically.
  // NOTE: the Supabase project's Auth redirect allowlist must include this
  // origin for redirectTo to be honoured (configured in the dashboard).
  const resetPassword = async (email) => {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: window.location.origin + '/reset-password',
    })
    if (error) throw error
  }

  // Set a new password for the current session's user — used by the
  // /reset-password page while a recovery session is active.
  const updatePassword = async (newPassword) => {
    const { error } = await supabase.auth.updateUser({ password: newPassword })
    if (error) throw error
  }

  const signOut = async () => {
    await supabase.auth.signOut()
    setIsAdmin(false)
    setIsDriver(false)
    setIsStaff(false)
    setCanRunShop(false)
    setUser(null)
    setSession(null)
    // Shared-device privacy: the cart must not survive sign-out. Clear the
    // persisted copy directly, and signal CartProvider (rendered below this
    // provider, so useCart isn't reachable here) to clear in-memory state.
    localStorage.removeItem(CART_KEY)
    window.dispatchEvent(new CustomEvent(CART_CLEAR_EVENT))
  }

  return (
    <AuthContext.Provider value={{ user, session, loading, signIn, signUp, resendConfirmation, resetPassword, updatePassword, signOut, isAdmin, isDriver, isStaff, canRunShop }}>
      {children}
    </AuthContext.Provider>
  )
}
