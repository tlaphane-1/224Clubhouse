import { useState } from 'react'
import { Link, NavLink, useNavigate } from 'react-router-dom'
import { LayoutDashboard, ChartColumn, Activity, Truck, Bell, Package, ShoppingCart, Calendar, Crown, Ticket, Star, Mail, Newspaper, LogOut, Menu, X, UserCheck, Clock, ClipboardList, Printer, ArrowLeft, FileText } from 'lucide-react'
import { useAuth } from '../../context/useAuth'
import BrandLogo from '../ui/BrandLogo'
import { tenant, IS_COLLECT, IN_STORE } from '../../tenant'
import { adminNavFor } from '../../utils/adminAccess'

const navItems = [
  { to: '/admin/dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/admin/reports', icon: ChartColumn, label: 'Reports' },
  { to: '/admin/analytics', icon: Activity, label: 'Visitors' },
  { to: '/admin/products', icon: Package, label: 'Products' },
  { to: '/admin/orders', icon: ShoppingCart, label: 'Orders' },
  // Collect stores have no drivers.
  ...(IS_COLLECT ? [] : [{ to: '/admin/drivers', icon: Truck, label: 'Drivers' }]),
  // In-store system (counter tablet): staff accounts and their shifts.
  ...(IN_STORE ? [
    { to: '/admin/staff', icon: UserCheck, label: 'Staff' },
    { to: '/admin/shifts', icon: Clock, label: 'Shifts' },
    { to: '/admin/stock', icon: ClipboardList, label: 'Stock' },
    { to: '/admin/labels', icon: Printer, label: 'Labels' },
    { to: '/admin/report', icon: FileText, label: 'Daily report' },
  ] : []),
  { to: '/admin/events', icon: Calendar, label: 'Events' },
  { to: '/admin/memberships', icon: Crown, label: 'Memberships' },
  { to: '/admin/discounts', icon: Ticket, label: 'Discounts' },
  { to: '/admin/reviews', icon: Star, label: 'Reviews' },
  { to: '/admin/messages', icon: Mail, label: 'Messages' },
  { to: '/admin/newsletter', icon: Newspaper, label: 'Newsletter' },
  // The Alerts page is the Telegram set-up; a store with Telegram off has none.
  ...(tenant.telegram ? [{ to: '/admin/alerts', icon: Bell, label: 'Alerts' }] : []),
]

export default function AdminLayout({ children }) {
  const { user, signOut, isAdmin, canRunShop } = useAuth()
  // Cashiers of a run-the-shop store see only their pages (adminAccess.js).
  const items = adminNavFor({ isAdmin, canRunShop }, navItems)
  const cashier = !isAdmin && canRunShop
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)

  const handleSignOut = async () => {
    await signOut()
    navigate('/admin/login')
  }

  // Shared sidebar contents — rendered in both the desktop aside and the mobile drawer.
  const sidebar = (onNavigate) => (
    <>
      <div className="p-6 border-b border-border">
        <BrandLogo className="h-9" />
        <div className="text-muted text-xs tracking-[0.3em] uppercase font-light mt-2">Admin Panel</div>
      </div>

      <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
        {cashier && (
          <Link to="/counter" onClick={onNavigate}
            className="focus-ring flex items-center gap-3 px-4 py-3 mb-2 rounded-lg text-sm font-medium text-muted hover:text-white hover:bg-border border-b border-border transition-all duration-200">
            <ArrowLeft size={18} aria-hidden="true" />
            Back to counter
          </Link>
        )}
        {items.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            onClick={onNavigate}
            className={({ isActive }) =>
              `flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-medium transition-all duration-200 ${
                isActive
                  ? 'bg-gold/10 text-gold border border-gold/20'
                  : 'text-muted hover:text-white hover:bg-border'
              }`
            }
          >
            <Icon size={18} />
            {label}
          </NavLink>
        ))}
      </nav>

      <div className="p-4 border-t border-border">
        <p className="text-muted text-xs truncate mb-3">{user?.email}</p>
        <button
          onClick={handleSignOut}
          className="flex items-center gap-2 text-muted hover:text-red-400 transition-colors text-sm w-full"
        >
          <LogOut size={16} />
          Sign Out
        </button>
      </div>
    </>
  )

  return (
    <div className="flex min-h-screen bg-background">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex w-64 bg-surface border-r border-border flex-col flex-shrink-0">
        {sidebar()}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <>
          <div
            className="fixed inset-0 z-[60] bg-black/60 backdrop-blur-sm lg:hidden"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="fixed top-0 left-0 bottom-0 z-[70] w-64 max-w-[80%] bg-surface border-r border-border flex flex-col lg:hidden">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-5 right-4 text-muted hover:text-white"
              aria-label="Close menu"
            >
              <X size={22} />
            </button>
            {sidebar(() => setMobileOpen(false))}
          </aside>
        </>
      )}

      {/* Main column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile top bar */}
        <header className="lg:hidden sticky top-0 z-30 flex items-center justify-between bg-surface border-b border-border px-4 h-16">
          <div className="flex items-center gap-2">
            <BrandLogo className="h-7" />
            <span className="text-muted text-xs tracking-[0.3em] uppercase font-light">Admin</span>
          </div>
          <button
            onClick={() => setMobileOpen(true)}
            className="text-muted hover:text-white p-2 -mr-2"
            aria-label="Open menu"
          >
            <Menu size={24} />
          </button>
        </header>

        <main className="flex-1 overflow-auto">
          <div className="p-4 sm:p-6 lg:p-8">{children}</div>
        </main>
      </div>
    </div>
  )
}
