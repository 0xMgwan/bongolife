// Three phone apps you'd open every day: Hazina ya Leo (treasure hunt), Mbio za Leo (ghost race) and
// Ligi ya Wiki (the weekly league that everything you do counts towards).
import { useEffect, useState } from 'react';
import { HUNT, LEAGUE, RACE, fmtTsh, fmtShort } from '@shared/world.js';
import { useStore } from '../../store.js';
import { api } from '../../api.js';
import { AppHead } from '../Phone.jsx';
import { L } from '../../i18n.js';
import { startHunt, goRace, loadRace, share, huntText, raceText, secs } from '../../daily.js';

function useCountdown(to) {
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t); }, []);
  const s = Math.max(0, Math.floor((to - Date.now()) / 1000));
  const d = Math.floor(s / 86400);
  const hms = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, '0')).join(':');
  return d ? L(`siku ${d} ${hms}`, `${d}d ${hms}`) : hms;
}
const midnight = () => (Math.floor((Date.now() + 3 * 3600_000) / 86_400_000) + 1) * 86_400_000 - 3 * 3600_000;
const Loading = () => <div className="small muted" style={{ padding: 12 }}>{L('Inapakia…', 'Loading…')}</div>;
const medal = (i) => ['🥇', '🥈', '🥉'][i] || `${i + 1}.`;

export function Hazina({ back }) {
  const h = useStore((s) => s.hunt);
  const left = useCountdown(midnight());
  useEffect(() => { api('/hunt').then((hunt) => useStore.setState({ hunt })).catch(() => {}); }, []);
  return (
    <>
      <AppHead title={L('Hazina ya Leo 🗺️', "Today's Treasure 🗺️")} onBack={back} />
      <div className="app-body">
        {!h ? <Loading /> : (
          <>
            <div className="dl-hero gold">
              <small>#{h.number} · {L('mpya baada ya', 'new in')} {left}</small>
              <div className="dl-chests">{[0, 1, 2].map((i) => <span key={i} className={i < h.step ? (h.grid[i].includes('💎') ? 'won' : 'lost') : i === h.step && h.started && !h.done ? 'now' : ''}>{i < h.step ? (h.grid[i].includes('💎') ? '💎' : '🕳️') : '📦'}<b>{fmtShort(HUNT.money[i])}</b></span>)}</div>
              <div>🔥 {L(`Mfululizo: siku ${h.streak}`, `Streak: ${h.streak} day${h.streak === 1 ? '' : 's'}`)} · {L(`${h.finders} wamepata zote leo`, `${h.finders} found all three today`)}</div>
            </div>
            {h.riddle && <div className="hb-card"><small className="muted">{L('Kidokezo', 'Your clue')}</small><b style={{ display: 'block' }}>“{L(h.riddle[0], h.riddle[1])}”</b></div>}
            {h.done ? (
              <div className="hb-card center">
                <div className="dc-grid">{h.grid.map((g, i) => <div key={i}>{g}{g.includes('💎') ? '' : '❌'}</div>)}</div>
                <button className="btn btn-green btn-block" onClick={() => share(huntText(h))}>📤 {L('Tuma kwa marafiki', 'Share with friends')}</button>
              </div>
            ) : <button className="btn btn-green btn-block" onClick={startHunt}>{h.started ? L('Endelea kutafuta', 'Keep hunting') : L('Anza kutafuta', 'Start the hunt')} 🔍</button>}
            {!h.started && <div className="hb-card small" style={{ marginTop: 10 }}>{L(`Masanduku matatu yamezikwa Dar, sehemu ileile kwa kila mtu. Soma kidokezo, nenda mahali unapodhani, fuata kipimo cha joto, kisha chimba. Una majaribio ${HUNT.digs} kwa kila sanduku.`, `Three chests are buried in Dar, in the same places for everyone. Read the clue, go where you think it means, follow the heat meter, then dig. You get ${HUNT.digs} tries per chest.`)}</div>}
            {h.top.length > 0 && <div className="hb-card"><b>{L('Wawindaji bora wa leo', "Today's best hunters")}</b>{h.top.map((t, i) => <div key={t.username} className="dl-row"><span>{medal(i)}</span><span className="grow">@{t.username}</span><small>💎{t.found} · ⛏️{t.digs}</small></div>)}</div>}
          </>
        )}
      </div>
    </>
  );
}

