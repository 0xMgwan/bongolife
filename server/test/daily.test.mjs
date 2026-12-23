// Rules of the daily games and the weekly league: hunt, ghost race, league.
import assert from 'node:assert/strict';
// Run with: npm test (uses a throwaway database, never yours).
if (!process.env.DATA_DIR) throw new Error('Set DATA_DIR to a temporary folder (npm test does this).');
const root = '../..';
const db = await import(root + '/server/src/db.js');
const { online } = await import(root + '/server/src/presence.js');
const W = await import(root + '/shared/world.js');
const hunt = await import(root + '/server/src/hunt.js');
const race = await import(root + '/server/src/race.js');
const league = await import(root + '/server/src/league.js');
const mk = (n) => { const u = db.createUser({ username: n, name: n, passwordHash: 'x' }); const id = u?.id ?? u; online.set(id, { sockets: new Set(), x: 0, z: 0, vehicle: null }); return id; };
const a = mk('t_a'), b = mk('t_b');
const fails = (f, re) => assert.throws(f, (e) => (re ? re.test(e.code || e.message || '') : true));
// ---- courses for a year
let mn = 1e9, mx = 0;
for (let d = 20800; d < 21200; d++) { const c = W.raceCourse(d); mn = Math.min(mn, c.length); mx = Math.max(mx, c.length); assert(c.points.length >= 6, 'short course ' + d); for (const [x, z] of c.points) assert(W.onRoad(x, z) && !W.isWater(x, z), 'bad gate'); }
console.log('course length', mn, mx, 'different days differ', JSON.stringify(W.raceCourse(20810)) !== JSON.stringify(W.raceCourse(20811)));
// ---- hunt
let v = hunt.view(a); assert(!v.started && !v.riddle); assert(!JSON.stringify(v).includes('place'), 'leak');
fails(() => hunt.dig(a));
v = hunt.start(a); assert(v.riddle.length === 2 && v.left === 6); assert(!('x' in v));
const day = W.eatDay(); const S = JSON.parse(db.db.prepare('SELECT spots FROM hunt_days WHERE day=?').get(day).spots);
console.log('spots', S); assert(S.length === 3 && new Set(S.map((s) => s.place)).size === 3);
const P = online.get(a); P.x = S[0].x + 60; P.z = S[0].z;
console.log('sniff', hunt.sniff(a)); P.x = S[0].x + 30; assert.equal(hunt.sniff(a).trend, 1);
let r = hunt.dig(a); assert(!r.hit && r.chest === null);
P.x = S[0].x + 1; r = hunt.dig(a); assert(r.hit && r.money === 36000, 'money ' + r.money);
P.x = S[1].x + 100; P.z = S[1].z; for (let i = 0; i < 6; i++) r = hunt.dig(a); assert(r.lost && r.chest);
P.x = S[2].x; P.z = S[2].z; r = hunt.dig(a); assert(r.hit && r.fame === 0);
v = hunt.view(a); assert(v.done && v.found === 2 && v.streak === 1 && v.top.length === 1); console.log(v.grid, v.won); fails(() => hunt.dig(a));
assert.equal(hunt.ready(a), false); assert.equal(hunt.ready(b), true);
// ---- race
const c = race.view(a);
const runPath = (speed) => { const out = []; let t = 0; const legs = c.points; let total = c.length; const at = (d) => { for (let i = 1; i < legs.length; i++) { const L = Math.hypot(legs[i][0] - legs[i - 1][0], legs[i][1] - legs[i - 1][1]); if (d <= L) return [legs[i - 1][0] + (legs[i][0] - legs[i - 1][0]) * d / L, legs[i - 1][1] + (legs[i][1] - legs[i - 1][1]) * d / L]; d -= L; } return legs.at(-1); }; const ms = total / speed * 1000; for (; t <= ms; t += 200) out.push(at(speed * t / 1000)); return { path: out, ms }; };
assert.equal(race.checkRun(c.points, runPath(13).path, runPath(13).ms), null);
assert.equal(race.checkRun(c.points, runPath(14.4).path, runPath(14.4).ms), null);
assert.equal(race.checkRun(c.points, runPath(19).path, runPath(19).ms), 'speed');
{ const p = runPath(13); assert.equal(race.checkRun(c.points, p.path.slice(0, 40), 39 * 200), 'route'); assert.equal(race.checkRun(c.points, p.path, p.ms - 5000), 'time'); }
P.x = 500; fails(() => race.start(a)); [P.x, P.z] = c.points[0]; P.vehicle = {}; fails(() => race.start(a)); P.vehicle = null;
const realNow = Date.now; let skew = 0; Date.now = () => realNow() + skew;
const go = (id, speed) => { const p = online.get(id); [p.x, p.z] = c.points[0]; const s = race.start(id); const k = runPath(speed); [p.x, p.z] = c.points.at(-1); skew += s.countdownMs + k.ms + 200; return { r: race.finish(id, { runId: s.runId, ms: k.ms, path: k.path }), s }; };
let g = go(a, 12); assert(g.r.record && g.r.rank === 1 && g.r.money === 40000 && g.s.ghosts.length === 0);
g = go(b, 13); assert(g.r.rank === 1 && g.r.leader && g.s.ghosts.length === 1 && g.s.ghosts[0].path.length > 5);
g = go(a, 11); assert(!g.r.record && g.r.rank === 2 && g.r.money === 0 && g.s.ghosts.length === 2);
{ const p = online.get(a); [p.x, p.z] = c.points[0]; const s = race.start(a); const k = runPath(13); [p.x, p.z] = c.points.at(-1); fails(() => race.finish(a, { runId: s.runId, ms: k.ms, path: k.path }), /clock/); fails(() => race.finish(a, { runId: s.runId, ms: k.ms, path: k.path })); }
fails(() => race.finish(a, null ?? undefined)); 
// ---- league
let l = league.view(a); console.log('league a', l.points, l.rank, l.today); assert.equal(l.points, 15 * 2 + 20); assert.equal(l.rank, 1);
for (let i = 0; i < 15; i++) league.award(b, 'shift'); l = league.view(b); assert.equal(l.today.shift, 10); assert.equal(l.points, 80); assert.equal(l.rank, 1);
const many = Array.from({ length: 35 }, (_, i) => mk('m' + i)); many.forEach((id, i) => { for (let k = 0; k < (i % 10) + 1; k++) league.award(id, 'shift'); });
assert.equal(league.view(many[0]).table.length, 30); assert(league.view(many[34]).table.length <= 30);
const money = () => db.getUser(b).money; const m0 = money();
skew += 8 * 86400000; race.tick(); league.tick(); const m1 = money(); league.tick(); race.tick(); assert.equal(money(), m1, 'paid twice');
l = league.view(b); console.log('after week', l.last, l.tier, 'gain', m1 - m0); assert.equal(l.tier, 1); assert.equal(l.points, 0); assert.equal(m1 - m0, 60000 + 300000);
league.seen(b); assert.equal(league.view(b).last, null);
league.award(b, 'fish'); assert.equal(league.view(b).tier, 1);
console.log('ALL OK'); process.exit(0);
