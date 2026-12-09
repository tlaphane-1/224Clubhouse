import { useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import StockTakeScan from './StockTakeScan'
import StockTakeReview from './StockTakeReview'
import StockPanel from './StockPanel'
import { useProducts } from '../../hooks/useProducts'
import { useStockTakes, useStartStockTake, useIsManager } from '../../hooks/useStockTakes'

// Counter → Stock: stock-take sessions (start, count, review, finalise), plus
// the managers' quick count / delivery screen.
const day = (iso) => new Date(iso).toLocaleDateString('en-ZA', { day: 'numeric', month: 'short', year: 'numeric' })
const STATUS = { counting: 'Counting', review: 'Review', finalised: 'Finalised', cancelled: 'Cancelled' }

export default function StockTakesPanel({ onShift, onGoToShift }) {
  const { data: takes, isLoading, isError, refetch } = useStockTakes()
  const { data: isManager } = useIsManager()
  const { data: products } = useProducts()
  const start = useStartStockTake()
  const [view, setView] = useState({ mode: 'list', id: null })
  const [name, setName] = useState('')
  const [cats, setCats] = useState([])

  const categories = useMemo(() => [...new Set((products ?? []).map(p => p.category))].sort(), [products])
  const current = (takes ?? []).find(t => t.id === view.id)

  if (!onShift) {
    return (
      <section className="bg-surface border border-border rounded-2xl p-6 text-center">
        <p className="text-white font-semibold mb-2">Start your shift first</p>
        <p className="text-muted text-sm mb-4">Stock counts are recorded against the person on shift.</p>
        <button type="button" onClick={onGoToShift} className="btn-gold min-h-11 px-6">Go to shift</button>
      </section>
    )
  }

  if (view.mode === 'quick') {
    return (
      <div className="space-y-4">
        <button type="button" onClick={() => setView({ mode: 'list', id: null })} className="focus-ring rounded-lg min-h-11 px-2 text-muted hover:text-white text-xs uppercase tracking-widest">← All stock takes</button>
        <StockPanel onShift={onShift} onGoToShift={onGoToShift} />
      </div>
    )
  }
  if (current && view.mode === 'scan') {
    return <StockTakeScan take={current} isManager={!!isManager} onReview={() => setView({ mode: 'review', id: current.id })} onBack={() => setView({ mode: 'list', id: null })} />
  }
  if (current && view.mode === 'review') {
    return <StockTakeReview take={current} isManager={!!isManager} onScan={() => setView({ mode: 'scan', id: current.id })} onBack={() => setView({ mode: 'list', id: null })} />
  }

  const begin = async (e) => {
    e.preventDefault()
    const label = name.trim() || `Stock take ${day(new Date().toISOString())}`
    try {
      const id = await start.mutateAsync({ name: label, categories: cats })
      await refetch()
      setName('')
      setCats([])
      setView({ mode: 'scan', id })
    } catch (err) {
      toast.error(err.message || 'Could not start the stock take')
    }
  }

  const open = (takes ?? []).filter(t => t.status === 'counting')
  const done = (takes ?? []).filter(t => t.status !== 'counting')

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <section className="bg-surface border border-border rounded-2xl p-6 space-y-4" aria-labelledby="new-take">
        <h2 id="new-take" className="text-gold text-xs uppercase tracking-widest">New stock take</h2>
        <form onSubmit={begin} className="space-y-4">
          <div>
            <label htmlFor="take-name" className="block text-muted text-xs uppercase tracking-widest mb-1.5">Name</label>
            <input id="take-name" className="input-base text-sm" maxLength={80} placeholder={`Stock take ${day(new Date().toISOString())}`}
              value={name} onChange={e => setName(e.target.value)} />
          </div>
          <fieldset>
            <legend className="block text-muted text-xs uppercase tracking-widest mb-1.5">What to count</legend>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setCats([])} aria-pressed={cats.length === 0}
                className={`focus-ring min-h-11 px-4 rounded-xl text-xs uppercase tracking-widest border ${cats.length === 0 ? 'border-gold text-gold' : 'border-border text-muted'}`}>Everything</button>
              {categories.map(c => (
                <button key={c} type="button" aria-pressed={cats.includes(c)}
                  onClick={() => setCats(x => (x.includes(c) ? x.filter(y => y !== c) : [...x, c]))}
                  className={`focus-ring min-h-11 px-4 rounded-xl text-xs uppercase tracking-widest border ${cats.includes(c) ? 'border-gold text-gold' : 'border-border text-muted'}`}>{c}</button>
              ))}
            </div>
          </fieldset>
          <button type="submit" disabled={start.isPending} className="btn-gold w-full min-h-11">{start.isPending ? 'Starting…' : 'Start counting'}</button>
        </form>
        {isManager && (
          <button type="button" onClick={() => setView({ mode: 'quick', id: null })} className="btn-outline w-full min-h-11 text-xs uppercase tracking-widest">
            Quick count / delivery received (managers)
          </button>
        )}
      </section>

      <section className="bg-surface border border-border rounded-2xl p-6 space-y-4" aria-labelledby="takes-list">
        <h2 id="takes-list" className="text-gold text-xs uppercase tracking-widest">Stock takes</h2>
        {isLoading ? (
          <div className="h-32 skeleton rounded-xl" aria-busy="true" />
        ) : isError ? (
          <p className="text-red-400 text-sm">Couldn&apos;t load stock takes. <button type="button" onClick={() => refetch()} className="underline min-h-11">Try again</button></p>
        ) : (takes ?? []).length === 0 ? (
          <p className="text-muted text-sm">No stock takes yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {[...open, ...done].map(t => (
              <li key={t.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-white text-sm truncate">{t.name}</p>
                  <p className="text-muted text-xs">{day(t.started_at)} · {STATUS[t.status]}</p>
                </div>
                {t.status === 'counting' ? (
                  <button type="button" onClick={() => setView({ mode: 'scan', id: t.id })} className="btn-gold min-h-11 px-4 text-xs uppercase tracking-widest">Resume</button>
                ) : (
                  <button type="button" onClick={() => setView({ mode: 'review', id: t.id })} className="btn-outline min-h-11 px-4 text-xs uppercase tracking-widest">View</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
