// On-screen parts of the daily games: the hot/cold meter and Dig button, the race clock with the gap to
// each ghost, the finish cards you can share, and the little league-points pop.
import { useEffect, useState } from 'react';
import { HUNT, LEAGUE, RACE, fmtTsh } from '@shared/world.js';
import { useStore } from '../store.js';
import { local } from '../net.js';
import { L } from '../i18n.js';
import { race, ghostAt, goRace, quitRace, digHere, stopHunt, share, huntText, raceText, secs } from '../daily.js';

function useTick(ms) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

function HuntBar() {
  const h = useStore((s) => s.hunt);
  const heat = useStore((s) => s.huntHeat);
  const [busy, setBusy] = useState(false);
  if (!h?.riddle) return null;
  const i = heat ? HUNT.bands.findIndex((b) => b.id === heat.band) : -1;
  const band = HUNT.bands[i];
  const fill = i < 0 ? 0 : [100, 76, 52, 28, 10][i];
  const dig = async () => { setBusy(true); await digHere(); setBusy(false); };
  return (
    <div className={`daily-hud hunt-bar ${band?.id || ''}`}>
      <div className="dh-top">
        <b>🗺️ {h.step + 1}/3</b>
        <span className="dh-grid">{h.grid[h.step] || ' '}</span>
        <button onClick={stopHunt} aria-label={L('Funga', 'Close')}>✕</button>
      </div>
      <p>“{L(h.riddle[0], h.riddle[1])}”</p>
      <div className="dh-meter" role="meter" aria-valuenow={fill} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${fill}%` }} /></div>
      <div className="dh-foot">
        <span>{band ? <>{L(band.name[0], band.name[1])} {heat.trend > 0 ? L('▲ unakaribia', '▲ warmer') : heat.trend < 0 ? L('▼ unaenda mbali', '▼ colder') : ''}</> : L('Inapima…', 'Reading…')}</span>
        <button className="btn btn-sm btn-green" disabled={busy} onClick={dig}>⛏️ {L('Chimba', 'Dig')} ({h.left})</button>
      </div>
    </div>
  );
}

function RaceBar({ live }) {
  useTick(80);
  const t = performance.now() - race.goAt;
  const n = race.points.length - 1;
  if (t < 0) return <div className="race-count" key={Math.ceil(-t / 1000)}>{Math.min(3, Math.ceil(-t / 1000))}</div>;
  // The gap: how much sooner (or later) each ghost reached the spot nearest to you.
  const gap = (g) => {
    let best = 1e9, at = 0;
    const from = Math.max(0, Math.floor(t / RACE.sampleMs) - 60), to = Math.min(g.path.length - 1, from + 120);
    for (let i = from; i <= to; i++) { const d = Math.hypot(g.path[i][0] - local.x, g.path[i][1] - local.z); if (d < best) { best = d; at = i; } }
    return best < 14 ? (t - at * RACE.sampleMs) / 1000 : null;
  };
  return (
    <>
      {t < 900 && <div className="race-count go">{L('KIMBIA!', 'GO!')}</div>}
      <div className="daily-hud race-bar">
        <div className="dh-top"><b className="race-time">{secs(t)}</b><span>🚩 {race.next - 1}/{n}</span><button onClick={quitRace} aria-label={L('Acha', 'Quit')}>✕</button></div>
        {live.ghosts.map((g) => {
          const d = ghostAt(g.path, t)[2] && t > g.ms ? null : gap(g);
          return <div key={g.username + g.me} className="race-gap"><span>👻 {g.me ? L('Rekodi yako', 'Your best') : `@${g.username}`}</span>{d == null ? <i>{secs(g.ms)}</i> : <b className={d <= 0 ? 'ahead' : 'behind'}>{d <= 0 ? '−' : '+'}{Math.abs(d).toFixed(1)}s</b>}</div>;
        })}
      </div>
    </>
  );
}

function Card({ children, onClose }) {
  return <div className="modal-wrap" onClick={onClose}><div className="modal card daily-card" onClick={(e) => e.stopPropagation()}>{children}</div></div>;
}
function HuntDone() {
  const h = useStore((s) => s.hunt);
  const close = () => useStore.setState({ huntDone: false });
  if (!h) return null;
  return (
    <Card onClose={close}>
      <div className="dc-em">{h.found === 3 ? '👑' : h.found ? '💎' : '🕳️'}</div>
      <h3>{h.found === 3 ? L('Umepata zote tatu!', 'You found all three!') : L(`Umepata ${h.found} kati ya 3`, `You found ${h.found} of 3`)}</h3>
      <div className="dc-grid">{h.grid.map((g, i) => <div key={i}>{g}{g.includes('💎') ? '' : '❌'}</div>)}</div>
      <p className="muted small">⛏️ {h.digs} · ⏱️ {secs(h.ms)}{h.streak > 0 ? ` · 🔥 ${L(`siku ${h.streak}`, `${h.streak}-day streak`)}` : ''} · {fmtTsh(h.won)}</p>
      <button className="btn btn-green btn-block" onClick={() => share(huntText(h))}>📤 {L('Tuma kwa marafiki', 'Share with friends')}</button>
      <button className="btn btn-ghost btn-block" onClick={close}>{L('Kesho kuna mpya', 'New one tomorrow')}</button>
    </Card>
  );
}
function RaceDone({ d }) {
  const r = useStore((s) => s.race);
  const close = () => useStore.setState({ raceDone: null });
  return (
    <Card onClose={close}>
      <div className="dc-em">{d.leader ? '🥇' : d.record ? '⚡' : '🏁'}</div>
      <h3>{secs(d.ms)}</h3>
      <p>{d.leader && !d.previous ? L('Unaongoza mbio za leo!', "You're leading today's race!") : d.record ? (d.previous ? L(`Rekodi mpya! Umepunguza ${((d.previous - d.ms) / 1000).toFixed(2)}s`, `New best! ${((d.previous - d.ms) / 1000).toFixed(2)}s faster`) : L('Umemaliza!', 'You finished!')) : L(`Rekodi yako ni ${secs(d.best)}`, `Your best is ${secs(d.best)}`)}</p>
      <p className="muted small">{L(`Nafasi ya ${d.rank} kati ya ${r?.runners ?? d.rank}`, `#${d.rank} of ${r?.runners ?? d.rank}`)}{d.money ? ` · +${fmtTsh(d.money)}` : ''}</p>
      <button className="btn btn-green btn-block" onClick={goRace}>↺ {L('Kimbia tena', 'Race again')}</button>
      {r?.best && <button className="btn btn-white btn-block" onClick={() => share(raceText(r))}>📤 {L('Tuma changamoto', 'Send a challenge')}</button>}
      <button className="btn btn-ghost btn-block" onClick={close}>{L('Funga', 'Close')}</button>
    </Card>
  );
}
/** "+15 🏆" when something you did earns league points. */
function LeaguePop() {
  const p = useStore((s) => s.leaguePop);
  useEffect(() => {
    if (!p) return undefined;
    const t = setTimeout(() => useStore.setState({ leaguePop: null }), 2600);
    return () => clearTimeout(t);
  }, [p]);
  if (!p) return null;
  const k = LEAGUE.points[p.kind];
  return <button key={p.at} className="league-pop" onClick={() => useStore.getState().openPhone('ligi')}>🏆 <b>+{p.pts}</b> {L(k.name[0], k.name[1])}</button>;
}

export function DailyHUD() {
  const huntOn = useStore((s) => s.huntOn);
  const huntDone = useStore((s) => s.huntDone);
  const live = useStore((s) => s.raceLive);
  const raceDone = useStore((s) => s.raceDone);
  const tab = useStore((s) => s.tab);
  const inside = useStore((s) => s.scene);
  const town = tab === 'town' && !inside;
  return (
    <>
      {town && huntOn && !live && <HuntBar />}
      {town && live && <RaceBar live={live} />}
      {huntDone && <HuntDone />}
      {raceDone && !live && <RaceDone d={raceDone} />}
      <LeaguePop />
    </>
  );
}
