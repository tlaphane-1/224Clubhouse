import { useState } from 'react'
import Modal from '../ui/Modal'
import { useStaffPerformance } from '../../hooks/useStaffPerformance'
import { useStaffShifts } from '../../hooks/useShifts'
import { PERIODS, formatMinutes, periodFrom } from '../../utils/staffPerformance'
import { formatSastTime, shiftDuration, todaySast } from '../../utils/shifts'
import { formatZAR } from '../../utils/formatCurrency'

const dayLabel = (iso) => new Date(iso).toLocaleDateString('en-ZA', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Africa/Johannesburg',
})

function Total({ label, children }) {
  return (
    <div className="bg-background border border-border rounded-xl p-4">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="text-white text-xl font-bold tabular-nums mt-1">{children}</dd>
    </div>
  )
}

function ShiftList({ shifts }) {
  if (shifts.length === 0) return <p className="text-muted text-sm">No shifts in this period.</p>
  return (
    <ul className="border border-border rounded-xl divide-y divide-border/50">
      {shifts.map(s => (
        <li key={s.id} className="px-4 py-3 flex items-center justify-between gap-3 text-sm">
          <div className="min-w-0">
            <p className="text-white">{dayLabel(s.started_at)}</p>
            <p className="text-muted text-xs mt-0.5">{formatSastTime(s.started_at)} – {s.ended_at ? formatSastTime(s.ended_at) : 'now'}</p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-white tabular-nums">{shiftDuration(s.started_at, s.ended_at)}</p>
            {s.auto_closed && <p className="text-yellow-400 text-xs mt-0.5">Auto clock-out</p>}
          </div>
        </li>
      ))}
    </ul>
  )
}

/** One person's total hours, shifts and counter sales for a chosen period. */
export default function StaffDetail({ person, onClose }) {
  const [period, setPeriod] = useState('month')
  const to = todaySast()
  const from = periodFrom(period, to)
  const totals = useStaffPerformance(from, to)
  const shifts = useStaffShifts(person.user_id, from, to)
  // Someone with no shifts and no sales has no row: that is zero, not an error.
  const row = totals.data?.find(r => r.user_id === person.user_id)
  const forgotten = shifts.data?.filter(s => s.auto_closed).length ?? 0
  const failed = totals.isError || shifts.isError

  return (
    <Modal isOpen onClose={onClose} title={person.full_name} size="sm" sheet>
      <div className="flex flex-wrap gap-2 mb-5" role="group" aria-label="Period">
        {PERIODS.map(p => (
          <button key={p.key} type="button" onClick={() => setPeriod(p.key)} aria-pressed={period === p.key}
            className={`chip ${period === p.key ? 'chip-active' : 'chip-idle'}`}>{p.label}</button>
        ))}
      </div>
      {failed ? (
        <div className="p-6 text-center">
          <p className="text-white text-sm mb-4">Couldn&apos;t load hours and sales.</p>
          <button type="button" onClick={() => { totals.refetch(); shifts.refetch() }} className="btn-gold text-sm">Retry</button>
        </div>
      ) : totals.isLoading || shifts.isLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading hours and sales">
          {[0, 1, 2].map(i => <div key={i} className="h-16 rounded-xl skeleton" />)}
        </div>
      ) : (
        <div className="space-y-5">
          <dl className="grid grid-cols-2 gap-3">
            <Total label="Total hours">{formatMinutes(row?.minutes_worked)}</Total>
            <Total label="Shifts">{row?.shifts ?? 0}</Total>
            <Total label="Sales">{row?.sales_count ?? 0}</Total>
            <Total label="Total sold">{formatZAR(Number(row?.sales_cents ?? 0))}</Total>
          </dl>
          {forgotten > 0 && (
            <p className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-4 text-yellow-400 text-sm">
              {forgotten} {forgotten === 1 ? 'shift was' : 'shifts were'} ended by the automatic clock-out. Check those hours before paying.
            </p>
          )}
          <div>
            <h3 className="text-white font-semibold text-sm mb-2">Shifts</h3>
            <ShiftList shifts={shifts.data} />
          </div>
        </div>
      )}
    </Modal>
  )
}
