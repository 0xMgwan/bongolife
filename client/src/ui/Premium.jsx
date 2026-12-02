// The Bongo Life shop: perks, bundles and pets for real money — mobile money (USSD push) or card
// (Wooble's secure card page) — for yourself or as a gift. Also the shared pay box used by wallet
// top-ups, and the "checking your card payment" overlay shown when the browser comes back.
import { useEffect, useRef, useState } from 'react';
import { PERK_GROUPS } from '@shared/world.js';
import { useStore } from '../store.js';
import { api } from '../api.js';
import { L } from '../i18n.js';
import { sfx } from '../audio.js';

const tzs = (n) => `TZS ${Number(n).toLocaleString()}`;
const dateOf = (t) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const HOLDER_KEY = 'bl_card_holder';
const PENDING_KEY = 'bl_cardpay';
const store = {
  get: (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};

/** Card holder details: the card processor needs a name, email, phone and billing address. */
function CardForm({ value, onChange }) {
  const f = (k, ph, extra = {}) => (
    <input className="field" placeholder={ph} value={value[k] || ''} onChange={(e) => onChange({ ...value, [k]: e.target.value })} {...extra} />
  );
  return (
    <div className="card-form">
      <div className="row" style={{ gap: 6 }}>{f('firstName', L('Jina la kwanza', 'First name'), { autoComplete: 'cc-given-name' })}{f('lastName', L('Jina la mwisho', 'Last name'), { autoComplete: 'cc-family-name' })}</div>
      {f('email', L('Barua pepe', 'Email'), { type: 'email', autoComplete: 'email', inputMode: 'email' })}
      {f('phone', L('Simu (07XX…)', 'Phone (07XX…)'), { inputMode: 'tel', autoComplete: 'tel' })}
      {f('address', L('Anwani (mtaa, nyumba)', 'Billing address'), { autoComplete: 'street-address' })}
      <div className="row" style={{ gap: 6 }}>{f('city', L('Mji', 'City'), { autoComplete: 'address-level2' })}{f('country', 'TZ', { maxLength: 2, style: { maxWidth: 70 }, autoComplete: 'country' })}</div>
      <div className="small muted" style={{ margin: '2px 2px 6px' }}>🔒 {L('Namba ya kadi utaiweka kwenye ukurasa salama wa Wooble (3-D Secure) — haifiki kwetu.', "You'll enter the card number on Wooble's secure page (3-D Secure) — it never reaches us.")}</div>
    </div>
  );
}

/**
 * Pay with mobile money or card. `start(body)` must POST and return { id, payUrl? }.
 * Mobile money waits here for the PIN; card sends the browser to the card page and comes back.
 */
export function PayBox({ amount, label, start, onPaid, methods = { mobile: true, card: true }, extra = null }) {
  const me = useStore((s) => s.me);
  const [method, setMethod] = useState(methods.mobile ? 'mobile' : 'card');
  const [phone, setPhone] = useState(me?.phone ? '0' + me.phone.slice(3) : '');
  const [card, setCard] = useState(() => store.get(HOLDER_KEY) || { email: me?.email || '', phone: me?.phone ? '0' + me.phone.slice(3) : '', city: 'Dar es Salaam', country: 'TZ' });
  const [state, setState] = useState(null); // null | 'starting' | 'waiting' | 'paid' | 'failed'
  const [err, setErr] = useState('');
  const timer = useRef();
  useEffect(() => () => clearInterval(timer.current), []);

  const pay = async () => {
    setErr('');
    setState('starting');
    try {
      if (method === 'card') store.set(HOLDER_KEY, card);
      const r = await start(method === 'card' ? { method, card } : { method, phone });
      if (r.payUrl) {
        store.set(PENDING_KEY, { id: r.id, amount, label, at: Date.now() });
        location.href = r.payUrl;
        return;
      }
      setState('waiting');
      timer.current = setInterval(async () => {
        try {
          const s = await api(`/wallet/topup/${r.id}`);
          if (s.status === 'pending') return;
          clearInterval(timer.current);
          if (s.status === 'paid') {
            useStore.setState({ me: s.me });
            setState('paid');
            sfx('levelup');
            onPaid?.(s);
          } else setState('failed');
        } catch { /* keep waiting */ }
      }, 4000);
    } catch (e) {
      setErr(e.message);
      setState(null);
    }
  };

  if (state === 'waiting') {
    return (
      <div className="pay-wait">
        <div className="busy-em" style={{ fontSize: 34 }}>📲</div>
        <b>{L('Thibitisha kwenye simu yako', 'Confirm on your phone')}</b>
        <div className="small muted">{L(`Weka PIN yako ya mobile money kulipa ${tzs(amount)}. Inaweza kuchukua dakika 1–2.`, `Enter your mobile money PIN to pay ${tzs(amount)}. It can take 1–2 minutes.`)}</div>
        <div className="progress" style={{ marginTop: 10 }}><div style={{ width: '60%', animation: 'pulse 1s infinite' }} /></div>
      </div>
    );
  }
  if (state === 'paid') return <div className="pay-wait"><div style={{ fontSize: 34 }}>✅</div><b>{L('Malipo yamepokelewa!', 'Payment received!')}</b></div>;
  const ready = method === 'card' ? card.firstName && card.lastName && card.email && card.phone && card.address : phone;
  return (
    <div className="pay-box">
      {state === 'failed' && <div className="small red" style={{ marginBottom: 6 }}>❌ {L('Malipo hayakufanikiwa. Jaribu tena.', "The payment didn't go through. Try again.")}</div>}
      {extra}
      {methods.mobile && methods.card && (
        <div className="seg pay-methods">
          <button className={method === 'mobile' ? 'on' : ''} onClick={() => setMethod('mobile')}>📲 {L('Simu', 'Mobile money')}</button>
          <button className={method === 'card' ? 'on' : ''} onClick={() => setMethod('card')}>💳 {L('Kadi', 'Card')}</button>
        </div>
      )}
      {method === 'mobile' ? (
        <>
          <input className="field" inputMode="tel" placeholder="07XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} />
          <div className="small muted" style={{ margin: '4px 2px 8px' }}>M-Pesa · Mixx by Yas · Airtel Money</div>
        </>
      ) : (
        <>
          <div className="card-brands">VISA · Mastercard</div>
          <CardForm value={card} onChange={setCard} />
        </>
      )}
      {err && <div className="small red" style={{ marginBottom: 6 }}>{err}</div>}
      <button className="btn btn-green btn-block" disabled={!ready || state === 'starting'} onClick={pay}>
        {state === 'starting' ? L('Inaanza…', 'Starting…') : <>{method === 'card' ? '💳' : '📲'} {label} · {tzs(amount)}</>}
      </button>
    </div>
  );
}

/** "For me" / "Gift a friend" switch with the friend's username. */
function GiftSwitch({ gift, setGift }) {
  return (
    <div className="gift-switch">
      <div className="seg">
        <button className={gift == null ? 'on' : ''} onClick={() => setGift(null)}>🙋 {L('Kwangu', 'For me')}</button>
        <button className={gift != null ? 'on' : ''} onClick={() => setGift('')}>🎁 {L('Zawadi kwa rafiki', 'Gift a friend')}</button>
      </div>
      {gift != null && <input className="field" placeholder="@username" autoCapitalize="none" value={gift} onChange={(e) => setGift(e.target.value)} />}
    </div>
  );
}

function Item({ emoji, name, blurb, price, badge, active, open, onOpen, children }) {
  return (
    <div className={`perk ${open ? 'open' : ''}`}>
      <button className="perk-top" onClick={onOpen}>
        <span className="perk-em">{emoji}</span>
        <div className="grow">
          <b>{name}{badge && <span className="perk-badge">{badge}</span>}</b>
          <small>{blurb}</small>
          {active && <small className="green">✓ {active}</small>}
        </div>
        <b className="perk-price">{tzs(price)}</b>
      </button>
      {open && children}
    </div>
  );
}

function BuyBox({ d, kind, id, amount, onPaid }) {
  const [gift, setGift] = useState(null);
  const run = (body) => api('/premium/pay', { method: 'POST', body: { kind, [kind === 'pet' ? 'petId' : 'perkId']: id, giftTo: gift || null, ...body } });
  return (
    <PayBox
      amount={amount} methods={d.payments} label={gift != null ? L('Tuma zawadi', 'Send gift') : L('Nunua', 'Buy')}
      start={run} onPaid={onPaid} extra={<GiftSwitch gift={gift} setGift={setGift} />}
    />
  );
}

/** Pets you own: pick who walks with you, and give them a name. */
function MyPets({ d, reload }) {
  const run = useStore((s) => s.run);
  const [naming, setNaming] = useState(null);
  const [name, setName] = useState('');
  if (!d.myPets.length) return null;
  const pick = async (pet) => { const r = await run('/pets/active', { method: 'POST', body: { pet } }); if (r) { useStore.setState({ me: r.me }); reload(r); } };
  const save = async (pet) => { const r = await run('/pets/name', { method: 'POST', body: { pet, name } }); if (r) { setNaming(null); reload(r); } };
  return (
    <div className="box">
      <b>🐾 {L('Wanyama wako', 'Your pets')}</b>
      {d.myPets.map((p) => {
        const def = d.pets.find((x) => x.id === p.pet);
        const on = d.activePet === p.pet;
        return (
          <div key={p.pet} className="tx">
            <span>{def.emoji} {p.name || L(def.name[0], def.name[1])} {on && <small className="green">· {L('yuko nawe', 'with you')}</small>}</span>
            <span className="row" style={{ gap: 6 }}>
              {naming === p.pet ? (
                <>
                  <input className="field" style={{ width: 110, padding: '4px 8px' }} maxLength={16} value={name} onChange={(e) => setName(e.target.value)} placeholder={L('Jina', 'Name')} />
                  <button className="btn btn-green btn-xs" onClick={() => save(p.pet)}>✓</button>
                </>
              ) : (
                <button className="btn btn-ghost btn-xs" onClick={() => { setNaming(p.pet); setName(p.name || ''); }}>✏️</button>
              )}
              <button className={`btn btn-xs ${on ? 'btn-ghost' : 'btn-green'}`} onClick={() => pick(on ? null : p.pet)}>{on ? L('Mwache nyumbani', 'Leave home') : L('Tembea naye', 'Walk with')}</button>
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The shop: bundles, boosts, instant help and pets. */
export function Shop({ initial = 'packs' }) {
  const [d, setD] = useState(null);
  const [tab, setTab] = useState(initial);
  const [open, setOpen] = useState(null);
  const load = () => api('/premium').then(setD).catch(() => {});
  useEffect(() => { load(); }, []);
  if (!d) return <div className="box small muted">{L('Inapakia…', 'Loading…')}</div>;
  const byId = Object.fromEntries(d.perks.map((p) => [p.id, p]));
  const paid = () => { load(); useStore.getState().refreshMe?.().catch(() => {}); };
  return (
    <>
      <div className="shop-hero">
        <b>{L('Bongo Life ni bure! 🎉', 'Bongo Life is free! 🎉')}</b>
        <span>{L('Ukitaka kwenda mbio zaidi: vifurushi, nyongeza na wanyama. Lipa kwa simu au kadi — au mzawadie rafiki.', 'Want to go faster? Bundles, boosts and pets. Pay by mobile money or card — or gift a friend.')}</span>
      </div>
      {!d.payments && <div className="box small muted">{L('Malipo hayajawashwa bado.', 'Payments are not enabled yet.')}</div>}
      <div className="seg" style={{ margin: '8px 0' }}>
        {PERK_GROUPS.map((g) => <button key={g.id} className={tab === g.id ? 'on' : ''} onClick={() => { setTab(g.id); setOpen(null); }}>{L(g.name[0], g.name[1]).split(' — ')[0]}</button>)}
        <button className={tab === 'pets' ? 'on' : ''} onClick={() => { setTab('pets'); setOpen(null); }}>🐾 {L('Wanyama', 'Pets')}</button>
      </div>
      {tab === 'pets' ? (
        <>
          <MyPets d={d} reload={(r) => setD(r)} />
          {d.pets.map((p) => {
            const have = d.myPets.some((x) => x.pet === p.id);
            return (
              <Item key={p.id} emoji={p.emoji} name={L(p.name[0], p.name[1])} blurb={L(p.blurb[0], p.blurb[1])} price={p.priceTzs} badge={L(p.perk[0], p.perk[1])}
                active={have && L('Unaye — mzawadie rafiki pia', 'You have one — gift one to a friend too')} open={open === p.id} onOpen={() => setOpen(open === p.id ? null : p.id)}>
                {d.payments && <BuyBox d={d} kind="pet" id={p.id} amount={p.priceTzs} onPaid={paid} />}
              </Item>
            );
          })}
        </>
      ) : (
        PERK_GROUPS.find((g) => g.id === tab).ids.map((id) => {
          const p = byId[id];
          const until = d.mine[p.id];
          const used = d.used.includes(p.id);
          return (
            <Item key={p.id} emoji={p.emoji} name={L(p.name[0], p.name[1])} blurb={L(p.blurb[0], p.blurb[1])} price={p.priceTzs}
              badge={p.id === 'boss' ? L('BORA ZAIDI', 'BEST VALUE') : p.once ? L('MARA MOJA', 'ONE-TIME') : p.days ? L(`siku ${p.days}`, `${p.days} days`) : null}
              active={until ? L(`Inatumika hadi ${dateOf(until)}`, `Active until ${dateOf(until)}`) : used ? L('Umeshakinunua — unaweza kumzawadia rafiki', 'Already yours — you can gift it to a friend') : null}
              open={open === p.id} onOpen={() => setOpen(open === p.id ? null : p.id)}>
              {d.payments && <BuyBox d={d} kind="perk" id={p.id} amount={p.priceTzs} onPaid={paid} />}
            </Item>
          );
        })
      )}
      <div className="hint center">{L('Malipo kupitia Wooble (PayGuard) · M-Pesa, Mixx by Yas, Airtel Money, Visa, Mastercard', 'Payments via Wooble (PayGuard) · M-Pesa, Mixx by Yas, Airtel Money, Visa, Mastercard')}</div>
    </>
  );
}
/** Wallet → Shop tab (kept under the old name for the wallet). */
export const PerksTab = Shop;

/** Back from the card page (?pay=…&ref=…&r=ok|cancel): wait for the result and say so. */
export function CardReturn() {
  const [s, setS] = useState(null); // { status, amount, label }
  useEffect(() => {
    const u = new URL(location.href);
    if (!u.searchParams.has('pay')) return undefined;
    const pend = store.get(PENDING_KEY);
    const cancelled = u.searchParams.get('r') === 'cancel';
    u.searchParams.delete('pay'); u.searchParams.delete('ref'); u.searchParams.delete('r');
    history.replaceState(null, '', u.pathname + (u.search || '') + u.hash);
    if (!pend?.id) return undefined;
    setS({ status: 'pending', amount: pend.amount, label: pend.label, cancelled });
    let tries = 0;
    let t;
    const look = async () => {
      tries += 1;
      try {
        const r = await api(`/wallet/topup/${pend.id}`);
        if (r.status !== 'pending') {
          store.set(PENDING_KEY, null);
          if (r.status === 'paid') { useStore.setState({ me: r.me }); sfx('levelup'); }
          setS((x) => ({ ...x, status: r.status }));
          return;
        }
      } catch { /* try again */ }
      if (tries < (cancelled ? 3 : 45)) t = setTimeout(look, 4000);
      else setS((x) => ({ ...x, status: cancelled ? 'cancelled' : 'slow' }));
    };
    look();
    return () => clearTimeout(t);
  }, []);
  if (!s) return null;
  const done = s.status !== 'pending';
  return (
    <div className="fishing" onClick={done ? () => setS(null) : undefined}>
      <div className="fishing-card" onClick={(e) => e.stopPropagation()}>
        {s.status === 'pending' && <><div className="fishing-bob">💳</div><div className="fishing-msg">{L('Tunathibitisha malipo ya kadi…', 'Confirming your card payment…')}</div><div className="small muted">{tzs(s.amount || 0)}</div></>}
        {s.status === 'paid' && <><div className="fishing-catch">✅</div><h3>{L('Malipo yamepokelewa!', 'Payment received!')}</h3><div className="small">{L('Asante! Umepata ulichonunua.', 'Thank you! Your purchase is in.')}</div></>}
        {(s.status === 'failed' || s.status === 'expired') && <><div className="fishing-catch">❌</div><h3>{L('Malipo hayakufanikiwa', "The payment didn't go through")}</h3><div className="small muted">{L('Hakuna pesa iliyokatwa. Jaribu tena au tumia mobile money.', 'No money was taken. Try again or use mobile money.')}</div></>}
        {s.status === 'cancelled' && <><div className="fishing-catch">↩️</div><h3>{L('Umesitisha malipo', 'Payment cancelled')}</h3></>}
        {s.status === 'slow' && <><div className="fishing-catch">⏳</div><h3>{L('Bado tunasubiri benki', 'Still waiting for the bank')}</h3><div className="small muted">{L('Ikithibitishwa utapata ujumbe na bidhaa yako papo hapo.', "Once it's confirmed you'll get a message and your purchase right away.")}</div></>}
        {done && <button className="btn btn-green btn-block" style={{ marginTop: 12 }} onClick={() => setS(null)}>{L('Sawa', 'OK')}</button>}
      </div>
    </div>
  );
}
