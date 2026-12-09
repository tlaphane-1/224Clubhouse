import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import toast from 'react-hot-toast'
import { supabase } from '../../lib/supabase'
import { sortedVariants } from '../../utils/variants'

// One product's stock history (every change: sales, cancels, counts,
// adjustments) and a manager's adjustment with a required reason.
const REASONS = [
  { value: 'received', label: 'Delivery received' },
  { value: 'damaged', label: 'Damaged' },
  { value: 'theft', label: 'Theft / missing' },
  { value: 'correction', label: 'Correction' },
]
const TYPES = { sale: 'Sale', refund: 'Refund', receive: 'Received', adjustment: 'Adjustment', stock_take: 'Stock take', void: 'Cancelled order' }
const when = (iso) => new Date(iso).toLocaleString('en-ZA', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function StockHistory({ product }) {
  const queryClient = useQueryClient()
  const options = sortedVariants(product)
  const [variantId, setVariantId] = useState(options[0]?.id ?? '')
  const [delta, setDelta] = useState('')
  const [reason, setReason] = useState('received')

  const history = useQuery({
    queryKey: ['product-movements', product.id],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('product_movements', { p_product_id: product.id, p_limit: 50 })
      if (error) throw error
      return data
    },
  })

  const adjust = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc('adjust_stock', {
        p_product_id: product.id, p_variant_id: options.length ? variantId : null,
        p_qty_delta: parseInt(delta, 10), p_reason: reason,
      })
      if (error) throw error
      return data
    },
    onSuccess: (res) => {
      toast.success(`Stock ${res.old_qty} → ${res.new_qty}`)
      setDelta('')
      queryClient.invalidateQueries({ queryKey: ['product-movements', product.id] })
      queryClient.invalidateQueries({ queryKey: ['products'] })
    },
    onError: (err) => toast.error(err.message || 'Could not adjust stock'),
  })

  const valid = /^-?\d+$/.test(delta.trim()) && parseInt(delta, 10) !== 0
  const label = 'block text-muted text-xs uppercase tracking-widest mb-1.5'

  return (
    <div className="space-y-6">
      <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) adjust.mutate() }}>
        <h3 className="text-white font-semibold text-sm">Adjust stock</h3>
        {options.length > 0 && (
          <div>
            <label htmlFor="adjust-option" className={label}>Option</label>
            <select id="adjust-option" className="input-base text-sm" value={variantId} onChange={e => setVariantId(e.target.value)}>
              {options.map(v => <option key={v.id} value={v.id}>{v.label} ({v.stock_quantity} in stock)</option>)}
            </select>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="adjust-delta" className={label}>Add or remove</label>
            <input id="adjust-delta" inputMode="numeric" className="input-base text-sm" placeholder="e.g. 10 or -2"
              value={delta} onChange={e => setDelta(e.target.value)} />
          </div>
          <div>
            <label htmlFor="adjust-reason" className={label}>Reason *</label>
            <select id="adjust-reason" className="input-base text-sm" value={reason} onChange={e => setReason(e.target.value)}>
              {REASONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
          </div>
        </div>
        <button type="submit" disabled={!valid || adjust.isPending} className="btn-gold w-full min-h-11">
          {adjust.isPending ? 'Saving…' : 'Save adjustment'}
        </button>
      </form>

      <div>
        <h3 className="text-white font-semibold text-sm mb-2">History</h3>
        {history.isLoading ? (
          <div className="h-24 skeleton rounded-xl" aria-busy="true" />
        ) : history.isError ? (
          <p className="text-red-400 text-sm">Couldn&apos;t load the history. <button type="button" onClick={() => history.refetch()} className="underline min-h-11">Try again</button></p>
        ) : history.data.length === 0 ? (
          <p className="text-muted text-sm">No stock changes recorded yet.</p>
        ) : (
          <ul className="divide-y divide-border max-h-80 overflow-y-auto">
            {history.data.map((m, i) => (
              <li key={i} className="py-2 flex items-start justify-between gap-3 text-sm">
                <div className="min-w-0">
                  <p className="text-white">{TYPES[m.type] ?? m.type}{m.variant_label ? <span className="text-muted"> · {m.variant_label}</span> : null}</p>
                  <p className="text-muted text-xs">{when(m.created_at)} · {m.who}{m.reason ? ` · ${m.reason}` : ''}</p>
                </div>
                <p className="shrink-0 text-right">
                  <span className={m.qty_delta < 0 ? 'text-red-400' : 'text-green-400'}>{m.qty_delta > 0 ? `+${m.qty_delta}` : m.qty_delta}</span>
                  <span className="text-muted"> → {m.qty_after}</span>
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
