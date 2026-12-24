import { useEffect } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Download, AlertTriangle } from 'lucide-react'
import { useDailyReport } from '../../hooks/useDailyReport'
import { formatZAR } from '../../utils/formatCurrency'
import { paymentLabel } from '../../utils/orderStatus'
import { formatMinutes } from '../../utils/staffPerformance'
import { todaySast } from '../../utils/shifts'
import { shareLink, dailyReportMessage } from '../../utils/staffWhatsApp'
import { groupDailyStock, optionCount } from '../../utils/stockOverview'
import WhatsAppButton from '../../components/ui/WhatsAppButton'
import { tenant, adminTitle } from '../../tenant'

const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d ?? '')

// /admin/report/:day — one-page daily stock & sales report. "Save PDF" is the
// browser's print dialog; "Send on WhatsApp" opens the chat picker with the
// text version. Admins and E420 cashiers (can_run_shop()).
export default function DailyReport() {
  const params = useParams()
  const navigate = useNavigate()
  const today = todaySast()
  const day = isDay(params.day) ? params.day : today
  const { data: report, isLoading, isError, refetch } = useDailyReport(day)

  useEffect(() => {
    document.title = adminTitle(`Daily report ${day}`)
  }, [day])

  return (
    <div className="min-h-screen bg-background px-4 py-6 sm:py-10 print:bg-white print:p-0">
      {/* Toolbar — screen only */}
      <div className="print:hidden max-w-[210mm] mx-auto mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <Link to="/admin/dashboard"
            className="focus-ring rounded-lg h-11 inline-flex items-center gap-2 text-muted hover:text-gold text-xs uppercase tracking-widest transition-colors">
            <ArrowLeft size={14} aria-hidden="true" /> Back
          </Link>
          <div>
            <label htmlFor="report-day" className="block text-muted text-xs uppercase tracking-widest mb-1.5">Day</label>
            <input id="report-day" type="date" className="input-base text-sm min-h-11" value={day} max={today}
              onChange={(e) => isDay(e.target.value) && navigate(`/admin/report/${e.target.value}`, { replace: true })} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {report && (
            <WhatsAppButton href={shareLink(dailyReportMessage(report))}>Send on WhatsApp</WhatsAppButton>
          )}
          <button type="button" onClick={() => window.print()} disabled={!report}
            className="btn-gold h-11 px-6 text-xs uppercase tracking-widest inline-flex items-center gap-2 disabled:opacity-50">
            <Download size={14} aria-hidden="true" /> Save PDF
          </button>
        </div>
      </div>

      {isLoading ? (
        <div className="max-w-[210mm] mx-auto space-y-3" aria-busy="true" aria-label="Loading report">
          {[0, 1, 2, 3].map(i => <div key={i} className="h-16 rounded-xl skeleton" />)}
        </div>
      ) : isError || !report ? (
        <div className="max-w-md mx-auto bg-surface border border-border rounded-2xl p-8 text-center">
          <AlertTriangle size={28} className="text-red-400 mx-auto mb-3" aria-hidden="true" />
          <p className="text-white text-sm mb-5">Couldn&apos;t load the report.</p>
          <button type="button" onClick={() => refetch()} className="btn-gold text-sm">Retry</button>
        </div>
      ) : (
        <ReportSheet report={report} />
      )}
    </div>
  )
}

