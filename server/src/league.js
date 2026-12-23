// Ligi ya Wiki: everyday play earns points (capped per day). Players compete in groups of 30 within
// their division; every Monday the best go up, the last go down, and the top ten win money.
import { db, addMoney, now } from './db.js';
import { LEAGUE, eatDay, eatWeek, weekEndsAt } from '../../shared/world.js';
import { emitTo } from './presence.js';

db.exec(`CREATE TABLE IF NOT EXISTS league_players (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, tier INTEGER NOT NULL DEFAULT 0, best INTEGER NOT NULL DEFAULT 0, last TEXT
);
CREATE TABLE IF NOT EXISTS league_scores (
  week INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, tier INTEGER NOT NULL, grp INTEGER NOT NULL,
  pts INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, PRIMARY KEY (week, user_id)
);
CREATE INDEX IF NOT EXISTS league_scores_grp ON league_scores(week, tier, grp, pts);
CREATE TABLE IF NOT EXISTS league_caps (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day INTEGER NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (user_id, day, kind)
);
CREATE TABLE IF NOT EXISTS league_weeks (week INTEGER PRIMARY KEY, settled_at INTEGER NOT NULL);`);

const q = {
  player: db.prepare('SELECT * FROM league_players WHERE user_id = ?'),
  addPlayer: db.prepare('INSERT OR IGNORE INTO league_players (user_id) VALUES (?)'),
  setTier: db.prepare('UPDATE league_players SET tier = ?, best = MAX(best, ?), last = ? WHERE user_id = ?'),
  clearLast: db.prepare('UPDATE league_players SET last = NULL WHERE user_id = ?'),
  score: db.prepare('SELECT * FROM league_scores WHERE week = ? AND user_id = ?'),
  join: db.prepare('INSERT INTO league_scores (week, user_id, tier, grp, pts, at) VALUES (?, ?, ?, ?, 0, ?)'),
  lastGroup: db.prepare('SELECT grp, COUNT(*) n FROM league_scores WHERE week = ? AND tier = ? GROUP BY grp ORDER BY grp DESC LIMIT 1'),
  add: db.prepare('UPDATE league_scores SET pts = pts + ?, at = ? WHERE week = ? AND user_id = ?'),
  // Level on points: whoever got there first is ahead.
  table: db.prepare(`SELECT s.user_id id, s.pts, u.username, u.name FROM league_scores s JOIN users u ON u.id = s.user_id
    WHERE s.week = ? AND s.tier = ? AND s.grp = ? ORDER BY s.pts DESC, s.at, s.user_id`),
  groups: db.prepare('SELECT DISTINCT tier, grp FROM league_scores WHERE week = ?'),
  cap: db.prepare('SELECT n FROM league_caps WHERE user_id = ? AND day = ? AND kind = ?'),
  bumpCap: db.prepare('INSERT INTO league_caps (user_id, day, kind, n) VALUES (?, ?, ?, 1) ON CONFLICT(user_id, day, kind) DO UPDATE SET n = n + 1'),
  oldCaps: db.prepare('DELETE FROM league_caps WHERE day < ?'),
  open: db.prepare('SELECT DISTINCT week FROM league_scores WHERE week < ? AND week NOT IN (SELECT week FROM league_weeks) ORDER BY week'),
  settled: db.prepare('INSERT OR IGNORE INTO league_weeks (week, settled_at) VALUES (?, ?)'),
};

function entry(uid, week) {
  const row = q.score.get(week, uid);
  if (row) return row;
  q.addPlayer.run(uid);
  const { tier } = q.player.get(uid);
  const g = q.lastGroup.get(week, tier);
  q.join.run(week, uid, tier, !g ? 0 : g.n < LEAGUE.group ? g.grp : g.grp + 1, now());
  return q.score.get(week, uid);
}

