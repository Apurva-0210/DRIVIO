import React, { Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useLocation } from 'react-router-dom';
import Navbar from './components/Navbar';
import Footer from './components/Footer';
import ToastHost from './components/Toast';
import ProtectedRoute from './components/ProtectedRoute';
import { PageSkeleton } from './components/Skeleton';

// Route-level Code Splitting (React.lazy) for fast initial load
const Home = lazy(() => import('./pages/Home'));
const BookingSearch = lazy(() => import('./pages/BookingSearch'));
const BookingSeat = lazy(() => import('./pages/BookingSeat'));
const BookingCheckout = lazy(() => import('./pages/BookingCheckout'));
const BookingDetails = lazy(() => import('./pages/BookingDetails'));
const Login = lazy(() => import('./pages/Login'));
const Register = lazy(() => import('./pages/Register'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const Contact = lazy(() => import('./pages/Contact'));
const Testimonials = lazy(() => import('./pages/Testimonials'));
const Gallery = lazy(() => import('./pages/Gallery'));

// Admin Pages
const AdminDashboard = lazy(() => import('./pages/Admin/Dashboard'));
const AdminBookingsList = lazy(() => import('./pages/Admin/BookingsList'));
const AdminBills = lazy(() => import('./pages/Admin/Bills'));
const AdminSchedules = lazy(() => import('./pages/Admin/Schedules'));
const AdminVehicles = lazy(() => import('./pages/Admin/Vehicles'));
const AdminUsers = lazy(() => import('./pages/Admin/Users'));
const AdminTolls = lazy(() => import('./pages/Admin/Tolls'));
const AdminRefunds = lazy(() => import('./pages/Admin/Refunds'));
const AdminCorporate = lazy(() => import('./pages/Admin/CorporateApprovals'));
const AdminContacts = lazy(() => import('./pages/Admin/Contacts'));
const AdminGallery = lazy(() => import('./pages/Admin/Gallery'));

// Agent Pages
const AgentTrips = lazy(() => import('./pages/Agent/Trips'));
const AgentDashboard = lazy(() => import('./pages/Agent/Dashboard'));

// Driver Pages
const DriverDashboard = lazy(() => import('./pages/Driver/Dashboard'));
const DriverRoutes = lazy(() => import('./pages/Driver/Routes'));
const DriverSeats = lazy(() => import('./pages/Driver/Seats'));
const DriverTrips = lazy(() => import('./pages/Driver/Trips'));
const DriverLiveTracker = lazy(() => import('./pages/Driver/Tracker'));

// Manager Pages
const ManagerFleet = lazy(() => import('./pages/Manager/Fleet'));
const ManagerDashboard = lazy(() => import('./pages/Manager/Dashboard'));

// Company Admin Pages
const CompanyCharter = lazy(() => import('./pages/Company/Charter'));
const CompanyRequests = lazy(() => import('./pages/Company/CharterRequests'));

// Customer Pages
const MyBookings = lazy(() => import('./pages/MyBookings'));
const TrackBus = lazy(() => import('./pages/TrackBus'));
const Profile = lazy(() => import('./pages/Profile'));

export default function App() {
  const location = useLocation();
  const token = localStorage.getItem('token');

  const HomeRedirect = () => {
    const activeToken = localStorage.getItem('token');
    if (!activeToken) return <Home />;
    let activeUser = null;
    try {
      activeUser = JSON.parse(atob(activeToken.split('.')[1]));
    } catch (_) {
      return <Home />;
    }

    switch (activeUser?.role) {
      case 'admin': return <Navigate to="/admin/dashboard" replace />;
      case 'agent': return <Navigate to="/agent/dashboard" replace />;
      case 'driver': return <Navigate to="/driver/dashboard" replace />;
      case 'manager': return <Navigate to="/manager/dashboard" replace />;
      case 'company_admin': return <Navigate to="/company/charter" replace />;
      case 'customer': return <Navigate to="/my-bookings" replace />;
      default: return <Home />;
    }
  };

  return (
    <div className="d-flex flex-column min-vh-100">
      <ToastHost />
      <Navbar />

      <main className="flex-grow-1 page-transition" key={location.pathname}>
        <Suspense fallback={<PageSkeleton />}>
          <Routes location={location}>
            {/* Public Routes */}
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/search" element={<BookingSearch />} />
            <Route path="/seats" element={<BookingSeat />} />
            <Route path="/checkout" element={<BookingCheckout />} />
            <Route path="/booking/:id" element={<BookingDetails />} />
            <Route path="/login" element={!token ? <Login /> : <Navigate to="/" replace />} />
            <Route path="/register" element={!token ? <Register /> : <Navigate to="/" replace />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            <Route path="/reset-password" element={<ResetPassword />} />
            <Route path="/contact" element={<Contact />} />
            <Route path="/testimonials" element={<Testimonials />} />
            <Route path="/gallery" element={<Gallery />} />

            {/* Admin Routes */}
            <Route path="/admin" element={<Navigate to="/admin/dashboard" replace />} />
            <Route path="/admin/dashboard" element={<ProtectedRoute role="admin"><AdminDashboard /></ProtectedRoute>} />
            <Route path="/admin/bookings" element={<ProtectedRoute role="admin"><AdminBookingsList /></ProtectedRoute>} />
            <Route path="/admin/bills" element={<ProtectedRoute role="admin"><AdminBills /></ProtectedRoute>} />
            <Route path="/admin/schedules" element={<ProtectedRoute role="admin"><AdminSchedules /></ProtectedRoute>} />
            <Route path="/admin/vehicles" element={<ProtectedRoute role="admin"><AdminVehicles /></ProtectedRoute>} />
            <Route path="/admin/users" element={<ProtectedRoute role="admin"><AdminUsers /></ProtectedRoute>} />
            <Route path="/admin/tolls" element={<ProtectedRoute role="admin"><AdminTolls /></ProtectedRoute>} />
            <Route path="/admin/refunds" element={<ProtectedRoute role="admin"><AdminRefunds /></ProtectedRoute>} />
            <Route path="/admin/corporate" element={<ProtectedRoute role="admin"><AdminCorporate /></ProtectedRoute>} />
            <Route path="/admin/contacts" element={<ProtectedRoute role="admin"><AdminContacts /></ProtectedRoute>} />
            <Route path="/admin/gallery" element={<ProtectedRoute role="admin"><AdminGallery /></ProtectedRoute>} />

            {/* Agent Routes */}
            <Route path="/agent" element={<Navigate to="/agent/dashboard" replace />} />
            <Route path="/agent/dashboard" element={<ProtectedRoute role="agent"><AgentDashboard /></ProtectedRoute>} />
            <Route path="/agent/trips" element={<ProtectedRoute role="agent"><AgentTrips /></ProtectedRoute>} />

            {/* Driver Routes */}
            <Route path="/driver" element={<Navigate to="/driver/dashboard" replace />} />
            <Route path="/driver/dashboard" element={<ProtectedRoute role="driver"><DriverDashboard /></ProtectedRoute>} />
            <Route path="/driver/routes" element={<ProtectedRoute role="driver"><DriverRoutes /></ProtectedRoute>} />
            <Route path="/driver/seats" element={<ProtectedRoute role="driver"><DriverSeats /></ProtectedRoute>} />
            <Route path="/driver/seats/:schedule_id" element={<ProtectedRoute role="driver"><DriverSeats /></ProtectedRoute>} />
            <Route path="/driver/trips" element={<ProtectedRoute role="driver"><DriverTrips /></ProtectedRoute>} />
            <Route path="/driver/tracker" element={<ProtectedRoute role="driver"><DriverLiveTracker /></ProtectedRoute>} />

            {/* Manager Routes */}
            <Route path="/manager" element={<Navigate to="/manager/dashboard" replace />} />
            <Route path="/manager/dashboard" element={<ProtectedRoute role="manager"><ManagerDashboard /></ProtectedRoute>} />
            <Route path="/manager/fleet" element={<ProtectedRoute role="manager"><ManagerFleet /></ProtectedRoute>} />
            <Route path="/manager/vehicles" element={<Navigate to="/manager/fleet" replace />} />

            {/* Company Admin Routes */}
            <Route path="/company" element={<Navigate to="/company/charter" replace />} />
            <Route path="/company/charter" element={<ProtectedRoute role="company_admin"><CompanyCharter /></ProtectedRoute>} />
            <Route path="/company/requests" element={<ProtectedRoute role="company_admin"><CompanyRequests /></ProtectedRoute>} />
            <Route path="/company/charter/requests" element={<Navigate to="/company/requests" replace />} />

            {/* Customer Routes */}
            <Route path="/my-bookings" element={<ProtectedRoute><MyBookings /></ProtectedRoute>} />
            <Route path="/track-bus" element={<TrackBus />} />
            <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />

            {/* 404 */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </main>

      <Footer />
    </div>
  );
}
