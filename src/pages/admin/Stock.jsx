import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import AdminLayout from '../../components/admin/AdminLayout'
import NeedsAttention from '../../components/admin/stock/NeedsAttention'
import StockItemSheet from '../../components/admin/stock/StockItemSheet'
import StockList from '../../components/admin/stock/StockList'
import StockLog from '../../components/admin/stock/StockLog'
import { useAllProducts } from '../../hooks/useProducts'
import { useSalesOrders } from '../../hooks/useSalesReport'
import { useStockLog } from '../../hooks/useStock'
import { stockLines, unitsSold } from '../../utils/stockOverview'
import { adminTitle } from '../../tenant'

// Admin → Stock: what needs doing, what's in stock now, and (History) every
// change from the ledger, so missing stock can be traced.
const TABS = [{ key: 'now', label: 'In stock now' }, { key: 'history', label: 'History' }]
const LOG_SIZE = 500 // the most recent_stock_movements returns

function LoadError({ what, onRetry }) {
  return (
    <div className="bg-surface border border-red-500/20 rounded-2xl p-8 text-center max-w-md mx-auto">
      <AlertTriangle size={28} className="text-red-400 mx-auto mb-3" aria-hidden="true" />
      <p className="text-white text-sm mb-5">Couldn&apos;t load {what}.</p>
      <button type="button" onClick={() => onRetry()} className="btn-gold text-sm">Retry</button>
    </div>
  )
}

const Loading = () => (
  <div className="space-y-3" aria-busy="true" aria-label="Loading stock">
    {[0, 1, 2, 3].map(i => <div key={i} className="h-16 rounded-xl skeleton" />)}
  </div>
)

export default function AdminStock() {
  const products = useAllProducts()
  const orders = useSalesOrders('30d')
  const log = useStockLog(LOG_SIZE)
  const [tab, setTab] = useState('now')
  const [openBrand, setOpenBrand] = useState(null)
  const [picked, setPicked] = useState(null) // { lineId, optionId }

  useEffect(() => {
    document.title = adminTitle('Stock')
  }, [])

  const lines = useMemo(() => stockLines(products.data ?? []), [products.data])
  const sold = useMemo(() => (orders.data ? unitsSold(orders.data) : null), [orders.data])
  // Looked up by id so the open sheet follows the refreshed stock.
  const line = picked && lines.find(l => l.id === picked.lineId)
  const option = line && line.options.find(o => o.id === picked.optionId)

  const open = (l, o) => {
    if (l.hasOptions && !o) {
      setOpenBrand(l.id)
      document.getElementById('stock-list')?.scrollIntoView({ block: 'start' })
    } else setPicked({ lineId: l.id, optionId: o?.id })
  }

  return (
    <AdminLayout>
      <h1 className="font-heading text-3xl font-bold text-white">Stock</h1>
      <div className="flex gap-2 mt-4 mb-6" role="group" aria-label="Stock views">
        {TABS.map(t => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={tab === t.key}
            className={`chip ${tab === t.key ? 'chip-active' : 'chip-idle'}`}>{t.label}</button>
        ))}
      </div>

      {tab === 'history' ? (
        log.isLoading ? <Loading /> : log.isError ? <LoadError what="stock changes" onRetry={log.refetch} /> : <StockLog moves={log.data} />
      ) : products.isLoading ? <Loading /> : products.isError ? <LoadError what="stock" onRetry={products.refetch} /> : (
        <>
          {(orders.isError || log.isError) && (
            <div className="bg-red-500/10 border border-red-500/20 rounded-2xl p-4 mb-6 flex items-center justify-between gap-3">
              <p className="text-white text-sm">Sales or stock changes couldn&apos;t be loaded, so this list may be missing something.</p>
              <button type="button" onClick={() => { orders.refetch(); log.refetch() }} className="btn-outline text-sm px-4 h-11 shrink-0">Retry</button>
            </div>
          )}
          <NeedsAttention lines={lines} sold={sold} moves={log.data ?? []} onOpen={open} />
          <div id="stock-list" className="scroll-mt-20">
            <StockList lines={lines} openId={openBrand} setOpenId={setOpenBrand} onOpen={open} />
          </div>
        </>
      )}

      {line && (option || !line.hasOptions) && (
        <StockItemSheet key={`${line.id}:${option?.id}`} line={line} option={option} sold={sold} onClose={() => setPicked(null)} />
      )}
    </AdminLayout>
  )
}
