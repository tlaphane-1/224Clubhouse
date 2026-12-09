import { useMemo, useState } from 'react'
import { ArrowLeft, Download, ScanLine } from 'lucide-react'
import toast from 'react-hot-toast'
import Modal from '../ui/Modal'
import Checkbox from '../ui/Checkbox'
import { useStockTakeReview, useFinaliseStockTake, useCancelStockTake } from '../../hooks/useStockTakes'
import { reviewRows, reviewTotals, reviewCsv, itemKey } from '../../utils/stockTakeReview'
import { formatZAR } from '../../utils/formatCurrency'

// Expected vs counted. "Expected" already includes sales and other stock
// changes since the count started, so they don't show as variances. Managers
// see expected and variances and finalise; staff see what has been counted.
const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'variances', label: 'Variances' },
  { id: 'uncounted', label: 'Not counted' },
]

export default function StockTakeReview({ take, isManager, onScan, onBack }) {
  const review = useStockTakeReview(take.id)
  const finalise = useFinaliseStockTake()
  const cancel = useCancelStockTake()
  const [filter, setFilter] = useState('all')
  const [zero, setZero] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const open = take.status === 'counting'

  const rows = useMemo(() => reviewRows(review.data ?? [], { filter, uncountedAsZero: zero }), [review.data, filter, zero])
  const totals = useMemo(() => reviewTotals(review.data ?? [], zero), [review.data, zero])

  const download = () => {
    const blob = new Blob([reviewCsv(review.data ?? [], zero)], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${take.name.replace(/[^a-z0-9]+/gi, '-')}.csv`
    a.click()
    // Revoking at once can cancel the download on iPhone Safari.
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
  }

  // Re-read the counts before asking, so the numbers in the question are current.
  const askFinalise = async () => {
    await review.refetch()
    setConfirming(true)
  }

  const doFinalise = async () => {
    try {
      const res = await finalise.mutateAsync({ stockTakeId: take.id, uncountedAsZero: zero })
      toast.success(`Stock updated: ${res.items_changed} item(s) changed`)
      setConfirming(false)
      onBack()
    } catch (err) {
      toast.error(err.message || 'Could not finalise')
    }
  }

  const doCancel = async () => {
    try {
      await cancel.mutateAsync(take.id)
      toast('Stock take cancelled; stock was not changed')
      setCancelling(false)
      onBack()
    } catch (err) {
      toast.error(err.message || 'Could not cancel')
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="focus-ring rounded-lg min-h-11 px-2 inline-flex items-center gap-2 text-muted hover:text-white text-xs uppercase tracking-widest">
          <ArrowLeft size={16} aria-hidden="true" /> All stock takes
        </button>
        <div className="flex gap-2">
          {open && (
            <button type="button" onClick={onScan} className="btn-outline min-h-11 px-4 inline-flex items-center gap-2 text-xs uppercase tracking-widest">
              <ScanLine size={16} aria-hidden="true" /> Keep counting
            </button>
          )}
          {isManager && (
            <button type="button" onClick={download} disabled={!review.data} className="btn-outline min-h-11 px-4 inline-flex items-center gap-2 text-xs uppercase tracking-widest">
              <Download size={16} aria-hidden="true" /> CSV
            </button>
          )}
        </div>
      </div>

      <section className="bg-surface border border-border rounded-2xl p-6 space-y-4" aria-labelledby="review-heading">
        <h2 id="review-heading" className="text-gold text-xs uppercase tracking-widest">{take.name} · review</h2>
        {isManager && (
          <div className="grid grid-cols-3 gap-3 text-center">
            <div className="border border-border rounded-xl p-3"><p className="text-muted text-xs uppercase tracking-widest">Will change</p><p className="text-white text-xl font-bold">{totals.items}</p></div>
            <div className="border border-border rounded-xl p-3 min-w-0"><p className="text-muted text-xs uppercase tracking-widest">Value</p><p className={`text-sm sm:text-xl font-bold break-words ${totals.value < 0 ? 'text-red-400' : 'text-white'}`}>{formatZAR(totals.value)}</p></div>
            <div className="border border-border rounded-xl p-3"><p className="text-muted text-xs uppercase tracking-widest">Not counted</p><p className="text-white text-xl font-bold">{totals.uncounted}</p></div>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {FILTERS.map(f => (
            <button key={f.id} type="button" onClick={() => setFilter(f.id)} aria-pressed={filter === f.id}
              className={`focus-ring min-h-11 px-4 rounded-xl text-xs uppercase tracking-widest border ${filter === f.id ? 'border-gold text-gold' : 'border-border text-muted hover:text-white'}`}>
              {f.label}
            </button>
          ))}
          {isManager && open && (
            <div className="ml-auto min-h-11 flex items-center">
              <Checkbox id="uncounted-zero" checked={zero} onChange={setZero}>
                <span className="text-sm text-white">Treat items not counted as 0</span>
              </Checkbox>
            </div>
          )}
        </div>

        {review.isLoading ? (
          <div className="h-40 skeleton rounded-xl" aria-busy="true" />
        ) : review.isError ? (
          <p className="text-red-400 text-sm">Couldn&apos;t load the counts. <button type="button" onClick={() => review.refetch()} className="underline min-h-11">Try again</button></p>
        ) : rows.length === 0 ? (
          <p className="text-muted text-sm">Nothing to show here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted text-xs uppercase tracking-widest border-b border-border">
                  <th scope="col" className="text-left py-2 font-medium">Item</th>
                  {isManager && <th scope="col" className="text-right py-2 font-medium">Expected</th>}
                  <th scope="col" className="text-right py-2 font-medium">Counted</th>
                  {isManager && <th scope="col" className="text-right py-2 font-medium">Variance</th>}
                  {isManager && <th scope="col" className="text-right py-2 font-medium">Value</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={itemKey(r)} className="border-b border-border/50">
                    <td className="py-2 text-white">{r.name}{r.label ? <span className="text-muted"> · {r.label}</span> : null}</td>
                    {isManager && (
                      <td className="py-2 text-right text-muted" title={r.changes_since ? `${r.expected_snapshot} at the start, ${r.changes_since > 0 ? '+' : ''}${r.changes_since} since (sales, deliveries)` : undefined}>
                        {r.expected_qty}
                      </td>
                    )}
                    <td className="py-2 text-right text-white">{r.counted ? r.counted_qty : <span className="text-muted">—</span>}</td>
                    {isManager && (
                      <td className={`py-2 text-right ${r.variance < 0 ? 'text-red-400' : r.variance > 0 ? 'text-green-400' : 'text-muted'}`}>
                        {r.variance == null ? '—' : r.variance > 0 ? `+${r.variance}` : r.variance}
                      </td>
                    )}
                    {isManager && <td className="py-2 text-right text-muted">{r.variance_value == null ? '—' : formatZAR(r.variance_value)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {isManager && open && (
          <div className="flex flex-wrap gap-2 pt-2">
            <button type="button" onClick={askFinalise} disabled={review.isFetching} className="btn-gold min-h-11 px-6">Finalise &amp; update stock</button>
            <button type="button" onClick={() => setCancelling(true)} className="btn-outline min-h-11 px-4 text-xs uppercase tracking-widest">Cancel stock take</button>
          </div>
        )}
        {!isManager && open && <p className="text-muted text-xs">A manager reviews and finalises the count.</p>}
        {!open && take.summary && (
          <p className="text-muted text-sm">Finalised: {take.summary.items_changed} item(s) changed, {formatZAR(take.summary.variance_value)}.</p>
        )}
      </section>

      <Modal isOpen={confirming} onClose={() => setConfirming(false)} title="Update stock?" size="sm">
        <div className="space-y-4">
          <p className="text-muted text-sm">
            This sets stock to the counted numbers for <span className="text-white">{totals.items}</span> item(s), worth
            <span className={totals.value < 0 ? ' text-red-400' : ' text-white'}> {formatZAR(totals.value)}</span>.
            {zero ? ' Items nobody counted are set to 0.' : ' Items nobody counted stay as they are.'} This can&apos;t be undone.
          </p>
          <button type="button" onClick={doFinalise} disabled={finalise.isPending} className="btn-gold w-full min-h-11">
            {finalise.isPending ? 'Updating…' : 'Yes, update stock'}
          </button>
          <button type="button" onClick={() => setConfirming(false)} className="btn-outline w-full min-h-11 text-xs uppercase tracking-widest">Not yet</button>
        </div>
      </Modal>

      <Modal isOpen={cancelling} onClose={() => setCancelling(false)} title="Cancel this stock take?" size="sm">
        <div className="space-y-4">
          <p className="text-muted text-sm">Everyone&apos;s counts for this stock take are thrown away and stock stays as it is. This can&apos;t be undone.</p>
          <button type="button" onClick={doCancel} disabled={cancel.isPending} className="btn-gold w-full min-h-11">
            {cancel.isPending ? 'Cancelling…' : 'Yes, cancel it'}
          </button>
          <button type="button" onClick={() => setCancelling(false)} className="btn-outline w-full min-h-11 text-xs uppercase tracking-widest">Keep it</button>
        </div>
      </Modal>
    </div>
  )
}
