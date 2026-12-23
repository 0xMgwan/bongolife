import * as league from './league.js';
import * as hunt from './hunt.js';
import * as race from './race.js';
import {
  GAME, NEEDS, PLACES, PLOTS, VEHICLES, BUILDINGS, ALLOWED_BUILDINGS, VEHICLE_COLORS,
  placeById, plotById, vehicleById, buildingById, outfitById, findActivity, findJob, CAR_KINDS, FAMILY, CONCERT, concertAt,
  shiftPay, jobLevel, jobTitle, jobTitleEn, moodOf, venueOf, fuelCost, tripFuel, bestCar, INVEST, industryById, COMPANY,
  furnitureById, STARTER_HOME, homeFits, HOME, HEALTH, nearestHospital, HARAMBEE, currentEvent, travelCost, isWater, TRAVEL, STARTER_CAR, WORK, perfMult, REFERRAL, TRIP_MODES, tripKey, cityAt, cityById,
  jobLocks, HIRING, HOUSE_UPGRADES, houseFeatureById, houseStats, luxuryById, LUXURY_RESALE, HOME_LEVELS, homeBounds, HOME_WALLS, HOME_FLOORS, HOME_STYLE_PRICE, homeFeatureById, HOME_ACT_CD, PRIVATE_BUILDINGS,
  ELECTION,
  PET_NEEDS } from '../../shared/world.js';
import * as hiring from './hiring.js';
import { debtOf } from './loans.js';
import * as health from './health.js';
import * as gymMod from './gym.js';
import * as npcLoveMod from './npclove.js';
import { db, getUser, addMoney, saveFields, GameError, now, getSettings } from './db.js';

export function liveEvent() {
  const st = getSettings();
  if (st.eventOverride) return { text: st.eventOverride, textEn: st.eventOverrideEn || st.eventOverride, boost: {} };
  return currentEvent();
}
import { online, positionOf, broadcast, emitTo } from './presence.js';
import { bumpStats, storySummary } from './story.js';
import { partnersOf } from './love.js';
import { plotValue, truckPending, collectTrucks } from './invest.js';
import { hustlePending, collectHustles, hustleValue } from './hustle.js';
import { portfolioValue } from './stocks.js';
import { story as newsStory } from './news.js';
import { guardOf } from './guards.js';
import * as premium from './premium.js';
import { dailyReady } from './rewards.js';
import { current as weatherNow } from './weather.js';
import { boostUntil as harambeeBoost } from './harambee.js';
import * as familyMod from './family.js';
import * as concertsMod from './concerts.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const HOUR = 3600_000;

const q = {
  vehicles: db.prepare('SELECT * FROM vehicles WHERE user_id = ? ORDER BY id'),
  vehicle: db.prepare('SELECT * FROM vehicles WHERE id = ? AND user_id = ?'),
  insertVehicle: db.prepare('INSERT INTO vehicles (user_id, model, color, plate, created_at) VALUES (?, ?, ?, ?, ?)'),
  plotsOf: db.prepare('SELECT * FROM plots WHERE owner_id = ?'),
  plot: db.prepare('SELECT * FROM plots WHERE id = ?'),
  insertPlot: db.prepare('INSERT INTO plots (id, owner_id, building, bought_at, last_collect) VALUES (?, ?, NULL, ?, ?)'),
  buildPlot: db.prepare('UPDATE plots SET building = ?, last_collect = ? WHERE id = ?'),
  allPlots: db.prepare('SELECT p.id, p.building, p.upgrades, u.username, u.name FROM plots p JOIN users u ON u.id = p.owner_id'),
  bizOf: db.prepare('SELECT * FROM businesses WHERE owner_id = ?'),
  biz: db.prepare('SELECT * FROM businesses WHERE id = ?'),
  insertBiz: db.prepare('INSERT INTO businesses (id, owner_id, bought_at, last_collect) VALUES (?, ?, ?, ?)'),
  allBiz: db.prepare('SELECT b.id, u.username, u.name FROM businesses b JOIN users u ON u.id = b.owner_id'),
  collectPlot: db.prepare('UPDATE plots SET last_collect = ? WHERE id = ?'),
  collectBiz: db.prepare('UPDATE businesses SET last_collect = ? WHERE id = ?'),
  unread: db.prepare('SELECT COUNT(*) n FROM messages WHERE to_id = ? AND read_at IS NULL'),
};

function plate() {
  const L = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  const r = (s) => s[Math.floor(Math.random() * s.length)];
  return `T ${100 + Math.floor(Math.random() * 900)} ${r(L)}${r(L)}${r(L)}`;
}

function discount(user, price) {
  let p = user.trait === 'mjanja' ? price * 0.95 : price;
  if (mayorRef.isMayor?.(user.id)) p *= 1 - ELECTION.perks.discount; // any city's mayor
  if (premium.hasPerk(user.id, 'vip')) p *= 0.9; // ⭐ VIP perk
  return Math.round(p);
}

// ------------------------------------------------------------- income
function accrued(lastCollect, perHour, t = now()) {
  const hrs = Math.min(GAME.incomeCapHours, Math.max(0, (t - lastCollect) / HOUR));
  return Math.floor(hrs * perHour);
}

export function pendingIncome(userId, t = now()) {
  let total = 0;
  for (const p of q.plotsOf.all(userId)) {
    const b = p.building && buildingById[p.building];
    const per = b ? houseStats(b, parseUp(p.upgrades)).incomePerHour : 0;
    if (per) total += accrued(p.last_collect, per, t);
  }
  for (const b of q.bizOf.all(userId)) {
    const place = placeById[b.id];
    if (place?.business) total += accrued(b.last_collect, place.business.incomePerHour, t);
  }
  return total + truckPending(userId, t) + hustlePending(userId, t);
}

export const collectIncome = db.transaction((userId) => {
  const t = now();
  const amount = pendingIncome(userId, t);
  if (amount <= 0) throw new GameError(['Hakuna kodi ya kukusanya bado. Rudi baadaye.', 'No income to collect yet. Come back later.']);
  const rentBiz = amount - truckPending(userId, t) - hustlePending(userId, t); // rent + businesses
  const trucks = collectTrucks(userId, t);
  const hustles = collectHustles(userId, t);
  for (const p of q.plotsOf.all(userId)) q.collectPlot.run(t, p.id);
  for (const b of q.bizOf.all(userId)) q.collectBiz.run(t, b.id);
  if (rentBiz) addMoney(userId, rentBiz, 'income', 'Kodi na mapato ya biashara');
  if (trucks) addMoney(userId, trucks, 'truck', '🚛 Mapato ya malori (baada ya dereva na matengenezo)');
  if (hustles) addMoney(userId, hustles, 'income', '🛺 Mapato ya mishe (baada ya gharama)');
  return rentBiz + trucks + hustles;
});

// --------------------------------------------------------------- state
export function netWorth(userId) {
  const u = getUser(userId);
  let worth = u.money;
  for (const v of q.vehicles.all(userId)) worth += (vehicleById[v.model]?.price || 0) * 0.7;
  for (const p of q.plotsOf.all(userId)) worth += plotValue(p);
  worth += db.prepare('SELECT COUNT(*) n FROM trucks WHERE user_id = ?').get(userId).n * INVEST.truck.resale;
  try {
    for (const c of db.prepare('SELECT industry, balance FROM companies WHERE owner_id = ?').all(userId)) worth += (industryById[c.industry]?.cost || 0) * COMPANY.sellBack + c.balance;
  } catch { /* table created on first import of company.js */ }
  for (const b of q.bizOf.all(userId)) worth += placeById[b.id]?.business?.price || 0;
  try {
    for (const r of db.prepare('SELECT model FROM luxury WHERE user_id = ?').all(userId)) worth += (luxuryById[r.model]?.price || 0) * LUXURY_RESALE;
  } catch { /* table created when luxury.js loads */ }
  worth += hustleValue(userId) + portfolioValue(userId);
  worth -= debtOf(userId); // bank loans
  return Math.round(worth);
}

