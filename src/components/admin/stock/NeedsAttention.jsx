import { useState } from 'react'
import { CheckCircle } from 'lucide-react'
import WhatsAppButton from '../../ui/WhatsAppButton'
import StockQty from './StockQty'
import { shareLink } from '../../../utils/staffWhatsApp'
import {
  SALES_WINDOW_DAYS, countMismatches, hiddenWithStock, notSelling, reorderList, reorderMessage,
} from '../../../utils/stockOverview'
import { stockDelta } from '../../../utils/stocktake'
import { tenant } from '../../../tenant'

const SHOWN = 4

function Row({ name, note, onClick, children }) {
  return (
    <li>
      <button type="button" onClick={onClick}
        className="focus-ring w-full min-h-14 px-4 sm:px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-background">
        <span className="min-w-0">
          <span className="block text-white text-sm font-medium">{name}</span>
          {note && <span className="block text-muted text-xs mt-0.5">{note}</span>}
        </span>
        {children}
      </button>
    </li>
  )
}

/** A titled group showing the first few rows, with the rest one tap away. */
function Group({ title, help, rows }) {
  const [all, setAll] = useState(false)
  if (rows.length === 0) return null
  return (
    <section className="border-t border-border first:border-t-0">
      <h3 className="px-4 sm:px-5 pt-4 text-white font-semibold text-sm">{title}</h3>
      {help && <p className="px-4 sm:px-5 text-muted text-xs mt-0.5">{help}</p>}
      <ul className="divide-y divide-border/50 mt-1">{all ? rows : rows.slice(0, SHOWN)}</ul>
      {rows.length > SHOWN && (
        <button type="button" onClick={() => setAll(a => !a)} aria-expanded={all}
          className="focus-ring h-11 px-4 sm:px-5 text-gold text-sm underline underline-offset-2">
          {all ? 'Show fewer' : `Show ${rows.length - SHOWN} more`}
        </button>
      )}
    </section>
  )
}

/**
 * What needs doing: reorder, counts that did not match, stock customers can't
 * see, stock nobody buys. `sold` is null until sales have loaded.
 */
export default function NeedsAttention({ lines, sold, moves, onOpen }) {
  const known = sold ?? { any: false, of: () => 0 }
  const reorder = reorderList(lines, known)
  const mismatches = countMismatches(moves)
  const hidden = hiddenWithStock(lines)
  // Running low is the more urgent message, so each item is listed once.
  const still = notSelling(lines, known).filter(l => !reorder.some(r => r.line.id === l.id))
  const lineNamed = (name) => lines.find(l => l.name === name)
  const nothing = !reorder.length && !mismatches.length && !hidden.length && !still.length

  return (
    <section aria-labelledby="attention" className="mb-8">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 id="attention" className="font-heading text-xl font-semibold text-white">Needs attention</h2>
        {reorder.length > 0 && (
          <WhatsAppButton href={shareLink(reorderMessage(reorder, tenant.shortName))}>Send reorder list</WhatsAppButton>
        )}
      </div>
      <div className="bg-surface border border-border rounded-xl overflow-hidden">
        {nothing && (
          <div className="p-8 text-center">
            <CheckCircle size={28} className="text-green-400 mx-auto mb-3" aria-hidden="true" />
            <p className="text-white text-sm">Nothing needs attention.</p>
          </div>
        )}
        <Group title="Reorder" help="Best sellers first." rows={reorder.map(r => (
          <Row key={r.line.id} name={r.line.name} onClick={() => onOpen(r.line)}
            note={[r.options.map(o => o.label).join(', '), known.any && `${r.sold} sold in ${SALES_WINDOW_DAYS} days`].filter(Boolean).join(' · ')}>
            {r.options.length > 0
              ? <span className="shrink-0 text-sm font-semibold text-yellow-400">{r.options.length} low</span>
              : <StockQty qty={r.line.qty} />}
          </Row>
        ))} />
        <Group title="Doesn't add up" help={`Counts in the last ${SALES_WINDOW_DAYS} days that didn't match the system.`} rows={mismatches.map(m => {
          const line = lineNamed(m.product_name)
          return (
            <Row key={m.id} name={`${m.product_name}${m.variant_label ? ` · ${m.variant_label}` : ''}`}
              note={`Counted by ${m.who}: expected ${m.qty_after - m.qty_delta}, found ${m.qty_after}`}
              onClick={() => line && onOpen(line, line.options.find(o => o.label === m.variant_label))}>
              <span className={`shrink-0 text-sm font-semibold ${m.qty_delta < 0 ? 'text-red-400' : 'text-yellow-400'}`}>{stockDelta(0, m.qty_delta)}</span>
            </Row>
          )
        })} />
        <Group title="In stock but switched off" help="Customers can't see these." rows={hidden.map(r => (
          <Row key={r.line.id} name={r.line.name} note={r.options.map(o => o.label).join(', ')} onClick={() => onOpen(r.line, r.options[0])}>
            <span className="shrink-0 text-sm font-semibold text-yellow-400">{r.options.length} hidden</span>
          </Row>
        ))} />
        <Group title="Not selling" help={`In stock, no sales in ${SALES_WINDOW_DAYS} days.`} rows={still.map(l => (
          <Row key={l.id} name={l.name} onClick={() => onOpen(l)}><StockQty qty={l.qty} /></Row>
        ))} />
        {sold && !sold.any && (
          <p className="px-4 sm:px-5 py-3 border-t border-border text-muted text-xs">
            No sales were rung up in the last {SALES_WINDOW_DAYS} days, so best sellers and slow stock can&apos;t be worked out.
          </p>
        )}
      </div>
    </section>
  )
}
