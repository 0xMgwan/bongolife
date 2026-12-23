// The daily games as you play them: following a treasure trail (hot/cold) and running the ghost race.
// The server decides everything that matters; this keeps the live state for the HUD and the 3D layer.
import { RACE, HUNT, cityAt } from '@shared/world.js';
import { useStore } from './store.js';
import { api } from './api.js';
import { local, view, sendMove } from './net.js';
import { walkTo } from './nav.js';
import { L } from './i18n.js';
import { sfx } from './audio.js';
import { haptic } from './haptics.js';

const st = () => useStore.getState();
const set = (o) => useStore.setState(o);
const inDar = () => cityAt(local.x, local.z)?.id === 'dar';
const goDar = () => st().toast(L('Mchezo huu uko Dar es Salaam — safiri kwenda huko kwanza.', 'This one is in Dar es Salaam — travel there first.'), 'err');

// ------------------------------------------------------------------ hunt
let sniffer = null;
export async function startHunt() {
  if (!inDar()) return goDar();
  const h = await st().run('/hunt/start', { method: 'POST' });
  if (!h || h.done) return h && set({ hunt: h });
  set({ hunt: h, huntOn: true, huntHeat: null, phone: null, phoneArg: null });
  sfx('notify');
  clearInterval(sniffer);
  sniffer = setInterval(sniff, 1100);
}
export function stopHunt() {
  clearInterval(sniffer);
  sniffer = null;
  set({ huntOn: false, huntHeat: null });
}
let sniffing = false;
async function sniff() {
  const s = st();
  if (!s.huntOn || sniffing || document.hidden || s.tab !== 'town') return;
  sniffing = true;
  try {
    const r = await api('/hunt/sniff', { method: 'POST' });
    const was = st().huntHeat?.band;
    if (!st().huntOn) return;
    // Standing still keeps the last trend, so the arrow doesn't flicker.
    set({ huntHeat: { ...r, trend: r.trend || (local.moving ? 0 : st().huntHeat?.trend || 0) } });
    if (was && was !== r.band) {
      const i = (b) => HUNT.bands.findIndex((x) => x.id === b);
      if (i(r.band) < i(was)) { sfx('pop'); haptic('light'); }
    }
  } catch { /* offline for a moment; try again next tick */ }
  sniffing = false;
}
export async function digHere() {
  sendMove(true);
  await new Promise((r) => setTimeout(r, 90)); // let the server see where you stopped
  local.digAt = performance.now();
  const r = await st().run('/hunt/dig', { method: 'POST' });
  if (!r) return;
  const g = r.got;
  set({ hunt: r, huntHeat: null, huntChest: g.chest ? { ...g.chest, found: g.hit, at: performance.now() } : { x: local.x, z: local.z, miss: true, at: performance.now() } });
  if (g.hit) { sfx('levelup'); haptic('success'); st().toast(L(`💎 Umepata hazina! +TSh ${g.money.toLocaleString()}`, `💎 You found it! +TSh ${g.money.toLocaleString()}`)); } else if (g.lost) { sfx('close'); st().toast(L('Hili limekupita. Kuna lingine linalosubiri!', 'This one got away. There’s another waiting!'), 'err'); } else sfx('click');
  if (r.done) { stopHunt(); setTimeout(() => set({ huntDone: true }), 1500); }
}

// ------------------------------------------------------------------ race
/** Live race, read every frame by the 3D layer: phase 'count' | 'run'. */
export const race = { phase: null, goAt: 0, next: 1, points: [], ghosts: [], path: [], runId: null, last: null };

