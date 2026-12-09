// Hardware barcode scanners in keyboard (HID) mode "type" the code very fast
// and press Enter. This tells such a burst apart from a person typing.
const MAX_GAP_MS = 50     // keys further apart than this are a person, not a scanner
const MIN_LENGTH = 4
const DEDUPE_MS = 300     // the same code again this soon is a double read

function isTextField(target) {
  if (!target) return false
  if (target.dataset && 'scannerInput' in target.dataset) return false
  const tag = String(target.tagName || '').toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true
}

export function createScanBuffer({ onScan, now = () => Date.now() }) {
  let chars = ''
  let lastKeyAt = -Infinity
  let lastCode = ''
  let lastCodeAt = -Infinity

  return {
    handleKey({ key, target }) {
      if (isTextField(target)) return
      const t = now()
      if (key === 'Enter') {
        const code = chars
        chars = ''
        if (code.length >= MIN_LENGTH && t - lastKeyAt <= MAX_GAP_MS) {
          if (code === lastCode && t - lastCodeAt < DEDUPE_MS) return
          lastCode = code
          lastCodeAt = t
          onScan(code)
        }
        return
      }
      if (typeof key !== 'string' || key.length !== 1) return // Shift, Tab, arrows …
      chars = t - lastKeyAt <= MAX_GAP_MS ? chars + key : key
      lastKeyAt = t
    },
  }
}
