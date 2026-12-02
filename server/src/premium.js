// Paid extras. Bongo Life is free to play; real money (mobile money or card) buys perks, bundles
// and pets, for yourself or as a gift to a friend. The `topups` row carries purpose 'perk'
// (ref_id = index in PERKS) or 'pet' (ref_id = index in PETS), plus gift_to for gifts; api.js's
// applyTopupStatus calls applyPurchase exactly once when it is paid.
// (The monthly subscription was retired in Dec 2026: 'sub' rows still settle, as VIP days.)
import { db, getUser, saveFields, addMoney, GameError, now } from './db.js';
import { PERKS, perkById, PETS, petById, NEEDS } from '../../shared/world.js';
import { grantGuards, guardOf } from './guards.js';
import { emitTo, online, broadcast } from './presence.js';
import { provider, cardProvider } from './payments/index.js';

const DAY = 86_400_000;
const addCol = (table, col, def) => {
  if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
};
addCol('users', 'paid_until', 'INTEGER');
addCol('users', 'pet', 'TEXT');
addCol('topups', 'gift_to', 'INTEGER');
addCol('topups', 'pay_url', 'TEXT');
db.exec(`CREATE TABLE IF NOT EXISTS perks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, perk TEXT NOT NULL, until INTEGER NOT NULL,
  PRIMARY KEY (user_id, perk)
);
CREATE TABLE IF NOT EXISTS pets (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, pet TEXT NOT NULL, name TEXT, got_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, pet)
);
CREATE TABLE IF NOT EXISTS perk_once (user_id INTEGER NOT NULL, perk TEXT NOT NULL, PRIMARY KEY (user_id, perk));`);

const q = {
  perk: db.prepare('SELECT until FROM perks WHERE user_id = ? AND perk = ?'),
  perks: db.prepare('SELECT perk, until FROM perks WHERE user_id = ? AND until > ?'),
  setPerk: db.prepare('INSERT INTO perks (user_id, perk, until) VALUES (?, ?, ?) ON CONFLICT(user_id, perk) DO UPDATE SET until = excluded.until'),
  pets: db.prepare('SELECT pet, name, got_at FROM pets WHERE user_id = ? ORDER BY got_at'),
  hasPet: db.prepare('SELECT 1 FROM pets WHERE user_id = ? AND pet = ?'),
  addPet: db.prepare('INSERT OR IGNORE INTO pets (user_id, pet, name, got_at) VALUES (?, ?, ?, ?)'),
  namePet: db.prepare('UPDATE pets SET name = ? WHERE user_id = ? AND pet = ?'),
  activePet: db.prepare('SELECT pet FROM users WHERE id = ?'),
  setActive: db.prepare('UPDATE users SET pet = ? WHERE id = ?'),
  once: db.prepare('SELECT 1 FROM perk_once WHERE user_id = ? AND perk = ?'),
  setOnce: db.prepare('INSERT OR IGNORE INTO perk_once (user_id, perk) VALUES (?, ?)'),
  pending: db.prepare("SELECT id, purpose, ref_id, amount_tzs, created_at, method, pay_url FROM topups WHERE user_id = ? AND purpose IN ('perk', 'pet') AND status = 'pending' AND created_at > ? ORDER BY id DESC"),
};

// One-time (Dec 2026): the subscription is gone. Anyone who had paid time left gets it back as VIP.
if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migr_sub_to_vip'").get()) {
  db.transaction(() => {
    const t = now();
    const rows = db.prepare("SELECT u.id, u.paid_until FROM users u WHERE u.paid_until > ? AND EXISTS (SELECT 1 FROM topups x WHERE x.user_id = u.id AND x.purpose = 'sub' AND x.status = 'paid')").all(t);
    for (const r of rows) q.setPerk.run(r.id, 'vip', Math.max(q.perk.get(r.id, 'vip')?.until || 0, r.paid_until));
    db.prepare("INSERT INTO settings (key, value) VALUES ('migr_sub_to_vip', ?)").run(JSON.stringify(rows.length));
    if (rows.length) console.log(`[premium] subscription retired: ${rows.length} paying players moved to VIP`);
  })();
}

