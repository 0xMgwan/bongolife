// Hazina ya Leo: three chests buried somewhere in Dar every day, the same three for everyone. A riddle
// points to each one, a hot/cold meter guides you, and you have six digs per chest. Where the chests
// are never leaves the server until you find (or lose) them.
import crypto from 'node:crypto';
import { db, getUser, addMoney, saveFields, GameError, now } from './db.js';
import { HUNT, PLACES, cityAt, isWater, onRoad, placeById, huntBand, eatDay } from '../../shared/world.js';
import { online } from './presence.js';
import * as league from './league.js';

db.exec(`CREATE TABLE IF NOT EXISTS hunt_days (day INTEGER PRIMARY KEY, spots TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hunt_runs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day INTEGER NOT NULL, step INTEGER NOT NULL DEFAULT 0,
  grid TEXT NOT NULL DEFAULT '["","",""]', digs INTEGER NOT NULL DEFAULT 0, found INTEGER NOT NULL DEFAULT 0, won INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL, done_at INTEGER, PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS hunt_runs_day ON hunt_runs(day, found, digs);`);

const q = {
  day: db.prepare('SELECT spots FROM hunt_days WHERE day = ?'),
  addDay: db.prepare('INSERT OR IGNORE INTO hunt_days (day, spots) VALUES (?, ?)'),
  run: db.prepare('SELECT * FROM hunt_runs WHERE user_id = ? AND day = ?'),
  start: db.prepare('INSERT INTO hunt_runs (user_id, day, started_at) VALUES (?, ?, ?)'),
  save: db.prepare('UPDATE hunt_runs SET step = ?, grid = ?, digs = ?, found = ?, won = ?, done_at = ? WHERE user_id = ? AND day = ?'),
  days: db.prepare('SELECT day FROM hunt_runs WHERE user_id = ? AND done_at IS NOT NULL AND found > 0 ORDER BY day DESC LIMIT 60'),
  top: db.prepare(`SELECT u.username, r.found, r.digs, r.done_at - r.started_at ms FROM hunt_runs r JOIN users u ON u.id = r.user_id
    WHERE r.day = ? AND r.done_at IS NOT NULL AND r.found > 0 ORDER BY r.found DESC, r.digs, ms LIMIT 10`),
  finders: db.prepare('SELECT COUNT(*) n FROM hunt_runs WHERE day = ? AND found = 3'),
};

