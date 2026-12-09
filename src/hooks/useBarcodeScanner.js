import { useEffect, useRef } from 'react'
import { createScanBuffer } from '../utils/scanBuffer'

// Listens for a hardware barcode scanner in keyboard (HID) mode anywhere on the
// page. Typing in normal text boxes is ignored unless the box has
// data-scanner-input. `onScan(code)` gets each scanned code.
export function useBarcodeScanner(onScan, { enabled = true } = {}) {
  const onScanRef = useRef(onScan)
  useEffect(() => { onScanRef.current = onScan }, [onScan])

  useEffect(() => {
    if (!enabled) return undefined
    const buffer = createScanBuffer({ onScan: (code) => onScanRef.current(code) })
    // Capture phase + preventDefault: the scanner's Enter must not also press
    // whichever button was tapped last (+1, Undo, Finalise).
    const onKey = (e) => {
      if (buffer.handleKey({ key: e.key, target: e.target })) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [enabled])
}