export function perksOf(uid) {
  return Object.fromEntries(q.perks.all(uid, now()).map((r) => [r.perk, r.until]));
}
export const hasPerk = (uid, id) => (q.perk.get(uid, id)?.until || 0) > now();
export const petsOf = (uid) => q.pets.all(uid);
export const activePet = (uid) => q.activePet.get(uid)?.pet || null;

export function view(uid) {
  return {
    perks: PERKS, pets: PETS, mine: perksOf(uid), myPets: petsOf(uid), activePet: activePet(uid),
    used: PERKS.filter((p) => p.once && q.once.get(uid, p.id)).map((p) => p.id),
    pending: q.pending.all(uid, now() - 15 * 60_000),
    payments: provider || cardProvider ? { mobile: !!provider, card: !!cardProvider, livemode: (provider || cardProvider).livemode } : null,
  };
}

// ------------------------------------------------------------ paying
/** Normalises the card holder form. Every field is required by the card processor. */
export function cardDetails(raw = {}, user) {
  const s = (v, n = 100) => String(v ?? '').trim().slice(0, n);
  const c = {
    firstName: s(raw.firstName), lastName: s(raw.lastName), email: s(raw.email || user?.email, 120).toLowerCase(),
    phone: String(raw.phone || '').replace(/\D/g, ''), address: s(raw.address, 120), city: s(raw.city, 60) || 'Dar es Salaam',
    state: s(raw.state, 60), postcode: s(raw.postcode, 12), country: s(raw.country, 2).toUpperCase() || 'TZ',
  };
  if (c.phone.startsWith('0')) c.phone = '255' + c.phone.slice(1);
  if (!c.firstName || !c.lastName) throw new GameError(['Andika jina la kwanza na la mwisho kama lilivyo kwenye kadi.', 'Enter the first and last name as on the card.']);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email)) throw new GameError(['Barua pepe si sahihi.', 'Invalid email address.']);
  if (!/^\d{9,15}$/.test(c.phone)) throw new GameError(['Namba ya simu si sahihi.', 'Invalid phone number.']);
  if (!c.address) throw new GameError(['Andika anwani yako.', 'Enter your billing address.']);
  if (!/^[A-Z]{2}$/.test(c.country)) throw new GameError(['Nchi si sahihi.', 'Invalid country.']);
  return c;
}

/**
 * Starts a payment with mobile money (USSD push to `phone`) or card (returns a page to send the
 * browser to). Shared by the shop and wallet top-ups. Returns { prov, created }.
 */
export async function createPayment({ user, amountTzs, method, phone, card, returnTo }) {
  const prov = method === 'card' ? cardProvider : provider;
  if (!prov) throw new GameError(method === 'card' ? ['Malipo kwa kadi hayajawashwa bado.', 'Card payments are not enabled yet.'] : ['Malipo hayajawashwa bado.', 'Payments are not enabled yet.'], 503);
  // Abandoned card pages stay pending a while, so cards get a little more room.
  const busy = db.prepare("SELECT COUNT(*) n FROM topups WHERE user_id = ? AND status = 'pending' AND created_at > ? AND (method = 'card') = ?").get(user.id, now() - 15 * 60_000, method === 'card' ? 1 : 0).n;
  if (busy >= (method === 'card' ? 5 : 3)) throw new GameError(['Una malipo yanayosubiri. Yamalize kwanza au subiri dakika 15.', 'You have payments waiting. Finish them first or wait 15 minutes.']);
  let created;
  try {
    created = await prov.create({ amountTzs, phone, user, card, returnTo, method: prov.methods[0] });
  } catch (e) {
    throw new GameError(e.userMessage || ['Imeshindikana kuanzisha malipo. Jaribu tena.', 'Could not start the payment. Please try again.'], e.status || 502, e.code);
  }
  return { prov, created };
}

