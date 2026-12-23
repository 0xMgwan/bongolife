// Free rewards: a daily login streak (a bigger prize each day in a row, VIP doubles the money) and
// achievements across the whole game, each paid once when claimed.
import { db, getUser, saveFields, addMoney, GameError, now } from './db.js';
import { DAILY, ACHIEVEMENTS, NEEDS } from '../../shared/world.js';
import { emitTo } from './presence.js';
import { netWorth } from './game.js';
import { portfolioValue } from './stocks.js';
import { hasPerk } from './premium.js';
import * as league from './league.js';

db.exec(`CREATE TABLE IF NOT EXISTS daily_login (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, last_day INTEGER NOT NULL, streak INTEGER NOT NULL, best INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS achievements (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (user_id, id)
);`);

const q = {
  daily: db.prepare('SELECT * FROM daily_login WHERE user_id = ?'),
  setDaily: db.prepare('INSERT INTO daily_login (user_id, last_day, streak, best) VALUES (?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET last_day = excluded.last_day, streak = excluded.streak, best = excluded.best'),
  claimed: db.prepare('SELECT id FROM achievements WHERE user_id = ?'),
  claim: db.prepare('INSERT OR IGNORE INTO achievements (user_id, id, at) VALUES (?, ?, ?)'),
};
const one = (sql, ...a) => { try { return Object.values(db.prepare(sql).get(...a) || {})[0] || 0; } catch { return 0; } };

/** Days since epoch in Dar es Salaam time (the day rolls over at midnight EAT). */
const dayOf = (t) => Math.floor((t + 3 * 3600_000) / 86_400_000);

function dailyState(uid) {
  const r = q.daily.get(uid);
  const today = dayOf(now());
  const claimedToday = r?.last_day === today;
  const alive = r && r.last_day >= today - 1; // claimed yesterday (or today): the streak holds
  const streak = alive ? r.streak : 0;
  const next = claimedToday ? streak : streak + 1; // the day you are on / about to claim
  return { streak, best: r?.best || 0, canClaim: !claimedToday, day: ((next - 1) % DAILY.rewards.length) + 1, rewards: DAILY.rewards, vip: hasPerk(uid, 'vip') };
}
export const dailyReady = (uid) => q.daily.get(uid)?.last_day !== dayOf(now());

export const claimDaily = db.transaction((uid) => {
  const s = dailyState(uid);
  if (!s.canClaim) throw new GameError(['Umeshachukua zawadi ya leo. Rudi kesho!', "You've had today's reward. Come back tomorrow!"]);
  const streak = s.streak + 1;
  const r = DAILY.rewards[(streak - 1) % DAILY.rewards.length];
  const money = r.money * (s.vip ? 2 : 1);
  addMoney(uid, money, 'gift', `📅 Zawadi ya siku ${streak}`);
  const u = getUser(uid);
  const fields = {};
  if (r.fame) fields.fame = u.fame + r.fame;
  if (r.refill) fields.needs = Object.fromEntries(NEEDS.map((n) => [n.id, 100]));
  if (Object.keys(fields).length) saveFields(uid, fields);
  if (fields.needs) emitTo(uid, 'needs', { needs: fields.needs, mood: 100, health: u.health });
  q.setDaily.run(uid, dayOf(now()), streak, Math.max(s.best, streak));
  league.award(uid, 'daily');
  return { streak, money, fame: r.fame || 0, refill: !!r.refill };
});

// ------------------------------------------------------------ achievements
function stats(uid) {
  const u = getUser(uid);
  return {
    shifts: Object.values(u.jobXp || {}).reduce((a, b) => a + b, 0),
    worth: netWorth(uid),
    plots: one('SELECT COUNT(*) FROM plots WHERE owner_id = ?', uid),
    fish: one('SELECT COUNT(*) FROM catches WHERE user_id = ?', uid),
    species: one('SELECT COUNT(DISTINCT species) FROM catches WHERE user_id = ?', uid),
    given: one('SELECT COALESCE(SUM(amount), 0) FROM harambee_gifts WHERE user_id = ?', uid),
    fame: u.fame || 0,
    married: one("SELECT COUNT(*) FROM relationships WHERE (a_id = ? OR b_id = ?) AND status = 'married'", uid, uid) ? 1 : 0,
    kids: one("SELECT COUNT(*) FROM children WHERE parent_a = ? OR (partner_kind = 'player' AND partner_id = ?)", uid, String(uid)),
    streak: Math.max(q.daily.get(uid)?.best || 0, dailyState(uid).streak),
    pets: one('SELECT COUNT(*) FROM pets WHERE user_id = ?', uid),
    stocks: portfolioValue(uid),
  };
}

export function view(uid) {
  const st = stats(uid);
  const done = new Set(q.claimed.all(uid).map((r) => r.id));
  const achievements = ACHIEVEMENTS.map((a) => ({ id: a.id, progress: Math.min(st[a.stat], a.goal), claimed: done.has(a.id), ready: !done.has(a.id) && st[a.stat] >= a.goal }));
  return { daily: dailyState(uid), achievements, ready: achievements.filter((a) => a.ready).length };
}

export const claimAchievement = db.transaction((uid, id) => {
  const a = ACHIEVEMENTS.find((x) => x.id === id);
  if (!a) throw new GameError(['Hakuna tuzo hiyo.', 'No such achievement.']);
  if (stats(uid)[a.stat] < a.goal) throw new GameError(['Bado hujafikia lengo.', "You haven't reached it yet."]);
  if (!q.claim.run(uid, id, now()).changes) throw new GameError(['Umeshachukua tuzo hii.', 'Already claimed.']);
  addMoney(uid, a.money, 'gift', `🏆 ${a.name[0]}`);
  if (a.fame) saveFields(uid, { fame: getUser(uid).fame + a.fame });
  return { money: a.money, fame: a.fame || 0 };
});
