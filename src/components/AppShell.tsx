import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  BookOpen,
  CheckCircle2,
  Info,
  LoaderCircle,
  LogOut,
  MessageCircle,
  Mic,
  MicOff,
  MonitorUp,
  MonitorX,
  Moon,
  Pencil,
  Phone,
  PhoneOff,
  Sun,
  Timer,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useStudy } from '../context/PomodoroContext';
import { Brand } from './Logo';
import { Avatar } from './Avatar';
import { ProfileDialog } from './ProfileDialog';
import { ScreenQualitySelect } from './ScreenShare';

const navClass = ({ isActive }: { isActive: boolean }) => `nav-link${isActive ? ' is-active' : ''}`;

export function AppShell() {
  const { user, logout } = useAuth();
  const {
    connection,
    incomingCall,
    activeCall,
    acceptIncomingCall,
    declineIncomingCall,
    voiceBusy,
    voiceOn,
    muted,
    deafened,
    speaking,
    toggleMute,
    toggleDeafen,
    sharingScreen,
    screenQuality,
    setScreenQuality,
    toggleScreenShare,
    stopVoice,
  } = useSocket();
  const { notice, dismissNotice } = useStudy();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem('wthme-theme', theme);
    } catch {
      // Private browsing can block local storage. The theme still works for this visit.
    }
  }, [theme]);

  if (!user) return null;

  const handleLogout = async () => {
    setSigningOut(true);
    try {
      await logout();
    } catch {
      // The local session is cleared even when the network request fails.
    } finally {
      setSigningOut(false);
      navigate('/', { replace: true });
    }
  };

  return (
    <div className="app-frame">
      <div className="ambient ambient-one" aria-hidden="true" />
      <div className="ambient ambient-two" aria-hidden="true" />

      <header className="topbar">
        <Link to="/" className="brand-link" aria-label="Wthme home">
          <Brand />
        </Link>

        <nav className="main-nav" aria-label="Main">
          <NavLink to="/" end className={navClass}>
            <Timer size={17} />
            <span>Focus</span>
          </NavLink>
          <NavLink to="/rooms" className={navClass}>
            <Users size={17} />
            <span>Rooms</span>
          </NavLink>
          <NavLink to="/chat" className={navClass}>
            <MessageCircle size={17} />
            <span>Chat</span>
          </NavLink>
          <NavLink to="/compare" className={navClass}>
            <Trophy size={17} />
            <span>Compare</span>
          </NavLink>
          <NavLink to="/learning" className={navClass}>
            <BookOpen size={17} />
            <span>Learning</span>
          </NavLink>
        </nav>

        <div className="user-area">
          {connection === 'offline' && (
            <span className="conn-pill" title="Trying to reconnect to rooms, chat, and calls">
              <WifiOff size={14} />
              <span>Reconnecting</span>
            </span>
          )}
          <button
            type="button"
            className="user-chip user-chip-btn"
            onClick={() => setProfileOpen(true)}
            aria-label="Edit your profile"
            title="Edit your profile"
          >
            <Avatar userId={user.id} name={user.displayName} avatar={user.avatar} size="sm" />
            <span className="user-meta">
              <span className="user-name">{user.displayName}</span>
              <span className="user-handle">@{user.username}</span>
            </span>
            <Pencil size={13} className="user-edit-icon" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn theme-toggle"
            onClick={() => setTheme((current) => (current === 'dark' ? 'light' : 'dark'))}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={handleLogout}
            disabled={signingOut}
            aria-label="Sign out"
            title="Sign out"
          >
            {signingOut ? <LoaderCircle size={18} className="spin" /> : <LogOut size={18} />}
          </button>
        </div>
      </header>

      {connection === 'replaced' && (
        <div className="banner" role="alert">
          <span>Wthme is open in another tab. This tab is disconnected.</span>
          <button type="button" className="banner-btn" onClick={() => window.location.reload()}>
            Use this tab
          </button>
        </div>
      )}

      <main className="page">
        <Outlet />
      </main>

      <footer className="app-footer">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        {user.isAdmin && <Link to="/admin">Reports</Link>}
      </footer>

      {notice && (
        <div className={`toast toast-${notice.tone}`} role="status" aria-live="polite">
          {notice.tone === 'success' && <CheckCircle2 size={18} />}
          {notice.tone === 'error' && <AlertCircle size={18} />}
          {notice.tone === 'info' && <Info size={18} />}
          <span className="toast-text">{notice.text}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Dismiss message"
            onClick={() => dismissNotice(notice.id)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {profileOpen && <ProfileDialog onClose={() => setProfileOpen(false)} />}

      {voiceOn && activeCall && (
        <div className="call-bar glass-panel" role="status" aria-live="polite">
          <span className="call-bar-dot" aria-hidden="true" />
          <span className="call-bar-label">
            {activeCall.scope === 'room'
              ? 'Room call'
              : `Call with ${activeCall.target.displayName}`}
            {speaking && <span className="speaking-pill">Speaking</span>}
          </span>
          <button type="button" className="btn btn-small call-bar-btn" onClick={toggleMute}>
            {muted || deafened ? (
              <MicOff size={15} aria-hidden="true" />
            ) : (
              <Mic size={15} aria-hidden="true" />
            )}
            {muted || deafened ? 'Unmute' : 'Mute'}
          </button>
          <button type="button" className="btn btn-small call-bar-btn" onClick={toggleDeafen}>
            {deafened ? (
              <Volume2 size={15} aria-hidden="true" />
            ) : (
              <VolumeX size={15} aria-hidden="true" />
            )}
            {deafened ? 'Undeafen' : 'Deafen'}
          </button>
          <ScreenQualitySelect value={screenQuality} onChange={setScreenQuality} className="call-bar-quality" />
          <button type="button" className="btn btn-small call-bar-btn" onClick={() => void toggleScreenShare()}>
            {sharingScreen ? <MonitorX size={15} aria-hidden="true" /> : <MonitorUp size={15} aria-hidden="true" />}
            {sharingScreen ? 'Stop share' : 'Share'}
          </button>
          <button type="button" className="btn btn-small call-bar-btn call-bar-leave" onClick={stopVoice}>
            <PhoneOff size={15} aria-hidden="true" />
            Leave
          </button>
        </div>
      )}

      {incomingCall && (
        <div className="incoming-backdrop">
          <section
            className="incoming-card glass-panel"
            role="dialog"
            aria-modal="true"
            aria-labelledby="incoming-title"
          >
            <Avatar
              userId={incomingCall.from.userId}
              name={incomingCall.from.displayName}
              avatar={incomingCall.from.avatar}
              size="lg"
            />
            <div className="incoming-copy">
              <h2 id="incoming-title">{incomingCall.from.displayName} is calling you</h2>
              <p>
                Private voice call.
                {voiceOn ? ' Accepting will leave your current call.' : ''}
              </p>
            </div>
            <div className="incoming-actions">
              <button
                type="button"
                className="btn btn-clay"
                onClick={() => void acceptIncomingCall()}
                disabled={voiceBusy}
              >
                {voiceBusy ? (
                  <LoaderCircle size={18} className="spin" aria-hidden="true" />
                ) : (
                  <Phone size={18} aria-hidden="true" />
                )}
                Accept
              </button>
              <button type="button" className="btn btn-soft" onClick={declineIncomingCall}>
                <PhoneOff size={18} aria-hidden="true" />
                Decline
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
