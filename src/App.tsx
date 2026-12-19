import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SocketProvider } from './context/SocketContext';
import { PomodoroProvider } from './context/PomodoroContext';
import { Brand } from './components/Logo';
import { AppShell } from './components/AppShell';
import { AuthPage } from './pages/AuthPage';
import { FocusPage } from './pages/FocusPage';
import { RoomsPage } from './pages/RoomsPage';
import { RoomPage } from './pages/RoomPage';
import { ChatPage } from './pages/ChatPage';
import { ComparePage } from './pages/ComparePage';
import { LearningPage } from './pages/LearningPage';
import { PublicSharePage } from './pages/PublicSharePage';
import { PrivacyPage, TermsPage } from './pages/LegalPages';
import { AdminPage, InvitePage, ResetPasswordPage } from './pages/AccountPages';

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
      <PomodoroProvider>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/" element={<FocusPage />} />
            <Route path="/rooms" element={<RoomsPage />} />
            <Route path="/rooms/:roomId" element={<RoomPage />} />
            <Route path="/chat" element={<ChatPage />} />
            <Route path="/compare" element={<ComparePage />} />
            <Route path="/learning" element={<LearningPage />} />
            <Route path="/invite/:token" element={<InvitePage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </PomodoroProvider>
    </SocketProvider>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/share/:token" element={<PublicSharePage />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/terms" element={<TermsPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="*" element={<AuthGate />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
