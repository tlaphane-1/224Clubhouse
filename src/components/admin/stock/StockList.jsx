import { useState } from 'react'
import { ChevronDown, Search } from 'lucide-react'
import toast from 'react-hot-toast'
import StockQty from './StockQty'
import { useSwitchOptions } from '../../../hooks/useStockItem'
import { isLow, optionCount } from '../../../utils/stockOverview'

const FILTERS = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'low', label: 'Low', test: (q) => q > 0 && isLow(q) },
  { key: 'out', label: 'Sold out', test: (q) => q <= 0 },
]
const ROW = 'focus-ring w-full min-h-14 px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-background'

/** The line under an open brand that hides or brings back its unused options. */
function SwitchRow({ line, on, count }) {
  const switchOptions = useSwitchOptions()
  const change = async () => {
    try {
      const n = await switchOptions.mutateAsync({ productId: line.id, on })
      toast.success(`${line.name}: ${optionCount(n, line.name)} switched ${on ? 'on' : 'off'}`)
    } catch (err) {
      toast.error(err.message || 'Could not change the options')
    }
  }
  return (
    <div className="px-4 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-3">
      <p className="text-muted text-sm">{optionCount(count, line.name)} {on ? 'switched off' : 'sold out'}</p>
      <button type="button" onClick={change} disabled={switchOptions.isPending}
        className="focus-ring h-11 px-4 rounded-lg text-sm border border-border text-muted hover:text-white disabled:opacity-50">
        {switchOptions.isPending ? 'Saving…' : on ? 'Switch all on' : 'Switch all off'}
      </button>
    </div>
  )
}

function Brand({ line, options, searching, open, onToggle, onOpen }) {
  const inStock = line.options.filter(o => o.qty > 0).length
  const soldOut = line.options.filter(o => o.on && o.qty <= 0).length
  const off = line.options.filter(o => !o.on).length
  // Sold-out and switched-off options are listed only when looked for.
  const shown = searching ? options : options.filter(o => o.qty > 0)
  return (
    <li>
      <button type="button" onClick={onToggle} aria-expanded={open} className={ROW}>
        <span className="min-w-0">
          <span className="block text-white text-sm font-medium">{line.name}</span>
          <span className="block text-muted text-xs mt-0.5">
            {inStock} of {optionCount(line.options.length, line.name)} in stock{off ? ` · ${off} switched off` : ''}
          </span>
        </span>
        <span className="flex items-center gap-2 shrink-0">
          <StockQty qty={line.qty} />
          <ChevronDown size={16} aria-hidden="true" className={`text-muted transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="bg-background border-t border-border/50 divide-y divide-border/50">
          {shown.map(o => (
            <button key={o.id} type="button" onClick={() => onOpen(line, o)} className={`${ROW} pl-8 sm:pl-10 hover:bg-surface`}>
              <span className="text-white text-sm min-w-0">{o.label}{!o.on && <span className="text-muted"> · switched off</span>}</span>
              <StockQty qty={o.qty} />
            </button>
          ))}
          {/* At least one option stays on, or the shop could not sell the product. */}
          {!searching && soldOut > 0 && line.options.some(o => o.on && o.qty > 0) && <SwitchRow line={line} on={false} count={soldOut} />}
          {!searching && off > 0 && <SwitchRow line={line} on count={off} />}
        </div>
      )}
    </li>
  )
}

/** Every product with its stock; a brand is one line that opens to its options. */
export default function StockList({ lines, openId, setOpenId, onOpen }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const q = query.trim().toLowerCase()
  const { test } = FILTERS.find(f => f.key === filter)

  const rows = lines.flatMap(line => {
    const nameHit = line.name.toLowerCase().includes(q)
    if (!line.hasOptions) return nameHit && test(line.qty) ? [{ line, options: [] }] : []
    // A switched-off option isn't "sold out": the shop doesn't carry it now.
    const options = line.options.filter(o => (nameHit || o.label.toLowerCase().includes(q)) && test(o.qty) && (o.on || filter === 'all'))
    return options.length ? [{ line, options, optionHit: Boolean(q) && !nameHit }] : []
  })
  const units = lines.reduce((t, l) => t + l.qty, 0)

  return (
    <section aria-labelledby="all-stock">
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <h2 id="all-stock" className="font-heading text-xl font-semibold text-white">All stock</h2>
        <span className="text-muted text-sm tabular-nums">{units} units</span>
      </div>
      <div className="relative mb-3">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden="true" />
        <input type="search" className="input-base text-sm pl-9" placeholder="Search products and flavours" aria-label="Search products and flavours"
          value={query} onChange={e => setQuery(e.target.value)} autoComplete="off" />
      </div>
      <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Filter stock">
        {FILTERS.map(f => (
          <button key={f.key} type="button" onClick={() => setFilter(f.key)} aria-pressed={filter === f.key}
            className={`chip ${filter === f.key ? 'chip-active' : 'chip-idle'}`}>{f.label}</button>
        ))}
      </div>
      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        {rows.length === 0 ? (
          <p className="p-8 text-center text-muted text-sm">{lines.length ? 'Nothing matches. Try another word or filter.' : 'No products yet.'}</p>
        ) : (
          <ul className="divide-y divide-border/50">
            {rows.map(({ line, options, optionHit }) => (line.hasOptions ? (
              <Brand key={line.id} line={line} options={options} searching={optionHit || filter !== 'all'} onOpen={onOpen}
                open={openId === line.id || optionHit} onToggle={() => setOpenId(openId === line.id ? null : line.id)} />
            ) : (
              <li key={line.id}>
                <button type="button" onClick={() => onOpen(line)} className={ROW}>
                  <span className="text-white text-sm font-medium min-w-0">{line.name}{!line.onSale && <span className="text-muted"> · hidden</span>}</span>
                  <StockQty qty={line.qty} />
                </button>
              </li>
            )))}
          </ul>
        )}
      </div>
    </section>
  )
}