/** Give league points for something a player did. Never throws: play must go on if this fails. */
export function award(uid, kind) {
  try {
    const rule = LEAGUE.points[kind];
    const t = now(), day = eatDay(t), week = eatWeek(t);
    if (!rule || (q.cap.get(uid, day, kind)?.n || 0) >= rule.cap) return 0;
    db.transaction(() => { entry(uid, week); q.bumpCap.run(uid, day, kind); q.add.run(rule.pts, t, week, uid); })();
    emitTo(uid, 'league', { kind, pts: rule.pts, total: q.score.get(week, uid).pts });
    return rule.pts;
  } catch (e) {
    console.error('[league]', e.message);
    return 0;
  }
}

const upCount = (n) => Math.max(1, Math.ceil(n * LEAGUE.promote));
const downCount = (n) => (n >= 5 ? Math.floor(n * LEAGUE.relegate) : 0);

export function view(uid) {
  const t = now(), week = eatWeek(t), day = eatDay(t);
  q.addPlayer.run(uid);
  const p = q.player.get(uid);
  const mine = q.score.get(week, uid);
  const rows = mine ? q.table.all(week, mine.tier, mine.grp) : [];
  const tier = mine?.tier ?? p.tier;
  return {
    tier, best: p.best, points: mine?.pts || 0, endsAt: weekEndsAt(week),
    rank: rows.findIndex((r) => r.id === uid) + 1,
    table: rows.map((r) => ({ username: r.username, name: r.name, pts: r.pts, me: r.id === uid })),
    up: tier < LEAGUE.tiers.length - 1 ? upCount(rows.length) : 0,
    down: tier > 0 ? downCount(rows.length) : 0,
    today: Object.fromEntries(Object.keys(LEAGUE.points).map((k) => [k, q.cap.get(uid, day, k)?.n || 0])),
    last: p.last ? JSON.parse(p.last) : null,
  };
}
export const seen = (uid) => q.clearLast.run(uid);

const settleWeek = db.transaction((week) => {
  const notes = [];
  for (const { tier, grp } of q.groups.all(week)) {
    const rows = q.table.all(week, tier, grp);
    const n = rows.length;
    rows.forEach((r, i) => {
      const up = tier < LEAGUE.tiers.length - 1 && i < upCount(n) && r.pts >= LEAGUE.minPromote;
      const down = !up && tier > 0 && i >= n - downCount(n);
      const to = tier + (up ? 1 : down ? -1 : 0);
      const prize = r.pts >= LEAGUE.minPromote ? Math.round(LEAGUE.tiers[tier].prize * (LEAGUE.rankShare[i] || 0)) : 0;
      if (prize) addMoney(r.id, prize, 'gift', `🏆 ${LEAGUE.tiers[tier].name[0]} — nafasi ya ${i + 1}`);
      q.setTier.run(to, to, JSON.stringify({ week, tier, to, rank: i + 1, of: n, pts: r.pts, prize }), r.id);
      notes.push({ id: r.id, rank: i + 1, prize, up, down, to });
    });
  }
  q.settled.run(week, now());
  return notes;
});
/** Close any finished week. Safe to call as often as you like. */
export function tick() {
  const week = eatWeek(now());
  for (const w of q.open.all(week)) {
    for (const n of settleWeek(w.week)) {
      const L = LEAGUE.tiers[n.to];
      const move = n.up ? [`Umepanda ${L.name[0]} ${L.emoji}!`, `You're up to the ${L.name[1]} ${L.emoji}!`] : n.down ? [`Umeshuka ${L.name[0]}.`, `You're down to the ${L.name[1]}.`] : ['Wiki mpya imeanza.', 'A new week has started.'];
      const won = n.prize ? [` Zawadi: TSh ${n.prize.toLocaleString()}.`, ` Prize: TSh ${n.prize.toLocaleString()}.`] : ['', ''];
      emitTo(n.id, 'toast', { text: [`🏆 Nafasi ya ${n.rank} kwenye ligi! ${move[0]}${won[0]}`, `🏆 You finished #${n.rank} in the league! ${move[1]}${won[1]}`], push: true, pushTag: 'league', refresh: true });
    }
  }
  q.oldCaps.run(eatDay(now()) - 2);
}
