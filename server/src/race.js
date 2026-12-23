// Mbio za Leo: one street course a day, on foot. Every finished run is recorded, so you race the ghosts
// of real players whenever you like. Runs are checked for speed, route and time before they count.
import crypto from 'node:crypto';
import { db, getUser, addMoney, GameError, now } from './db.js';
import { RACE, raceCourse, eatDay } from '../../shared/world.js';
import { online, emitTo } from './presence.js';
import * as league from './league.js';

db.exec(`CREATE TABLE IF NOT EXISTS race_runs (
  day INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, ms INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 1,
  ghost TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (day, user_id)
);
CREATE INDEX IF NOT EXISTS race_runs_ms ON race_runs(day, ms);
CREATE TABLE IF NOT EXISTS race_days (day INTEGER PRIMARY KEY, settled_at INTEGER NOT NULL);`);

const q = {
  mine: db.prepare('SELECT * FROM race_runs WHERE day = ? AND user_id = ?'),
  save: db.prepare(`INSERT INTO race_runs (day, user_id, ms, ghost, at) VALUES (@day, @uid, @ms, @ghost, @at)
    ON CONFLICT(day, user_id) DO UPDATE SET tries = tries + 1, ghost = CASE WHEN excluded.ms < ms THEN excluded.ghost ELSE ghost END,
    at = CASE WHEN excluded.ms < ms THEN excluded.at ELSE at END, ms = MIN(ms, excluded.ms)`),
  top: db.prepare('SELECT u.id, u.username, r.ms FROM race_runs r JOIN users u ON u.id = r.user_id WHERE r.day = ? ORDER BY r.ms, r.at LIMIT ?'),
  rank: db.prepare('SELECT COUNT(*) + 1 n FROM race_runs WHERE day = ? AND (ms < ? OR (ms = ? AND at < ?))'),
  count: db.prepare('SELECT COUNT(*) n FROM race_runs WHERE day = ?'),
  above: db.prepare('SELECT user_id FROM race_runs WHERE day = ? AND ms < ? ORDER BY ms DESC LIMIT 1'),
  slowest: db.prepare('SELECT user_id FROM race_runs WHERE day = ? AND user_id != ? ORDER BY ms DESC LIMIT 1'),
  ghost: db.prepare('SELECT r.user_id id, r.ms, r.ghost, u.username FROM race_runs r JOIN users u ON u.id = r.user_id WHERE r.day = ? AND r.user_id = ?'),
  open: db.prepare('SELECT DISTINCT day FROM race_runs WHERE day < ? AND day NOT IN (SELECT day FROM race_days)'),
  settled: db.prepare('INSERT OR IGNORE INTO race_days (day, settled_at) VALUES (?, ?)'),
  // Yesterday's ghosts are kept for a week, then only the times.
  prune: db.prepare("UPDATE race_runs SET ghost = '[]' WHERE day < ? AND ghost != '[]'"),
};
const rankOf = (day, r) => (r ? q.rank.get(day, r.ms, r.ms, r.at).n : 0);

export function view(uid) {
  const day = eatDay(now());
  const mine = q.mine.get(day, uid);
  return {
    day, number: day - 20_809, ...raceCourse(day), best: mine?.ms || null, tries: mine?.tries || 0,
    rank: rankOf(day, mine), runners: q.count.get(day).n,
    top: q.top.all(day, 10).map((r) => ({ username: r.username, ms: r.ms, me: r.id === uid })),
  };
}
export const ready = (uid) => !q.mine.get(eatDay(now()), uid);

const runs = new Map(); // userId -> { id, day, goAt }
/** Line up at the start. Returns the countdown and up to three ghosts to race. */
export function start(uid) {
  const p = online.get(uid);
  if (!p) throw new GameError(['Ingia mjini kwanza.', 'Get into town first.']);
  if (p.vehicle) throw new GameError(['Mbio ni kwa miguu — shuka kwenye gari kwanza.', 'This race is on foot — get out of your vehicle first.']);
  const day = eatDay(now());
  const [sx, sz] = raceCourse(day).points[0];
  if (Math.hypot(p.x - sx, p.z - sz) > RACE.gate + 3) throw new GameError(['Nenda kwenye mstari wa kuanzia kwanza.', 'Go to the starting line first.']);
  const run = { id: crypto.randomUUID(), day, goAt: now() + RACE.countdownMs };
  runs.set(uid, run);
  // The leader, the runner just ahead of you (or the last one if you're new), and your own best.
  const mine = q.mine.get(day, uid);
  const ids = new Set([q.top.all(day, 1)[0]?.id, mine ? q.above.get(day, mine.ms)?.user_id : q.slowest.get(day, uid)?.user_id, mine?.user_id].filter(Boolean));
  const ghosts = [...ids].map((id) => q.ghost.get(day, id)).filter((g) => g && g.ghost !== '[]')
    .map((g) => ({ username: g.username, ms: g.ms, me: g.id === uid, appearance: getUser(g.id).appearance, path: JSON.parse(g.ghost) }));
  return { runId: run.id, countdownMs: RACE.countdownMs, ghosts };
}

