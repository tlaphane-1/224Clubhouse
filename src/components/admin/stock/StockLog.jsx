import { useMemo, useState } from 'react'
import { ClipboardList } from 'lucide-react'
import MoveRow from './MoveRow'
import { MOVE_TYPES, groupMoves } from '../../../utils/stockOverview'

const LABEL = 'block text-muted text-xs uppercase tracking-widest mb-1.5'

/** The store's stock changes, newest first, with bulk edits folded. */
export default function StockLog({ moves }) {
  const [who, setWho] = useState('')
  const [type, setType] = useState('')
  const people = useMemo(() => [...new Set(moves.map(m => m.who))].sort(), [moves])
  const types = useMemo(() => [...new Set(moves.map(m => m.type))], [moves])
  const rows = groupMoves(moves.filter(m => (!who || m.who === who) && (!type || m.type === type)))

  if (moves.length === 0) {
    return (
      <div className="bg-surface border border-border rounded-xl p-8 text-center">
        <ClipboardList size={28} className="text-muted mx-auto mb-3" aria-hidden="true" />
        <p className="text-white text-sm mb-1">No stock changes yet</p>
        <p className="text-muted text-xs">Sales, stock takes and adjustments will show here.</p>
      </div>
    )
  }
  return (
    <>
      <div className="grid grid-cols-2 gap-3 mb-3">
        <div>
          <label htmlFor="log-who" className={LABEL}>Person</label>
          <select id="log-who" className="input-base text-sm" value={who} onChange={e => setWho(e.target.value)}>
            <option value="">Everyone</option>
            {people.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="log-type" className={LABEL}>Change</label>
          <select id="log-type" className="input-base text-sm" value={type} onChange={e => setType(e.target.value)}>
            <option value="">All changes</option>
            {types.map(t => <option key={t} value={t}>{MOVE_TYPES[t] ?? t}</option>)}
          </select>
        </div>
      </div>
      <div className="bg-surface border border-border rounded-xl overflow-hidden divide-y divide-border/50">
        {rows.length ? rows.map(m => <MoveRow key={m.id} move={m} />) : <p className="p-8 text-center text-muted text-sm">No changes match.</p>}
      </div>
      <p className="text-muted text-xs mt-3">Latest {moves.length} changes.</p>
    </>
  )
}