export function playerState(userId) {
  const u = getUser(userId);
  const { password_hash, ...safe } = u;
  const [x, z] = positionOf(u);
  return {
    ...safe,
    x,
    z,
    mood: moodOf(u.needs),
    fitness: gymMod.fitnessOf(userId),
    guards: guardOf(userId),
    pet: premium.activePet(userId),
    dailyReady: dailyReady(userId),
    huntReady: hunt.ready(userId),
    raceReady: race.ready(userId),
    petName: premium.petName(userId),
    perks: premium.perksOf(userId),
    kids: familyMod.kidsBrief(userId),
    outing: familyMod.outingOf(userId),
    ...activeHome(userId),
    npcPartner: npcLoveMod.npcPartner(userId),
    vehicles: q.vehicles.all(userId),
    plots: q.plotsOf.all(userId),
    businesses: q.bizOf.all(userId),
    pendingIncome: pendingIncome(userId),
    unread: q.unread.get(userId).n,
    netWorth: netWorth(userId),
    story: storySummary(u),
    partners: partnersOf(userId),
    blocked: db.prepare('SELECT u.username FROM blocks b JOIN users u ON u.id = b.blocked_id WHERE b.user_id = ?').all(userId).map((r) => r.username),
  };
}

// Set by index.js (avoids a circular import with election.js).
export const mayorRef = { current: null };

export function worldState() {
  return {
    plots: Object.fromEntries(q.allPlots.all().map((p) => [p.id, { building: p.building, owner: p.username, ownerName: p.name, up: parseUp(p.upgrades) }])),
    businesses: Object.fromEntries(q.allBiz.all().map((b) => [b.id, { owner: b.username, ownerName: b.name }])),
    event: liveEvent(),
    walletOpen: !!getSettings().topupsEnabled, // the Bank app & top-ups are hidden while false
    weather: weatherNow,
    mayor: (() => {
      const m = mayorRef.current?.();
      return m ? { username: m.username, name: m.name, message: m.message || null } : null;
    })(),
    mayors: Object.fromEntries(Object.entries(mayorRef.all?.() || {}).map(([c, m]) => [c, { username: m.username, name: m.name, message: m.message || null }])),
  };
}

// ----------------------------------------------------------- proximity
function distToPlace(place, [x, z]) {
  const [px, pz] = place.pos;
  const [w, d] = place.size;
  const dx = Math.max(Math.abs(x - px) - w / 2, 0);
  const dz = Math.max(Math.abs(z - pz) - d / 2, 0);
  return Math.hypot(dx, dz);
}
function requireNear(user, place) {
  if (distToPlace(place, positionOf(user)) > 14) throw new GameError([`Nenda ${place.name} kwanza.`, `Go to ${place.nameEn || place.name} first.`], 400, 'too_far');
}
function requireNearPos(user, pos, size = 10) {
  return requireNear(user, { pos, size: [size, size], name: 'kiwanja hicho' });
}

// ----------------------------------------------------------- needs
/** Held by police (arrested, in a cell or waiting for court). */
function assertNotJailed(user) {
  if (user?.jail && user.jail.phase !== 'free')
    throw new GameError(['Uko mikononi mwa polisi — maliza kwanza (faini, dhamana au mahakama).', "You're in police custody — sort it out first (fine, bail or court)."], 403, 'jailed');
}

export function applyNeeds(needs, effects, mult = 1) {
  const out = { ...needs };
  for (const n of NEEDS) {
    const d = effects?.[n.id];
    if (d) out[n.id] = clamp((out[n.id] ?? 50) + (d > 0 ? d * mult : d), 0, 100);
  }
  return out;
}

export function decayNeeds(user) {
  const out = { ...user.needs };
  const pet = premium.activePet(user.id);
  for (const n of NEEDS) {
    let d = n.decay;
    if (n.id === 'fun' && user.trait === 'mtoko') d *= 0.6;
    d *= PET_NEEDS[pet]?.[n.id] ?? 1;
    out[n.id] = clamp((out[n.id] ?? 50) - d, 0, 100);
  }
  return out;
}

// ----------------------------------------------------------- actions
function eventMult(place, kind) {
  const boost = currentEvent().boost || {};
  if (kind === 'job') return boost.jobs || 1;
  return boost[place.type] || 1;
}

function setBusy(userId, busy) {
  saveFields(userId, { busy });
  const p = online.get(userId);
  if (p) {
    p.busy = busy ? { kind: busy.kind, id: busy.id, placeId: busy.placeId, emoji: busy.emoji, endsAt: busy.endsAt } : null;
    broadcast('player:busy', { id: userId, busy: p.busy });
    // Starting something at a venue puts you inside it, so others see you there.
    if (busy && venueOf(busy.placeId) && p.inside !== busy.placeId) {
      p.inside = busy.placeId;
      broadcast('player:inside', { id: userId, inside: p.inside });
    }
  }
}