/** Is this recording a run a real player could have made? Returns a reason, or null if it's fine. */
export function checkRun(points, path, ms) {
  if (!Array.isArray(path) || path.length < 5 || path.length > RACE.maxMs / RACE.sampleMs + 5) return 'path';
  if (!path.every((s) => Array.isArray(s) && s.length === 2 && s.every(Number.isFinite))) return 'path';
  if (Math.abs((path.length - 1) * RACE.sampleMs - ms) > RACE.sampleMs * 3) return 'time';
  if (Math.hypot(path[0][0] - points[0][0], path[0][1] - points[0][1]) > RACE.gate + 3) return 'start';
  const perStep = (RACE.topSpeed * RACE.sampleMs) / 1000;
  let next = 1;
  for (let i = 1; i < path.length; i++) {
    // Single samples may jitter with the frame rate; over a second the speed must hold.
    if (Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) > perStep * 2.2) return 'speed';
    if (i >= 5 && Math.hypot(path[i][0] - path[i - 5][0], path[i][1] - path[i - 5][1]) > perStep * 5 * 1.12 + 0.6) return 'speed';
    if (next < points.length && Math.hypot(path[i][0] - points[next][0], path[i][1] - points[next][1]) <= RACE.gate + 1.5) next++;
  }
  if (next < points.length) return 'route';
  return null;
}

export const finish = db.transaction((uid, { runId, ms, path } = {}) => {
  const run = runs.get(uid);
  if (!run || run.id !== runId) throw new GameError(['Mbio hizi hazipo tena. Anza upya.', 'That run has expired. Start again.']);
  runs.delete(uid);
  const t = now();
  if (run.day !== eatDay(t)) throw new GameError(['Siku imebadilika — kuna njia mpya ya leo!', 'A new day has started, with a new course!']);
  ms = Math.round(Number(ms));
  const { points } = raceCourse(run.day);
  const p = online.get(uid);
  const [ex, ez] = points[points.length - 1];
  // The time claimed must fit the server's own clock, and you must really be at the finish.
  const clock = t - run.goAt;
  const bad = !(ms > 0 && ms <= RACE.maxMs) || ms > clock + 1500 || clock - ms > 6000 || !p || p.vehicle || Math.hypot(p.x - ex, p.z - ez) > 30 ? 'clock' : checkRun(points, path, ms);
  if (bad) throw new GameError(['Mbio hizi hazikuhesabika. Jaribu tena!', "That run didn't count. Try again!"], 400, `race_${bad}`);
  const before = q.mine.get(run.day, uid);
  const leader = q.top.get(run.day, 1);
  q.save.run({ day: run.day, uid, ms, ghost: JSON.stringify(path.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10])), at: t });
  let money = 0;
  if (!before) {
    money = RACE.money;
    addMoney(uid, money, 'gift', '🏁 Mbio za Leo');
    league.award(uid, 'race');
  } else if (ms < before.ms) league.award(uid, 'record');
  const mine = q.mine.get(run.day, uid);
  const lead = leader && leader.id !== uid && ms < leader.ms;
  if (lead) {
    const u = getUser(uid);
    emitTo(leader.id, 'toast', { text: [`🏁 @${u.username} amekupita kwenye Mbio za Leo! Rudisha nafasi yako.`, `🏁 @${u.username} beat your time in today's race! Take your place back.`], push: true, pushTag: 'race' });
  }
  return { ms, best: mine.ms, record: !before || ms < before.ms, previous: before?.ms || null, rank: rankOf(run.day, mine), leader: rankOf(run.day, mine) === 1, money };
});

const settleDay = db.transaction((day) => {
  const top = q.top.all(day, 3);
  top.forEach((r, i) => {
    const prize = RACE.podium[i];
    addMoney(r.id, prize.money, 'gift', `🏁 Mbio — nafasi ya ${i + 1}`);
    db.prepare('UPDATE users SET fame = fame + ? WHERE id = ?').run(prize.fame, r.id);
  });
  q.settled.run(day, now());
  return top;
});
/** After midnight: pay yesterday's podium. */
export function tick() {
  const today = eatDay(now());
  for (const { day } of q.open.all(today)) {
    settleDay(day).forEach((r, i) => emitTo(r.id, 'toast', { text: [`🏁 Nafasi ya ${i + 1} kwenye mbio za jana! Umepata TSh ${RACE.podium[i].money.toLocaleString()} na umaarufu +${RACE.podium[i].fame}.`, `🏁 You came #${i + 1} in yesterday's race! TSh ${RACE.podium[i].money.toLocaleString()} and +${RACE.podium[i].fame} fame.`], push: true, pushTag: 'race', refresh: true }));
  }
  q.prune.run(today - 7);
}
