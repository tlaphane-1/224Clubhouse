import { AlertTriangle, Users } from 'lucide-react'
import { useStaffPerformance } from '../../hooks/useStaffPerformance'
import { formatMinutes, performanceTotals } from '../../utils/staffPerformance'
import { formatSastTime, todaySast } from '../../utils/shifts'
import { formatZAR } from '../../utils/formatCurrency'

// Who worked how long and how much they sold (staff_performance RPC).
// "Owner" rows are the owner's own counter sales. A shift still open after
// 16 hours is a forgotten clock-out: capped at 16 hours and flagged.
export default function StaffPerformance({ from, to }) {
  const { data: rows, isLoading, isError, refetch } = useStaffPerformance(from, to)

  if (isLoading) {
    return (
      <div className="space-y-2" aria-busy="true" aria-label="Loading hours and sales">
        {[0, 1, 2].map(i => <div key={i} className="h-11 rounded-lg skeleton" />)}
      </div>
    )
  }

  if (isError) {
    return (
      <div className="p-6 text-center">
        <AlertTriangle size={24} className="text-red-400 mx-auto mb-3" aria-hidden="true" />
        <p className="text-white text-sm mb-4">Couldn&apos;t load hours and sales.</p>
        <button type="button" onClick={() => refetch()} className="btn-gold text-sm">Retry</button>
      </div>
    )
  }

  if (!rows?.length) {
    return (
      <div className="p-6 text-center">
        <Users size={24} className="text-muted mx-auto mb-3" aria-hidden="true" />
        <p className="text-white text-sm">No shifts or sales in this period.</p>
      </div>
    )
  }

  const totals = performanceTotals(rows)

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm min-w-[480px]">
        <thead>
          <tr className="text-left text-muted text-xs uppercase tracking-widest border-b border-border">
            <th scope="col" className="py-3 pr-3 font-medium">Name</th>
            <th scope="col" className="py-3 px-3 font-medium text-right">Shifts</th>
            <th scope="col" className="py-3 px-3 font-medium text-right">Hours</th>
            <th scope="col" className="py-3 px-3 font-medium text-right">Sales</th>
            <th scope="col" className="py-3 pl-3 font-medium text-right">Sold</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.user_id} className="border-b border-border/50">
              <td className="py-3 pr-3 text-white">
                {r.full_name}
                {r.open_since && (
                  <span className="block mt-1 w-fit text-xs px-2 py-0.5 rounded-full bg-yellow-500/10 text-yellow-400 border border-yellow-500/20">
                    Not clocked out since {formatSastTime(r.open_since)} on {todaySast(Date.parse(r.open_since))}
                  </span>
                )}
              </td>
              <td className="py-3 px-3 text-right tabular-nums text-muted">{r.shifts}</td>
              <td className="py-3 px-3 text-right tabular-nums text-white">{formatMinutes(r.minutes_worked)}</td>
              <td className="py-3 px-3 text-right tabular-nums text-muted">{r.sales_count}</td>
              <td className="py-3 pl-3 text-right tabular-nums text-gold">{formatZAR(Number(r.sales_cents))}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="text-white font-semibold">
            <th scope="row" className="py-3 pr-3 text-left">Total</th>
            <td />
            <td className="py-3 px-3 text-right tabular-nums">{formatMinutes(totals.minutes)}</td>
            <td className="py-3 px-3 text-right tabular-nums">{totals.sales_count}</td>
            <td className="py-3 pl-3 text-right tabular-nums text-gold">{formatZAR(totals.sales_cents)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  )
}
