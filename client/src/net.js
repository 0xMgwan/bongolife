import { io } from 'socket.io-client';
import { haptic } from './haptics.js';
import { token } from './api.js';
import { useStore } from './store.js';
import { L } from './i18n.js';
import { sfx } from './audio.js';
import { scenePeers } from './three/SceneWalk.jsx';

// ---- Mutable, per-frame game state kept outside React for performance.
export const local = {
  x: 0, z: 0, ry: 0, moving: false, running: false, jumpAt: 0,
  target: null, // [x, z]
  arrive: null, // callback when target reached
  teleported: 0,
};
export const input = { jx: 0, jz: 0, keys: new Set() };
// Camera orientation the player controls by dragging (yaw around the player, pitch above the ground).
export const view = { street: (() => { try { return localStorage.getItem('bl_street') === '1'; } catch { return false; } })(), yaw: 0, pitch: 0.58, mapX: 0, mapZ: 0, mapDist: 150, homeYaw: 0.75, homePitch: 0.55, homeDist: 9 };
// id -> { id, name, username, appearance, v, busy, x, z, ry, m, tx, tz, tr, bubble: {text, until}, emote }
export const remotes = new Map();
export const bubbles = new Map(); // userId -> { text, until }
export const emotes = new Map(); // userId -> { e, until }
// Other people in the same home as you: id -> { id, username, name, appearance, x, z, ry, mode, y }
export const homeGuests = new Map();
// Positions of NPC traffic, written by City every frame (for collisions).
export const trafficCars = [];

let socket = null;
const bump = () => useStore.setState((s) => ({ roster: s.roster + 1 }));
const bumpHome = () => useStore.setState((s) => ({ homeRoster: s.homeRoster + 1 }));

