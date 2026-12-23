import { describe, it, expect } from 'vitest'
import { afterPasswordResetPath } from './afterPasswordReset'

describe('afterPasswordResetPath', () => {
  it('drivers go to their portal', () => {
    expect(afterPasswordResetPath({ isDriver: true, inStore: true, isStaff: true })).toBe('/driver')
  })
  it('in an in-store shop, managers go to the admin pages and staff to the counter', () => {
    expect(afterPasswordResetPath({ inStore: true, isAdmin: true, isStaff: true })).toBe('/admin/dashboard')
    expect(afterPasswordResetPath({ inStore: true, isStaff: true })).toBe('/counter')
  })
  it('everyone else (and every 224 account) keeps going to their orders', () => {
    expect(afterPasswordResetPath({ inStore: false, isAdmin: true, isStaff: true })).toBe('/orders')
    expect(afterPasswordResetPath({ inStore: true })).toBe('/orders')
  })
})
