import { useState } from 'react'

// Type a barcode by hand (a damaged label, or a Bluetooth scanner that hides
// the phone keyboard). Marked data-scanner-input so a scanner can type here too.
export default function ManualEntry({ onSubmit, onCancel }) {
  const [code, setCode] = useState('')
  const submit = (e) => {
    e.preventDefault()
    const value = code.trim()
    if (value.length < 4) return
    onSubmit(value)
    setCode('')
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <label htmlFor="manual-barcode" className="block text-muted text-xs uppercase tracking-widest mb-1.5">Barcode</label>
      <input id="manual-barcode" data-scanner-input className="input-base text-sm" inputMode="text" autoComplete="off" autoFocus
        value={code} onChange={e => setCode(e.target.value)} placeholder="e.g. 6001234567890" />
      <div className="flex gap-2">
        <button type="submit" disabled={code.trim().length < 4} className="btn-gold flex-1 min-h-11">Add</button>
        <button type="button" onClick={onCancel} className="btn-outline min-h-11 px-4 text-xs uppercase tracking-widest">Cancel</button>
      </div>
    </form>
  )
}
