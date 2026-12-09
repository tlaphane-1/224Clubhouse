import { useEffect, useRef, useState } from 'react'
import { BrowserMultiFormatReader } from '@zxing/browser'
import { cameraErrorMessage } from '../../utils/camera'

// Phone-camera barcode scanner for stock taking: EAN-13/8, UPC-A/E, Code 128,
// Code 39 and QR. Uses the phone's built-in detector where there is one
// (Android Chrome), ZXing otherwise (iPhone Safari). The camera stays open
// between scans; the same code again within 1.5 s is ignored.
const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code']
const REPEAT_MS = 1500

export default function CameraScanner({ onCode, onClose }) {
  const videoRef = useRef(null)
  const onCodeRef = useRef(onCode)
  const lastRef = useRef({ text: '', at: 0 })
  const [error, setError] = useState('')

  useEffect(() => { onCodeRef.current = onCode }, [onCode])

  useEffect(() => {
    let cancelled = false
    let stream
    let timer
    let zxingControls

    const emit = (text) => {
      const now = Date.now()
      if (!text || (text === lastRef.current.text && now - lastRef.current.at < REPEAT_MS)) return
      lastRef.current = { text, at: now }
      onCodeRef.current(text)
    }

    async function start() {
      const native = 'BarcodeDetector' in window
        ? await window.BarcodeDetector.getSupportedFormats?.().then(f => FORMATS.filter(x => f.includes(x))).catch(() => [])
        : []
      if (native.length) {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (cancelled) {
          // Closed while the camera was starting: cleanup already ran, so stop it here.
          stream.getTracks().forEach(t => t.stop())
          return
        }
        const video = videoRef.current
        video.srcObject = stream
        await video.play()
        const detector = new window.BarcodeDetector({ formats: native })
        const tick = async () => {
          if (cancelled) return
          try {
            const codes = await detector.detect(video)
            if (codes[0]) emit(codes[0].rawValue)
          } catch {
            // a frame that can't be read: try the next one
          }
          timer = setTimeout(tick, 200)
        }
        tick()
      } else {
        const reader = new BrowserMultiFormatReader()
        zxingControls = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } } }, videoRef.current,
          (result) => { if (result) emit(result.getText()) },
        )
        if (cancelled) zxingControls.stop()
      }
    }

    start().catch((err) => { if (!cancelled) setError(cameraErrorMessage(err)) })
    return () => {
      cancelled = true
      clearTimeout(timer)
      zxingControls?.stop()
      stream?.getTracks().forEach(t => t.stop())
    }
  }, [])

  return (
    <div className="space-y-3">
      {error ? (
        <p className="text-red-400 text-sm" role="alert">{error}</p>
      ) : (
        <video ref={videoRef} className="w-full rounded-xl bg-black aspect-video object-cover" muted playsInline aria-label="Camera view for scanning barcodes" />
      )}
      <button type="button" onClick={onClose} className="btn-outline w-full min-h-11 text-xs uppercase tracking-widest">
        Close camera
      </button>
    </div>
  )
}
