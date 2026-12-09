// Beep + buzz after a scan: a high short beep for a known item, a low longer
// one for an unknown barcode. Silently does nothing where audio is blocked.
let ctx

export function scanFeedback(ok = true) {
  try {
    navigator.vibrate?.(ok ? 50 : [80, 60, 80])
    ctx ??= new (window.AudioContext || window.webkitAudioContext)()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.value = ok ? 1400 : 300
    gain.gain.value = 0.08
    osc.connect(gain)
    gain.connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + (ok ? 0.08 : 0.25))
  } catch {
    // no sound available: the on-screen message still shows
  }
}