// DESIGN SYSTEM EXCEPTION (docs/DESIGN_SYSTEM.md §2, as Invoice.jsx): a printed
// document, so white paper, black text and Tailwind neutral greys.
function ReportSheet({ report }) {
  const { sales, staff, stock } = report
  const opt = (o) => (o ? ` — ${o}` : '')

  return (
    <article className="max-w-[210mm] mx-auto bg-white text-black rounded-xl print:rounded-none p-6 sm:p-10 print:p-0 text-sm">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-300 pb-4 mb-6">
        <h1 className="font-heading text-2xl font-bold">Daily report · {report.day}</h1>
        <p className="text-neutral-600">{tenant.name}</p>
      </header>

      <Section title="Sales">
        {sales.count === 0 ? (
          <p className="text-neutral-600">No sales on this day.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 sm:grid-cols-4 gap-4 mb-4">
              <Figure label="Sales" value={sales.count} />
              <Figure label="Total" value={formatZAR(sales.total_cents)} />
              <Figure label="Counter" value={formatZAR(sales.counter_cents)} />
              <Figure label="Online" value={formatZAR(sales.online_cents)} />
            </dl>
            <Table head={['Payment', 'Sales', 'Amount']} rows={sales.by_method.map(m => [paymentLabel(m.method), m.count, formatZAR(m.cents)])} />
          </>
        )}
      </Section>

      <Section title="Staff">
        {staff.length === 0 ? (
          <p className="text-neutral-600">No shifts or counter sales.</p>
        ) : (
          <Table head={['Name', 'Hours', 'Sales', 'Sold']} rows={staff.map(p => [
            `${p.full_name}${p.open_since ? ' (not clocked out)' : ''}`, formatMinutes(p.minutes_worked), p.sales_count, formatZAR(p.sales_cents),
          ])} />
        )}
      </Section>

      {sales.items.length > 0 && (
        <Section title="Items sold">
          <Table head={['Item', 'Qty', 'Amount']} rows={sales.items.map(i => [`${i.name}${opt(i.option)}`, i.qty, formatZAR(i.cents)])} />
        </Section>
      )}

      <Section title="Stock">
        {stock === null ? (
          <p className="text-neutral-600">Stock history starts {report.ledger_from}.</p>
        ) : stock.length === 0 ? (
          <p className="text-neutral-600">No items on sale.</p>
        ) : (
          <StockTable stock={stock} />
        )}
      </Section>
    </article>
  )
}

const stockFlag = (s) => (!s.low ? '' : Number(s.closing) <= 0 ? ' · SOLD OUT' : ' · LOW')

/** A brand is one line, then only the flavours in stock or changed that day. */
function StockTable({ stock }) {
  const cells = (s) => [s.opening, s.received, s.sold, s.adjusted, s.closing]
  const flavour = (key, text, rest) => [<span key={key} className="block pl-4 text-neutral-600">{text}</span>, ...rest]
  const rows = groupDailyStock(stock).flatMap(g => [
    [g.hasOptions ? <strong key={g.key} className="font-semibold">{g.name}</strong> : `${g.name}${stockFlag(g)}`, ...cells(g)],
    ...g.options.map(o => flavour(o.variant_id ?? o.option, `${o.option}${stockFlag(o)}`, cells(o))),
    ...(g.soldOut ? [flavour(`${g.key}-out`, `+ ${optionCount(g.soldOut, g.name)} sold out`, ['', '', '', '', ''])] : []),
  ])
  return <Table head={['Item', 'Opening', 'In', 'Sold', 'Adj.', 'Closing']} rows={rows} />
}

function Section({ title, children }) {
  return (
    <section className="mb-8 break-inside-avoid-page">
      <h2 className="font-heading text-lg font-semibold mb-3">{title}</h2>
      {children}
    </section>
  )
}

function Figure({ label, value }) {
  return (
    <div>
      <dt className="text-neutral-600 text-xs uppercase tracking-widest">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  )
}

function Table({ head, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[420px]">
        <thead>
          <tr className="border-b border-neutral-300 text-left text-neutral-600 text-xs uppercase tracking-widest">
            {head.map((h, i) => <th key={h} scope="col" className={`py-2 font-medium ${i ? 'text-right pl-3' : 'pr-3'}`}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, ri) => (
            <tr key={ri} className="border-b border-neutral-200">
              {r.map((c, i) => <td key={i} className={`py-2 ${i ? 'text-right tabular-nums pl-3' : 'pr-3'}`}>{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
