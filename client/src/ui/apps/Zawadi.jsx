// Zawadi: the daily login streak (bigger prizes each day in a row, VIP doubles the money) and
// achievements across the game, each paid once.
import { useEffect, useState } from 'react';
import { ACHIEVEMENTS, fmtTsh, fmtShort } from '@shared/world.js';
import { useStore } from '../../store.js';
import { api } from '../../api.js';
import { AppHead } from '../Phone.jsx';
import { L } from '../../i18n.js';
import { sfx } from '../../audio.js';

export function DailyStrip({ d, onClaim }) {
  return (
    <div className="daily">
      <div className="daily-days">
        {d.rewards.map((r, i) => {
          const n = i + 1;
          const got = n < d.day || (n === d.day && !d.canClaim);
          const today = n === d.day && d.canClaim;
          return (
            <div key={n} className={`daily-day ${got ? 'got' : ''} ${today ? 'today' : ''} ${n === 7 ? 'big' : ''}`}>
              <small>{L(`Siku ${n}`, `Day ${n}`)}</small>
              <span>{got ? '✅' : n === 7 ? '🎁' : '💰'}</span>
              <b>{fmtShort(r.money * (d.vip ? 2 : 1))}</b>
              {r.fame ? <small>⭐+{r.fame}</small> : null}
            </div>
          );
        })}
      </div>
      <div className="small" style={{ margin: '8px 2px' }}>
        🔥 {L(`Mfululizo: siku ${d.streak}`, `Streak: ${d.streak} day${d.streak === 1 ? '' : 's'}`)} · {L(`bora: ${d.best}`, `best: ${d.best}`)}
        {d.vip ? <> · <b>⭐ VIP ×2</b></> : null}
      </div>
      <button className="btn btn-green btn-block" disabled={!d.canClaim} onClick={onClaim}>
        {d.canClaim ? <>🎁 {L('Chukua zawadi ya leo', "Claim today's reward")}</> : L('Rudi kesho kwa zawadi kubwa zaidi!', 'Come back tomorrow for a bigger prize!')}
      </button>
      <div className="hint center">{L('Ukikosa siku moja, mfululizo unaanza upya.', 'Miss a day and the streak starts over.')}</div>
    </div>
  );
}

export async function claimDaily(setD) {
  const r = await useStore.getState().run('/rewards/daily', { method: 'POST' });
  if (!r) return null;
  setD?.(r);
  if (r.me) useStore.setState({ me: r.me });
  sfx('cash');
  useStore.getState().toast(L(`🎁 Zawadi ya siku ${r.got.streak}: ${fmtTsh(r.got.money)}${r.got.fame ? ` · ⭐+${r.got.fame}` : ''}`, `🎁 Day ${r.got.streak} reward: ${fmtTsh(r.got.money)}${r.got.fame ? ` · ⭐+${r.got.fame}` : ''}`));
  return r;
}

export function Zawadi({ back }) {
  const run = useStore((s) => s.run);
  const [d, setD] = useState(null);
  useEffect(() => { api('/rewards').then(setD).catch(() => {}); }, []);
  const claim = async (id) => {
    const r = await run(`/rewards/achievement/${id}`, { method: 'POST' });
    if (!r) return;
    setD(r);
    if (r.me) useStore.setState({ me: r.me });
    sfx('levelup');
    useStore.getState().toast(L(`🏆 Tuzo! ${fmtTsh(r.got.money)}${r.got.fame ? ` · ⭐+${r.got.fame}` : ''}`, `🏆 Achievement! ${fmtTsh(r.got.money)}${r.got.fame ? ` · ⭐+${r.got.fame}` : ''}`));
  };
  const byId = Object.fromEntries((d?.achievements || []).map((a) => [a.id, a]));
  const done = d ? d.achievements.filter((a) => a.claimed).length : 0;
  return (
    <>
      <AppHead title={L('Zawadi 🎁', 'Rewards 🎁')} onBack={back} />
      <div className="app-body">
        {!d && <div className="small muted" style={{ padding: 12 }}>{L('Inapakia…', 'Loading…')}</div>}
        {d && (
          <>
            <div className="label" style={{ marginTop: 0 }}>📅 {L('Zawadi ya kila siku', 'Daily reward')}</div>
            <DailyStrip d={d.daily} onClaim={() => claimDaily(setD)} />
            <div className="label">🏆 {L('Tuzo', 'Achievements')} · {done}/{ACHIEVEMENTS.length}</div>
            <div className="achv-list">
              {[...ACHIEVEMENTS].sort((a, b) => (byId[b.id]?.ready ? 1 : 0) - (byId[a.id]?.ready ? 1 : 0) || (byId[a.id]?.claimed ? 1 : 0) - (byId[b.id]?.claimed ? 1 : 0)).map((a) => {
                const s = byId[a.id];
                const pct = Math.min(100, (s.progress / a.goal) * 100);
                return (
                  <div key={a.id} className={`achv ${s.claimed ? 'done' : ''} ${s.ready ? 'ready' : ''}`}>
                    <span className="achv-em">{a.emoji}</span>
                    <div className="grow">
                      <b>{L(a.name[0], a.name[1])}</b>
                      <div className="achv-bar"><div style={{ width: `${pct}%` }} /></div>
                      <small className="muted">{a.goal >= 10_000 ? `${fmtShort(s.progress)} / ${fmtShort(a.goal)}` : `${s.progress} / ${a.goal}`} · {fmtShort(a.money)}{a.fame ? ` ⭐+${a.fame}` : ''}</small>
                    </div>
                    {s.claimed ? <span className="green bold">✓</span> : <button className="btn btn-green btn-xs" disabled={!s.ready} onClick={() => claim(a.id)}>{L('Chukua', 'Claim')}</button>}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </>
  );
}
