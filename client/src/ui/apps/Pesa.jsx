import { useEffect, useState } from 'react';
import { fmtTsh } from '@shared/world.js';
import { useStore } from '../../store.js';
import { api } from '../../api.js';
import { AppHead } from '../Phone.jsx';
import { L } from '../../i18n.js';
import { VirtualNote } from '../VirtualNote.jsx';
import { PerksTab, PayBox } from '../Premium.jsx';

const KIND = { loan: '🏦', loan_repay: '🏦', topup: '💳', salary: '💼', spend: '🛍️', purchase: '🧾', income: '🏦', gift: '🎁', transfer_in: '📥', transfer_out: '📤', travel: '🛺', ads: '📢' };

function Topup({ info, onDone }) {
  const [amount, setAmount] = useState(info.presets[2] || info.min);
  const n = Number(amount || 0);
  return (
    <div className="box">
      {!info.livemode && (
        <div className="small" style={{ background: '#fef9c3', borderRadius: 12, padding: '8px 10px', marginBottom: 10 }}>
          🧪 <b>{info.label}</b> — {L('hakuna pesa halisi itakatwa.', 'no real money will be charged.')}
        </div>
      )}
      <div className="label" style={{ marginTop: 0 }}>{L('Kiasi (TZS)', 'Amount (TZS)')}</div>
      <div className="chips">
        {info.presets.map((p) => (
          <button key={p} className={`chip ${n === p ? 'on' : ''}`} style={{ padding: '8px 12px', fontSize: 13.5 }} onClick={() => setAmount(p)}>{p.toLocaleString()}</button>
        ))}
      </div>
      <input className="field" style={{ marginTop: 8 }} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      <div className="small" style={{ margin: '6px 0 10px' }}>{L('Utapata', "You'll get")} <b className="green">{fmtTsh(n * info.rate)}</b> {L('za Bongo Life', 'in Bongo Life')}</div>
      {n >= info.min && n <= info.max ? (
        <PayBox key={n} amount={n} label={L('Lipa', 'Pay')} methods={{ mobile: info.mobile !== false, card: !!info.card }}
          start={(body) => api('/wallet/topup', { method: 'POST', body: { amountTzs: n, ...body } })} onPaid={onDone} />
      ) : (
        <div className="small red">{L(`Kiasi kiwe kati ya TZS ${info.min.toLocaleString()} na ${info.max.toLocaleString()}.`, `Amount must be between TZS ${info.min.toLocaleString()} and ${info.max.toLocaleString()}.`)}</div>
      )}
      <div className="hint center">{L('Malipo kupitia Wooble (PayGuard) · M-Pesa, Mixx by Yas, Airtel Money', 'Payments via Wooble (PayGuard) · M-Pesa, Mixx by Yas, Airtel Money')}{info.card ? ' · Visa · Mastercard' : ''} · TZS 1 = {fmtTsh(info.rate)} {L('za mchezo', 'in-game')}</div>
    </div>
  );
}

function Send({ initial, onDone }) {
  const run = useStore((s) => s.run);
  const [to, setTo] = useState(initial || '');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const send = async () => {
    const r = await run('/wallet/send', { method: 'POST', body: { to, amount: Number(amount), note } });
    if (r) {
      useStore.getState().toast(L(`💸 Umetuma ${fmtTsh(amount)} kwa @${r.to}`, `💸 Sent ${fmtTsh(amount)} to @${r.to}`));
      setAmount('');
      setNote('');
      onDone();
    }
  };
  return (
    <div className="box">
      <div className="label" style={{ marginTop: 0 }}>{L('Kwa', 'To')}</div>
      <input className="field" placeholder="@username" value={to} onChange={(e) => setTo(e.target.value)} autoCapitalize="none" />
      <div className="label">{L('Kiasi (TSh)', 'Amount (TSh)')}</div>
      <input className="field" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/\D/g, ''))} />
      <div className="label">{L('Ujumbe (hiari)', 'Note (optional)')}</div>
      <input className="field" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder={L('mf. Hela ya chipsi 😂', 'e.g. Chips money 😂')} />
      <button className="btn btn-green btn-block" style={{ marginTop: 14 }} disabled={!to || !amount} onClick={send}>{L('Tuma pesa', 'Send money')}</button>
    </div>
  );
}

export function Pesa({ arg, back }) {
  const me = useStore((s) => s.me);
  const [data, setData] = useState(null);
  // Top-ups can be paused by the admin; the wallet (history, sending) stays open.
  const canTopup = useStore((s) => s.world?.walletOpen !== false);
  const [tab, setTab] = useState(arg === 'topup' && canTopup ? 'topup' : arg === 'perks' ? 'perks' : arg?.send ? 'send' : 'history');
  const load = () => api('/wallet').then(setData).catch(() => {});
  useEffect(() => {
    load();
  }, [me?.money]);
  return (
    <>
      <AppHead title={L('Bongo Pesa', 'Wallet')} onBack={back} />
      <div className="app-body">
        <VirtualNote compact style={{ marginBottom: 10 }} />
        <div className="bal">
          <div className="small" style={{ opacity: 0.85 }}>{L('Salio lako', 'Your balance')}</div>
          <div className="n">{fmtTsh(me.money)}</div>
          <div className="row">
            {canTopup && <button className="btn btn-white btn-sm" onClick={() => setTab('topup')}>＋ {L('Ongeza', 'Top up')}</button>}
            <button className="btn btn-sm" style={{ background: 'rgba(255,255,255,.2)', color: '#fff' }} onClick={() => setTab('send')}>{L('Tuma', 'Send')}</button>
          </div>
        </div>
        <div className="seg">
          <button className={tab === 'history' ? 'on' : ''} onClick={() => setTab('history')}>{L('Historia', 'History')}</button>
          {canTopup && <button className={tab === 'topup' ? 'on' : ''} onClick={() => setTab('topup')}>{L('Ongeza salio', 'Top up')}</button>}
          <button className={tab === 'perks' ? 'on' : ''} onClick={() => setTab('perks')}>🛍️ {L('Duka', 'Shop')}</button>
          <button className={tab === 'send' ? 'on' : ''} onClick={() => setTab('send')}>{L('Tuma', 'Send')}</button>
        </div>
        {tab === 'perks' && <PerksTab />}
        {tab === 'topup' && canTopup && (data?.topup ? <Topup info={data.topup} onDone={load} /> : <div className="box small muted">{data ? L('Malipo hayajawashwa kwenye server hii bado.', 'Payments are not enabled on this server yet.') : L('Inapakia…', 'Loading…')}</div>)}
        {tab === 'send' && <Send initial={arg?.send} onDone={load} />}
        {tab === 'history' && (
          <div className="box" style={{ padding: '4px 14px' }}>
            {!data && <div className="small muted" style={{ padding: 10 }}>{L('Inapakia…', 'Loading…')}</div>}
            {data?.transactions.map((t) => (
              <div key={t.id} className="tx">
                <div className="row" style={{ minWidth: 0 }}>
                  <span>{KIND[t.kind] || '•'}</span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t.memo}</div>
                    <div className="small muted">{new Date(t.created_at).toLocaleString()}</div>
                  </div>
                </div>
                <b className={t.amount >= 0 ? 'green' : ''} style={{ whiteSpace: 'nowrap' }}>{t.amount >= 0 ? '+' : ''}{t.amount.toLocaleString()}</b>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}
