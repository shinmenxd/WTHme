import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './preview.css';

const variants = [
  { id: 'dusk', name: '1 · Matcha & Dusk', desc: 'Logo purple + orange dot + cream. Brand sabse strong, premium dusk feel.' },
  { id: 'cream', name: '2 · Warm Cream & Orange', desc: 'Tumhari reference images wala warm look. Data sabse saaf, friendly.' },
  { id: 'lime', name: '3 · Graphite & Lime', desc: 'Graphite + lime focus accent. Sharp, energetic, timer hero.' },
] as const;

function TopBar() {
  return (
    <header className="topbar">
      <span className="brand"><img src="./logo.png" alt="" /> Wthme</span>
      <nav><b>Focus</b><span>Rooms</span><span>Chat</span><span>Learning</span><span>Compare</span></nav>
      <span className="online"><i /> 5 focusing now</span>
    </header>
  );
}

function Focus() {
  return (
    <section className="screen">
      <h3>App · Focus</h3>
      <div className="timer-card">
        <div className="seg"><b>Focus</b><span>Short break</span><span>Long break</span></div>
        <p className="task">Calculus problem set</p>
        <div className="ring"><strong>25:00</strong><small>FOCUS · 25 MIN</small></div>
        <Button label="Start focusing" variant="primary" size="lg" />
        <div className="strip"><span className="av a1">M</span><span className="av a2">L</span><span className="av a3">R</span><span className="av a4">A</span><em>4 focusing now</em></div>
      </div>
      <div className="card special">
        <div><b>Special Focus Mode</b><p>Calls, notifications aur chat — tum select karo.</p></div>
        <Switch label="Incoming calls" />
        <Switch label="Text notifications" />
      </div>
    </section>
  );
}

function Room() {
  const people = [['You', 'Focusing · Physics · 12m'], ['Leo', 'VS Code · 40m'], ['Maya', 'Focusing · Chem · 25m'], ['Rina', 'On break · 3m']];
  return (
    <section className="screen">
      <h3>App · Study Room + Chat</h3>
      <div className="card">
        <div className="room-head"><div><b>Exam Week Library</b><p>Different desks. Same goals.</p></div><span className="time">18:42</span></div>
        <div className="progress"><i style={{ width: '62%' }} /></div>
        <div className="tiles">
          {people.map(([n, s], i) => (
            <div className="tile" key={n}><span className={`av big a${i + 1}`}>{n[0]}</span><b>{n}</b><small>{s}</small></div>
          ))}
        </div>
        <div className="chat"><p className="msg">Maya: good luck with past papers everyone!</p><p className="msg mine">You: just finished a practice set, let&apos;s keep going!</p></div>
        <div className="callrow"><span>Mic</span><span>Headphones</span><span>Share · 720p/30</span><span className="leave">Leave</span></div>
      </div>
    </section>
  );
}

function Learning() {
  const bars = [38, 92, 64, 52, 30, 54, 42];
  return (
    <section className="screen">
      <h3>App · Learning Log</h3>
      <div className="stats">
        <div className="card"><small>Total</small><strong>14h 20m</strong></div>
        <div className="card"><small>Best day</small><strong>Tue</strong></div>
        <div className="card"><small>Streak</small><strong>6 days</strong></div>
      </div>
      <div className="card">
        <b>Study time</b>
        <div className="bars">{bars.map((h, i) => <span key={i}><i style={{ height: `${h}%` }} /><small>{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i]}</small></span>)}</div>
        <div className="rows">
          <p><span>VS Code · Coding</span><b>1h 10m</b></p>
          <p><span>YouTube · Learning</span><b>25m</b></p>
          <p><span>Notion · Notes</span><b>45m</b></p>
        </div>
      </div>
    </section>
  );
}

function Website() {
  return (
    <section className="screen wide">
      <h3>Website · Hero + Download</h3>
      <div className="hero">
        <img src="./logo.png" alt="" className="hero-logo" />
        <h2>Focus together,<br />wherever you study.</h2>
        <p>Pomodoro timer, study rooms, voice, screen share aur automatic time tracking — ek hi app me.</p>
        <div className="dl">
          <Button label="Download for Windows" variant="primary" size="lg" />
          <Button label="macOS" variant="secondary" size="lg" />
          <Button label="Linux" variant="secondary" size="lg" />
        </div>
        <small>Free · Windows, macOS &amp; Linux · Auto-update included</small>
      </div>
    </section>
  );
}

function App() {
  const [v, setV] = useState<(typeof variants)[number]['id']>('dusk');
  const [dark, setDark] = useState(false);
  const active = variants.find((x) => x.id === v)!;
  return (
    <Theme theme={neutralTheme} mode={dark ? 'dark' : 'light'}>
    <div className={`wrap v-${v} ${dark ? 'dark' : ''}`}>
      <TopBar />
      <main>
        <h1>Wthme — Astryx design packages</h1>
        <p className="sub">3 packages preview. Ek choose karo, wahi app + website par lagega. Top bar teeno me translucent hai.</p>
        <div className="picker">
          {variants.map((x) => (
            <button key={x.id} className={x.id === v ? 'pick on' : 'pick'} onClick={() => setV(x.id)}>
              <b>{x.name}</b><span>{x.desc}</span>
            </button>
          ))}
          <button className="pick mode" onClick={() => setDark(!dark)}><b>{dark ? 'Light mode' : 'Dark mode'}</b><span>Preview toggle</span></button>
        </div>
        <h2 className="vname">{active.name}{dark ? ' · Dark' : ' · Light'}</h2>
        <div className="grid"><Focus /><Room /><Learning /><Website /></div>
      </main>
    </div>
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
