/**
 * The E420 counter uses the device camera (QR/barcode scanning, selfie
 * clock-in). A Permissions-Policy header of `camera=()` makes the browser
 * refuse the camera on every page before it even asks the user, so the
 * live site must allow it for its own pages. 224 has no counter and keeps
 * the camera blocked.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

function permissionsPolicy(file) {
  const cfg = JSON.parse(readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8'))
  const all = cfg.hosting.headers.flatMap(h => h.headers)
  return all.find(h => h.key === 'Permissions-Policy')?.value ?? ''
}

describe('hosting camera permission', () => {
  it('E420 lets its own pages use the camera', () => {
    expect(permissionsPolicy('firebase.explosive420.json')).toMatch(/(^|[ ,])camera=\(self\)/)
  })

  it('E420 still blocks the microphone and keeps geolocation to itself', () => {
    const p = permissionsPolicy('firebase.explosive420.json')
    expect(p).toContain('microphone=()')
    expect(p).toContain('geolocation=(self)')
  })

  it('224 is unchanged: camera stays blocked', () => {
    expect(permissionsPolicy('firebase.json')).toContain('camera=()')
  })
})
