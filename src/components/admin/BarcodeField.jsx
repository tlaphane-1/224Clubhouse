import { useState } from 'react'
import { Camera } from 'lucide-react'
import Modal from '../ui/Modal'
import CameraScanner from '../counter/CameraScanner'
import { scanFeedback } from '../../utils/scanFeedback'

// A barcode input with "scan to fill" (phone camera). A plug-in scanner can
// also type straight into it (data-scanner-input).
export default function BarcodeField({ id, label = 'Barcode', value, onChange, small = false }) {
  const [scanning, setScanning] = useState(false)
  return (
    <div>
      <label htmlFor={id} className={small ? 'block text-muted text-xs mb-1' : 'block text-muted text-xs uppercase tracking-widest mb-1.5'}>{label}</label>
      <div className="flex gap-2">
        <input id={id} data-scanner-input className="input-base text-sm font-mono" maxLength={64} autoComplete="off"
          placeholder="Scan or type" value={value ?? ''} onChange={e => onChange(e.target.value)} />
        <button type="button" onClick={() => setScanning(true)} aria-label={`Scan ${label.toLowerCase()} with the camera`}
          className="btn-outline min-h-11 px-3 inline-flex items-center justify-center shrink-0"><Camera size={16} aria-hidden="true" /></button>
      </div>
      <Modal isOpen={scanning} onClose={() => setScanning(false)} title="Scan the barcode" size="sm">
        {scanning && (
          <CameraScanner
            onCode={(code) => { scanFeedback(true); onChange(code); setScanning(false) }}
            onClose={() => setScanning(false)}
          />
        )}
      </Modal>
    </div>
  )
}
