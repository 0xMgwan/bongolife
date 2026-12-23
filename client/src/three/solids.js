// Where the buildings are: a light grid of boxes used to keep the camera out of walls, stop players
// walking through houses, and keep grass from growing indoors.
const CELL = 16;
const sources = new Map(); // name -> [{ x1, x2, z1, z2, h }]
let grid = null;

export function setSolids(name, boxes) { sources.set(name, boxes); grid = null; }
export const solidBox = (x, z, w, d, h) => ({ x1: x - w / 2, x2: x + w / 2, z1: z - d / 2, z2: z + d / 2, h });

function build() {
  grid = new Map();
  for (const list of sources.values()) for (const b of list) {
    for (let i = Math.floor(b.x1 / CELL); i <= Math.floor(b.x2 / CELL); i++) for (let j = Math.floor(b.z1 / CELL); j <= Math.floor(b.z2 / CELL); j++) {
      const k = `${i},${j}`;
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(b);
    }
  }
}
/** Height of the building at a spot, or 0 for open ground. */
export function heightAt(x, z, pad = 0) {
  if (!grid) build();
  const c = grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
  let h = 0;
  if (c) for (const b of c) if (b.h > h && x > b.x1 - pad && x < b.x2 + pad && z > b.z1 - pad && z < b.z2 + pad) h = b.h;
  return h;
}
/** True inside a building you can't walk through (landmark places are `soft`: you may walk up to and into them). */
export function walled(x, z, pad = 0.35) {
  if (!grid) build();
  const c = grid.get(`${Math.floor(x / CELL)},${Math.floor(z / CELL)}`);
  return !!c && c.some((b) => !b.soft && x > b.x1 - pad && x < b.x2 + pad && z > b.z1 - pad && z < b.z2 + pad);
}
/** How far you can look from (x, y, z) along a unit direction before hitting a building (max `far`). */
export function clearance(x, y, z, dx, dy, dz, far) {
  for (let t = 1.2; t < far; t += 0.6) if (heightAt(x + dx * t, z + dz * t, 0.35) > y + dy * t) return Math.max(1.6, t - 0.9);
  return far;
}
