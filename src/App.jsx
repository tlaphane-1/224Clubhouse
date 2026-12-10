import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'react-hot-toast'
import { TOAST_OPTIONS } from './utils/toastTheme'
import { AuthProvider } from './context/AuthContext'
import { useAuth } from './context/useAuth'
import { CartProvider } from './context/CartContext'
import AgeGate from './components/layout/AgeGate'
import PageTracker from './components/layout/PageTracker'
import Navbar from './components/layout/Navbar'
import Footer from './components/layout/Footer'
import ErrorBoundary from './components/ErrorBoundary'
import NotFound from './pages/NotFound'
import { IS_COLLECT, IN_STORE } from './tenant'
import { canOpenAdminRoute } from './utils/adminAccess'
import StaffRoute from './components/counter/StaffRoute'
import StaffUnlock from './components/counter/StaffUnlock'
import { isTableLocked } from './utils/tableLock'

// Pages are lazy-loaded: each becomes its own chunk fetched on demand, so the
// storefront's initial bundle no longer ships the admin panel, checkout,
// Firebase, or Paystack code.
const Home = lazy(() => import('./pages/Home'))
const Store = lazy(() => import('./pages/Store'))
const ProductDetail = lazy(() => import('./pages/ProductDetail'))
const Cart = lazy(() => import('./pages/Cart'))
const Checkout = lazy(() => import('./pages/Checkout'))
const OrderConfirmation = lazy(() => import('./pages/OrderConfirmation'))
const TrackOrder = lazy(() => import('./pages/TrackOrder'))
const MyOrders = lazy(() => import('./pages/MyOrders'))
const Account = lazy(() => import('./pages/Account'))
const MemberCardInfo = lazy(() => import('./pages/MemberCardInfo'))
const OrderDetail = lazy(() => import('./pages/OrderDetail'))
const Invoice = lazy(() => import('./pages/Invoice'))
const ResetPassword = lazy(() => import('./pages/ResetPassword'))
const Events = lazy(() => import('./pages/Events'))
const EventDetail = lazy(() => import('./pages/EventDetail'))
const Unsubscribe = lazy(() => import('./pages/Unsubscribe'))
const Membership = lazy(() => import('./pages/Membership'))
const About = lazy(() => import('./pages/About'))
const Contact = lazy(() => import('./pages/Contact'))
const PrivacyPolicy = lazy(() => import('./pages/legal/PrivacyPolicy'))
const Terms = lazy(() => import('./pages/legal/Terms'))
const DeliveryReturns = lazy(() => import('./pages/legal/DeliveryReturns'))
const Login = lazy(() => import('./pages/Login'))
const Dashboard = lazy(() => import('./pages/admin/Dashboard'))
const Products = lazy(() => import('./pages/admin/Products'))
const Orders = lazy(() => import('./pages/admin/Orders'))
const AdminEvents = lazy(() => import('./pages/admin/Events'))
const AdminMemberships = lazy(() => import('./pages/admin/Memberships'))
const AdminMessages = lazy(() => import('./pages/admin/Messages'))
const AdminNewsletter = lazy(() => import('./pages/admin/Newsletter'))
const AdminDiscounts = lazy(() => import('./pages/admin/Discounts'))
const AdminReports = lazy(() => import('./pages/admin/Reports'))
const AdminReviews = lazy(() => import('./pages/admin/Reviews'))
const AdminAnalytics = lazy(() => import('./pages/admin/Analytics'))
const AdminDrivers = lazy(() => import('./pages/admin/Drivers'))
const AdminStaff = lazy(() => import('./pages/admin/Staff'))
const AdminShifts = lazy(() => import('./pages/admin/Shifts'))
const AdminLabels = lazy(() => import('./pages/admin/Labels'))
const AdminStock = lazy(() => import('./pages/admin/Stock'))
const DailyReport = lazy(() => import('./pages/admin/DailyReport'))
const AdminAlerts = lazy(() => import('./pages/admin/Alerts'))
const DriverPortal = lazy(() => import('./pages/driver/DriverPortal'))
const Counter = lazy(() => import('./pages/counter/Counter'))
const TableMode = lazy(() => import('./pages/counter/TableMode'))

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 2, // 2 min
      retry: 1,
    },
  },
})

function PageFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" />
    </div>
  )
}

function ProtectedRoute({ children }) {
  const { user, loading, isAdmin, canRunShop } = useAuth()
  const { pathname } = useLocation()

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <div className="w-8 h-8 border-2 border-gold border-t-transparent rounded-full animate-spin" />
      </div>
    )
  }

  // Admins open every admin page; E420 cashiers (canRunShop) only the shop
  // pages (adminAccess.js). Signed-in cashiers elsewhere go back to the counter.
  if (!user || !canOpenAdminRoute(pathname, { isAdmin, canRunShop })) {
    return <Navigate to={user && canRunShop ? '/counter' : '/admin/login'} replace />
  }

  // The tablet is in table mode (customers use it): admin pages need the password.
  if (isTableLocked()) {
    return (
      <div className="min-h-screen bg-background px-4 py-10">
        <StaffUnlock onUnlocked={() => window.location.reload()} />
      </div>
    )
  }

  return children
}