// One riddle per hiding place.
const RIDDLES = {
  kariakoo: ['Mwavuli umegeuzwa juu chini, na kila mtu anasema "bei gani?"', 'Umbrellas turned upside down, and everyone is asking "how much?"'],
  ferry: ['Nasubiri maji yanipeleke Kigamboni.', 'I wait for the water to carry me to Kigamboni.'],
  coco: ['Miguu mchangani, mihogo mkononi, mawimbi masikioni.', 'Sand on your feet, cassava in your hand, waves in your ears.'],
  uwanja: ['Hapa Simba na Yanga hawasalimiani kwa dakika tisini.', 'Here, for ninety minutes, the Lion and the Young Africans are not friends.'],
  chuo: ['Wanaingia na daftari, wanatoka na joho.', 'They come in with notebooks and leave in gowns.'],
  airport: ['Ndege wa chuma hulala hapa.', 'Iron birds sleep here.'],
  stendi: ['Konda anaita, basi linaunguruma, na safari ndefu inaanza.', 'The conductor shouts, the engine growls, and a long road begins.'],
  hospitali: ['Unaingia ukiumwa, unatoka ukicheka.', 'You come in hurting and leave smiling.'],
  makumbusho: ['Mifupa ya zamani inasimulia hadithi hapa.', 'Old bones tell their stories here.'],
  fishmarket: ['Alfajiri, bahari inakuja sokoni na inapigwa mnada.', 'At dawn the sea comes to market and is sold by auction.'],
  mall: ['Kuna baridi ndani hata Januari, na ngazi zinatembea zenyewe.', 'It is cool inside even in January, and the stairs walk by themselves.'],
  club: ['Naamka jua likizama, na moyo wangu ni besi.', 'I wake when the sun sets, and my heartbeat is bass.'],
  mamantilie: ['Wali, maharage na mchicha — sahani moja, tabasamu bure.', 'Rice, beans and greens: one plate, and the smile is free.'],
  kinyozi: ['Unaingia na msitu, unatoka na fade.', 'You walk in with a forest and walk out with a fade.'],
  mahakama: ['Nyundo ndogo, neno kubwa: hatia au huru.', 'A small hammer and a big word: guilty, or free.'],
  polisi: ['Ving’ora huanzia hapa.', 'This is where sirens are born.'],
  singeli: ['Hapa muziki unakimbia kuliko pikipiki.', 'The music here runs faster than a motorbike.'],
  waterpark: ['Teleza, piga kelele, lowana. Rudia.', 'Slide, scream, get soaked. Repeat.'],
  golf: ['Mpira mdogo, fimbo ndefu, na shimo kumi na nane.', 'A small ball, a long stick, and eighteen holes.'],
  karting: ['Magari madogo, hasira kubwa.', 'Small cars, big tempers.'],
  nyamachoma: ['Fuata moshi; mbuzi anakusubiri na pilipili.', 'Follow the smoke: the goat is waiting, with chilli.'],
  bank: ['Pesa hulala hapa na walinzi hawalali.', 'Money sleeps here, and the guards do not.'],
  slipway: ['Mashua zinapanda nchi kavu, watalii wanaangalia machweo.', 'Boats climb onto dry land while visitors watch the sunset.'],
  casino: ['Namba nyekundu, namba nyeusi — nyumba hushinda.', 'Red numbers, black numbers, and the house wins.'],
  yadi: ['Magari yamepangwa kwa mistari, yanangoja mwenye funguo.', 'Cars stand in rows, waiting for someone with the keys.'],
  techhub: ['Hapa kahawa inageuka kuwa programu.', 'Here coffee is turned into code.'],
  posta: ['Jengo refu lenye barua zamani na mikutano sasa.', 'A tall tower: once letters, now meetings.'],
  studio: ['Chumba kimya ambacho hits zote huzaliwa.', 'The silent room where every hit is born.'],
  'kanisa-dar': ['Kengele inaita Jumapili.', 'A bell calls on Sunday.'],
  'msikiti-dar': ['Sauti kutoka mnarani huamsha mtaa mara tano.', 'A voice from the tower calls the street five times a day.'],
};
const HIDEOUTS = Object.keys(RIDDLES).filter((id) => placeById[id] && cityAt(...placeById[id].pos)?.id === 'dar');

/** A spot on open ground right beside a place (never in the sea or on a road). */
function spotNear(id) {
  const p = placeById[id];
  const [w, d] = p.size;
  const rnd = () => crypto.randomInt(0, 10_000) / 10_000;
  for (let i = 0; i < 200; i++) {
    let x, z;
    if (p.type === 'beach') { x = p.pos[0] + (rnd() - 0.5) * w * 0.8; z = p.pos[1] + (rnd() - 0.5) * d * 0.9; } else {
      const side = crypto.randomInt(0, 4), out = 1.4 + rnd() * 1.1, along = rnd() - 0.5;
      x = p.pos[0] + (side < 2 ? along * w : (side === 2 ? -1 : 1) * (w / 2 + out));
      z = p.pos[1] + (side < 2 ? (side === 0 ? -1 : 1) * (d / 2 + out) : along * d);
    }
    if (!isWater(x, z) && !onRoad(x, z, 0.5)) return { place: id, x: +x.toFixed(1), z: +z.toFixed(1) };
  }
  return null;
}
function spots(day) {
  const row = q.day.get(day);
  if (row) return JSON.parse(row.spots);
  // Three different places, not used yesterday, with some distance between them.
  const before = new Set(JSON.parse(q.day.get(day - 1)?.spots || '[]').map((s) => s.place));
  const pool = HIDEOUTS.filter((id) => !before.has(id));
  const out = [];
  for (let guard = 0; out.length < 3 && guard < 500; guard++) {
    const s = spotNear(pool[crypto.randomInt(0, pool.length)]);
    if (s && out.every((o) => o.place !== s.place && (guard > 300 || Math.hypot(o.x - s.x, o.z - s.z) > 45))) out.push(s);
  }
  q.addDay.run(day, JSON.stringify(out));
  return JSON.parse(q.day.get(day).spots);
}