export function connect() {
  if (socket) return socket;
  socket = io({ auth: { token: token.get() }, transports: ['websocket', 'polling'] });
  const st = () => useStore.getState();

  socket.on('connect_error', (e) => {
    if (e.message === 'unauthorized') st().logout();
    if (e.message === 'maintenance') st().toast(L('Bongo Life iko kwenye matengenezo 🔧', 'Bongo Life is under maintenance 🔧'), 'err');
  });
  socket.on('kicked', ({ reason }) => {
    socket.io.opts.reconnection = false;
    const msg = {
      banned: L('Akaunti yako imefungiwa.', 'Your account has been banned.'),
      maintenance: L('Bongo Life iko kwenye matengenezo 🔧', 'Bongo Life is under maintenance 🔧'),
    }[reason] || L('Umetolewa kwenye mchezo. Ingia tena.', 'You were signed out. Please log in again.');
    import('./ui/Confirm.jsx').then(({ ask }) => ask({ icon: reason === 'maintenance' ? '🔧' : '🚪', title: msg, alert: true })).finally(() => st().logout());
  });
  socket.on('announcement', (announcement) => useStore.setState({ announcement }));
  socket.on('chat:delete', ({ ids }) => {
    const del = new Set(ids);
    useStore.setState((s) => ({ publicFeed: s.publicFeed.filter((m) => !del.has(m.mid ?? m.id)) }));
  });
  socket.on('snapshot', ({ you, players }) => {
    remotes.clear();
    for (const p of players) remotes.set(p.id, { ...p, tx: p.x, tz: p.z, tr: p.ry });
    useStore.setState({ myId: you });
    bump();
  });
  socket.on('player:join', (p) => {
    const known = remotes.has(p.id);
    remotes.set(p.id, { ...p, tx: p.x, tz: p.z, tr: p.ry });
    bump();
    // Pop a "who's online" alert for someone new arriving (not a re-sync of someone already here).
    if (!known && p.username && p.username !== st().me?.username)
      useStore.setState((s) => ({ presence: [...s.presence.slice(-2), { key: `${p.id}-${Date.now()}`, id: p.id, username: p.username, appearance: p.appearance }] }));
  });
  socket.on('player:leave', ({ id }) => {
    remotes.delete(id);
    bump();
  });
  socket.on('player:look', ({ id, appearance, name }) => {
    const r = remotes.get(id);
    if (r) { if (appearance) r.appearance = appearance; if (name) r.name = name; bump(); }
  });
  socket.on('player:vehicle', ({ id, v }) => {
    const r = remotes.get(id);
    if (r) { r.v = v; bump(); }
  });
  socket.on('player:busy', ({ id, busy }) => {
    const r = remotes.get(id);
    if (r) {
      r.busy = busy;
      bump();
    }
  });
  socket.on('player:inside', ({ id, inside, host, model, color, hostName, plotId }) => {
    if (id === st().myId) return useStore.setState({ inside, insideHost: host || null, boat: host && !plotId ? { model, color, hostName, hostId: host } : null, block: plotId ? { plotId } : null });
    const r = remotes.get(id);
    if (r) {
      r.inside = inside;
      r.host = host || null;
      bump();
    }
  });
  socket.on('inside:denied', (placeId) => {
    useStore.setState({ inside: null, insideHost: null, boat: null });
    if (/^(yacht|jet):/.test(placeId || '')) st().toast(L('Huwezi kupanda — mwaliko umeisha au imejaa.', "Can't board — the invite expired or it's full."), 'err');
    else st().toast(L('Sogea karibu na mlango kwanza.', 'Get closer to the entrance first.'), 'err');
  });
  socket.on('lux:invite', (d) => { sfx('notify'); useStore.setState({ luxInvite: d }); });
  socket.on('block:invite', (d) => { sfx('notify'); useStore.setState({ blockInvite: d }); });
  // ---- lifts
  const liftState = ({ driver, passengers }) => {
    for (const [pid, did] of [...riderOf]) if (did === driver) riderOf.delete(pid);
    if (passengers.length) lifts.set(driver, passengers); else lifts.delete(driver);
    for (const p of passengers) riderOf.set(p.id, driver);
    const me = st().myId;
    const myDriver = riderOf.get(me);
    useStore.setState({
      liftRide: myDriver != null ? { driverId: myDriver, driver: remotes.get(myDriver)?.username || '' } : null,
      liftPassengers: lifts.get(me) || [],
      ...(myDriver != null ? { liftWaiting: null } : {}),
      liftPickups: (st().liftPickups || []).filter((x) => !passengers.some((p) => p.id === x.id)),
    });
    bump();
  };
  socket.on('lift:all', (list) => { lifts.clear(); riderOf.clear(); for (const l of list) liftState(l); });
  socket.on('lift:state', liftState);
  socket.on('lift:ask', (d) => { sfx('notify'); useStore.setState({ liftAsk: d }); });
  socket.on('lift:pickup', (d) => { sfx('notify'); useStore.setState((s) => ({ liftPickups: [...(s.liftPickups || []).filter((x) => x.id !== d.id), d] })); });
  socket.on('lift:waiting', (d) => useStore.setState({ liftWaiting: d }));
  socket.on('lift:cancelled', ({ by }) => {
    useStore.setState((s) => ({ liftWaiting: null, liftPickups: (s.liftPickups || []).filter((x) => x.username !== by) }));
    st().toast(L(`🚗 @${by} ameghairi lifti.`, `🚗 @${by} cancelled the lift.`));
  });
  socket.on('lift:dropped', ({ placeId }) => {
    useStore.setState({ liftRide: null });
    if (placeId) setTimeout(() => setInside(placeId), 300);
  });
  socket.on('moves', (list) => {
    const me = st().myId;
    for (const [id, x, z, ry, m] of list) {
      // Riding in someone's car: the server moves you with them.
      if (id === me && riderOf.has(me)) { local.x = x; local.z = z; local.ry = ry; continue; }
      const r = remotes.get(id);
      if (r) { r.tx = x; r.tz = z; r.tr = ry; r.m = m; }
    }
  });
  socket.on('chat:react', ({ mid, reactions }) => {
    useStore.setState((s) => ({ publicFeed: s.publicFeed.map((m) => ((m.mid ?? m.id) === mid ? { ...m, reactions } : m)) }));
  });
  socket.on('chat', (msg) => {
    if (st().me?.blocked?.includes(msg.username)) return;
    bubbles.set(msg.id, { text: msg.text, until: Date.now() + 6000 });
    useStore.setState((s) => ({ publicFeed: [...s.publicFeed.slice(-40), msg] }));
  });
  // Together interactions: someone asks you; or one plays (both sims animate and face each other).
  socket.on('interact:ask', (req) => {
    sfx('notify');
    useStore.setState({ interactAsk: req });
  });
  socket.on('interact:play', ({ a, b, kind, ms, winner, winnerName, aName, bName }) => {
    const until = performance.now() + ms;
    const myId = st().myId;
    for (const [id, other] of [[a, b], [b, a]]) {
      const act = { kind, until, other };
      if (id === myId) local.action = act;
      else { const r = remotes.get(id); if (r) r.action = act; }
      emotes.set(id, { e: TOGETHER_EMOJI[kind] || '✨', until: Date.now() + ms });
    }
    if (a === myId || b === myId) {
      haptic(kind === 'fight' ? 'heavy' : 'success');
      sfx(kind === 'fight' ? 'crash' : 'pop');
      const them = a === myId ? bName : aName;
      if (kind === 'fight') setTimeout(() => st().toast(winner === myId ? L(`🏆 Umeshinda pigano dhidi ya @${them}! ⭐ +2`, `🏆 You won the play-fight with @${them}! ⭐ +2`) : L(`🥊 @${winnerName} ameshinda safari hii. Mechi ijayo!`, `🥊 @${winnerName} won this round. Rematch?`)), ms - 300);
      if (kind === 'selfie') setTimeout(() => useStore.setState({ selfie: { with: them, at: Date.now() } }), ms - 600);
    }
  });
  socket.on('jump', ({ id }) => {
    const r = remotes.get(id);
    if (r) r.jumpAt = performance.now();
  });
  socket.on('emote', ({ id, e }) => {
    emotes.set(id, { e, until: Date.now() + 3000 });
    sfx('pop');
  });
  socket.on('dm', (msg) => {
    const s = st();
    if (msg.from_id !== s.myId) {
      sfx('notify');
      const reading = s.phone === 'dm' && s.phoneArg === msg.from;
      if (!reading) {
        // Pop the conversation beside 💬 (unless you're already chatting with someone else there).
        if (!s.dmPop || s.dmPop.from === msg.from) useStore.setState({ dmPop: { from: msg.from, at: Date.now() } });
        else s.toast(`💬 @${msg.from}: ${msg.body.slice(0, 60)}`);
        if (s.me && s.dmPop?.from !== msg.from) useStore.setState({ me: { ...s.me, unread: (s.me.unread || 0) + 1 } });
        systemNotify(`💬 @${msg.from}`, msg.body.slice(0, 120), msg.from);
      }
    }
    useStore.setState((x) => ({ dmVersion: x.dmVersion + 1, lastDm: msg }));
  });
  // Group messages, and edits / deletes / reactions on any message you can see.
  socket.on('gm', (msg) => {
    const s = st();
    if (msg.from_id !== s.myId) {
      const reading = s.phone === 'group' && String(s.phoneArg) === String(msg.group_id);
      if (!reading) {
        sfx('notify');
        s.toast(`👥 @${msg.from}: ${(msg.body || '').slice(0, 60)}`);
        systemNotify(`👥 @${msg.from}`, (msg.body || '').slice(0, 120));
      }
    }
    useStore.setState((x) => ({ dmVersion: x.dmVersion + 1, lastGm: msg }));
  });
  socket.on('msg:update', (msg) => useStore.setState({ msgUpdate: { ...msg, at: Date.now() } }));
  // Someone is making it rain in your venue.
  socket.on('rain', ({ placeId, from, drops, total }) => {
    const at = Date.now();
    useStore.setState((s) => ({ rain: [...s.rain.filter((d) => d.expires > at), ...drops.map((d) => ({ ...d, placeId, at }))] }));
    sfx('cash');
    if (from !== st().me?.username) st().toast(L(`💸 @${from} anarusha TSh ${total.toLocaleString()} — okota!`, `💸 @${from} is making it rain TSh ${total.toLocaleString()} — grab some!`));
  });
  socket.on('court:update', () => useStore.setState((s) => ({ courtVersion: s.courtVersion + 1 })));
  socket.on('court:verdict', () => { sfx('levelup'); useStore.setState((s) => ({ courtVersion: s.courtVersion + 1 })); st().refreshMe().catch(() => {}); });
  socket.on('court:invite', ({ caseId, defendant, plaintiff }) => {
    sfx('notify');
    st().toast(L(`🧑‍⚖️ Umeombwa kuwa jaji: @${defendant}${plaintiff ? ` vs @${plaintiff}` : ''} — fungua Mahakama`, `🧑‍⚖️ You've been asked to judge @${defendant}${plaintiff ? ` vs @${plaintiff}` : ''} — open Court`));
    useStore.setState((s) => ({ courtVersion: s.courtVersion + 1 }));
    systemNotify('🧑‍⚖️ Kisutu Court', `@${defendant}${plaintiff ? ` vs @${plaintiff}` : ''}`);
    void caseId;
  });
  socket.on('hiring', (d) => { sfx('notify'); useStore.setState({ hiringPop: d }); });
  socket.on('scene:pos', (d) => { const prev = scenePeers.get(d.id) || {}; scenePeers.set(d.id, { ...prev, ...d, at: performance.now() }); });
  socket.on('mention', ({ from, text }) => {
    sfx('notify');
    st().toast(L(`📣 @${from} amekutaja: ${text.slice(0, 70)}`, `📣 @${from} mentioned you: ${text.slice(0, 70)}`));
    systemNotify(`📣 @${from}`, text.slice(0, 120));
  });
  socket.on('rain:picked', ({ id }) => useStore.setState((s) => ({ rain: s.rain.filter((d) => d.id !== id) })));
  // Dating: matches, asks (date / partner / proposal) and their answers.
  socket.on('love:match', (m) => { sfx('levelup'); useStore.setState({ loveMatch: m }); });
  socket.on('love:ask', (a) => { sfx('notify'); useStore.setState({ loveAsk: { ...a, at: Date.now() } }); });
  socket.on('love:answer', (a) => {
    sfx(a.accept ? 'levelup' : 'notify');
    st().toast(L(a.text[0], a.text[1]));
    if (a.accept && a.kind === 'date' && a.spot) import('./ui/LoveModals.jsx').then((m) => m.goToDate(a.spot, a.by));
    st().refreshMe().catch(() => {});
  });
  socket.on('love:date', ({ with: w }) => {
    sfx('levelup');
    st().toast(L(`💕 Deti na @${w} imeanza!`, `💕 Your date with @${w} has started!`));
    st().refreshMe().catch(() => {});
  });
  socket.on('group:new', (g) => {
    sfx('notify');
    st().toast(L(`👥 Umeongezwa kwenye kikundi ${g.emoji} ${g.name}`, `👥 You were added to ${g.emoji} ${g.name}`));
    useStore.setState((x) => ({ dmVersion: x.dmVersion + 1 }));
  });
  socket.on('needs', ({ needs, mood, health }) => {
    const me = st().me;
    if (me) useStore.setState({ me: { ...me, needs, mood, ...(health != null ? { health } : {}) } });
  });
  socket.on('invite', (inv) => {
    sfx('notify');
    useStore.setState({ invite: { ...inv, at: Date.now() } });
  });
  socket.on('events:changed', () => import('./ui/events.js').then((m) => m.loadEvents()));
  socket.on('nudge', ({ from, kind, ok }) => {
    sfx('notify');
    const t = { hello: ['👋 amekusalimia', '👋 said hello'], gist: ['💬 anataka stori', '💬 wants to gist'], joke: ok ? ['😂 amekupigia utani', '😂 cracked a joke'] : ['😬 alijaribu utani', '😬 tried a joke'], shade: ['😒 amekupiga kijembe', '😒 threw shade at you'] }[kind] || ['👋', '👋'];
    st().toast(L(`@${from} ${t[0]}`, `@${from} ${t[1]}`));
    useStore.setState((x) => ({ dmVersion: x.dmVersion + 1 }));
  });
  socket.on('robbed', (r) => {
    sfx('error');
    useStore.setState({ robbed: r });
    st().refreshMe().catch(() => {});
  });
  socket.on('arrested', () => {
    sfx('error');
    st().refreshMe().catch(() => {});
  });
  socket.on('hangout', (h) => {
    sfx('notify');
    useStore.setState({ hangout: { ...h, at: Date.now() } });
  });
  socket.on('hangout:accepted', ({ by, placeId }) => {
    sfx('cash');
    st().toast(L(`🤝 @${by} amekubali! Kutaneni huko.`, `🤝 @${by} is in! Meet them there.`));
    useStore.setState({ meetup: { with: by, placeId, until: Date.now() + 30 * 60_000 } });
  });
  socket.on('event:start', (e) => {
    import('./ui/events.js').then((m) => m.loadEvents());
    sfx('notify');
    st().toast(L(`🎉 "${e.title}" imeanza sasa! Fungua Matukio.`, `🎉 "${e.title}" is starting now! Open Events.`));
    useStore.setState((s) => ({ eventsVersion: s.eventsVersion + 1 }));
  });
  socket.on('home:join', (g) => { homeGuests.set(g.id, g); bumpHome(); sfx('pop'); });
  socket.on('home:pos', (g) => {
    const cur = homeGuests.get(g.id);
    if (cur) Object.assign(cur, g);
  });
  socket.on('home:leave', ({ id }) => { homeGuests.delete(id); bumpHome(); });
  // Neighbours knocking on your door / answering your knock.
  socket.on('knock', (k) => {
    sfx('notify');
    useStore.setState({ knockIn: { ...k, at: Date.now() } });
  });
  socket.on('knock:reply', ({ host, accept }) => {
    if (st().knocking?.username !== host) return;
    useStore.setState({ knocking: null });
    if (accept) import('./ui/social.js').then((m) => m.visitHome(host));
    else st().toast(L(`🚪 @${host} hajafungua mlango sasa hivi.`, `🚪 @${host} didn't open the door this time.`));
  });
  socket.on('connect', () => {
    // Re-join the home room after a reconnect.
    const h = st().homeHost;
    if (h) enterHome(h, st().homeRoomKey || 'main');
  });
  socket.on('online', (n) => useStore.setState({ online: n }));
  socket.on('world', (world) => useStore.setState({ world }));
  socket.on('ads', (ads) => useStore.setState({ ads }));
  socket.on('weather', (weather) => useStore.setState((st) => ({ world: st.world && { ...st.world, weather } })));
  socket.on('teleport', ({ pos }) => {
    if (local.ride) return;
    local.x = pos[0];
    local.z = pos[1];
    local.target = null;
    local.teleported++;
  });
  // Mtaani: wanted stars and job updates.
  socket.on('wanted', ({ stars, why }) => {
    const prev = st().street.stars;
    useStore.setState((s) => ({ street: { ...s.street, stars } }));
    if (stars > prev) { sfx('siren'); haptic('notify'); if (why) st().toast(L(`🚨 ${why[0]} — polisi wanakutafuta!`, `🚨 ${why[1]} — the police are after you!`), 'err'); }
  });
  socket.on('news', (n) => useStore.setState({ newsFlash: n }));
  socket.on('player:pet', ({ id, pet }) => {
    const r = remotes.get(id);
    if (r) { r.pet = pet; bump(); }
    if (id === st().myId) useStore.setState((s) => ({ me: s.me && { ...s.me, pet } }));
  });
  socket.on('player:guards', ({ id, guards }) => {
    const r = remotes.get(id);
    if (r) { r.guards = guards; bump(); }
    if (id === st().myId) st().refreshMe?.().catch(() => {});
  });
  socket.on('player:fam', ({ id, fam }) => {
    const r = remotes.get(id);
    if (r) { r.fam = fam; bump(); }
    if (id === st().myId) st().refreshMe?.().catch(() => {});
  });
  socket.on('player:wanted', ({ id, stars }) => {
    const r = remotes.get(id);
    if (r) r.wanted = stars;
  });
  socket.on('street', ({ type, text }) => {
    if (text) st().toast(L(text[0], text[1]), type.endsWith('fail') || type.endsWith('lost') ? 'err' : undefined);
    import('./street.js').then((m) => m.refreshStreet());
  });
  socket.on('league', (d) => useStore.setState({ leaguePop: { ...d, at: Date.now() } }));
  socket.on('toast', ({ text, refresh }) => {
    st().toast(text);
    sfx(refresh ? 'cash' : 'notify');
    if (refresh) st().refreshMe().catch(() => {});
  });
  return socket;
}