export async function loadRace() {
  const r = await api('/race').catch(() => null);
  if (r) set({ race: r });
  return r;
}
/** Walk to the start and line up as soon as you get there. */
export async function goRace() {
  if (!inDar()) return goDar();
  const r = st().race || (await loadRace());
  if (!r) return;
  set({ phone: null, phoneArg: null, raceDone: null });
  if (st().me?.activeVehicle) await st().run('/vehicle/use', { method: 'POST', body: { vehicleId: null } });
  set({ raceGo: true });
  walkTo(r.points[0], () => { if (st().raceGo) lineUp(); }, L('mstari wa kuanzia 🏁', 'the starting line 🏁'));
}
async function lineUp() {
  const r = st().race;
  // Stand on the line facing the first gate, camera behind you.
  const [[ax, az], [bx, bz]] = r.points;
  local.target = null;
  local.x = ax; local.z = az;
  local.ry = Math.atan2(bx - ax, bz - az);
  sendMove(true);
  await new Promise((res) => setTimeout(res, 120));
  const s = await st().run('/race/start', { method: 'POST' });
  if (!s) return set({ raceGo: false });
  view.yaw = local.ry + Math.PI;
  view.pitch = view.street ? 0.16 : 0.42;
  Object.assign(race, { phase: 'count', goAt: performance.now() + s.countdownMs, next: 1, points: r.points, ghosts: s.ghosts, path: [], runId: s.runId, last: null });
  local.freezeUntil = race.goAt;
  local.racing = true;
  set({ raceGo: false, raceLive: { ghosts: s.ghosts } });
}
export function quitRace() {
  race.phase = null;
  local.racing = false;
  local.freezeUntil = 0;
  set({ raceLive: null, raceGo: false });
}
/** Called every frame while racing: records your run and passes the gates. */
export function raceFrame() {
  if (!race.phase) return;
  const t = performance.now() - race.goAt;
  if (race.phase === 'count') {
    if (t < 0) return;
    race.phase = 'run';
    race.path.push([local.x, local.z]);
    race.last = [t, local.x, local.z];
    sfx('horn');
  }
  if (t > RACE.maxMs) { quitRace(); return void st().toast(L('Muda umeisha. Jaribu tena!', 'Out of time. Try again!'), 'err'); }
  // The camera swings round to look along the next street, unless you're turning it yourself.
  const from = race.points[race.next - 1], to = race.points[race.next];
  const want = Math.atan2(to[0] - from[0], to[1] - from[1]) + Math.PI;
  const off = Math.atan2(Math.sin(want - view.yaw), Math.cos(want - view.yaw));
  if (performance.now() - (view.lastDrag || 0) > 1200) view.yaw += off * (1 - Math.exp(-(t - race.last[0]) / 260));
  // Samples at exact times, between the last frame and this one.
  const [lt, lx, lz] = race.last;
  while (race.path.length * RACE.sampleMs <= t) {
    const k = Math.max(0, Math.min(1, (race.path.length * RACE.sampleMs - lt) / Math.max(1, t - lt)));
    race.path.push([lx + (local.x - lx) * k, lz + (local.z - lz) * k]);
  }
  race.last = [t, local.x, local.z];
  const g = race.points[race.next];
  if (Math.hypot(local.x - g[0], local.z - g[1]) <= RACE.gate) {
    race.next++;
    if (race.next < race.points.length) { sfx('pop'); haptic('light'); } else finish(t);
  }
}
async function finish(ms) {
  const body = { runId: race.runId, ms: Math.round(ms), path: [...race.path, [local.x, local.z]].map(([x, z]) => [+x.toFixed(1), +z.toFixed(1)]) };
  race.phase = null;
  local.racing = false;
  sendMove(true);
  set({ raceLive: null });
  await new Promise((r) => setTimeout(r, 120));
  const r = await st().run('/race/finish', { method: 'POST', body });
  if (!r) return;
  set({ race: r, raceDone: r.got });
  sfx(r.got.record ? 'levelup' : 'cash');
}
/** Where a ghost was at a moment of its run. */
export function ghostAt(path, ms) {
  const f = Math.max(0, ms / RACE.sampleMs), i = Math.min(path.length - 1, Math.floor(f)), j = Math.min(path.length - 1, i + 1), k = f - i;
  return [path[i][0] + (path[j][0] - path[i][0]) * Math.min(1, k), path[i][1] + (path[j][1] - path[i][1]) * Math.min(1, k), i >= path.length - 1];
}

// ------------------------------------------------------------------ sharing
export const secs = (ms) => { const s = ms / 1000; return s >= 60 ? `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : `${s.toFixed(1)}s`; };
const link = () => location.origin.replace(/^https?:\/\//, '');
export const huntText = (h) => [
  `🗺️ ${L('Hazina ya Leo', 'Bongo Treasure')} #${h.number} — ${h.found}/3`,
  ...h.grid.map((g) => (g.includes('💎') ? g : `${g}❌`)),
  `⛏️ ${h.digs}${h.streak > 1 ? ` · 🔥 ${h.streak}` : ''}`,
  L(`Unaweza kunishinda? ${link()}`, `Can you beat me? ${link()}`),
].join('\n');
export const raceText = (r) => [
  `🏁 ${L('Mbio za Leo', 'Bongo Daily Race')} #${r.number}`,
  `⏱️ ${secs(r.best)} · ${L(`nafasi ya ${r.rank} kati ya ${r.runners}`, `#${r.rank} of ${r.runners}`)}`,
  L(`Shindana na mzuka wangu: ${link()}`, `Race my ghost: ${link()}`),
].join('\n');
/** The phone's share sheet (WhatsApp, etc.); copies the text where there isn't one. */
export async function share(text) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text }); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try { await navigator.clipboard.writeText(text); st().toast(L('📋 Imenakiliwa — bandika WhatsApp!', '📋 Copied — paste it in WhatsApp!')); } catch { st().toast(L('Imeshindikana kunakili.', "Couldn't copy."), 'err'); }
}