const giftTarget = (username, me) => {
  if (!username) return null;
  const u = db.prepare('SELECT id, username FROM users WHERE username = ? COLLATE NOCASE').get(String(username).replace(/^@/, '').trim());
  if (!u) throw new GameError(['Hakuna mchezaji mwenye jina hilo.', 'No player with that username.']);
  if (u.id === me) return null;
  return u;
};

/** Starts paying for a perk/bundle or a pet, for yourself or as a gift. Returns the topups row id. */
export async function startPayment(user, { kind, perkId, petId, giftTo, method, phone, card }) {
  const to = giftTarget(giftTo, user.id);
  const forId = to?.id || user.id;
  let amountTzs, purpose, refId;
  if (kind === 'pet') {
    const i = PETS.findIndex((p) => p.id === petId);
    if (i < 0) throw new GameError(['Mnyama huyo hayupo.', 'No such pet.']);
    if (q.hasPet.get(forId, petId)) throw new GameError(to ? [`@${to.username} tayari ana ${PETS[i].name[0]}.`, `@${to.username} already has a ${PETS[i].name[1]}.`] : ['Tayari unaye.', 'You already have one.']);
    amountTzs = PETS[i].priceTzs; purpose = 'pet'; refId = i;
  } else {
    const i = PERKS.findIndex((p) => p.id === perkId);
    if (i < 0) throw new GameError(['Ofa hiyo haipo.', 'No such perk.']);
    const p = PERKS[i];
    if (p.once && q.once.get(forId, p.id)) throw new GameError(['Kifurushi hiki ni mara moja tu kwa kila mchezaji.', 'This pack is once per player.']);
    if (p.jailOnly && !getUser(forId)?.jail) throw new GameError(to ? [`@${to.username} hayuko mikononi mwa polisi.`, `@${to.username} isn't in police custody.`] : ['Huko mikononi mwa polisi — hauhitaji wakili sasa.', "You're not in custody — no lawyer needed now."]);
    const g = p.id === 'guards' && guardOf(forId);
    if (g && g.id !== 'bodyguard' && g.id !== 'mlinzi') throw new GameError(['Tayari ana ulinzi mkubwa zaidi.', 'They already have stronger protection.']);
    amountTzs = p.priceTzs; purpose = 'perk'; refId = i;
  }
  const { prov, created } = await createPayment({ user, amountTzs, method, phone, card, returnTo: 'shop' });
  const info = db.prepare(
    'INSERT INTO topups (user_id, provider, provider_ref, method, phone, amount_tzs, coins, status, instructions, created_at, purpose, ref_id, gift_to, pay_url) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)',
  ).run(user.id, prov.id, created.ref, prov.methods[0], phone || null, amountTzs, 'pending', created.instructions ? JSON.stringify(created.instructions) : null, now(), purpose, refId, to?.id || null, created.payUrl || null);
  if (phone && !user.phone) saveFields(user.id, { phone });
  return { id: info.lastInsertRowid, status: 'pending', amountTzs, instructions: created.instructions, payUrl: created.payUrl || null };
}

/** Called inside the transaction that marks a payment paid. Returns the toast text for the buyer. */
export function applyPurchase(t) {
  const uid = t.gift_to || t.user_id;
  let text;
  if (t.purpose === 'sub') text = addPerkDays(uid, 'vip', t.ref_id * 30, true); // a late subscription payment
  else if (t.purpose === 'pet') {
    const pet = PETS[t.ref_id];
    if (!pet) return null;
    text = grantPet(uid, pet.id);
  } else {
    const perk = PERKS[t.ref_id];
    if (!perk) return null;
    text = grantPerk(uid, perk.id);
  }
  if (t.gift_to && t.gift_to !== t.user_id) {
    const from = getUser(t.user_id);
    const what = t.purpose === 'pet' ? PETS[t.ref_id] : PERKS[t.ref_id];
    emitTo(uid, 'toast', { text: [`🎁 @${from.username} amekuzawadia ${what.emoji} ${what.name[0]}!`, `🎁 @${from.username} sent you ${what.emoji} ${what.name[1]}!`], refresh: true });
    const to = getUser(uid);
    return [`🎁 Zawadi imemfikia @${to.username}!`, `🎁 Your gift reached @${to.username}!`];
  }
  return text;
}