export const getSocket = () => socket;

/** Join a home's live room (yours or one you're invited to). */
export function enterHome(hostId, key = 'main') {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: 'offline' });
    socket.emit('home:enter', hostId, key, (r) => {
      homeGuests.clear();
      for (const g of r?.others || []) homeGuests.set(g.id, g);
      bumpHome();
      resolve(r || {});
    });
  });
}
/** Knock on a neighbour's door. Resolves { ok } or { error }. */
export function knock(username) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: 'offline' });
    socket.emit('knock', { to: username }, (r) => resolve(r || {}));
  });
}
export function replyKnock(fromId, accept) {
  socket?.emit('knock:reply', { fromId, accept });
}
export function leaveHome() {
  homeGuests.clear();
  bumpHome();
  socket?.emit('home:leave');
}
let lastHome = 0;
let lastHomeKey = '';
export function sendHomePos(x, z, ry, mode, y = 0) {
  const t = performance.now();
  const key = `${x.toFixed(2)},${z.toFixed(2)},${mode}`;
  if (!socket?.connected || t - lastHome < 120 || key === lastHomeKey) return;
  lastHome = t;
  lastHomeKey = key;
  socket.emit('home:pos', { x, z, ry, mode, y });
}
export function sendInvite(username) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: 'offline' });
    socket.emit('invite', { to: username }, (r) => resolve(r || {}));
  });
}
export function sendHangout(username, placeId) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: 'offline' });
    socket.emit('hangout', { to: username, placeId }, (r) => resolve(r || {}));
  });
}
export function replyHangout(fromId, placeId, accept) {
  socket?.emit('hangout:reply', { fromId, placeId, accept });
}
export function replyInvite(fromId, accept) {
  socket?.emit('invite:reply', { fromId, accept });
}