function streakOf(uid, day) {
  const days = q.days.all(uid).map((r) => r.day);
  let n = 0;
  for (let d = days[0] === day ? day : day - 1; days.includes(d); d--) n++;
  return n;
}
/** Shown as a badge: today's hunt isn't finished yet. */
export const ready = (uid) => !q.run.get(uid, eatDay(now()))?.done_at;

export function view(uid) {
  const day = eatDay(now());
  const S = spots(day);
  const r = q.run.get(uid, day);
  const done = !!r?.done_at;
  return {
    day, number: day - 20_809, step: r?.step || 0, started: !!r, done,
    grid: r ? JSON.parse(r.grid) : ['', '', ''], digs: r?.digs || 0, found: r?.found || 0, won: r?.won || 0,
    ms: done ? r.done_at - r.started_at : null,
    riddle: r && !done ? RIDDLES[S[r.step].place] : null,
    left: r && !done ? HUNT.digs - [...JSON.parse(r.grid)[r.step]].length : HUNT.digs,
    // Chests you've dealt with (found or lost) are no secret any more.
    past: r ? S.slice(0, r.step).map((s, i) => ({ x: s.x, z: s.z, place: s.place, found: JSON.parse(r.grid)[i].includes('💎') })) : [],
    streak: streakOf(uid, day), finders: q.finders.get(day).n, top: q.top.all(day),
  };
}

export function start(uid) {
  const day = eatDay(now());
  if (!q.run.get(uid, day)) q.start.run(uid, day, now());
  return view(uid);
}

const lastDist = new Map(); // userId -> metres at the last reading, for "warmer / colder"
function here(uid) {
  const p = online.get(uid);
  if (!p) throw new GameError(['Ingia mjini kwanza.', 'Get into town first.']);
  const day = eatDay(now());
  const r = q.run.get(uid, day);
  if (!r) throw new GameError(['Anza kutafuta hazina kwanza.', 'Start the hunt first.']);
  if (r.done_at) throw new GameError(['Umemaliza hazina ya leo. Rudi kesho!', "You've finished today's hunt. Come back tomorrow!"]);
  const s = spots(day)[r.step];
  return { p, r, s, day, d: Math.hypot(p.x - s.x, p.z - s.z) };
}
/** How warm you are where you stand. Only the band and the trend are told, never the distance. */
export function sniff(uid) {
  const { d, r } = here(uid);
  const prev = lastDist.get(uid);
  lastDist.set(uid, { d, step: r.step });
  const trend = prev && prev.step === r.step && Math.abs(prev.d - d) > 0.8 ? (d < prev.d ? 1 : -1) : 0;
  return { band: huntBand(d).id, trend };
}

export const dig = db.transaction((uid) => {
  const { r, s, d, day } = here(uid);
  const grid = JSON.parse(r.grid);
  const hit = d <= HUNT.reach;
  grid[r.step] += hit ? '💎' : huntBand(d).emoji;
  const tries = [...grid[r.step]].length;
  const lost = !hit && tries >= HUNT.digs;
  const step = r.step + (hit || lost ? 1 : 0);
  const found = r.found + (hit ? 1 : 0);
  const done = step >= 3;
  let money = 0;
  if (hit) {
    const streak = Math.min(HUNT.streakMax, streakOf(uid, day) * HUNT.streakBonus);
    money = Math.round((HUNT.money[r.step] * (1 - (tries - 1) * HUNT.missCost) * (1 + streak)) / 100) * 100;
    addMoney(uid, money, 'gift', `🗺️ Hazina ya Leo — sanduku la ${r.step + 1}`);
    if (done && found === 3) saveFields(uid, { fame: getUser(uid).fame + HUNT.fame });
  }
  q.save.run(step, JSON.stringify(grid), r.digs + 1, found, r.won + money, done ? now() : null, uid, day);
  if (hit) league.award(uid, 'chest');
  if (hit || lost) lastDist.delete(uid);
  return { hit, lost, money, band: huntBand(d).id, chest: hit || lost ? { x: s.x, z: s.z } : null, fame: done && found === 3 ? HUNT.fame : 0 };
});
