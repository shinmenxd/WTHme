import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { PomodoroProvider } from './context/PomodoroContext';
import { SpecialFocusProvider } from './context/SpecialFocusContext';
import { Brand } from './components/Logo';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { FocusPage } from './pages/FocusPage';
const RoomsPage = lazy(() => import('./pages/RoomsPage').then((m) => ({ default: m.RoomsPage })));
const RoomPage = lazy(() => import('./pages/RoomPage').then((m) => ({ default: m.RoomPage })));
const FriendsPage = lazy(() => import('./pages/FriendsPage').then((m) => ({ default: m.FriendsPage })));
const ChatPage = lazy(() => import('./pages/ChatPage').then((m) => ({ default: m.ChatPage })));
const ComparePage = lazy(() => import('./pages/ComparePage').then((m) => ({ default: m.ComparePage })));
const LearningPage = lazy(() => import('./pages/LearningPage').then((m) => ({ default: m.LearningPage })));
const PublicSharePage = lazy(() => import('./pages/PublicSharePage').then((m) => ({ default: m.PublicSharePage })));
const PrivacyPage = lazy(() => import('./pages/LegalPages').then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import('./pages/LegalPages').then((m) => ({ default: m.TermsPage })));
const AdminPage = lazy(() => import('./pages/AccountPages').then((m) => ({ default: m.AdminPage })));
const InvitePage = lazy(() => import('./pages/AccountPages').then((m) => ({ default: m.InvitePage })));
const ResetPasswordPage = lazy(() => import('./pages/AccountPages').then((m) => ({ default: m.ResetPasswordPage })));

function AuthGate() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="screen-loading">
        <div className="card loading-card">
          <Brand />
          <LoaderCircle size={24} className="spin" aria-hidden="true" />
          <p>Opening Wthme…</p>
        </div>
      </div>
    );
  }

  if (!user) return <AuthPage />;

  return (
    <SocketProvider>
      <SpecialFocusProvider>
      <PomodoroProvider>
        <Suspense fallback={<div className="screen-loading"><p>Opening Wthme…</p></div>}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<FocusPage />} />
            <Route path="/rooms" element={<RoomsPage />} />
            <Route path="/rooms/:roomId" element={<RoomPage />} />
            <Route path="/friends" element={<FriendsPage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/learning" element={<LearningPage />} />
            <Route path="/invite/:token" element={<InvitePage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
        </Suspense>
      </PomodoroProvider>
      </SpecialFocusProvider>
    </SocketProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<div className="screen-loading"><p>Opening Wthme…</p></div>}>
        <Routes>
          <Route path="/share/:token" element={<PublicSharePage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="*" element={<AuthGate />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}
