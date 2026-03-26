import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { isAuthenticated, getRole } from './lib/auth'
import { ToastProvider } from './hooks/useToast'
import { AppLayout } from './components/layout'
import Login from './pages/Login'
import Register from './pages/Register'
import Dashboard from './pages/Dashboard'
import Admin from './pages/Admin'
import Credentials from './pages/Credentials'
import Trading from './pages/Trading'
import Monitoring from './pages/Monitoring'
import Radar from './pages/Radar'
import Watchlist from './pages/Watchlist'

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  return isAuthenticated() ? <AppLayout>{children}</AppLayout> : <Navigate to="/login" replace />
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  if (!isAuthenticated()) return <Navigate to="/login" replace />
  if (getRole() !== 'admin') return <Navigate to="/" replace />
  return <AppLayout>{children}</AppLayout>
}

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/admin" element={<AdminRoute><Admin /></AdminRoute>} />
          <Route path="/credentials" element={<ProtectedRoute><Credentials /></ProtectedRoute>} />
          <Route path="/trading" element={<ProtectedRoute><Trading /></ProtectedRoute>} />
          <Route path="/monitoring" element={<ProtectedRoute><Monitoring /></ProtectedRoute>} />
          <Route path="/radar" element={<ProtectedRoute><Radar /></ProtectedRoute>} />
          <Route path="/watchlist" element={<ProtectedRoute><Watchlist /></ProtectedRoute>} />
          <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  )
}
