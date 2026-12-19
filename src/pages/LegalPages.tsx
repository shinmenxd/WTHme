import { Link } from 'react-router-dom';
import { Brand } from '../components/Logo';

function LegalShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="legal-page">
      <header className="legal-head">
        <Link to="/" aria-label="Wthme home">
          <Brand />
        </Link>
        <nav aria-label="Legal">
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
        </nav>
      </header>
      <article className="card legal-card">
        <h1>{title}</h1>
        <p className="legal-updated">Last updated 19 December 2026</p>
        {children}
      </article>
    </div>
  );
}

export function PrivacyPage() {
  return (
    <LegalShell title="Privacy Policy">
      <p>
        Wthme is a study app for focus rounds, rooms, chat, calls and a learning log. This page
        explains the information the app stores and the choices you have.
      </p>
      <h2>Account and study data</h2>
      <p>
        Wthme stores your username, display name, optional photo, optional email address, timezone,
        tasks, focus sessions, learning entries, room memberships and messages. Passwords are stored
        as one-way hashes. Session and tracker tokens are also stored as hashes.
      </p>
      <h2>Rooms, chat and calls</h2>
      <p>
        Public rooms can be found by signed-in users. Private rooms are visible only to members.
        Room messages are available to current members of that room. Private messages are available
        to the two people in the conversation. Voice audio is sent between participants with WebRTC;
        Wthme does not record calls.
      </p>
      <h2>PC tracker and browser extension</h2>
      <p>
        The optional Windows tracker records the foreground app and active time. Window titles are
        off unless you turn them on. It pauses after two minutes without keyboard or mouse use and
        lets you exclude apps. The browser extension records the active website domain by default,
        not the full page address, query string or page content. Neither helper records keystrokes,
        passwords, screenshots or personal files.
      </p>
      <p>
        Tracker helpers use a personal token that can only add activity to your account. You can
        rotate or revoke the token, delete one automatic entry, or delete all automatic entries.
      </p>
      <h2>Public stats</h2>
      <p>
        A public stats link is off until you turn it on. It shows approved focus and learning totals.
        It never shows chats, tasks, email, private notes, passwords or tracker tokens.
      </p>
      <h2>Cookies and sessions</h2>
      <p>
        Wthme uses a sign-in cookie to keep you logged in. You can view and revoke active sessions in
        your profile settings.
      </p>
      <h2>Your choices</h2>
      <p>
        You can download your account data from your profile, turn off public stats, revoke tracker
        access, block another user, report content, or delete your account. Deleting an account
        removes the account and its study data; messages you sent may be removed from conversations,
        and rooms you own are deleted or transferred according to the deletion flow.
      </p>
      <h2>Retention and safety</h2>
      <p>
        Data is kept while your account is active. Reports and moderation records may be kept for a
        limited period to investigate abuse and keep the service safe. Backups are rotated and are
        not used for advertising.
      </p>
    </LegalShell>
  );
}

export function TermsPage() {
  return (
    <LegalShell title="Terms of Use">
      <p>By using Wthme, you agree to use it respectfully and only for lawful study and communication.</p>
      <h2>Your account</h2>
      <p>
        Keep your password and tracker token private. You are responsible for activity under your
        account. Tell the administrator if you think someone else has access.
      </p>
      <h2>Respect other students</h2>
      <p>
        Do not harass, impersonate, spam, threaten or share another person’s private information.
        Do not use rooms, chat or calls to distribute illegal or harmful material. Room owners and
        moderators may remove or ban members from their rooms. Administrators may remove content or
        suspend accounts that break these rules.
      </p>
      <h2>Your content</h2>
      <p>
        Your tasks, learning entries and messages remain yours. You give Wthme permission to store and
        display them only as needed to run the features you use, such as showing a room message to
        room members or a public stats page you enable.
      </p>
      <h2>Tracker helpers</h2>
      <p>
        Only install the PC tracker or browser extension on a device you are allowed to use. Review
        the privacy page before enabling window-title collection or sharing a device with other people.
      </p>
      <h2>Availability</h2>
      <p>
        Wthme is provided as a student project and may change, pause or lose features while it is
        being developed. Keep your own copy of anything important by using the data export.
      </p>
      <h2>Ending use</h2>
      <p>You may stop using Wthme and delete your account at any time from your profile settings.</p>
    </LegalShell>
  );
}