function addPerkDays(uid, id, days, quiet) {
  const g = id === 'guards' ? guardOf(uid) : null;
  const cur = Math.max(q.perk.get(uid, id)?.until || 0, g?.id === 'bodyguard' ? g.until : 0);
  const until = Math.max(now(), cur) + days * DAY;
  q.setPerk.run(uid, id, until);
  if (id === 'guards') grantGuards(uid, 'bodyguard', until);
  const p = perkById[id];
  return quiet ? [`${p.emoji} ${p.name[0]} — siku ${days} zimeongezwa!`, `${p.emoji} ${p.name[1]} — ${days} days added!`] : null;
}

function instant(uid, id) {
  if (id === 'refill') {
    const needs = Object.fromEntries(NEEDS.map((n) => [n.id, 100]));
    saveFields(uid, { needs });
    emitTo(uid, 'needs', { needs, mood: 100, health: getUser(uid).health });
  } else if (id === 'medic') {
    saveFields(uid, { health: 100, injuredAt: null });
    emitTo(uid, 'needs', { needs: getUser(uid).needs, health: 100 });
  } else if (id === 'lawyer') {
    // Paid after they were already released: nothing to do (the money is not lost — see the toast).
    if (getUser(uid).jail) saveFields(uid, { jail: null });
  }
}

export function grantPerk(uid, id) {
  const perk = perkById[id];
  if (perk.pack) {
    if (perk.once) q.setOnce.run(uid, id);
    if (perk.pack.money) addMoney(uid, perk.pack.money, 'gift', `${perk.emoji} ${perk.name[0]}`);
    for (const x of perk.pack.now || []) instant(uid, x);
    for (const [x, days] of Object.entries(perk.pack.add || {})) addPerkDays(uid, x, days);
  } else if (perk.days === 0) instant(uid, id);
  else addPerkDays(uid, id, perk.days);
  return [`${perk.emoji} ${perk.name[0]} — imewashwa!`, `${perk.emoji} ${perk.name[1]} — activated!`];
}

export function grantPet(uid, id) {
  const pet = petById[id];
  q.addPet.run(uid, id, null, now());
  q.setActive.run(id, uid);
  announcePet(uid);
  return [`${pet.emoji} ${pet.name[0]} wako amefika — anakufuata sasa!`, `${pet.emoji} Your ${pet.name[1].toLowerCase()} is here — following you now!`];
}

/** Choose which pet walks with you (or none). */
export function setActivePet(uid, id) {
  if (id && !q.hasPet.get(uid, id)) throw new GameError(['Huna mnyama huyo.', "You don't have that pet."]);
  q.setActive.run(id || null, uid);
  announcePet(uid);
  return activePet(uid);
}
function announcePet(uid) {
  const pet = activePet(uid);
  const p = online.get(uid);
  if (p) p.pet = pet;
  broadcast('player:pet', { id: uid, pet });
}
export function renamePet(uid, id, name) {
  if (!q.hasPet.get(uid, id)) throw new GameError(['Huna mnyama huyo.', "You don't have that pet."]);
  const n = String(name || '').trim().slice(0, 16);
  q.namePet.run(n || null, uid, id);
}
export const petName = (uid) => {
  const p = activePet(uid);
  return p ? db.prepare('SELECT name FROM pets WHERE user_id = ? AND pet = ?').get(uid, p)?.name || null : null;
};
