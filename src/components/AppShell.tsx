import { useDialogFocus } from '../lib/useDialogFocus';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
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
  SlidersHorizontal,
  Sun,
  Timer,
  Trophy,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useNotice } from '../context/PomodoroContext';
import { useSpecialFocus } from '../context/SpecialFocusContext';
import { unlockAudio } from '../lib/chime';
import { Brand } from './Logo';
import { Avatar } from './Avatar';
import { ProfileDialog } from './ProfileDialog';
import { BackgroundDialog } from './BackgroundDialog';
import { ScreenQualitySelect } from './ScreenShare';

const navClass = ({ isActive }: { isActive: boolean }) => `nav-link${isActive ? ' is-active' : ''}`;

function pageScopeClass(pathname: string): string {
  if (pathname === '/') return 'page-focus';
  if (pathname === '/rooms') return 'page-rooms';
  if (pathname.startsWith('/rooms/')) return 'page-room';
  if (pathname.startsWith('/friends')) return 'page-friends';
  if (pathname.startsWith('/chat')) return 'page-chat';
  if (pathname.startsWith('/compare')) return 'page-compare';
  if (pathname.startsWith('/learning')) return 'page-learning';
  return '';
}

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
    peers,
  } = useSocket();
  const { notice, dismissNotice } = useNotice();
  const specialFocus = useSpecialFocus();
  const location = useLocation();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [shownNotice, setShownNotice] = useState(notice);
  const [noticeLeaving, setNoticeLeaving] = useState(false);

  useEffect(() => {
    if (notice) {
      setShownNotice(notice);
      setNoticeLeaving(false);
      return;
    }
    if (!shownNotice) return;
    setNoticeLeaving(true);
    const timeout = window.setTimeout(() => {
      setShownNotice(null);
      setNoticeLeaving(false);
    }, 220);
    return () => window.clearTimeout(timeout);
    // shownNotice is read for the exit transition only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);
  const incomingDialogRef = useDialogFocus<HTMLElement>(Boolean(incomingCall));
  const [profileOpen, setProfileOpen] = useState(false);
  const [bgOpen, setBgOpen] = useState(false);

  useEffect(() => {
    const openStudio = () => {
      setProfileOpen(false);
      setBgOpen(true);
    };
    window.addEventListener('wthme:open-bg-studio', openStudio);
    return () => window.removeEventListener('wthme:open-bg-studio', openStudio);
  }, []);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
  );

  // Special Focus Mode: blocked calls are declined quietly, no ring UI.
  useEffect(() => {
    if (incomingCall && !specialFocus.allows('calls')) declineIncomingCall();
  }, [incomingCall, specialFocus, declineIncomingCall]);

  useEffect(() => {
    // Keep listening until the AudioContext is confirmed running: a
    // single gesture does not always resume it (autoplay policy, iOS
    // 'interrupted' state), and once-only listeners would give up.
    let done = false;
    const remove = () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
    };
    const unlock = () => {
      void unlockAudio().then((running) => {
        if (running && !done) {
          done = true;
          remove();
        }
      });
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    return () => {
      done = true;
      remove();
    };
  }, []);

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
          <NavLink to="/friends" className={navClass}>
            <UserPlus size={17} />
            <span>Friends</span>
          </NavLink>
          {specialFocus.allows('privateChat') && (
            <NavLink to="/chat" className={navClass}>
              <MessageCircle size={17} />
              <span>Chat</span>
            </NavLink>
          )}
          {specialFocus.allows('compare') && (
            <NavLink to="/compare" className={navClass}>
              <Trophy size={17} />
              <span>Compare</span>
            </NavLink>
          )}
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
          {specialFocus.active && (
            <button
              type="button"
              className="special-focus-pill"
              onClick={specialFocus.exit}
              title="Special Focus Mode is on. Tap to exit."
            >
              <span className="special-focus-pill-dot" aria-hidden="true" />
              Special Focus
              <X size={13} aria-hidden="true" />
            </button>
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
            className="icon-btn"
            onClick={() => setBgOpen(true)}
            aria-label="Background & Lightroom Studio"
            title="Background & Lightroom Studio"
          >
            <SlidersHorizontal size={18} />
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

      {connection === 'suspended' && (
        <div className="banner" role="alert">
          <span>Your account is suspended. This tab is disconnected.</span>
        </div>
      )}

      {/* Remote call audio lives here, not in a page, so navigating away
          from the room/chat page does not silence the call. */}
      <div className="remote-audio" aria-hidden="true">
        {peers.map((peer) => peer.stream ? (
          <audio key={peer.userId} autoPlay playsInline muted={deafened} ref={(element) => { if (element && element.srcObject !== peer.stream) element.srcObject = peer.stream; }} />
        ) : null)}
      </div>

      <main className={`page ${pageScopeClass(location.pathname)}`}>
        <div key={location.pathname} className="page-enter">
          <Outlet />
        </div>
      </main>

      <footer className="app-footer">
        <Link to="/privacy">Privacy</Link>
        <Link to="/terms">Terms</Link>
        {user.isAdmin && <Link to="/admin">Reports</Link>}
      </footer>

      {shownNotice && (specialFocus.allows('notifications') || shownNotice.tone === 'error') && (
        <div
          className={`toast toast-${shownNotice.tone}${noticeLeaving ? ' is-leaving' : ''}`}
          role="status"
          aria-live="polite"
        >
          {shownNotice.tone === 'success' && <CheckCircle2 size={18} />}
          {shownNotice.tone === 'error' && <AlertCircle size={18} />}
          {shownNotice.tone === 'info' && <Info size={18} />}
          <span className="toast-text">{shownNotice.text}</span>
          <button
            type="button"
            className="toast-close"
            aria-label="Dismiss message"
            onClick={() => dismissNotice(shownNotice.id)}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {profileOpen && <ProfileDialog onClose={() => setProfileOpen(false)} />}
      <BackgroundDialog open={bgOpen} onClose={() => setBgOpen(false)} />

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

      {incomingCall && specialFocus.allows('calls') && (
        <div className="incoming-backdrop">
          <section
            ref={incomingDialogRef}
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
