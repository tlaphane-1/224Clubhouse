import { renderStaffInvite, staffSignInPath } from './authEmail.ts'
import { sendStoreMail, type SendResult } from './mail.ts'
import type { Store } from './stores.ts'
import { serviceClient } from './supabaseClients.ts'

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? ''

/**
 * Emails a new staff member or manager their invite, in the store's branding.
 * The caller must already have checked that the person belongs to `store`.
 *
 * A new account gets a one-hour link to choose a password (generateLink only
 * mints it; the email goes out through sendStoreMail, not the auth hook). An
 * existing account gets the sign-in page: its password is left alone.
 * Throws when the link cannot be made or Resend refuses the message.
 */
export async function sendStaffInvite(
  store: Store,
  person: { email: string; fullName: string; role: 'staff' | 'manager'; existing: boolean },
): Promise<SendResult> {
  let link = `${store.siteUrl}${staffSignInPath(person.role)}`
  if (!person.existing) {
    const { data, error } = await serviceClient(store.slug).auth.admin.generateLink({
      type: 'recovery',
      email: person.email,
      options: { redirectTo: `${store.siteUrl}/reset-password` },
    })
    link = data?.properties?.action_link ?? ''
    if (error || !link) throw new Error(`Could not make the sign-in link: ${error?.message ?? 'no link returned'}`)
  }
  const email = renderStaffInvite(store, { link, fullName: person.fullName, role: person.role, existing: person.existing }, SUPABASE_URL)
  return sendStoreMail(store, { sender: 'hello', to: person.email, subject: email.subject, html: email.html })
}