/** Walk into a venue (placeId) or back out (null). */
// ---- lifts: driverId -> [{ id, username }], passengerId -> driverId
export const lifts = new Map();
export const riderOf = new Map();
const liftEmit = (ev, body) => new Promise((resolve) => (socket ? socket.emit(ev, body, resolve) : resolve({ error: 'offline' })));
export const offerLift = (to) => liftEmit('lift:offer', { to });
export const requestLift = (to) => liftEmit('lift:request', { to });
export const replyLift = (fromId, accept) => { useStore.setState({ liftAsk: null }); return liftEmit('lift:reply', { fromId, accept }); };
export const dropLift = (id = null, placeId = null) => socket?.emit('lift:drop', { id, placeId });
export const leaveLift = () => { useStore.setState({ liftWaiting: null }); socket?.emit('lift:leave'); };
export const cancelPickup = (id) => { useStore.setState((s) => ({ liftPickups: (s.liftPickups || []).filter((x) => x.id !== id) })); socket?.emit('lift:cancel', { id }); };
export const wherePickup = (id) => liftEmit('lift:where', { id });

/** Walk into the apartment block / hostel / hotel on a plot. */
export function enterBlock(plotId) {
  useStore.setState({ tab: 'town', visiting: null, inside: 'block', insideHost: `blk-${plotId}`, block: { plotId }, phone: null, sheet: null, cityView: 'follow' });
  local.target = null;
  socket?.emit('inside', `block:${plotId}`);
}
/** Board your own (or a friend's) yacht/jet — from anywhere. */
export function boardLuxury(kind, hostId) {
  useStore.setState({ inside: kind, insideHost: hostId, phone: null, sheet: null, luxInvite: null, cityView: 'follow' });
  local.target = null;
  socket?.emit('inside', `${kind}:${hostId}`);
}
export function setInside(placeId) {
  useStore.setState({ inside: placeId, ...(placeId === 'yacht' || placeId === 'jet' || placeId === 'block' ? {} : { insideHost: null, boat: null, block: null }) });
  local.target = null;
  sendMove(true); // the server checks you're at the door, so send where you are first
  socket?.emit('inside', placeId);
}

