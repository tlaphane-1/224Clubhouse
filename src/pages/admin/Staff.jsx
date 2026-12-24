import { useEffect, useState } from 'react'
import { UserCheck, Plus, AlertTriangle, ChevronRight } from 'lucide-react'
import toast from 'react-hot-toast'
import AdminLayout from '../../components/admin/AdminLayout'
import Modal from '../../components/ui/Modal'
import StaffDetail from '../../components/admin/StaffDetail'
import { useStaffMembers, useInviteStaff, useSetStaffActive, useSetStaffRole } from '../../hooks/useStaff'
import { tenant, adminTitle, IN_STORE } from '../../tenant'

// Admin → Staff: the accounts that can use the counter tablet and clock in.
// "Invite by email" creates the account in this store if needed, adds them as
// staff or manager and emails them a link to choose a password
// (edge function admin-invite-staff). The counter never needs an admin login.

function InviteStaffForm({ onDone }) {
  const invite = useInviteStaff()
  const [form, setForm] = useState({ email: '', fullName: '', manager: false })
  const [error, setError] = useState('')
  const set = (k) => (e) => setForm(f => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const name = form.fullName.trim()
    try {
      const res = await invite.mutateAsync({ email: form.email.trim(), fullName: name, role: form.manager ? 'manager' : 'staff' })
      if (res?.inviteEmail?.sent === false) {
        toast.error(`${name} is added, but the email did not send${res.inviteEmail.reason ? `: ${res.inviteEmail.reason}` : ''}. Invite them again to resend it.`)
      } else {
        toast.success(res?.linkedExisting
          ? `${name} is added and has been emailed to sign in.`
          : `Invite sent. ${name} will get an email to choose a password.`)
      }
      onDone()
    } catch (err) {
      setError(err.message || 'Could not send the invite')
    }
  }

  const label = 'block text-muted text-xs uppercase tracking-widest mb-1.5'
  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label htmlFor="staff-name" className={label}>Name *</label>
        <input id="staff-name" className="input-base text-sm" value={form.fullName} onChange={set('fullName')} required maxLength={80} autoComplete="off" />
      </div>
      <div>
        <label htmlFor="staff-email" className={label}>Email *</label>
        <input id="staff-email" type="email" className="input-base text-sm" value={form.email} onChange={set('email')} required autoComplete="off" />
        <p className="text-muted text-xs mt-1">They get an email to choose a password. If they already have an account on {tenant.domain.apex}, they are added and told to sign in.</p>
      </div>
      <label htmlFor="staff-manager" className="flex items-start gap-3 min-h-11 cursor-pointer">
        <input id="staff-manager" type="checkbox" className="mt-1 h-5 w-5 accent-gold focus-ring" checked={form.manager} onChange={set('manager')} />
        <span className="text-sm text-white">
          Make them a manager
          <span className="block text-muted text-xs">Managers get the admin pages, finalise stock takes and adjust stock.</span>
        </span>
      </label>
      {error && <p className="text-red-400 text-sm" role="alert">{error}</p>}
      <button type="submit" disabled={invite.isPending} className="btn-gold w-full min-h-11">
        {invite.isPending ? 'Sending…' : 'Send invite'}
      </button>
    </form>
  )
}

/** Name and role; in an in-store shop it opens the person's hours, shifts and sales. */
function StaffName({ person, onOpen }) {
  const text = (
    <span className="min-w-0">
      <span className={`block font-medium text-sm ${person.active ? 'text-white' : 'text-muted line-through'}`}>{person.full_name}</span>
      <span className="block text-muted text-xs">{person.role === 'manager' ? 'Manager: finalises stock takes and adjusts stock' : 'Staff'}</span>
      {onOpen && <span className="block text-gold text-xs mt-1">Hours, shifts and sales</span>}
    </span>
  )
  if (!onOpen) return <div className="min-w-0">{text}</div>
  return (
    <button type="button" onClick={onOpen} className="focus-ring rounded-lg min-h-11 min-w-0 flex-1 flex items-center gap-2 text-left">
      {text}
      <ChevronRight size={16} className="text-gold shrink-0" aria-hidden="true" />
    </button>
  )
}

export default function AdminStaff() {
  const { data: staff = [], isLoading, isError, refetch } = useStaffMembers()
  const setActive = useSetStaffActive()
  const setRole = useSetStaffRole()
  const [adding, setAdding] = useState(false)
  const [person, setPerson] = useState(null) // whose hours and sales are open

  useEffect(() => {
    document.title = adminTitle('Staff')
  }, [])

  const toggleRole = async (s) => {
    const role = s.role === 'manager' ? 'staff' : 'manager'
    try {
      await setRole.mutateAsync({ userId: s.user_id, role })
      toast.success(role === 'manager' ? `${s.full_name} is now a manager` : `${s.full_name} is now staff`)
    } catch (err) {
      toast.error(err.message || 'Could not change the role')
    }
  }

  const toggle = async (s) => {
    try {
      await setActive.mutateAsync({ userId: s.user_id, active: !s.active })
      toast.success(s.active ? `${s.full_name} can no longer use the counter` : `${s.full_name} can use the counter again`)
    } catch (err) {
      toast.error(err.message || 'Could not update staff')
    }
  }

  return (
    <AdminLayout>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-8">
        <div>
          <h1 className="font-heading text-3xl font-bold text-white">Staff</h1>
          <p className="text-muted text-sm mt-1">Staff sign in on the counter tablet at <span className="text-white">{tenant.domain.apex}/counter</span>.</p>
        </div>
        <button type="button" onClick={() => setAdding(true)} className="btn-gold flex items-center gap-2 text-sm">
          <Plus size={16} /> Invite by email
        </button>
      </div>

      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        {isLoading ? (
          <div className="flex justify-center py-12"><div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" /></div>
        ) : isError ? (
          <div className="p-10 text-center">
            <AlertTriangle size={28} className="text-red-400 mx-auto mb-3" />
            <p className="text-white text-sm mb-5">Couldn&apos;t load staff.</p>
            <button type="button" onClick={() => refetch()} className="btn-gold text-sm">Retry</button>
          </div>
        ) : staff.length === 0 ? (
          <div className="p-8 text-center">
            <UserCheck size={28} className="text-muted mx-auto mb-3" />
            <p className="text-white text-sm mb-1">No staff yet</p>
            <p className="text-muted text-xs">Add the cashier&apos;s account email.</p>
          </div>
        ) : (
          staff.map(s => (
            <div key={s.user_id} className="border-b border-border/50 last:border-0 px-4 sm:px-5 py-4 flex flex-wrap items-center justify-between gap-3">
              <StaffName person={s} onOpen={IN_STORE ? () => setPerson(s) : null} />
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => toggleRole(s)} disabled={setRole.isPending || !s.active}
                  className="focus-ring h-11 px-4 rounded-lg text-sm border border-border text-muted hover:text-white disabled:opacity-50">
                  {s.role === 'manager' ? 'Make staff' : 'Make manager'}
                </button>
                <button type="button" onClick={() => toggle(s)} disabled={setActive.isPending}
                  className="focus-ring h-11 px-4 rounded-lg text-sm border border-border text-muted hover:text-white disabled:opacity-50">
                  {s.active ? 'Disable' : 'Enable'}
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <Modal isOpen={adding} onClose={() => setAdding(false)} title="Invite by email" size="sm" sheet>
        <InviteStaffForm onDone={() => setAdding(false)} />
      </Modal>
      {person && <StaffDetail person={person} onClose={() => setPerson(null)} />}
    </AdminLayout>
  )
}
