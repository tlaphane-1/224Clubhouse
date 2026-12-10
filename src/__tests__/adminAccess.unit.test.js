/**
 * Which admin pages a signed-in person may open, and which menu they see.
 * Cashiers of a run-the-shop store (E420, canRunShop) get Dashboard,
 * Products, Orders, Labels and the Daily report — nothing else. The database
 * enforces the same split (can_run_shop()); this only drives the UI.
 *
 *   npx vitest run src/__tests__/adminAccess.unit.test.js
 */
import { describe, it, expect } from 'vitest'
import { adminNavFor, canOpenAdminRoute, SHOP_ROUTES, seesAllOrders } from '../utils/adminAccess'

const nav = [
  { to: '/admin/dashboard', label: 'Dashboard' },
  { to: '/admin/reports', label: 'Reports' },
  { to: '/admin/products', label: 'Products' },
  { to: '/admin/orders', label: 'Orders' },
  { to: '/admin/staff', label: 'Staff' },
  { to: '/admin/shifts', label: 'Shifts' },
  { to: '/admin/labels', label: 'Labels' },
  { to: '/admin/report', label: 'Daily report' },
  { to: '/admin/discounts', label: 'Discounts' },
]

describe('adminNavFor', () => {
  it('a cashier who runs the shop sees only the shop pages, in menu order', () => {
    expect(adminNavFor({ isAdmin: false, canRunShop: true }, nav).map(i => i.label))
      .toEqual(['Dashboard', 'Products', 'Orders', 'Labels', 'Daily report'])
  })

  it('an admin sees the whole menu', () => {
    expect(adminNavFor({ isAdmin: true, canRunShop: true }, nav)).toEqual(nav)
  })

  it('someone who is neither sees nothing', () => {
    expect(adminNavFor({ isAdmin: false, canRunShop: false }, nav)).toEqual([])
  })
})

describe('canOpenAdminRoute', () => {
  it('lets a cashier open the shop pages', () => {
    for (const path of ['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/labels', '/admin/report', '/admin/report/2026-12-09']) {
      expect(canOpenAdminRoute(path, { canRunShop: true })).toBe(true)
    }
  })

  it('keeps a cashier out of every other admin page', () => {
    for (const path of ['/admin/staff', '/admin/shifts', '/admin/stock', '/admin/reports', '/admin/discounts', '/admin/productsx']) {
      expect(canOpenAdminRoute(path, { canRunShop: true })).toBe(false)
    }
  })

  it('lets an admin open anything', () => {
    expect(canOpenAdminRoute('/admin/staff', { isAdmin: true })).toBe(true)
  })

  it('keeps out someone with neither flag (224 staff, customers)', () => {
    expect(canOpenAdminRoute('/admin/orders', {})).toBe(false)
  })

  it('lists exactly the five shop routes', () => {
    expect(SHOP_ROUTES).toEqual(['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/labels', '/admin/report'])
  })
})

describe('seesAllOrders (invoice page query shape)', () => {
  it("lets admins and E420 cashiers load any of the store's orders (RLS still decides)", () => {
    expect(seesAllOrders({ isAdmin: true })).toBe(true)
    expect(seesAllOrders({ canRunShop: true })).toBe(true)
  })

  it('limits everyone else to their own orders', () => {
    expect(seesAllOrders({})).toBe(false)
  })
})
