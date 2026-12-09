import { useMemo, useState } from 'react'
import { Camera, Keyboard, Minus, Plus, Undo2, ClipboardCheck, ArrowLeft } from 'lucide-react'
import toast from 'react-hot-toast'
import CameraScanner from './CameraScanner'
import ManualEntry from './ManualEntry'
import Modal from '../ui/Modal'
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner'
import { useScan, useAddCount, useSetCount, useLinkBarcode, useStockTakeReview } from '../../hooks/useStockTakes'
import { scanFeedback } from '../../utils/scanFeedback'
import { itemKey } from '../../utils/stockTakeReview'

// The counting screen: scan with the phone camera, a plug-in scanner or by
// typing; +1 / −1 / set an exact number; undo the last scan. Several phones can
// count the same session at once.
export default function StockTakeScan({ take, isManager, onReview, onBack }) {
  const review = useStockTakeReview(take.id)
  const scan = useScan()
  const add = useAddCount()
  const setCount = useSetCount()
  const link = useLinkBarcode()
  const [camera, setCamera] = useState(false)
  const [manual, setManual] = useState(false)
  const [last, setLast] = useState(null)      // { product_id, variant_id, name, label, counted_qty, expected_qty }
  const [recent, setRecent] = useState([])    // [{ key, name, label, delta, at }]
  const [unknown, setUnknown] = useState(null) // barcode
  const [search, setSearch] = useState('')
  const [setQty, setSetQty] = useState('')

  // `applied` comes from the server (a −1 at 0 applies 0), so Undo reverses exactly that.
  const record = (item) => {
    setLast(item)
    if (item.applied) setRecent(r => [{ key: itemKey(item), item, delta: item.applied, at: Date.now() }, ...r].slice(0, 10))
  }

  const handleScan = async (code) => {
    try {
      const res = await scan.mutateAsync({ stockTakeId: take.id, barcode: code })
      if (res.unknown) {
        scanFeedback(false)
        setUnknown(res.barcode)
        return
      }
      scanFeedback(true)
      record(res)
    } catch (err) {
      scanFeedback(false)
      toast.error(err.message || 'Could not count that')
    }
  }
  useBarcodeScanner(handleScan, { enabled: !manual && !unknown })

  const change = async (delta) => {
    if (!last) return
    try {
      const res = await add.mutateAsync({ stockTakeId: take.id, productId: last.product_id, variantId: last.variant_id, delta })
      record(res)
    } catch (err) {
      toast.error(err.message || 'Could not change the count')
    }
  }

  const applySet = async () => {
    const qty = Number(setQty)
    if (!last || !Number.isInteger(qty) || qty < 0) return
    try {
      const res = await setCount.mutateAsync({ stockTakeId: take.id, productId: last.product_id, variantId: last.variant_id, qty })
      record(res)
      setSetQty('')
    } catch (err) {
      toast.error(err.message || 'Could not set the count')
    }
  }

  const undo = async () => {
    const [top, ...rest] = recent
    if (!top) return
    try {
      const res = await add.mutateAsync({ stockTakeId: take.id, productId: top.item.product_id, variantId: top.item.variant_id, delta: -top.delta })
      setLast(res)
      setRecent(rest)
      toast('Last scan undone')
    } catch (err) {
      toast.error(err.message || 'Could not undo')
    }
  }

  const items = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (review.data ?? []).filter(r => !q || `${r.name} ${r.label ?? ''}`.toLowerCase().includes(q)).slice(0, 30)
  }, [review.data, search])

  const linkTo = async (row) => {
    try {
      await link.mutateAsync({ productId: row.product_id, variantId: row.variant_id, barcode: unknown })
      const res = await add.mutateAsync({ stockTakeId: take.id, productId: row.product_id, variantId: row.variant_id, delta: 1 })
      scanFeedback(true)
      record(res)
      toast.success(`Barcode saved on ${row.name}${row.label ? ` ${row.label}` : ''}`)
      setUnknown(null)
      setSearch('')
    } catch (err) {
      toast.error(err.message || 'Could not save the barcode')
    }
  }

  const counted = (review.data ?? []).filter(r => r.counted).length
  const total = (review.data ?? []).length
  const busy = add.isPending || setCount.isPending

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" onClick={onBack} className="focus-ring rounded-lg min-h-11 px-2 inline-flex items-center gap-2 text-muted hover:text-white text-xs uppercase tracking-widest">
          <ArrowLeft size={16} aria-hidden="true" /> All stock takes
        </button>
        <button type="button" onClick={onReview} className="btn-outline min-h-11 px-4 inline-flex items-center gap-2 text-xs uppercase tracking-widest">
          <ClipboardCheck size={16} aria-hidden="true" /> Review
        </button>
      </div>

      <section className="bg-surface border border-border rounded-2xl p-6 space-y-4" aria-labelledby="count-heading">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="count-heading" className="text-gold text-xs uppercase tracking-widest">{take.name}</h2>
          <span className="text-muted text-xs">{counted} of {total} items counted</span>
        </div>

        {last ? (
          <div className="border border-border rounded-xl p-4" aria-live="polite">
            <p className="text-white text-lg font-semibold">{last.name}{last.label ? <span className="text-muted font-normal"> · {last.label}</span> : null}</p>
            <p className="text-gold text-4xl font-bold mt-2">{last.counted_qty}<span className="text-muted text-sm font-normal"> counted</span></p>
            {isManager && last.expected_qty != null && <p className="text-muted text-sm mt-1">Expected at the start: {last.expected_qty}</p>}
            <div className="grid grid-cols-3 gap-2 mt-4">
              <button type="button" onClick={() => change(-1)} disabled={busy} aria-label="One less"
                className="btn-outline min-h-14 inline-flex items-center justify-center"><Minus size={20} aria-hidden="true" /></button>
              <button type="button" onClick={() => change(1)} disabled={busy} aria-label="One more"
                className="btn-gold min-h-14 inline-flex items-center justify-center"><Plus size={20} aria-hidden="true" /></button>
              <button type="button" onClick={undo} disabled={busy || !recent.length}
                className="btn-outline min-h-14 inline-flex items-center justify-center gap-1 text-xs uppercase tracking-widest"><Undo2 size={16} aria-hidden="true" /> Undo</button>
            </div>
            <div className="flex gap-2 mt-3">
              <input inputMode="numeric" pattern="[0-9]*" className="input-base text-sm" placeholder="Set exact number (e.g. a full box of 24)"
                aria-label="Set exact number" value={setQty} onChange={e => setSetQty(e.target.value)} />
              <button type="button" onClick={applySet} disabled={busy || setQty === ''} className="btn-outline min-h-11 px-4 text-xs uppercase tracking-widest">Set</button>
            </div>
          </div>
        ) : (
          <p className="text-muted text-sm">Scan a barcode to start counting.</p>
        )}

        {camera ? (
          <CameraScanner onCode={handleScan} onClose={() => setCamera(false)} />
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setCamera(true)} className="btn-gold min-h-11 inline-flex items-center justify-center gap-2">
              <Camera size={18} aria-hidden="true" /> Scan with camera
            </button>
            <button type="button" onClick={() => setManual(true)} className="btn-outline min-h-11 inline-flex items-center justify-center gap-2 text-xs uppercase tracking-widest">
              <Keyboard size={16} aria-hidden="true" /> Type barcode
            </button>
          </div>
        )}
      </section>

      {recent.length > 0 && (
        <section className="bg-surface border border-border rounded-2xl p-6" aria-labelledby="recent-heading">
          <h2 id="recent-heading" className="text-gold text-xs uppercase tracking-widest mb-3">Last scans</h2>
          <ul className="divide-y divide-border">
            {recent.map(r => (
              <li key={r.at} className="py-2 flex justify-between gap-3 text-sm">
                <span className="text-white">{r.item.name}{r.item.label ? <span className="text-muted"> · {r.item.label}</span> : null}</span>
                <span className="text-muted">{r.delta > 0 ? `+${r.delta}` : r.delta} → {r.item.counted_qty}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Modal isOpen={manual} onClose={() => setManual(false)} title="Type a barcode" size="sm">
        <ManualEntry onSubmit={(code) => { setManual(false); handleScan(code) }} onCancel={() => setManual(false)} />
      </Modal>

      <Modal isOpen={!!unknown} onClose={() => setUnknown(null)} title="Barcode not found" size="sm">
        <div className="space-y-3">
          <p className="text-muted text-sm">
            <span className="text-white font-mono">{unknown}</span> isn&apos;t on any product yet. Pick the product it belongs to and it will be saved for next time.
          </p>
          <input className="input-base text-sm" placeholder="Search products" aria-label="Search products" value={search} onChange={e => setSearch(e.target.value)} />
          <ul className="max-h-64 overflow-y-auto divide-y divide-border border border-border rounded-xl">
            {items.map(r => (
              <li key={itemKey(r)}>
                <button type="button" onClick={() => linkTo(r)} disabled={link.isPending}
                  className="focus-ring w-full min-h-11 px-4 py-2 text-left text-sm text-white hover:bg-background">
                  {r.name}{r.label ? <span className="text-muted"> · {r.label}</span> : null}
                </button>
              </li>
            ))}
          </ul>
          <p className="text-muted text-xs">Not in the list? Ask a manager to add the product in Admin → Products, then scan it again.</p>
        </div>
      </Modal>
    </div>
  )
}