let lastSent = 0;
let lastPos = '';
export function sendMove(force = false) {
  if (!socket?.connected) return;
  const t = performance.now();
  if (!force && t - lastSent < 100) return;
  const key = `${local.x.toFixed(1)},${local.z.toFixed(1)},${local.ry.toFixed(1)},${local.moving},${local.running}`;
  if (key === lastPos && !force) return;
  lastPos = key;
  lastSent = t;
  // m: 0 idle, 1 walking, 2 running.
  socket.emit('move', { x: local.x, z: local.z, ry: local.ry, m: local.moving ? (local.running ? 2 : 1) : 0 });
}

export function sendChat(text, replyTo = null) {
  socket?.emit('chat', replyTo ? { text, replyTo } : text);
}
const TOGETHER_EMOJI = { highfive: '✋', fistbump: '👊', hug: '🤗', dance: '💃', treat: '🍹', selfie: '🤳', fight: '🥊' };
/** Ask someone nearby to do a together-interaction; resolves with { ok } or { error }. */
export function interactWith(to, kind) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: L('Hakuna connection', 'No connection') });
    socket.emit('interact', { to, kind }, (r) => resolve(r || {}));
  });
}
export function answerInteract(rid, ok) {
  socket?.emit('interact:answer', { rid, ok });
  useStore.setState({ interactAsk: null });
}