// ---------------------------------------------------------------- home
// Every player has Kwangu ('main'). Houses they build on plots are full homes too, each with its
// own size, add-ons, paint and furniture. `home_key` says which one they're in right now.
if (!db.prepare('PRAGMA table_info(home_items)').all().some((c) => c.name === 'home')) db.exec("ALTER TABLE home_items ADD COLUMN home TEXT NOT NULL DEFAULT 'main'");
db.exec(`CREATE TABLE IF NOT EXISTS plot_homes (
  plot_id TEXT PRIMARY KEY, owner_id INTEGER NOT NULL, level INTEGER NOT NULL DEFAULT 0,
  features TEXT, style TEXT, created_at INTEGER NOT NULL
);`);
const hq = {
  items: db.prepare('SELECT id, item, x, z, rot FROM home_items WHERE user_id = ? AND home = ? ORDER BY id'),
  item: db.prepare('SELECT * FROM home_items WHERE id = ? AND user_id = ?'),
  insert: db.prepare('INSERT INTO home_items (user_id, item, x, z, rot, created_at, home) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  move: db.prepare('UPDATE home_items SET x = ?, z = ?, rot = ? WHERE id = ?'),
  del: db.prepare('DELETE FROM home_items WHERE id = ?'),
  count: db.prepare('SELECT COUNT(*) n FROM home_items WHERE user_id = ? AND home = ?'),
  plotHome: db.prepare('SELECT * FROM plot_homes WHERE plot_id = ?'),
  newPlotHome: db.prepare('INSERT INTO plot_homes (plot_id, owner_id, level, features, style, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(plot_id) DO UPDATE SET owner_id = excluded.owner_id, level = excluded.level, features = excluded.features, style = excluded.style, created_at = excluded.created_at'),
  savePlotHome: db.prepare('UPDATE plot_homes SET level = ?, features = ?, style = ? WHERE plot_id = ?'),
  clearItems: db.prepare('DELETE FROM home_items WHERE home = ?'),
};
// A plot house starts the size and spec its building deserves, furnished.
const PLOT_HOME_START = {
  banda: { level: 1, features: [] },
  kisasa: { level: 2, features: ['balcony'] },
  kontena: { level: 2, features: ['storey', 'rooftop'] },
  villa: { level: 3, features: ['pool', 'bbq', 'balcony'] },
  kesho: { level: 3, features: ['storey', 'rooftop', 'cinema', 'jacuzzi'] },
};
const PLOT_STARTER = [['bed-double', -4, -3, 0], ['sofa-3', 1, 1.5, 2], ['tv-65', 1, -4.5, 0], ['rug', 1, -1.5, 0], ['fridge', 5.5, -4.5, 0], ['cooker', 4, -4.5, 0], ['table-dining', 4, 2, 0], ['lamp', -5.5, -4.5, 0], ['plant', -5.5, 4.5, 0], ['shower', -5, 2.5, 0], ['toilet', -3.5, 4.5, 0], ['art', -1.5, -4.5, 0]];
/** The home this player is in: Kwangu, or a house of theirs on a plot. */
export function homeOf(userId, key) {
  const u = getUser(userId);
  const want = key ?? u.homeKey ?? 'main';
  if (want !== 'main') {
    const row = db.prepare('SELECT * FROM plots WHERE id = ? AND owner_id = ?').get(want, userId);
    if (row && PRIVATE_BUILDINGS.includes(row.building)) {
      let h = hq.plotHome.get(want);
      if (!h || h.owner_id !== userId) {
        // New owner (or first visit): a fresh, furnished home.
        const st = PLOT_HOME_START[row.building] || { level: 1, features: [] };
        hq.clearItems.run(want);
        hq.newPlotHome.run(want, userId, st.level, JSON.stringify(st.features || []), JSON.stringify({}), now());
        const bounds = homeBounds(st.level, st.features || []);
        const placed = [];
        for (const [item, x, z, rot] of PLOT_STARTER) {
          const def = furnitureById[item];
          if (!def || !homeFits(def, x, z, rot, placed, bounds)) continue;
          placed.push({ item, x, z, rot });
          hq.insert.run(userId, item, x, z, rot, now(), want);
        }
        h = hq.plotHome.get(want);
      }
      const features = JSON.parse(h.features || '[]');
      const style = JSON.parse(h.style || '{}');
      return {
        key: want, plotId: want, building: row.building, level: h.level, features, style,
        save: (f) => hq.savePlotHome.run(f.level ?? h.level, JSON.stringify(f.features ?? features), JSON.stringify(f.style ?? style), want),
      };
    }
  }
  return {
    key: 'main', level: u.homeLevel || 0, features: u.homeFeatures || [], style: u.homeStyle || {},
    save: (f) => saveFields(userId, { ...(f.level != null ? { homeLevel: f.level } : {}), ...(f.features ? { homeFeatures: f.features } : {}), ...(f.style ? { homeStyle: f.style } : {}) }),
  };
}
/** What the client shows at home: the active home's size, add-ons and paint. */
function activeHome(userId) {
  const h = homeOf(userId);
  return { homeKey: h.key, homeLevel: h.level, homeFeatures: h.features, homeStyle: h.style, homeBuilding: h.building || null };
}
/** Step into Kwangu ('main') or one of your plot houses. */
export function switchHome(userId, key) {
  const h = homeOf(userId, key || 'main');
  if (key && key !== 'main' && h.key === 'main') throw new GameError(['Hii si nyumba yako.', "That isn't your house."], 403);
  saveFields(userId, { homeKey: h.key });
  return h.key;
}
const snap = (v) => Math.round(Number(v) * 2) / 2;
const turn = (r) => ((Math.trunc(Number(r) || 0) % 4) + 4) % 4;

/** A player's furniture; new homes get the starter set once. */
export const homeItems = db.transaction((userId, key) => {
  if (!getUser(userId).homeSeeded) {
    for (const s of STARTER_HOME) hq.insert.run(userId, s.item, s.x, s.z, s.rot, now(), 'main');
    saveFields(userId, { homeSeeded: 1 });
  }
  return hq.items.all(userId, homeOf(userId, key).key);
});

export const buyFurniture = db.transaction((userId, { item, x, z, rot }) => {
  const def = furnitureById[item];
  if (!def) throw new GameError(['Kitu hicho hakipo.', 'That item does not exist.'], 404);
  x = snap(x); z = snap(z); rot = turn(rot);
  const h = homeOf(userId);
  if (!homeFits(def, x, z, rot, hq.items.all(userId, h.key), homeBounds(h.level, h.features))) throw new GameError(['Hakuna nafasi hapo. Sogeza kwingine.', "It doesn't fit there. Try another spot."]);
  if (hq.count.get(userId, h.key).n >= 80) throw new GameError(['Nyumba imejaa vitu.', 'Your home is full.']);
  if (def.price) addMoney(userId, -discount(getUser(userId), def.price), 'purchase', `Fanicha: ${def.name}`);
  hq.insert.run(userId, item, x, z, rot, now(), h.key);
});

/** Move up to a bigger home (Studio → Apartment → Family house → Mansion). */
export const upgradeHome = db.transaction((userId, level) => {
  const h = homeOf(userId);
  const next = HOME_LEVELS[Number(level)];
  if (!next || next.level !== (h.level || 0) + 1) throw new GameError(['Panda ngazi moja kwa wakati.', 'Upgrade one level at a time.']);
  addMoney(userId, -next.price, 'purchase', `${next.emoji} Kwangu: ${next.name}`);
  h.save({ level: next.level });
  return next;
});
/** Build an add-on at home (pool, balcony, second storey…). */
export const buildHomeFeature = db.transaction((userId, id) => {
  const h = homeOf(userId);
  const f = homeFeatureById[id];
  if (!f) throw new GameError(['Haipo', 'Not found'], 404);
  const have = h.features || [];
  if (have.includes(id)) throw new GameError(['Tayari umejenga hii.', 'Already built.']);
  if (f.requires && !have.includes(f.requires)) throw new GameError(['Jenga ghorofa ya pili kwanza.', 'Build the second storey first.']);
  addMoney(userId, -f.price, 'purchase', `${f.emoji} Kwangu: ${f.name}`);
  h.save({ features: [...have, id] });
  return f;
});
const homeActLast = new Map();
/** Use an add-on (swim, grill, sleep upstairs…) — at your home or a home you're visiting. */
export function useHomeFeature(userId, featureId, actId) {
  const p = online.get(userId);
  const hostId = p?.home || userId;
  const host = hostId === userId ? homeOf(userId) : homeOf(hostId, p?.homeKey || 'main');
  const f = homeFeatureById[featureId];
  const act = f?.acts.find((a) => a.id === actId);
  if (!f || !act || !(host.features || []).includes(featureId)) throw new GameError(['Haipo', 'Not found'], 404);
  const key = `${userId}:${featureId}:${actId}`;
  const wait = (homeActLast.get(key) || 0) + (act.cd || HOME_ACT_CD) - now();
  if (wait > 0) throw new GameError([`Subiri dakika ${Math.ceil(wait / 60_000)}.`, `Wait ${Math.ceil(wait / 60_000)} min.`], 429);
  homeActLast.set(key, now());
  const u = getUser(userId);
  const comfort = 1 + (HOME_LEVELS[host.level || 0]?.comfort || 0);
  const eff = Object.fromEntries(Object.entries(act.effects).map(([k, v]) => [k, v > 0 ? Math.round(v * comfort) : v]));
  const fields = { needs: applyNeeds(u.needs, eff) };
  if (act.health) fields.health = Math.min(100, (u.health ?? 100) + act.health);
  saveFields(userId, fields);
  return { act, effects: eff };
}

/** Repaint the walls / lay a new floor. */
export const styleHome = db.transaction((userId, { wall, floor }) => {
  const h = homeOf(userId);
  const style = { ...(h.style || {}) };
  let cost = 0;
  if (wall && wall !== style.wall) {
    if (!HOME_WALLS.includes(wall)) throw new GameError(['Rangi haipo', 'Unknown colour']);
    style.wall = wall;
    cost += HOME_STYLE_PRICE.wall;
  }
  if (floor && floor !== style.floor) {
    if (!HOME_FLOORS.some((f) => f.id === floor)) throw new GameError(['Sakafu haipo', 'Unknown floor']);
    style.floor = floor;
    cost += HOME_STYLE_PRICE.floor;
  }
  if (cost) addMoney(userId, -cost, 'purchase', '🎨 Kwangu: rangi/sakafu');
  h.save({ style });
  return style;
});

export const moveFurniture = db.transaction((userId, id, { x, z, rot }) => {
  const row = hq.item.get(id, userId);
  if (!row) throw new GameError(['Kitu hicho si chako.', "That's not your item."], 404);
  x = snap(x); z = snap(z); rot = turn(rot);
  const h = homeOf(userId);
  const others = hq.items.all(userId, h.key).filter((o) => o.id !== row.id);
  if (!homeFits(furnitureById[row.item], x, z, rot, others, homeBounds(h.level, h.features))) throw new GameError(['Hakuna nafasi hapo. Sogeza kwingine.', "It doesn't fit there. Try another spot."]);
  hq.move.run(x, z, rot, row.id);
});

export const sellFurniture = db.transaction((userId, id) => {
  const row = hq.item.get(id, userId);
  if (!row) throw new GameError(['Kitu hicho si chako.', "That's not your item."], 404);
  const def = furnitureById[row.item];
  const refund = Math.floor((def?.price || 0) * HOME.sellBack);
  hq.del.run(row.id);
  if (refund) addMoney(userId, refund, 'refund', `Umeuza: ${def.name}`);
  return refund;
});

export const startAction = db.transaction((userId, { kind, placeId, id }) => {
  assertNotJailed(getUser(userId));
  const user = getUser(userId);
  if (user.busy && user.busy.endsAt > now()) throw new GameError(['Bado uko bize na kitu kingine.', 'You\'re still busy with something else.']);
  if (kind === 'home') {
    const visiting = online.get(userId)?.home;
    const row = hq.item.get(Number(id), userId) || (visiting ? hq.item.get(Number(id), visiting) : null);
    const def = row && furnitureById[row.item];
    if (!def?.use) throw new GameError(['Kitu hicho hakitumiki.', "You can't use that."]);
    if (def.use.cost) addMoney(userId, -def.use.cost, 'spend', `${def.use.name} nyumbani`);
    const busy = { kind, id: def.use.act, itemId: row.id, item: row.item, placeId: 'home', emoji: def.use.emoji, label: def.use.name, labelEn: def.use.nameEn, startedAt: now(), endsAt: now() + def.use.secs * 1000 };
    setBusy(userId, busy);
    return busy;
  }
  const place = placeById[placeId];
  if (!place) throw new GameError(['Sehemu haipo', 'Place not found'], 404);
  if (place.comingSoon) throw new GameError(['Inakuja hivi karibuni!', 'Coming soon!']);
  requireNear(user, place);

  if (kind === 'activity') {
    const act = findActivity(placeId, id);
    if (!act) throw new GameError(['Shughuli haipo', 'Activity not found'], 404);
    const cost = health.hospitalPrice(userId, placeId, discount(user, act.cost));
    if (cost > 0) addMoney(userId, -cost, 'spend', `${act.name} — ${place.name}`);
    if (cost >= 500_000 && (place.type === 'church' || place.type === 'mosque')) newsStory.donation(user, cost, place.nameEn || place.name);
    let secs = act.secs;
    if (act.special?.elimu && user.trait === 'msomi') secs = Math.round(secs * 0.6);
    const busy = { kind, id, placeId, emoji: act.emoji, label: act.name, labelEn: act.nameEn, startedAt: now(), endsAt: now() + secs * 1000 };
    setBusy(userId, busy);
    return busy;
  }
  if (kind === 'job') {
    const job = (place.jobs || []).find((j) => j.id === id);
    if (!job) throw new GameError(['Kazi haipo', 'Job not found'], 404);
    if (job.requires?.elimu && user.elimu < job.requires.elimu)
      throw new GameError([`Unahitaji Elimu level ${job.requires.elimu}. Soma kozi Chuo Kikuu cha Dar.`, `You need Education level ${job.requires.elimu}. Take a course at the University of Dar.`]);
    const lock = jobLocks(job, user)[0];
    if (lock) throw new GameError([`${lock[0]} ${lock[1]}`, `${lock[0]} ${lock[2]}`]);
    if (job.requires?.vehicle) {
      const owned = q.vehicles.all(userId).map((v) => v.model);
      if (!job.requires.vehicle.some((m) => owned.includes(m)))
        throw new GameError(job.requires.vehicle.length > 3 ? ['Unahitaji gari kufanya kazi hii.', 'You need a car for this job.'] : [`Unahitaji ${job.requires.vehicle.map((m) => vehicleById[m].name).join(' / ')} kufanya kazi hii.`, `You need a ${job.requires.vehicle.map((m) => vehicleById[m].nameEn).join(' / ')} for this job.`]);
    }
    if ((user.health ?? 100) < HEALTH.injuredBelow) throw new GameError(['Uko mgonjwa — nenda hospitali kwanza. 🏥', "You're injured — get treated at the hospital first. 🏥"]);
    if ((user.needs.energy ?? 0) < job.energy) throw new GameError(['Umechoka sana! Nenda kalale kwanza. 😴', 'You\'re exhausted! Go sleep first. 😴']);
    const busy = { kind, id, placeId, emoji: '💼', label: jobTitle(job, user.jobXp[id] || 0), labelEn: jobTitleEn(job, user.jobXp[id] || 0), startedAt: now(), endsAt: now() + job.secs * 1000, perf: 50, done: 0, cd: {} };
    setBusy(userId, busy);
    return busy;
  }
  throw new GameError(['Ombi si sahihi', 'Invalid request']);
});

/** Something to do during a shift: affects performance (pay) and needs. Cooldowns are server-side. */
export const workTask = db.transaction((userId, taskId) => {
  const user = getUser(userId);
  const busy = user.busy;
  if (!busy || busy.kind !== 'job' || now() > busy.endsAt) throw new GameError(['Huko kazini sasa hivi.', "You're not at work right now."]);
  const task = WORK.tasks.find((t) => t.id === taskId);
  if (!task) throw new GameError(['Kazi hiyo haipo', 'Unknown task'], 404);
  const frac = (now() - busy.startedAt) / (busy.endsAt - busy.startedAt);
  if (frac < WORK.stages[3][0]) throw new GameError(['Subiri kikao kiishe kwanza.', 'Wait for the brief to finish first.']);
  const cd = busy.cd || {};
  if (task.once && cd[task.id]) throw new GameError(['Umeshafanya hivyo leo.', 'You already did that this shift.']);
  if (cd[task.id] && now() - cd[task.id] < task.cooldown * 1000) throw new GameError(['Pumzika kidogo kwanza.', 'Give it a moment.'], 429, 'cooldown');
  const perf = Math.max(0, Math.min(100, (busy.perf ?? 50) + task.perf));
  const done = (busy.done || 0) + (task.good ? 1 : 0);
  const next = { ...busy, perf, done, cd: { ...cd, [task.id]: now() } };
  saveFields(userId, { busy: next, ...(task.needs ? { needs: applyNeeds(user.needs, task.needs) } : {}) });
  return { perf, done };
});

/** A shift at a player's company (see hiring.js). Remote: no need to stand at the place. */
export const startCompanyShift = db.transaction((userId, staffId) => {
  assertNotJailed(getUser(userId));
  const user = getUser(userId);
  if (user.busy && user.busy.endsAt > now()) throw new GameError(['Bado uko bize na kitu kingine.', 'You\'re still busy with something else.']);
  if ((user.health ?? 100) < HEALTH.injuredBelow) throw new GameError(['Uko mgonjwa — nenda hospitali kwanza. 🏥', "You're injured — get treated at the hospital first. 🏥"]);
  if ((user.needs.energy ?? 0) < HIRING.shiftEnergy) throw new GameError(['Umechoka sana! Nenda kalale kwanza. 😴', 'You\'re exhausted! Go sleep first. 😴']);
  const { staff, company, place, emoji } = hiring.shiftInfo(userId, staffId);
  const busy = { kind: 'company', id: staff.id, placeId: place, emoji, label: `${staff.role} — ${company.name}`, labelEn: `${staff.role} at ${company.name}`, startedAt: now(), endsAt: now() + HIRING.shiftSecs * 1000 };
  setBusy(userId, busy);
  return busy;
});

export const finishAction = db.transaction((userId, { early = false } = {}) => {
  const user = getUser(userId);
  const busy = user.busy;
  if (!busy) throw new GameError(['Hakuna shughuli inayoendelea.', 'Nothing in progress.']);
  // Jobs may clock out early once past the minimum stay, for pro-rated pay.
  let frac = 1;
  if (early && busy.kind === 'job' && now() < busy.endsAt) {
    frac = (now() - busy.startedAt) / (busy.endsAt - busy.startedAt);
    if (frac < WORK.minStayFrac) throw new GameError(['Kaa angalau nusu ya shifti ndipo ulipwe.', 'Stay at least half the shift to get paid.'], 400, 'too_early');
  } else if (now() < busy.endsAt - 1500) throw new GameError(['Bado haijaisha, subiri kidogo.', 'Not finished yet, wait a bit.'], 400, 'too_early');
  const place = placeById[busy.placeId];
  const result = { kind: busy.kind, lines: [] };
  const fields = { busy: null };

  if (busy.kind === 'home') {
    const def = furnitureById[busy.item];
    // A bigger, nicer home makes resting there count for more.
    const comfort = 1 + (HOME_LEVELS[homeOf(userId).level || 0]?.comfort || 0);
    const eff = Object.fromEntries(Object.entries(def?.use?.effects || {}).map(([k, v]) => [k, v > 0 ? Math.round(v * comfort) : v]));
    fields.needs = applyNeeds(user.needs, eff);
    if (def?.use?.fame) {
      fields.fame = user.fame + def.use.fame;
      result.lines.push([`⭐ Umaarufu +${def.use.fame}`, `⭐ Fame +${def.use.fame}`]);
    }
    if (def?.use?.health) {
      fields.health = Math.min(100, (user.health ?? 100) + def.use.health);
      result.lines.push([`❤️ Afya +${fields.health - (user.health ?? 100)}`, `❤️ Health +${fields.health - (user.health ?? 100)}`]);
    }
    for (const n of NEEDS) {
      const d = Math.round(fields.needs[n.id] - user.needs[n.id]);
      if (d) result.lines.push([`${n.icon} ${n.name} ${d > 0 ? '+' : ''}${d}`, `${n.icon} ${n.nameEn} ${d > 0 ? '+' : ''}${d}`]);
    }
    result.title = [`${def?.use?.emoji} ${def?.use?.name}`, `${def?.use?.emoji} ${def?.use?.nameEn}`];
  } else if (busy.kind === 'activity') {
    const act = findActivity(busy.placeId, busy.id);
    const mult = eventMult(place, 'activity');
    fields.needs = applyNeeds(user.needs, act.effects, mult);
    for (const n of NEEDS) {
      const d = Math.round(fields.needs[n.id] - user.needs[n.id]);
      if (d) result.lines.push([`${n.icon} ${n.name} ${d > 0 ? '+' : ''}${d}`, `${n.icon} ${n.nameEn} ${d > 0 ? '+' : ''}${d}`]);
    }
    if (mult > 1) result.lines.push(['🎉 Bonasi ya tukio la wiki!', '🎉 Weekly event bonus!']);
    if (act.fame) {
      fields.fame = user.fame + act.fame * (user.trait === 'msanii' && place.type === 'studio' ? 2 : 1);
      result.lines.push([`⭐ Umaarufu +${fields.fame - user.fame}`, `⭐ Fame +${fields.fame - user.fame}`]);
    }
    if (act.special?.health) {
      fields.health = Math.min(100, (user.health ?? 100) + act.special.health);
      if (act.special.heal || fields.health >= HEALTH.injuredBelow) fields.injuredAt = null;
      result.lines.push([`❤️ Afya sasa ${fields.health}%`, `❤️ Health now ${fields.health}%`]);
    }
    if (act.special?.elimu) {
      fields.elimu = user.elimu + act.special.elimu;
      result.lines.push([`🎓 Elimu sasa ni level ${fields.elimu}`, `🎓 Education is now level ${fields.elimu}`]);
    }
    if (act.special?.teleport) {
      const [x, z] = act.special.teleport;
      fields.x = x;
      fields.z = z;
      const p = online.get(userId);
      if (p) Object.assign(p, { x, z });
      result.teleport = [x, z];
    }
    result.title = [`${act.emoji} ${act.name}`, `${act.emoji} ${act.nameEn}`];
  } else if (busy.kind === 'company') {
    const r = hiring.payShift(userId, busy);
    fields.needs = applyNeeds(user.needs, { energy: -HIRING.shiftEnergy, hunger: -6, hygiene: -5, social: 5 });
    result.kind = 'job';
    result.title = ['💼 Shifti imeisha!', '💼 Shift complete!'];
    result.lines.push(...r.lines);
    result.pay = r.pay;
    if (r.company && r.pay) emitTo(r.company.owner_id, 'toast', { text: [`💼 @${user.username} amemaliza shifti — ${r.company.name}`, `💼 @${user.username} finished a shift at ${r.company.name}`] });
  } else if (busy.kind === 'concert') {
    // The show: the better your ticket, the bigger the night (VVIP meets the artist backstage).
    const tier = CONCERT.tiers.find((t) => t.id === busy.id) || CONCERT.tiers[0];
    const c = concertAt(busy.slot);
    fields.needs = applyNeeds(user.needs, { fun: tier.fun, social: tier.social, energy: -15 });
    if (tier.fame) fields.fame = user.fame + tier.fame;
    concertsMod.markAttended(userId, busy.slot);
    result.title = [`${c.artist.emoji} ${c.artist.name} — tamasha la kibabe!`, `${c.artist.emoji} ${c.artist.name} — what a show!`];
    result.lines.push([`🎉 Furaha +${tier.fun} · Marafiki +${tier.social}`, `🎉 Fun +${tier.fun} · Social +${tier.social}`]);
    if (tier.fame) result.lines.push([`⭐ Umaarufu +${tier.fame} — watu wamekuona ${tier.name[0]}!`, `⭐ Fame +${tier.fame} — people saw you in ${tier.name[1]}!`]);
    if (tier.backstage) result.lines.push([`📸 Selfie backstage na ${c.artist.name}!`, `📸 A backstage selfie with ${c.artist.name}!`]);
  } else if (busy.kind === 'trip') {
    // Arrive in the other city — and, if you skipped insurance, maybe some wahala on the way.
    const m = TRIP_MODES[busy.id];
    const dest = placeById[busy.placeId];
    const [x, z] = doorOf(dest);
    fields.x = x;
    fields.z = z;
    const p = online.get(userId);
    if (p) Object.assign(p, { x, z, inside: null, host: null });
    result.teleport = [x, z];
    if (busy.vehicleId) fields.activeVehicle = busy.vehicleId; // the car you drove is the one you have there
    if (busy.family) {
      try { familyMod.setOuting(userId, FAMILY.outingHours, { free: true }); } catch { /* family changed on the way */ }
      result.lines.push(['👨‍👩‍👧 Familia iko nawe — tembeeni mji!', '👨‍👩‍👧 The family is with you — go explore!']);
    }
    // Check-in: a postcard on Bongo Gist for friends to see where you landed.
    if (busy.checkin) {
      try {
        db.prepare('INSERT INTO gist_posts (user_id, image, caption, place, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(userId, `checkin:${busy.to}:${busy.id}${busy.family ? ':fam' : ''}`, null, dest.name, now());
      } catch { /* feed not ready */ }
    }
    const city = cityById[busy.to];
    result.title = [`${m.emoji} Karibu ${city.name}!`, `${m.emoji} Welcome to ${city.name}!`];
    fields.needs = applyNeeds(user.needs, { ...(m.own ? { energy: -25, fun: 5 } : { energy: -8, fun: 10 }), ...(busy.family ? { fun: 25, social: 15 } : {}) });
    if (Math.random() < m.risk) {
      const W = WAHALA[busy.id];
      const w = W[Math.floor(Math.random() * W.length)];
      if (busy.insured) result.lines.push([`🛡️ ${w[0]} — bima imelipia kila kitu.`, `🛡️ ${w[1]} — your insurance covered it.`]);
      else {
        const cost = Math.min(w[2], Math.max(0, user.money));
        if (cost) addMoney(userId, -cost, 'spend', `Safari: ${w[0]}`);
        if (w[3]) fields.needs = applyNeeds(fields.needs, w[3]);
        result.lines.push([`⚠️ ${w[0]}${cost ? ` (−TSh ${cost.toLocaleString()})` : ''}. Hukuwa na bima!`, `⚠️ ${w[1]}${cost ? ` (−TSh ${cost.toLocaleString()})` : ''}. No insurance!`]);
      }
    } else result.lines.push(['✅ Safari salama.', '✅ Smooth trip.']);
  } else {
    const { job } = findJob(busy.id);
    const shifts = user.jobXp[busy.id] || 0;
    const before = jobLevel(shifts);
    let pay = shiftPay(job, { shifts, mood: moodOf(user.needs), trait: user.trait, fame: user.fame });
    pay = Math.round((pay * eventMult(place, 'job') * perfMult(busy.perf, busy.done) * frac * (premium.hasPerk(userId, 'doublepay') ? 2 : 1) * (harambeeBoost(cityAt(...place.pos)?.id) ? 1 + HARAMBEE.boostPay : 1)) / 100) * 100;
    addMoney(userId, pay, 'salary', `${jobTitle(job, shifts)} — ${place.name}`);
    fields.jobXp = { ...user.jobXp, [busy.id]: shifts + (frac >= 1 ? (premium.hasPerk(userId, 'xp2') ? 2 : 1) : 0) };
    // Invite reward: the friend who brought you in gets paid on your first full shift.
    const ref = frac >= 1 && db.prepare('SELECT referred_by, referral_paid FROM users WHERE id = ?').get(userId);
    if (ref?.referred_by && !ref.referral_paid) {
      // An invite from the inviter's own network is an alt account: no bonus.
      const ips = db.prepare('SELECT a.signup_ip s, b.signup_ip rs, b.last_ip rl FROM users a, users b WHERE a.id = ? AND b.id = ?').get(userId, ref.referred_by);
      const alt = ips?.s && (ips.s === ips.rs || ips.s === ips.rl);
      const paid = db.prepare('SELECT COUNT(*) n FROM users WHERE referred_by = ? AND referral_paid = 1').get(ref.referred_by).n;
      db.prepare('UPDATE users SET referral_paid = 1 WHERE id = ?').run(userId);
      if (paid < REFERRAL.maxPaid && !alt) {
        addMoney(ref.referred_by, REFERRAL.referrer, 'bonus', `Zawadi ya kualika @${user.username}`);
        result.referrer = ref.referred_by;
      }
    }
    fields.needs = applyNeeds(user.needs, { energy: -job.energy, hunger: -6, hygiene: -6, social: 4 });
    if (job.fameBonus) fields.fame = user.fame + 1;
    result.title = frac < 1 ? ['💼 Umetoka mapema', '💼 Clocked out early'] : ['💼 Shifti imeisha!', '💼 Shift complete!'];
    result.lines.push([`📈 Utendaji ${busy.perf ?? 50}% · ⭐ ${busy.done || 0}/${WORK.starsAt}`, `📈 Performance ${busy.perf ?? 50}% · ⭐ ${busy.done || 0}/${WORK.starsAt}`]);
    if ((busy.done || 0) >= WORK.starsAt) result.lines.push([`🌟 Bonasi ya bidii +${WORK.starBonus * 100}%`, `🌟 Hard-work bonus +${WORK.starBonus * 100}%`]);
    result.pay = pay;
    if (frac >= 1 && jobLevel(shifts + 1) > before) result.lines.push([`🎉 Umepandishwa cheo: ${jobTitle(job, shifts + 1)}!`, `🎉 Promoted: ${jobTitleEn(job, shifts + 1)}!`]);
  }
  saveFields(userId, fields);
  setBusy(userId, null);
  // League points for finished shifts, outings and shows.
  const earns = { job: 'shift', company: 'shift', activity: 'act', concert: 'concert' }[busy.kind];
  if (earns && now() >= busy.endsAt - 1000) league.award(userId, earns);
  // Count it towards ambitions.
  const pl = placeById[busy.placeId];
  if (busy.kind === 'activity') bumpStats(userId, ['acts', `place:${busy.placeId}`, `act:${busy.id}`, pl && `type:${pl.type === 'lounge' ? 'club' : pl.type}`]);
  else if (busy.kind === 'job' && frac >= 1) bumpStats(userId, ['shifts', `job:${busy.id}`]);
  else if (busy.kind === 'trip') bumpStats(userId, ['trips', `city:${busy.to}`, `trip:${busy.id}`]);
  else if (busy.kind === 'concert') bumpStats(userId, ['concerts']);
  else if (busy.kind === 'company') bumpStats(userId, ['shifts', 'company_shifts']);
  return result;
});

export function cancelAction(userId) {
  setBusy(userId, null);
}

// ------------------------------------------------------------- shops
export const buyVehicle = db.transaction((userId, model, color) => {
  const user = getUser(userId);
  const v = vehicleById[model];
  if (!v) throw new GameError(['Gari halipo', 'Vehicle not found'], 404);
  requireNear(user, placeById.yadi);
  if (!VEHICLE_COLORS.includes(color)) color = v.color;
  addMoney(userId, -discount(user, v.price), 'purchase', `Umenunua ${v.name}`);
  const info = q.insertVehicle.run(userId, model, color, plate(), now());
  saveFields(userId, { activeVehicle: info.lastInsertRowid });
  return info.lastInsertRowid;
});

/** Hand every player a used starter car once (new and existing accounts). */
export const ensureStarterCar = db.transaction((userId) => {
  const u = getUser(userId);
  // v2: everyone without an actual car gets one (v1 skipped people who only had a bike/boda).
  if (!u || u.carSeeded >= 2) return false;
  saveFields(userId, { carSeeded: 2 });
  if (q.vehicles.all(userId).some((v) => ['car', 'van', 'suv'].includes(vehicleById[v.model]?.kind))) return false;
  const v = vehicleById[STARTER_CAR];
  const color = VEHICLE_COLORS[Math.floor(Math.random() * VEHICLE_COLORS.length)] || v.color;
  q.insertVehicle.run(userId, v.id, color, plate(), now());
  return true;
});

export function useVehicle(userId, vehicleId) {
  if (vehicleId != null && !q.vehicle.get(vehicleId, userId)) throw new GameError(['Hilo si gari lako', 'That\'s not your vehicle']);
  saveFields(userId, { activeVehicle: vehicleId ?? null });
  const p = online.get(userId);
  if (p) {
    p.vehicle = vehicleId ? vehicleSummary(vehicleId) : null;
    broadcast('player:vehicle', { id: userId, v: p.vehicle });
  }
}

export function vehicleSummary(vehicleId) {
  const v = vehicleId && db.prepare('SELECT model, color, plate FROM vehicles WHERE id = ?').get(vehicleId);
  return v || null;
}

export const buyOutfit = db.transaction((userId, outfitId) => {
  const user = getUser(userId);
  const o = outfitById[outfitId];
  if (!o) throw new GameError(['Nguo haipo', 'Outfit not found'], 404);
  if (o.price === 0 || user.outfits.includes(outfitId)) throw new GameError(['Tayari unayo nguo hii.', 'You already own this outfit.']);
  const shops = PLACES.filter((p) => p.shop === 'outfits');
  const [x, z] = positionOf(user);
  // In the shop: shelf price. Anywhere else: order online from the Boutique app (+10% delivery).
  const inShop = shops.some((s) => distToPlace(s, [x, z]) <= 14);
  const price = Math.round((discount(user, o.price) * (inShop ? 1 : 1.1)) / 100) * 100;
  addMoney(userId, -price, 'purchase', `Umenunua ${o.name}${inShop ? '' : ' (online)'}`);
  saveFields(userId, { outfits: [...user.outfits, outfitId] });
});

// ---------------------------------------------------------- property
export const buyPlot = db.transaction((userId, plotId) => {
  const user = getUser(userId);
  const plot = plotById[plotId];
  if (!plot) throw new GameError(['Kiwanja hakipo', 'Plot not found'], 404);
  if (q.plot.get(plotId)) throw new GameError(['Kiwanja hiki kishanunuliwa.', 'This plot has already been sold.'], 409);
  requireNearPos(user, plot.pos, plot.size);
  addMoney(userId, -discount(user, plot.price), 'purchase', `Umenunua ${plot.name}`);
  q.insertPlot.run(plotId, userId, now(), now());
});

export const parseUp = (s) => { try { return s ? JSON.parse(s) : {}; } catch { return {}; } };
export const buildOnPlot = db.transaction((userId, plotId, buildingId) => {
  const user = getUser(userId);
  const row = q.plot.get(plotId);
  const plot = plotById[plotId];
  const b = buildingById[buildingId];
  if (!row || row.owner_id !== userId) throw new GameError(['Hiki si kiwanja chako.', 'This isn\'t your plot.'], 403);
  if (!b) throw new GameError(['Jengo halipo', 'Building not found'], 404);
  if (!ALLOWED_BUILDINGS[plot.area]?.includes(buildingId)) throw new GameError([`${b.name} hairuhusiwi ${plot.area}.`, `${b.nameEn} isn't allowed in ${plot.area}.`]);
  const old = row.building ? buildingById[row.building] : null;
  if (old && old.price >= b.price) throw new GameError(['Unaweza kupandisha hadhi tu (upgrade).', 'You can only upgrade.']);
  const cost = discount(user, b.price - (old ? Math.round(old.price * 0.5) : 0));
  addMoney(userId, -cost, 'purchase', `Ujenzi: ${b.name} — ${plot.name}`);
  q.buildPlot.run(buildingId, now(), plotId);
});

/** Add a storey, buy a feature, or repaint the house on your plot. */
export const upgradeHouse = db.transaction((userId, plotId, { kind, id, color }) => {
  const row = q.plot.get(plotId);
  if (!row || row.owner_id !== userId) throw new GameError(['Hiki si kiwanja chako.', "This isn't your plot."], 403);
  const b = row.building && buildingById[row.building];
  if (!b) throw new GameError(['Jenga nyumba kwanza.', 'Build a house first.']);
  const up = parseUp(row.upgrades);
  const user = getUser(userId);
  if (kind === 'floor') {
    const max = HOUSE_UPGRADES.maxFloors[b.id] ?? b.floors;
    if (b.floors + (up.floors || 0) >= max) throw new GameError([`Ghorofa za juu kabisa kwa ${b.name} ni ${max}.`, `${b.nameEn || b.name} can have at most ${max} storeys.`]);
    const cost = discount(user, Math.round((b.price * HOUSE_UPGRADES.floorCostPct) / 1000) * 1000);
    addMoney(userId, -cost, 'purchase', `🏗️ Ghorofa mpya — ${plotById[plotId].name}`);
    up.floors = (up.floors || 0) + 1;
    up.spent = (up.spent || 0) + cost;
  } else if (kind === 'feature') {
    const f = houseFeatureById[id];
    if (!f) throw new GameError(['Haipo.', 'Unknown upgrade.'], 404);
    up.features ||= [];
    if (up.features.includes(f.id) || (f.id === 'pool' && b.pool)) throw new GameError(['Tayari unayo.', 'You already have this.']);
    const cost = discount(user, f.price);
    addMoney(userId, -cost, 'purchase', `${f.emoji} ${f.name[0]} — ${plotById[plotId].name}`);
    up.features.push(f.id);
    up.spent = (up.spent || 0) + Math.round(cost * f.value);
  } else if (kind === 'paint') {
    if (!HOUSE_UPGRADES.paints.includes(color)) throw new GameError(['Rangi si sahihi.', 'Invalid colour.']);
    addMoney(userId, -HOUSE_UPGRADES.paintPrice, 'purchase', `🎨 Rangi mpya — ${plotById[plotId].name}`);
    up.color = color;
  } else throw new GameError(['Haijulikani', 'Unknown action']);
  db.prepare('UPDATE plots SET upgrades = ? WHERE id = ?').run(JSON.stringify(up), plotId);
  bumpStats(userId, ['house_upgrades']);
  return up;
});

export const buyBusiness = db.transaction((userId, placeId) => {
  const user = getUser(userId);
  const place = placeById[placeId];
  if (!place?.business) throw new GameError(['Biashara hii haiuzwi', 'This business is not for sale'], 404);
  if (q.biz.get(placeId)) throw new GameError(['Biashara hii ina mmiliki tayari.', 'This business already has an owner.'], 409);
  requireNear(user, place);
  addMoney(userId, -discount(user, place.business.price), 'purchase', `Umenunua ${place.business.label || place.name}`);
  q.insertBiz.run(placeId, userId, now(), now());
});

/** Rest at your own house: better than the rented room. */
export function homeActivity(userId, plotId, act) {
  const user = getUser(userId);
  const row = q.plot.get(plotId);
  if (!row || row.owner_id !== userId || !row.building) throw new GameError(['Hii si nyumba yako.', 'This isn\'t your house.'], 403);
  requireNearPos(user, plotById[plotId].pos, 14);
  const b = buildingById[row.building];
  const up = parseUp(row.upgrades);
  const stats = houseStats(b, up);
  const pool = b.pool || (up.features || []).includes('pool');
  const effects = act === 'lala' ? { energy: 70 + stats.energyBonus, fun: pool ? 15 : 0 } : act === 'oga' ? { hygiene: 100 } : null;
  if (!effects) throw new GameError(['Shughuli haipo', 'Activity not found']);
  saveFields(userId, { needs: applyNeeds(user.needs, effects) });
}

// ------------------------------------------------------------ trips
const doorOf = (place) => {
  const [px, pz] = place.pos;
  const cands = [[px, pz + place.size[1] / 2 + 3], [px, pz - place.size[1] / 2 - 3], [px - place.size[0] / 2 - 3, pz], [px + place.size[0] / 2 + 3, pz]];
  return cands.find(([x, z]) => !isWater(x, z)) || cands[0];
};
// Things that go wrong on the road / at sea / in the air when you're not insured: [sw, en, cost, needs]
const WAHALA = {
  car: [['Gari limeharibika njiani, fundi amekutoza', 'Your car broke down — the mechanic charged you', 80_000], ['Tairi limepasuka', 'A flat tyre', 25_000], ['Faini ya polisi barabarani', 'A police checkpoint fine', 30_000]],
  bus: [['Basi limeharibika, umechelewa sana', 'The coach broke down — hours late', 0, { energy: -20, fun: -10 }], ['Mzigo wako umepotea', 'Your luggage went missing', 30_000]],
  ferry: [['Bahari imechafuka — umetapika', 'Rough seas — you got seasick', 0, { hygiene: -30, fun: -20 }], ['Umepoteza simu baharini', 'You dropped your phone overboard', 50_000]],
  flight: [['Ndege imechelewa saa nne', 'The flight was delayed four hours', 0, { energy: -20, fun: -15 }], ['Mzigo umepotea uwanjani', 'Lost luggage at the airport', 40_000]],
  heli: [['Hali ya hewa mbaya — mmetua mahali pengine', 'Bad weather — you landed somewhere else and paid a cab', 60_000]],
};

/** Book a trip to a place in another city (flight, helicopter, ferry, coach or your own car). */
/** Go into a concert you have a ticket for — at the venue, while it's live. */
export const attendConcert = db.transaction((userId, slot) => {
  const user = getUser(userId);
  assertNotJailed(user);
  if (user.busy && user.busy.endsAt > now()) throw new GameError(['Bado uko bize na kitu kingine.', "You're still busy with something else."]);
  const c = concertAt(slot);
  const t = now();
  if (t < c.startsAt) throw new GameError([`Milango inafunguliwa baada ya dakika ${Math.ceil((c.startsAt - t) / 60_000)}.`, `Doors open in ${Math.ceil((c.startsAt - t) / 60_000)} min.`]);
  if (t >= c.endsAt) throw new GameError(['Tamasha limeisha.', 'The show is over.']);
  const ticket = concertsMod.ticketOf(userId, slot);
  if (!ticket) throw new GameError(['Nunua tiketi kwanza 🎟️', 'Buy a ticket first 🎟️'], 403);
  if (ticket.attended) throw new GameError(['Umeshahudhuria tamasha hili.', "You've already been to this show."]);
  requireNear(user, placeById[c.placeId]);
  const tier = CONCERT.tiers.find((x) => x.id === ticket.tier);
  const busy = { kind: 'concert', id: ticket.tier, slot, placeId: c.placeId, emoji: c.artist.emoji, artist: c.artist.name,
    label: `${c.artist.name} · ${tier.name[0]}`, labelEn: `${c.artist.name} · ${tier.name[1]}`, startedAt: t, endsAt: t + CONCERT.attendMs };
  setBusy(userId, busy);
  return { busy };
});

export const startTrip = db.transaction((userId, placeId, mode, insured, vehicleId, family, checkin = true) => {
  const user = getUser(userId);
  assertNotJailed(user);
  if (user.busy && user.busy.endsAt > now()) throw new GameError(['Bado uko bize na kitu kingine.', "You're still busy with something else."]);
  const place = placeById[placeId];
  const m = TRIP_MODES[mode];
  if (!place || !m) throw new GameError(['Safari si sahihi', 'Invalid trip']);
  const [ux, uz] = positionOf(user);
  const from = cityAt(ux, uz)?.id || 'dar';
  const to = cityAt(...place.pos)?.id;
  if (!to || to === from) throw new GameError(['Uko kwenye mji huo tayari.', "You're already in that city."]);
  // Drive the car you picked (a car, van or SUV you own); otherwise your best one.
  const mine = q.vehicles.all(userId);
  const picked = vehicleId && mine.find((v) => v.id === vehicleId && CAR_KINDS.includes(vehicleById[v.model]?.kind));
  const car = m.own ? picked || bestCar(mine) : null;
  const base = m.price[tripKey(from, to)];
  const fare = car ? tripFuel(base, car.model) : base;
  if (!fare) throw new GameError(['Hakuna usafiri huo kati ya miji hii.', "That way of travelling doesn't connect these cities."]);
  if (m.own && !car)
    throw new GameError(['Unahitaji gari kuendesha safari hii.', 'You need a car to drive there.']);
  // Bring the family: they ride free in your car; tickets cost extra for everyone else.
  const party = family ? familyMod.familyParty(userId) : [];
  if (family && !party.length) throw new GameError(['Huna familia ya kusafiri nayo bado.', "You don't have a family to travel with yet."]);
  const famFare = m.own ? 0 : Math.round(base * FAMILY.tripFarePerMember * party.length / 1000) * 1000;
  const cost = fare + famFare + (insured ? m.ins : 0);
  addMoney(userId, -cost, 'travel', `${m.name} kwenda ${cityById[to].name}${party.length ? ' (na familia)' : ''}${insured ? ' (+bima)' : ''}`);
  const busy = { kind: 'trip', id: mode, placeId, from, to, insured: !!insured, vehicleId: car?.id || null, family: party.length > 0, checkin: !!checkin, emoji: m.emoji, label: `${m.name} → ${cityById[to].name}`, labelEn: `${m.nameEn} → ${cityById[to].name}`, startedAt: now(), endsAt: now() + m.secs * 1000 };
  setBusy(userId, busy);
  return { busy, cost };
});

// ------------------------------------------------------------ travel
export const travel = db.transaction((userId, placeId, mode) => {
  assertNotJailed(getUser(userId));
  const user = getUser(userId);
  const place = placeById[placeId];
  if (!place || !TRAVEL[mode]) throw new GameError(['Safari si sahihi', 'Invalid trip']);
  {
    const [ux, uz] = positionOf(user);
    if (cityAt(ux, uz)?.id !== cityAt(...place.pos)?.id) throw new GameError(['Mji mwingine — panda ndege, boti au basi.', "That's another city — take a flight, ferry or coach."], 400, 'other_city');
  }
  let car = null;
  if (TRAVEL[mode].own) {
    car = q.vehicles.all(userId).find((v) => v.id === user.activeVehicle) || q.vehicles.all(userId).find((v) => ['car', 'van', 'suv', 'moto', 'bajaji'].includes(vehicleById[v.model]?.kind));
    if (!car) throw new GameError(['Huna gari bado.', "You don't have a car yet."]);
  }
  const from = positionOf(user);
  // drop the passenger on the nearest dry spot just outside the building
  const [px, pz] = place.pos;
  let dest = [px, pz + place.size[1] / 2 + 3];
  for (const cand of [dest, [px, pz - place.size[1] / 2 - 3], [px - place.size[0] / 2 - 3, pz], [px + place.size[0] / 2 + 3, pz]])
    if (!isWater(cand[0], cand[1])) { dest = cand; break; }
  const cost = car ? fuelCost(car.model, from, dest) : travelCost(mode, from, dest);
  if (cost) addMoney(userId, -cost, 'travel', car ? `⛽ Mafuta kwenda ${place.name}` : `${TRAVEL[mode].name} kwenda ${place.name}`);
  bumpStats(userId, ['rides', `ride:${mode}`]);
  saveFields(userId, { x: dest[0], z: dest[1] });
  const p = online.get(userId);
  if (p) {
    Object.assign(p, { x: dest[0], z: dest[1] });
    if (p.inside) {
      p.inside = null; p.host = null;
      broadcast('player:inside', { id: userId, inside: null });
    }
  }
  if (car && user.activeVehicle !== car.id) useVehicle(userId, car.id);
  return { pos: dest, cost, car: car ? { model: car.model, color: car.color } : null };
});

export const sendMoney = db.transaction((fromId, toUsername, amount, note) => {
  const to = db.prepare('SELECT id, username FROM users WHERE username = ?').get(toUsername);
  if (!to) throw new GameError(['Hakuna mtu mwenye username hiyo.', 'No one has that username.'], 404);
  if (to.id === fromId) throw new GameError(['Huwezi kujitumia mwenyewe 😅', 'You can\'t send money to yourself 😅']);
  amount = Math.floor(Number(amount));
  if (!(amount >= 100) || amount > 1e12) throw new GameError(['Kiasi si sahihi (angalau TSh 100).', 'Invalid amount (at least TSh 100).']);
  const from = getUser(fromId);
  addMoney(fromId, -amount, 'transfer_out', `Kwa @${to.username}${note ? ' — ' + note : ''}`);
  addMoney(to.id, amount, 'transfer_in', `Kutoka @${from.username}${note ? ' — ' + note : ''}`);
  emitTo(to.id, 'toast', { text: [`💸 @${from.username} amekutumia TSh ${amount.toLocaleString()}`, `💸 @${from.username} sent you TSh ${amount.toLocaleString()}`], refresh: true, push: true, pushTag: 'money' });
  return to;
});

// ------------------------------------------------------- leaderboard
let lbCache = { at: 0, data: null };
export function clearLeaderboardCache() {
  lbCache = { at: 0, data: null };
}
export function leaderboard() {
  if (now() - lbCache.at < 10_000 && lbCache.data) return lbCache.data;
  const rows = db.prepare('SELECT id, username, name, fame, money, appearance FROM users WHERE onboarded = 1 AND banned_at IS NULL').all();
  const scored = rows.map((r) => ({ ...r, appearance: JSON.parse(r.appearance || 'null'), worth: netWorth(r.id) }));
  // Wealth = cash on hand right now (net worth incl. cars/land/businesses is shown alongside).
  const rich = [...scored].sort((a, b) => b.money - a.money).slice(0, 20);
  const famous = [...scored].sort((a, b) => b.fame - a.fame).slice(0, 20);
  lbCache = { at: now(), data: { rich, famous } };
  return lbCache.data;
}

// ---------------------------------------------------------------- health
/** Knocked down by traffic (reported by the victim's client). Cooldown stops repeats. */
export const accident = db.transaction((userId, { byUsername } = {}) => {
  const u = getUser(userId);
  if (u.injuredAt && now() - u.injuredAt < HEALTH.accidentCooldownMs) return null;
  const health = Math.max(5, (u.health ?? 100) - HEALTH.accidentDamage);
  const needs = applyNeeds(u.needs, { energy: -20, fun: -15 });
  saveFields(userId, { health, injuredAt: now(), needs, busy: null });
  setBusy(userId, null);
  return { health, by: byUsername || null };
});

/** Ambulance ride straight to the hospital entrance. */
export const ambulance = db.transaction((userId) => {
  const u = getUser(userId);
  const [ux, uz] = positionOf(u);
  const h = nearestHospital(ux, uz);
  const pos = [h.pos[0], h.pos[1] + h.size[1] / 2 + 3];
  const cost = health.planOf(userId)?.ambulance ? 0 : (u.health ?? 100) < HEALTH.injuredBelow ? HEALTH.ambulanceCost : HEALTH.ambulanceCost * 2;
  addMoney(userId, -Math.min(cost, u.money), 'travel', 'Gari la wagonjwa 🚑');
  saveFields(userId, { x: pos[0], z: pos[1] });
  const p = online.get(userId);
  if (p) Object.assign(p, { x: pos[0], z: pos[1], inside: null, host: null });
  return { pos, placeId: h.id };
});

/** Neglect hurts: starving or exhausted players slowly lose health (called from the needs tick). */
export function neglectHealth(user, needs) {
  if ((needs.hunger ?? 50) > 5 && (needs.energy ?? 50) > 5) return null;
  return Math.max(1, (user.health ?? 100) - 1);
}