/** The course drawn as a little street map. */
function CourseMap({ points }) {
  const xs = points.map((p) => p[0]), zs = points.map((p) => p[1]);
  const [x0, z0] = [Math.min(...xs) - 14, Math.min(...zs) - 14];
  const [w, h] = [Math.max(...xs) - x0 + 14, Math.max(...zs) - z0 + 14];
  const d = points.map(([x, z], i) => `${i ? 'L' : 'M'}${x - x0} ${z - z0}`).join('');
  const end = points[points.length - 1];
  return (
    <svg className="dl-map" viewBox={`0 0 ${w} ${h}`} role="img" aria-label={L('Ramani ya njia', 'Course map')}>
      <path d={d} fill="none" stroke="#57534e" strokeWidth="9" strokeLinejoin="round" strokeLinecap="round" />
      <path d={d} fill="none" stroke="#f5b800" strokeWidth="2.4" strokeDasharray="5 4" strokeLinejoin="round" />
      {points.map(([x, z], i) => <circle key={i} cx={x - x0} cy={z - z0} r={3.2} fill="#fff" stroke="#111" strokeWidth="1.2" />)}
      <circle cx={points[0][0] - x0} cy={points[0][1] - z0} r="5" fill="#22c55e" stroke="#111" strokeWidth="1.2" />
      <circle cx={end[0] - x0} cy={end[1] - z0} r="5" fill="#ef4444" stroke="#111" strokeWidth="1.2" />
    </svg>
  );
}
export function Mbio({ back }) {
  const r = useStore((s) => s.race);
  const left = useCountdown(midnight());
  useEffect(() => { loadRace(); }, []);
  return (
    <>
      <AppHead title={L('Mbio za Leo 🏁', "Today's Race 🏁")} onBack={back} />
      <div className="app-body">
        {!r ? <Loading /> : (
          <>
            <div className="dl-hero red"><small>#{r.number} · {r.length} m · {L('mpya baada ya', 'new in')} {left}</small><CourseMap points={r.points} />
              <div>{r.best ? <>⏱️ <b>{secs(r.best)}</b> · {L(`nafasi ya ${r.rank} kati ya ${r.runners}`, `#${r.rank} of ${r.runners}`)}</> : L(`${r.runners} wamekimbia leo — wewe je?`, `${r.runners} have run today — your turn`)}</div>
            </div>
            <button className="btn btn-green btn-block" onClick={goRace}>{r.best ? L('Kimbia tena', 'Race again') : L('Nenda kwenye mstari', 'Go to the start')} 🏃🏾</button>
            {r.best && <button className="btn btn-white btn-block" style={{ marginTop: 8 }} onClick={() => share(raceText(r))}>📤 {L('Tuma changamoto', 'Send a challenge')}</button>}
            <div className="hb-card" style={{ marginTop: 10 }}>
              <b>{L('Wakali wa leo', 'Fastest today')}</b>
              {r.top.length === 0 && <div className="small muted">{L('Hakuna aliyekimbia bado. Kuwa wa kwanza!', 'Nobody has run yet. Be the first!')}</div>}
              {r.top.map((t, i) => <div key={t.username} className={`dl-row ${t.me ? 'me' : ''}`}><span>{medal(i)}</span><span className="grow">@{t.username}</span>{RACE.podium[i] && <small className="muted">{fmtShort(RACE.podium[i].money)}</small>}<b>{secs(t.ms)}</b></div>)}
            </div>
            <div className="hb-card small">{L('Pita kila lango kwa miguu. Utakimbia na mizuka ya wachezaji halisi — kiongozi, aliye mbele yako, na wewe mwenyewe. Mazoezi ya gym yanakuongezea kasi. Watatu bora wanalipwa usiku wa manane.', 'Pass every gate on foot. You run against the ghosts of real players: the leader, the one just ahead of you, and your own best. Gym training makes you faster. The top three are paid at midnight.')}</div>
          </>
        )}
      </div>
    </>
  );
}

export function Ligi({ back }) {
  const [d, setD] = useState(null);
  const left = useCountdown(d?.endsAt || 0);
  useEffect(() => { api('/league').then((r) => { setD(r); if (r.last) api('/league/seen', { method: 'POST' }).catch(() => {}); }).catch(() => {}); }, []);
  const t = d && LEAGUE.tiers[d.tier];
  return (
    <>
      <AppHead title={L('Ligi ya Wiki 🏆', 'Weekly League 🏆')} onBack={back} />
      <div className="app-body">
        {!d ? <Loading /> : (
          <>
            {d.last && <div className="hb-boost" style={{ marginBottom: 10 }}>{d.last.to > d.last.tier ? '⬆️' : d.last.to < d.last.tier ? '⬇️' : '🏁'} {L(`Wiki iliyopita: nafasi ya ${d.last.rank} kati ya ${d.last.of}`, `Last week: #${d.last.rank} of ${d.last.of}`)}{d.last.prize ? ` · +${fmtTsh(d.last.prize)}` : ''}</div>}
            <div className="dl-hero dark">
              <div className="dl-tiers">{LEAGUE.tiers.map((x, i) => <span key={x.id} className={i === d.tier ? 'on' : i > d.tier ? 'off' : ''}>{x.emoji}</span>)}</div>
              <h3>{L(t.name[0], t.name[1])}</h3>
              <div>{d.rank ? <><b>{d.points}</b> {L('pointi', 'points')} · {L(`nafasi ya ${d.rank}`, `#${d.rank}`)}</> : L('Cheza upate pointi zako za kwanza za wiki', 'Play to earn your first points this week')}</div>
              <small>{L('Inaisha baada ya', 'Ends in')} {left}</small>
            </div>
            {d.table.length > 0 && (
              <div className="hb-card">
                {d.table.map((r, i) => (
                  <div key={r.username} className={`dl-row ${r.me ? 'me' : ''} ${i < d.up ? 'up' : i >= d.table.length - d.down ? 'down' : ''}`}>
                    <span>{medal(i)}</span><span className="grow">@{r.username}</span>
                    {LEAGUE.rankShare[i] && <small className="muted">{fmtShort(t.prize * LEAGUE.rankShare[i])}</small>}<b>{r.pts}</b>
                  </div>
                ))}
                <small className="muted">{d.up > 0 && <>⬆️ {L(`Wa juu ${d.up} hupanda (angalau pointi ${LEAGUE.minPromote})`, `Top ${d.up} go up (at least ${LEAGUE.minPromote} points)`)} </>}{d.down > 0 && <>⬇️ {L(`Wa chini ${d.down} hushuka`, `Last ${d.down} go down`)}</>}</small>
              </div>
            )}
            <div className="hb-card">
              <b>{L('Pata pointi leo', 'Earn points today')}</b>
              {Object.entries(LEAGUE.points).map(([k, p]) => {
                const n = d.today[k] || 0;
                return <div key={k} className={`dl-row ${n >= p.cap ? 'done' : ''}`}><span>{n >= p.cap ? '✅' : p.emoji}</span><span className="grow">{L(p.name[0], p.name[1])}</span>{p.cap > 1 && <small className="muted">{n}/{p.cap}</small>}<b>+{p.pts}</b></div>;
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
}
