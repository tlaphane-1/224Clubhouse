import { describe, it, expect } from 'vitest'
import { createScanBuffer } from './scanBuffer'

// Feeds keys at given times (ms) into a buffer and returns what it emitted.
function run(keys, opts = {}) {
  const out = []
  let t = 0
  const buf = createScanBuffer({ onScan: (code) => out.push(code), now: () => t, ...opts })
  for (const k of keys) {
    t = k.at
    buf.handleKey({ key: k.key, target: k.target })
  }
  return out
}
const fast = (text, start = 0, gap = 10) =>
  [...text].map((key, i) => ({ key, at: start + i * gap })).concat({ key: 'Enter', at: start + text.length * gap })

describe('createScanBuffer', () => {
  it('a fast burst of keys ending in Enter is a scan', () => {
    expect(run(fast('6001234567890'))).toEqual(['6001234567890'])
  })

  it('slow typing (a person on a keyboard) is not a scan', () => {
    expect(run(fast('12345', 0, 120))).toEqual([])
  })

  it('needs at least 4 characters', () => {
    expect(run(fast('123'))).toEqual([])
  })

  it('a slow key in the middle starts a new burst', () => {
    const keys = [{ key: '9', at: 0 }, { key: '9', at: 500 }, ...fast('1234', 510).slice(0)]
    expect(run(keys)).toEqual(['91234'])
  })

  it('ignores typing in a normal text box, but not in one marked data-scanner-input', () => {
    const input = { tagName: 'INPUT', dataset: {} }
    const scanBox = { tagName: 'INPUT', dataset: { scannerInput: '' } }
    expect(run(fast('12345678').map(k => ({ ...k, target: input })))).toEqual([])
    expect(run(fast('12345678').map(k => ({ ...k, target: scanBox })))).toEqual(['12345678'])
  })

  it('the same code twice within 300 ms counts once; after that it counts again', () => {
    const twice = [...fast('12345678', 0), ...fast('12345678', 100)]
    expect(run(twice)).toEqual(['12345678'])
    const later = [...fast('12345678', 0), ...fast('12345678', 600)]
    expect(run(later)).toEqual(['12345678', '12345678'])
  })

  it('ignores control keys like Shift', () => {
    const keys = [{ key: 'Shift', at: 0 }, ...fast('ABC123', 5)]
    expect(run(keys)).toEqual(['ABC123'])
  })

  it("tells the caller when a key was the scanner's Enter, so it can stop that Enter pressing a focused button", () => {
    let t = 0
    const buf = createScanBuffer({ onScan: () => {}, now: () => t })
    const handled = []
    for (const k of fast('6001234567890')) { t = k.at; handled.push(buf.handleKey({ key: k.key })) }
    expect(handled.at(-1)).toBe(true)
    t = 5000
    expect(buf.handleKey({ key: 'Enter' })).toBe(false) // a person pressing Enter
  })
})
