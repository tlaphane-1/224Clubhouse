/**
 * Where someone lands after choosing a password on /reset-password. Drivers
 * and invited staff arrive there from their welcome email, so send them to
 * where they work. 224 (not an in-store shop) keeps its old behaviour.
 */
export function afterPasswordResetPath({ isDriver = false, isAdmin = false, isStaff = false, inStore = false }) {
  if (isDriver) return '/driver'
  if (inStore && isAdmin) return '/admin/dashboard'
  if (inStore && isStaff) return '/counter'
  return '/orders'
}
