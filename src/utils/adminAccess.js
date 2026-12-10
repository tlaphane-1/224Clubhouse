/**
 * Admin pages a cashier of a run-the-shop store (E420, canRunShop) may open.
 * UI only: the database enforces the same split with can_run_shop()
 * (migration 20261210100000_staff_run_shop).
 */
export const SHOP_ROUTES = ['/admin/dashboard', '/admin/products', '/admin/orders', '/admin/labels', '/admin/report']

const isShopPath = (path) => SHOP_ROUTES.some(r => path === r || path.startsWith(`${r}/`))

/** May this person open `path`? Admins open everything; cashiers only the shop pages. */
export function canOpenAdminRoute(path, { isAdmin = false, canRunShop = false } = {}) {
  if (isAdmin) return true
  return canRunShop && isShopPath(path)
}

/** The admin menu this person sees: everything for admins, the shop pages for cashiers. */
export function adminNavFor({ isAdmin = false, canRunShop = false } = {}, items) {
  if (isAdmin) return items
  if (!canRunShop) return []
  return items.filter(i => isShopPath(i.to))
}

/**
 * Does this person load any of the store's orders (invoice page), or only
 * their own? Admins and E420 cashiers see all; orders_admin_select
 * (can_run_shop()) is still the real boundary.
 */
export function seesAllOrders({ isAdmin = false, canRunShop = false } = {}) {
  return isAdmin || canRunShop
}
