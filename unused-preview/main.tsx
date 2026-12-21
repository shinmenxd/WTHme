import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Button } from '@astryxdesign/core/Button';
import { Switch } from '@astryxdesign/core/Switch';
import { Theme } from '@astryxdesign/core/theme';
import { neutralTheme } from '@astryxdesign/theme-neutral';
import '@astryxdesign/core/astryx.css';
import '@astryxdesign/theme-neutral/theme.css';
import './preview.css';
// @ts-expect-error asset import
import logoUrl from './logo.png';

const variants = [
  { id: 'porcelain', name: '1 · Porcelain', desc: 'Near-white, ink, one orange accent. Quiet, gallery-like.' },
  { id: 'midnight', name: '2 · Midnight', desc: 'Near-black, cream type, dusk purple + ember glow.' },
  { id: 'stone', name: '3 · Stone', desc: 'Warm gray-green neutrals, muted matcha accent. Calm, tactile.' },
] as const;

type VariantId = (typeof variants)[number]['id'];

function TopBar() {
  return (
    <header className="topbar">
      <span className="brand"><img src={logoUrl} alt="" />Wthme</span>
      <nav><b>Focus</b><span>Rooms</span><span>Chat</span><span>Learning</span><span>Compare</span></nav>
      <span className="online"><i />5 focusing</span>
    </header>
  );
}

function Ring() {
  const ticks = Array.from({ length: 60 }, (_, i) => {
    const a = (i / 60) * Math.PI * 2;
    const on = i < 37;
    const r1 = on ? 148 : 154;
    return <line key={i} x1={170 + Math.cos(a) * r1} y1={170 + Math.sin(a) * r1} x2={170 + Math.cos(a) * 162} y2={170 + Math.sin(a) * 162} className={on ? 'tick on' : 'tick'} />;
  });
  return (
    <div className="ring">
      <svg viewBox="0 0 340 340" aria-hidden="true">{ticks}</svg>
      <div className="ring-center"><strong>25:00</strong><small>Focus · 25 min</small></div>
    </div>
  );
}

function Focus() {
  return (
    <section className="screen">
      <p className="eyebrow">App — Focus</p>
      <div className="seg"><b>Focus</b><span>Short break</span><span>Long break</span></div>
      <p className="task">Calculus problem set</p>
      <Ring />
      <Button label="Start focusing" variant="primary" size="lg" />
      <div className="strip">
        <span className="avs"><i className="av a1">M</i><i className="av a2">L</i><i className="av a3">R</i><i className="av a4">A</i></span>
        <em>Maya, Leo, Rina and Ana are focusing now</em>
      </div>
      <div className="hairline-row special">
        <div><b>Special Focus</b><p>You choose what can reach you.</p></div>
        <div className="switches">
          <Switch label="Calls" />
          <Switch label="Notifications" />
        </div>
      </div>
    </section>
  );
}

function Room() {
  const people: Array<[string, string, string]> = [
    ['You', 'Physics', '12m'],
    ['Leo', 'VS Code', '40m'],
    ['Maya', 'Chemistry', '25m'],
    ['Rina', 'On break', '3m'],
  ];
  return (
    <section className="screen">
      <p className="eyebrow">App — Study room</p>
      <div className="room-head">
        <div><h2>Exam Week Library</h2><p>Different desks. Same goals.</p></div>
        <span className="room-time">18:42</span>
      </div>
      <div className="progress"><i style={{ width: '62%' }} /></div>
      <div className="people">
        {people.map(([n, s, t], i) => (
          <div className="person" key={n}>
            <span className={`av a${i + 1}`}>{n[0]}</span>
            <span className="pname">{n}</span>
            <span className="pstatus">{s}</span>
            <span className="ptime">{t}</span>
          </div>
        ))}
      </div>
      <div className="chat">
        <p><b>Maya</b> good luck with past papers, everyone</p>
        <p className="mine"><b>You</b> just finished a practice set — let&apos;s keep going</p>
        <p className="typing">Ana is typing…</p>
      </div>
      <div className="callrow">
        <span className="callbtn">Mic</span>
        <span className="callbtn">Listen</span>
        <span className="callbtn">Share · 720p</span>
        <span className="callbtn leave">Leave</span>
      </div>
    </section>
  );
}

function Learning() {
  const days: Array<[string, number, string]> = [['Mon', 38, '1.5h'], ['Tue', 96, '3.8h'], ['Wed', 66, '2.6h'], ['Thu', 54, '2.1h'], ['Fri', 30, '1.1h'], ['Sat', 56, '2.2h'], ['Sun', 42, '1.6h']];
  const tools: Array<[string, number, string]> = [['VS Code', 82, '5h'], ['Notion', 34, '2h'], ['Calculus', 68, '4h'], ['Physics', 52, '3h']];
  return (
    <section className="screen">
      <p className="eyebrow">App — Learning</p>
      <div className="learn-head">
        <div><strong className="bignum">14h 20m</strong><p>studied this week · 6 day streak</p></div>
        <div className="seg small"><b>Day</b><span>Tool</span><span>Topic</span></div>
      </div>
      <div className="bars">
        {days.map(([d, h, label]) => (
          <div className="bar-col" key={d}><span>{label}</span><i style={{ height: `${h}%` }} /><em>{d}</em></div>
        ))}
      </div>
      <div className="toolrows">
        {tools.map(([n, w, t]) => (
          <div className="toolrow" key={n}><span>{n}</span><div className="track"><i style={{ width: `${w}%` }} /></div><em>{t}</em></div>
        ))}
      </div>
      <p className="locked">Recorded time is locked. Details stay editable.</p>
    </section>
  );
}

function Website() {
  return (
    <section className="screen site">
      <p className="eyebrow">Website — wthme.vercel.app</p>
      <h1>Focus,<br />together.</h1>
      <p className="sub">A quiet Pomodoro timer, study rooms with friends,<br />and time that records itself.</p>
      <div className="download">
        <Button label="Download for Windows" variant="primary" size="lg" />
        <span>macOS · Linux</span>
      </div>
      <div className="frame">
        <div className="frame-bar"><i /><i /><i /><span>Wthme</span></div>
        <div className="frame-body">
          <p className="task">Calculus problem set</p>
          <strong className="frame-time">25:00</strong>
          <div className="strip center">
            <span className="avs"><i className="av a1">M</i><i className="av a2">L</i><i className="av a3">R</i></span>
            <em>4 focusing now</em>
          </div>
        </div>
      </div>
    </section>
  );
}

function App() {
  const [variant, setVariant] = useState<VariantId>('porcelain');
  const [dark, setDark] = useState(false);
  const active = variants.find((v) => v.id === variant)!;
  return (
    <Theme theme={neutralTheme}>
      <div className={`page v-${variant} ${(variant === 'midnight' ? !dark : dark) ? 'dark' : 'light'}`}>
        <div className="controls">
          <div className="variant-pills">
            {variants.map((v) => (
              <button key={v.id} className={v.id === variant ? 'on' : ''} onClick={() => setVariant(v.id)}>{v.name}</button>
            ))}
          </div>
          <button className="mode" onClick={() => setDark(!dark)}>{(variant === 'midnight' ? !dark : dark) ? 'Light' : 'Dark'}</button>
        </div>
        <p className="variant-desc">{active.desc}</p>
        <div className="canvas">
          <TopBar />
          <Focus />
          <Room />
          <Learning />
          <Website />
        </div>
      </div>
    </Theme>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
