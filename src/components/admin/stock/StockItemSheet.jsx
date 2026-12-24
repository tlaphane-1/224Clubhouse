import { useState } from 'react'
import toast from 'react-hot-toast'
import Modal from '../../ui/Modal'
import MoveRow from './MoveRow'
import { useAdjustStock, useProductMoves, useSwitchOptions } from '../../../hooks/useStockItem'
import { SALES_WINDOW_DAYS } from '../../../utils/stockOverview'
import { parseCount, stockDelta } from '../../../utils/stocktake'

const REASONS = [
  { value: 'correction', label: 'Counted the shelf' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'theft', label: 'Theft / missing' },
]
const LABEL = 'block text-muted text-xs uppercase tracking-widest mb-1.5'

/** Book in a delivery (adds) or fix the count (sets the total). */
function ChangeForm({ mode, line, option, qty, onDone }) {
  const adjust = useAdjustStock()
  const [text, setText] = useState('')
  const [reason, setReason] = useState('correction')
  const [error, setError] = useState('')
  const delivery = mode === 'delivery'
  const n = parseCount(text)
  const delta = n === null ? 0 : delivery ? n : n - qty

  const save = async (e) => {
    e.preventDefault()
    if (n === null || (delivery && n === 0)) {
      setError(delivery ? 'Enter how many arrived, as a whole number' : 'Enter a whole number from 0 to 100000')
      return
    }
    if (delta === 0) {
      toast.success('The count matches. Nothing to change.')
      onDone()
      return
    }
    try {
      const res = await adjust.mutateAsync({
        productId: line.id, optionId: option?.id, delta, reason: delivery ? 'received' : reason,
      })
      toast.success(`Stock ${res.old_qty} → ${res.new_qty}`)
      onDone()
    } catch (err) {
      setError(err.message || 'Could not save the change')
    }
  }

  return (
    <form onSubmit={save} className="space-y-4 border border-border rounded-xl p-4">
      <div>
        <label htmlFor="stock-number" className={LABEL}>{delivery ? 'How many arrived? *' : 'How many are on the shelf? *'}</label>
        <input id="stock-number" inputMode="numeric" className="input-base text-sm" autoComplete="off" autoFocus value={text}
          onChange={e => { setText(e.target.value); setError('') }}
          aria-invalid={error ? true : undefined} aria-describedby={error ? 'stock-number-error' : 'stock-number-help'} />
        {error
          ? <p id="stock-number-error" className="text-red-400 text-xs mt-1" role="alert">{error}</p>
          : <p id="stock-number-help" className="text-muted text-xs mt-1">
            {n === null ? `The system says ${qty}.` : delivery ? `New total: ${qty + n}.` : `The system says ${qty}. Difference: ${stockDelta(qty, n)}.`}
          </p>}
      </div>
      {!delivery && (
        <div>
          <label htmlFor="stock-why" className={LABEL}>Why?</label>
          <select id="stock-why" className="input-base text-sm" value={reason} onChange={e => setReason(e.target.value)}>
            {REASONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <button type="button" onClick={onDone} className="btn-outline min-h-11 text-sm">Cancel</button>
        <button type="submit" disabled={adjust.isPending || text === ''} className="btn-gold min-h-11 text-sm">{adjust.isPending ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  )
}

function History({ line, option }) {
  const { data, isLoading, isError, refetch } = useProductMoves(line.id)
  if (isLoading) return <div className="h-24 skeleton rounded-xl" aria-busy="true" aria-label="Loading history" />
  if (isError) {
    return (
      <p className="text-red-400 text-sm">
        Couldn&apos;t load the history. <button type="button" onClick={() => refetch()} className="underline min-h-11">Try again</button>
      </p>
    )
  }
  const moves = data.filter(m => !option || m.variant_label === option.label).slice(0, 50)
  if (moves.length === 0) return <p className="text-muted text-sm">No stock changes recorded yet.</p>
  return (
    <div className="border border-border rounded-xl divide-y divide-border/50">
      {moves.map((m, i) => <MoveRow key={`${m.created_at}-${i}`} move={m} hideName />)}
    </div>
  )
}

/** One product or option: what's left, book in a delivery, fix the count, and its history. */
export default function StockItemSheet({ line, option, sold, onClose }) {
  const [mode, setMode] = useState(null)
  const switchOption = useSwitchOptions()
  const qty = option ? option.qty : line.qty

  const switchOn = async () => {
    try {
      await switchOption.mutateAsync({ productId: line.id, optionId: option.id, on: true })
      toast.success(`${option.label} is back in the shop`)
    } catch (err) {
      toast.error(err.message || 'Could not switch it on')
    }
  }

  return (
    <Modal isOpen onClose={onClose} title={option ? `${line.name} · ${option.label}` : line.name} size="sm" sheet>
      <div className="space-y-6">
        <div>
          <p className="font-heading text-5xl font-bold text-white tabular-nums">{qty}</p>
          <p className="text-muted text-sm mt-1">
            in stock{sold?.any ? ` · ${sold.of(line.id, option?.label)} sold in ${SALES_WINDOW_DAYS} days` : ''}
          </p>
        </div>
        {option && !option.on && (
          <div className="bg-yellow-500/10 border border-yellow-500/20 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-white text-sm">Switched off: customers can&apos;t see it.</p>
            <button type="button" onClick={switchOn} disabled={switchOption.isPending} className="btn-outline min-h-11 px-4 text-sm disabled:opacity-50">Switch on</button>
          </div>
        )}
        {mode ? (
          <ChangeForm key={mode} mode={mode} line={line} option={option} qty={qty} onDone={() => setMode(null)} />
        ) : (
          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={() => setMode('delivery')} className="btn-gold min-h-11 px-3 text-sm">Book in delivery</button>
            <button type="button" onClick={() => setMode('count')} className="btn-outline min-h-11 px-3 text-sm">Fix the count</button>
          </div>
        )}
        <div>
          <h3 className="text-white font-semibold text-sm mb-2">What happened</h3>
          <History line={line} option={option} />
        </div>
      </div>
    </Modal>
  )
}
