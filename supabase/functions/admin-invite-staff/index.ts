import { serve } from 'https://deno.land/std@0.177.0/http/server.ts'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'
import { callerClient, callerIsAdmin, callerTenant, serviceClient } from '../_shared/supabaseClients.ts'
import { DEFAULT_TENANT } from '../_shared/storeAlerts.ts'
import { storeFor } from '../_shared/stores.ts'
import { sendStaffInvite } from '../_shared/staffInvite.ts'

// Admin → Staff → Invite by email. An owner or manager types a name, an email
// and staff/manager; the person gets a branded email to choose a password.
//
// Creating an auth user needs the service role, so this runs server-side, and
// only for a caller whose JWT passes is_admin(). Everything happens in the
// CALLER's store (see admin-create-driver for why): an existing account from
// another store is refused, because one login belongs to one store.
//
// The staff row and the role are written through the CALLER's session
// (admin_add_staff, admin_set_staff_role), so the database's own admin and
// store checks decide, exactly as when the Staff page calls them directly.

interface Payload {
  email?: string
  fullName?: string
  role?: string
}

interface FoundUser {
  id: string
  tenant: string
}

async function findUserByEmail(email: string): Promise<FoundUser | null> {
  const admin = serviceClient()
  for (let page = 1; page <= 50; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    const hit = data.users.find(u => (u.email ?? '').toLowerCase() === email)
    if (hit) {
      // Accounts from before the store stamp were backfilled to 224 (20261102160000).
      const tenant = String(hit.app_metadata?.tenant ?? '') || DEFAULT_TENANT
      return { id: hit.id, tenant }
    }
    if (data.users.length < 1000) return null
  }
  return null
}

serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })

  try {
    const authHeader = req.headers.get('Authorization') ?? ''
    if (!authHeader) return jsonResponse({ error: 'Not authenticated' }, 401)
    if (!(await callerIsAdmin(authHeader))) return jsonResponse({ error: 'Not authorized' }, 403)
    const tenant = await callerTenant(authHeader)
    if (!tenant) return jsonResponse({ error: 'Could not work out your store' }, 500)
    const store = storeFor(tenant)
    if (!store) return jsonResponse({ error: `Unknown store ${tenant}` }, 500)

    const body: Payload = await req.json()
    const email = (body.email ?? '').trim().toLowerCase()
    const fullName = (body.fullName ?? '').trim()
    const role = body.role === 'manager' ? 'manager' : 'staff'

    if (!/^\S+@\S+\.\S+$/.test(email)) return jsonResponse({ error: 'Enter a valid email address' }, 400)
    if (!fullName || fullName.length > 80) return jsonResponse({ error: 'Enter their name (up to 80 characters)' }, 400)

    const existing = await findUserByEmail(email)
    let userId: string
    let linkedExisting = false

    if (existing) {
      if (existing.tenant !== tenant) {
        return jsonResponse({ error: 'That email already has an account with another store. Use a different email.' }, 409)
      }
      userId = existing.id
      linkedExisting = true
    } else {
      // user_metadata.tenant is what stamp_user_tenant reads at insert; passing
      // no app_metadata keeps GoTrue from overwriting that stamp afterwards.
      const { data, error } = await serviceClient(tenant).auth.admin.createUser({
        email,
        email_confirm: true, // the admin vouches for the address; the invite is the only email
        user_metadata: { full_name: fullName, tenant },
      })
      if (error || !data.user) return jsonResponse({ error: error?.message ?? 'Could not create the login' }, 400)
      userId = data.user.id
    }

    const caller = callerClient(authHeader)
    const { error: addError } = await caller.rpc('admin_add_staff', { p_email: email, p_full_name: fullName })
    if (addError) return jsonResponse({ error: addError.message }, 400)
    const { error: roleError } = await caller.rpc('admin_set_staff_role', { p_user_id: userId, p_role: role })
    if (roleError) return jsonResponse({ error: roleError.message }, 400)

    // They are on the team either way; a failed email is reported, not fatal,
    // and the admin can invite again to resend it.
    let inviteEmail: { sent: boolean; reason?: string }
    try {
      inviteEmail = await sendStaffInvite(store, { email, fullName, role, existing: linkedExisting })
    } catch (e) {
      console.error('[admin-invite-staff] invite email failed:', e)
      inviteEmail = { sent: false, reason: e instanceof Error ? e.message : String(e) }
    }

    return jsonResponse({ success: true, userId, linkedExisting, inviteEmail })
  } catch (e) {
    return jsonResponse({ error: e instanceof Error ? e.message : String(e) }, 500)
  }
})