/** Hop (on foot only); everyone nearby sees it. */
export function jump() {
  const t = performance.now();
  if (t - local.jumpAt < 600 || local.driving) return;
  local.jumpAt = t;
  socket?.emit('jump');
}
/** Your spot while walking around inside a room. */
export function sendScenePos(d) {
  socket?.emit('scene:pos', d);
}
export function sendEmote(e) {
  socket?.emit('emote', e);
}
/**
 * While the game is in the background, show the DM as a phone/desktop notification. Uses the
 * service worker when there is one (Android only allows notifications through it).
 */
async function systemNotify(title, body, from) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted' || !document.hidden) return;
  const opts = { body, tag: `dm-${from}`, renotify: true, icon: '/icon-192.png', badge: '/icon-192.png', data: { dm: from } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return void reg.showNotification(title, opts);
    const n = new Notification(title, opts);
    n.onclick = () => { window.focus(); useStore.setState({ dmPop: { from, at: Date.now() } }); n.close(); };
  } catch {}
}
// Tapping a notification (handled by the service worker) opens that conversation here.
navigator.serviceWorker?.addEventListener('message', (e) => {
  if (e.data?.type === 'open-dm' && e.data.from) useStore.setState({ dmPop: { from: e.data.from, at: Date.now() } });
});
if (typeof location !== 'undefined') {
  const dm = new URLSearchParams(location.search).get('dm');
  if (dm) setTimeout(() => useStore.setState({ dmPop: { from: dm, at: Date.now() } }), 1500);
}

export function sendDm(to, text, extra = {}) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: L('Hakuna connection', 'No connection') });
    socket.emit('dm', { to, text, ...extra }, resolve);
  });
}
export function sendGroup(groupId, text, extra = {}) {
  return new Promise((resolve) => {
    if (!socket?.connected) return resolve({ error: L('Hakuna connection', 'No connection') });
    socket.emit('gm', { groupId, text, ...extra }, resolve);
  });
}
