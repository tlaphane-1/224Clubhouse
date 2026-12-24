import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { MOVE_TYPES, optionCount } from '../../../utils/stockOverview'
import { stockDelta } from '../../../utils/stocktake'

const when = (iso) => new Date(iso).toLocaleString('en-ZA', {
  day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
})

function Delta({ move }) {
  const before = move.qty_after - move.qty_delta
  return (
    <span className="shrink-0 whitespace-nowrap text-sm tabular-nums">
      <span className="text-muted">{before} → </span>
      <span className="text-white font-semibold">{move.qty_after}</span>
      <span className={`ml-2 ${move.qty_delta < 0 ? 'text-red-400' : 'text-green-400'}`}>({stockDelta(before, move.qty_after)})</span>
    </span>
  )
}

/** One ledger entry. A bulk edit (groupMoves) opens to list its options. */
export default function MoveRow({ move, hideName = false }) {
  const [open, setOpen] = useState(false)
  const type = MOVE_TYPES[move.type] ?? move.type
  const meta = `${when(move.created_at)} · ${move.who}${hideName ? '' : ` · ${type}`}${move.reason ? ` · ${move.reason}` : ''}`

  if (!move.bulk) {
    return (
      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-white text-sm font-medium">
            {hideName ? type : move.product_name}
            {!hideName && move.variant_label ? <span className="text-muted"> · {move.variant_label}</span> : null}
          </p>
          <p className="text-muted text-xs mt-0.5">{meta}</p>
        </div>
        <Delta move={move} />
      </div>
    )
  }
  return (
    <div>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open}
        className="focus-ring w-full px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-background">
        <span className="min-w-0">
          <span className="block text-white text-sm font-medium">
            {move.product_name}: {optionCount(move.rows.length, move.product_name)} {move.setTo === null ? 'changed' : `set to ${move.setTo}`}
          </span>
          <span className="block text-muted text-xs mt-0.5">{meta}</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <ul className="bg-background px-4 sm:px-5 py-2">
          {move.rows.map(m => (
            <li key={m.id} className="flex items-center justify-between gap-3 py-1.5 text-sm">
              <span className="text-white min-w-0">{m.variant_label}</span><Delta move={m} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