function PublicLayout({ children }) {
  return (
    <>
      <Navbar />
      <main>{children}</main>
      <Footer />
    </>
  )
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <CartProvider>
          <BrowserRouter>
            <AgeGate />
            <PageTracker />
            <Toaster position="top-right" toastOptions={TOAST_OPTIONS} />
            <ErrorBoundary>
            <Suspense fallback={<PageFallback />}>
              <Routes>
                {/* Public */}
                <Route path="/" element={<PublicLayout><Home /></PublicLayout>} />
                <Route path="/store" element={<PublicLayout><Store /></PublicLayout>} />
                <Route path="/store/:slug" element={<PublicLayout><ProductDetail /></PublicLayout>} />
                <Route path="/cart" element={<PublicLayout><Cart /></PublicLayout>} />
                <Route path="/checkout" element={<PublicLayout><Checkout /></PublicLayout>} />
                <Route path="/order-confirmation/:id" element={<PublicLayout><OrderConfirmation /></PublicLayout>} />
                <Route path="/track" element={<PublicLayout><TrackOrder /></PublicLayout>} />
                {/* No ProtectedRoute: the page shows sign-in itself when logged out. */}
                <Route path="/orders" element={<PublicLayout><MyOrders /></PublicLayout>} />
                <Route path="/account" element={<PublicLayout><Account /></PublicLayout>} />
                {IN_STORE && <Route path="/m/:token" element={<PublicLayout><MemberCardInfo /></PublicLayout>} />}
                <Route path="/orders/:id" element={<PublicLayout><OrderDetail /></PublicLayout>} />
                {/* Bare page (no navbar/footer) so it prints as a clean A4 invoice. */}
                <Route path="/orders/:id/invoice" element={<Invoice />} />
                {/* Password-recovery landing page — the emailed reset link points here. */}
                <Route path="/reset-password" element={<PublicLayout><ResetPassword /></PublicLayout>} />
                <Route path="/events" element={<PublicLayout><Events /></PublicLayout>} />
                <Route path="/events/:id" element={<PublicLayout><EventDetail /></PublicLayout>} />
                {/* Public on purpose: unsubscribe links are opened from an email client. */}
                <Route path="/unsubscribe" element={<PublicLayout><Unsubscribe /></PublicLayout>} />
                <Route path="/membership" element={<PublicLayout><Membership /></PublicLayout>} />
                <Route path="/about" element={<PublicLayout><About /></PublicLayout>} />
                <Route path="/contact" element={<PublicLayout><Contact /></PublicLayout>} />
                <Route path="/privacy" element={<PublicLayout><PrivacyPolicy /></PublicLayout>} />
                <Route path="/terms" element={<PublicLayout><Terms /></PublicLayout>} />
                <Route path="/delivery-returns" element={<PublicLayout><DeliveryReturns /></PublicLayout>} />

                {/* Admin */}
                <Route path="/admin/login" element={<Login />} />
                <Route path="/admin/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
                <Route path="/admin/products" element={<ProtectedRoute><Products /></ProtectedRoute>} />
                <Route path="/admin/orders" element={<ProtectedRoute><Orders /></ProtectedRoute>} />
                <Route path="/admin/events" element={<ProtectedRoute><AdminEvents /></ProtectedRoute>} />
                <Route path="/admin/memberships" element={<ProtectedRoute><AdminMemberships /></ProtectedRoute>} />
                <Route path="/admin/messages" element={<ProtectedRoute><AdminMessages /></ProtectedRoute>} />
                <Route path="/admin/newsletter" element={<ProtectedRoute><AdminNewsletter /></ProtectedRoute>} />
                <Route path="/admin/discounts" element={<ProtectedRoute><AdminDiscounts /></ProtectedRoute>} />
                <Route path="/admin/reports" element={<ProtectedRoute><AdminReports /></ProtectedRoute>} />
                <Route path="/admin/analytics" element={<ProtectedRoute><AdminAnalytics /></ProtectedRoute>} />
                {/* Collect stores have no drivers: no driver admin, no driver portal. */}
                {!IS_COLLECT && <Route path="/admin/drivers" element={<ProtectedRoute><AdminDrivers /></ProtectedRoute>} />}
                <Route path="/admin/alerts" element={<ProtectedRoute><AdminAlerts /></ProtectedRoute>} />
                {IN_STORE && <Route path="/admin/staff" element={<ProtectedRoute><AdminStaff /></ProtectedRoute>} />}
                {IN_STORE && <Route path="/admin/shifts" element={<ProtectedRoute><AdminShifts /></ProtectedRoute>} />}
                {IN_STORE && <Route path="/admin/labels" element={<ProtectedRoute><AdminLabels /></ProtectedRoute>} />}
                {IN_STORE && <Route path="/admin/stock" element={<ProtectedRoute><AdminStock /></ProtectedRoute>} />}
                {/* Bare printable page (Save PDF), like the invoice. */}
                {IN_STORE && <Route path="/admin/report" element={<ProtectedRoute><DailyReport /></ProtectedRoute>} />}
                {IN_STORE && <Route path="/admin/report/:day" element={<ProtectedRoute><DailyReport /></ProtectedRoute>} />}

                {/* Driver portal: its own phone-first layout; the page handles sign-in and access. */}
                {!IS_COLLECT && <Route path="/driver" element={<DriverPortal />} />}
                {/* Counter tablet: staff accounts only (shift clock-in; sales next). */}
                {IN_STORE && <Route path="/counter" element={<StaffRoute><Counter /></StaffRoute>} />}
                {/* Table mode: the same tablet as a customer menu; leaving needs the staff password. */}
                {IN_STORE && <Route path="/table" element={<StaffRoute allowLocked><TableMode /></StaffRoute>} />}
                <Route path="/admin/reviews" element={<ProtectedRoute><AdminReviews /></ProtectedRoute>} />

                {/* Fallback */}
                <Route path="*" element={<PublicLayout><NotFound /></PublicLayout>} />
              </Routes>
            </Suspense>
            </ErrorBoundary>
          </BrowserRouter>
        </CartProvider>
      </AuthProvider>
    </QueryClientProvider>
  )
}
