import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  WATER, LAND_PATCHES, BRIDGES, BEACHES, ROADS, PLACES, PLOTS, BILLBOARDS, DISTRICTS, WORLD_SIZE,
  isWater, onRoad, buildingById, fmtShort, randomAppearance, AD_ROTATE_SECONDS, CITIES,
  cityAt, LANDMARKS,
} from '@shared/world.js';
import { mat, geo, emojiTexture, labelTexture, bubbleTexture, windowTexture, adTexture, mapLabelTexture, surfaceMat, tiledPlane, plasterMat } from './textures.js';
import { Vehicle, Boat, Plane, Car, BodaRider, Headlights } from './Vehicle.jsx';
import { Avatar } from './Avatar.jsx';
import { DetailedDistricts, zoneOf, ZONES, districtGlass, facadeBox, districtMat } from './Districts.jsx';
import { houseMat, towerGlowMat, Streets, RoofTanks, LedScreens, StreetNames, shopGlassMat, neonMat, track, cityNight } from './CityDecor.jsx';
import { L, loc } from '../i18n.js';
import { trafficCars, local } from '../net.js';
import { useStore } from '../store.js';
import { lit, weather } from './gfx.js';
import { oceanMat, Trees, Grass, Plant } from './Nature.jsx';
import { SunShadows } from './Sky.jsx';
import { setSolids, solidBox, heightAt } from './solids.js';

const GRASS = '#c7dca6';
const PAD = '#eceee6';
const SAND = '#f3e3b5';

function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rectOf = (pos, size, pad = 0) => ({ x1: pos[0] - size[0] / 2 - pad, x2: pos[0] + size[0] / 2 + pad, z1: pos[1] - size[1] / 2 - pad, z2: pos[1] + size[1] / 2 + pad });
const inR = (r, x, z) => x >= r.x1 && x <= r.x2 && z >= r.z1 && z <= r.z2;

// Areas the procedural filler must avoid.
const RESERVED = [
  ...PLACES.map((p) => rectOf(p.pos, p.size, 5)),
  ...PLOTS.map((p) => rectOf(p.pos, [p.size, p.size], 2.5)),
  ...BILLBOARDS.map((b) => rectOf(b.pos, [6, 6])),
  ...LANDMARKS.filter((l) => l.size).map((l) => rectOf(l.pos, l.size, 2)),
  ...BEACHES,
  ...BRIDGES.map((b) => ({ x1: b.x1 - 4, x2: b.x2 + 4, z1: b.z1 - 4, z2: b.z2 + 4 })),
];
const isReserved = (x, z, pad = 0) => RESERVED.some((r) => x >= r.x1 - pad && x <= r.x2 + pad && z >= r.z1 - pad && z <= r.z2 + pad);

// ------------------------------------------------------------ terrain
function Terrain({ onGround, mapMode }) {
  const handle = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    onGround?.([e.point.x, e.point.z]);
  };
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} geometry={tiledPlane(WORLD_SIZE + 200, WORLD_SIZE + 200, 10)} material={surfaceMat('grass', GRASS)} onClick={handle} />
      {WATER.map((w) => (
        <mesh key={w.id} rotation={[-Math.PI / 2, 0, 0]} position={[(w.x1 + w.x2) / 2, 0.03, (w.z1 + w.z2) / 2]} material={oceanMat('dar')} onClick={handle}>
          <planeGeometry args={[w.x2 - w.x1, w.z2 - w.z1]} />
        </mesh>
      ))}
      {/* beyond the world edge: ocean everywhere east */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[260, 0.02, 0]} material={oceanMat('dar')}>
        <planeGeometry args={[200, 600]} />
      </mesh>
      {LAND_PATCHES.map((l) => (
        <mesh key={l.id} rotation={[-Math.PI / 2, 0, 0]} position={[(l.x1 + l.x2) / 2, 0.05, (l.z1 + l.z2) / 2]} geometry={tiledPlane(l.x2 - l.x1, l.z2 - l.z1, 10)} material={surfaceMat('grass', GRASS)} onClick={handle} />
      ))}
      {BEACHES.map((b) => (
        <mesh key={b.id} rotation={[-Math.PI / 2, 0, 0]} position={[(b.x1 + b.x2) / 2, 0.07, (b.z1 + b.z2) / 2]} geometry={tiledPlane(b.x2 - b.x1, b.z2 - b.z1, 6)} material={surfaceMat('sand', SAND)} onClick={handle} />
      ))}
      {BRIDGES.map((b) => (
        <group key={b.id}>
          <mesh position={[(b.x1 + b.x2) / 2, 0.5, (b.z1 + b.z2) / 2]} geometry={geo('box', b.x2 - b.x1, 0.6, b.z2 - b.z1)} material={mat('#9ca3af')} onClick={handle} />
          {[b.x1, b.x2].map((x) => (
            <mesh key={x} position={[x, 1.3, (b.z1 + b.z2) / 2]} geometry={geo('box', 0.3, 1, b.z2 - b.z1)} material={mat('#e5e7eb')} />
          ))}
          {[b.x1 + 1, b.x2 - 1].map((x) => (
            <group key={'t' + x}>
              <mesh position={[x, 5, (b.z1 + b.z2) / 2]} geometry={geo('box', 0.6, 9, 0.6)} material={mat('#f1f5f9')} />
            </group>
          ))}
        </group>
      ))}
      {mapMode && <WaterText />}
    </group>
  );
}

function FlatText({ text, pos, size = 6, color = 'rgba(255,255,255,.55)' }) {
  const { texture, aspect } = useMemo(() => labelTexture(text, { bg: 'rgba(0,0,0,0)', fg: color, size: 64, bold: 800 }), [text, color]);
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[pos[0], 0.09, pos[1]]}>
      <planeGeometry args={[size * aspect, size]} />
      <meshBasicMaterial map={texture} transparent depthWrite={false} />
    </mesh>
  );
}

function WaterText() {
  return (
    <>
      <FlatText text={L('BAHARI YA HINDI', 'INDIAN OCEAN')} pos={[125, 10]} size={9} />
      <FlatText text="DAR ES SALAAM" pos={[65, 48]} size={6} />
    </>
  );
}

// ---------------------------------------------------- other cities
/** Ground, sea, beaches, buildings and landmarks for Zanzibar and Arusha. */
const CityGround = memo(function CityGround({ city, onGround }) {
  const [cx, cz] = city.center;
  const h = city.half;
  const handle = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    onGround?.([e.point.x, e.point.z]);
  };
  const land = city.land || [{ x1: -h, z1: -h, x2: h, z2: h }];
  return (
    <group>
      {city.land && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, 0.01, cz]} material={oceanMat(city.id)}>
          <planeGeometry args={[h * 2 + 400, h * 2 + 400]} />
        </mesh>
      )}
      {!city.land && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[cx, -0.02, cz]} material={mat('#9bb57d')}>
          <planeGeometry args={[h * 2 + 400, h * 2 + 400]} />
        </mesh>
      )}
      {land.map((r, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[cx + (r.x1 + r.x2) / 2, 0.04, cz + (r.z1 + r.z2) / 2]} geometry={tiledPlane(r.x2 - r.x1, r.z2 - r.z1, 10)} material={surfaceMat('grass', city.ground || GRASS)} onClick={handle} />
      ))}
      {(city.beaches || []).map((b, i) => (
        <mesh key={`b${i}`} rotation={[-Math.PI / 2, 0, 0]} position={[cx + (b.x1 + b.x2) / 2, 0.07, cz + (b.z1 + b.z2) / 2]} geometry={tiledPlane(b.x2 - b.x1, b.z2 - b.z1, 6)} material={surfaceMat('sand', SAND)} onClick={handle} />
      ))}
      <CityFiller city={city} />
      {city.id === 'aru' && <Mountains cx={cx} cz={cz} />}
      {city.id === 'znz' && <FlatText text={L('BAHARI YA HINDI', 'INDIAN OCEAN')} pos={[cx - 120, cz]} size={9} />}
      {city.id === 'pwa' && <FlatText text={L('BAHARI YA HINDI', 'INDIAN OCEAN')} pos={[cx + 140, cz]} size={9} />}
      {city.id === 'mwz' && <FlatText text={L('ZIWA VICTORIA', 'LAKE VICTORIA')} pos={[cx - 20, cz - 110]} size={9} />}
      <FlatText text={city.name.toUpperCase()} pos={[cx, cz + h - 12]} size={7} />
    </group>
  );
});

/** Kilimanjaro and Mount Meru on the horizon behind Arusha. */
function Mountains({ cx, cz }) {
  return (
    <group>
      <group position={[cx + 160, 0, cz - 230]}>
        <mesh geometry={geo('cone', 120, 70, 10)} material={mat('#6b7280')} position={[0, 35, 0]} />
        <mesh geometry={geo('cone', 38, 22, 10)} material={mat('#f8fafc')} position={[0, 59, 0]} />
      </group>
      <group position={[cx - 150, 0, cz - 210]}>
        <mesh geometry={geo('cone', 80, 55, 9)} material={mat('#57534e')} position={[0, 27, 0]} />
        <mesh geometry={geo('cone', 20, 12, 9)} material={mat('#e7e5e4')} position={[0, 49, 0]} />
      </group>
    </group>
  );
}

/** Procedural buildings & trees for a city: Stone Town is dense coral-white, Arusha leafy with acacias. */
const CityFiller = memo(function CityFiller({ city }) {
  const data = useMemo(() => {
    const r = rng(city.id === 'znz' ? 777 : 909);
    const houses = [];
    const trees = [];
    const palms = [];
    const [cx, cz] = city.center;
    const step = 8.5;
    const half = city.half - 6;
    const ZCOL = ['#f5f5f4', '#fef3c7', '#fde68a', '#fed7aa', '#e7e5e4', '#fecaca'];
    const ACOL = ['#f5f5f4', '#fde68a', '#d6d3d1', '#fecaca', '#bfdbfe', '#e9d5ff'];
    for (let x = -half; x <= half; x += step)
      for (let z = -half; z <= half; z += step) {
        const jx = cx + x + (r() - 0.5) * 3;
        const jz = cz + z + (r() - 0.5) * 3;
        if (isWater(jx, jz) || isWater(jx + 4, jz) || isWater(jx - 4, jz) || isWater(jx, jz + 4) || isWater(jx, jz - 4)) continue;
        if (onRoad(jx, jz, 4) || isReserved(jx, jz, 1)) {
          if (!onRoad(jx, jz, 1.2) && !isReserved(jx, jz, 4) && r() < 0.25) (city.id === 'znz' || (city.id === 'pwa' && x > 25) ? palms : trees).push([jx, jz, 0.8 + r() * 0.6]);
          continue;
        }
        const stone = city.id === 'znz' && x < -10 && z > -70 && z < 60;
        const cbd = city.id === 'aru' && Math.abs(x) < 50 && Math.abs(z) < 50;
        const industrial = city.id === 'pwa' && x < 25;
        const p = r();
        if (industrial && p < 0.55) {
          // sheds and warehouses
          houses.push({ x: jx, z: jz, w: 6 + r() * 3, d: 5 + r() * 3, h: 3 + r() * 3, c: ['#cbd5e1', '#94a3b8', '#e2e8f0', '#a8a29e'][Math.floor(r() * 4)], shed: true });
          continue;
        }
        if (p < (stone ? 0.85 : cbd ? 0.7 : 0.35)) {
          const w = 4 + r() * 3;
          const d = 4 + r() * 3;
          houses.push({ x: jx, z: jz, w, d, h: stone ? 4 + r() * 6 : cbd ? 3 + r() * 7 : 2.4 + r() * 2.6, c: (city.id === 'znz' ? ZCOL : ACOL)[Math.floor(r() * 6)] });
        } else if (p < 0.85 && !isReserved(jx, jz, 4)) (city.id === 'znz' || (city.id === 'pwa' && x > 25) ? palms : trees).push([jx, jz, 0.7 + r() * 0.5]);
      }
    return { houses, trees, palms };
  }, [city]);
  const { trees, palms } = data;
  const houses = useMemo(() => data.houses.filter((h) => !zoneOf(h.x, h.z)), [data]);
  const stone = useMemo(() => (city.id === 'znz' ? zoneLots(['stonetown']) : []), [city.id]);
  const acacia = city.id === 'aru';
  useMemo(() => setSolids(city.id, [...houseBoxes(houses), ...lotBoxes(stone)]), [city.id, houses, stone]);
  return (
    <group>
      <Instanced items={houses} geometry={unitBox} material={houseMat} transform={(h) => ({ pos: [h.x, 0, h.z], scale: [h.w, h.h, h.d], color: h.c })} />
      <Instanced items={houses} geometry={unitBox} material={roofMat} transform={(h) => ({ pos: [h.x, h.h, h.z], scale: [h.w + 0.4, 0.35, h.d + 0.4], color: h.shed ? ['#1d4ed8', '#15803d', '#b91c1c', '#64748b'][Math.abs(Math.round(h.x + h.z)) % 4] : city.id === 'znz' ? '#b45309' : '#9ca3af' })} />
      <RoofTanks houses={houses} />
      {stone.length > 0 && <DetailedDistricts items={stone} faceOf={faceOf} />}
      <Trees items={trees} kind={acacia ? 'acacia' : 'mango'} />
      <Trees items={palms} kind="palm" />
    </group>
  );
});

// -------------------------------------------------------------- roads
function Roads({ onGround }) {
  const handle = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    onGround?.([e.point.x, e.point.z]);
  };
  return (
    <group>
      {ROADS.map(([x1, z1, x2, z2, w], i) => {
        const horiz = z1 === z2;
        const len = horiz ? Math.abs(x2 - x1) : Math.abs(z2 - z1);
        const cx = (x1 + x2) / 2;
        const cz = (z1 + z2) / 2;
        return (
          <group key={i}>
            <mesh position={[cx, 0.08, cz]} rotation={[-Math.PI / 2, 0, horiz ? 0 : Math.PI / 2]} geometry={tiledPlane(len, w, 7)} material={surfaceMat('tarmac', '#9aa0a8')} onClick={handle} />
            <RoadLine cx={cx} cz={cz} len={len} horiz={horiz} />
          </group>
        );
      })}
    </group>
  );
}

const dashMats = new Map();
const dashMat = (t) => dashMats.get(t) || (dashMats.set(t, weather(lit({ map: t, transparent: true, opacity: 0.8, depthWrite: false }), 'tarmac')), dashMats.get(t));
const dashCache = new Map();
function RoadLine({ cx, cz, len, horiz }) {
  const tex = useMemo(() => {
    const n = Math.round(len / 6);
    if (dashCache.has(n)) return dashCache.get(n);
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 4;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, 34, 4);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.repeat.set(n, 1);
    dashCache.set(n, t);
    return t;
  }, [len]);
  return (
    <mesh position={[cx, 0.1, cz]} rotation={[-Math.PI / 2, 0, horiz ? 0 : Math.PI / 2]}>
      <planeGeometry args={[len, 0.25]} />
      <primitive object={dashMat(tex)} attach="material" />
    </mesh>
  );
}

// -------------------------------------------------- procedural filler
// Realistic Dar walls: whites, creams and soft pastels; roofs in terracotta, blue and green iron sheets.
const HOUSE_COLORS = ['#f5f0e6', '#efe6d2', '#e8dcc4', '#f3e9dc', '#dfe7ee', '#f0e0c8', '#e9e4d8', '#f6efe1', '#fde7c8', '#e3f0e6', '#f7dfd4', '#fff7e8'];
const ROOF_COLORS = ['#b5452f', '#c2553a', '#9a3b2c', '#a14b33', '#3b6ea5', '#2f7d5b', '#b85c38', '#8f3a2a', '#c96a45', '#4b5563'];
const TOWER_COLORS = ['#cbd5e1', '#bae6fd', '#e2e8f0', '#a5b4fc', '#94a3b8'];

function useFiller() {
  return useMemo(() => {
    const r = rng(20261006);
    const houses = [];
    const towers = [];
    const trees = [];
    const palms = [];
    const step = 8.5;
    const half = WORLD_SIZE / 2 - 4;
    for (let x = -half; x <= half; x += step)
      for (let z = -half; z <= half; z += step) {
        const jx = x + (r() - 0.5) * 3;
        const jz = z + (r() - 0.5) * 3;
        if (isWater(jx, jz) || isWater(jx + 4, jz) || isWater(jx - 4, jz) || isWater(jx, jz + 4) || isWater(jx, jz - 4)) {
          continue;
        }
        if (onRoad(jx, jz, 4) || isReserved(jx, jz, 1)) {
          if (!onRoad(jx, jz, 1.2) && !isReserved(jx, jz, 4) && r() < 0.25) (jx > 60 ? palms : trees).push([jx, jz, 0.8 + r() * 0.6]);
          continue;
        }
        const posta = jx > 32 && jx < 74 && jz > -44 && jz < 34;
        const dense = posta || (jx > -20 && jx < 30 && jz > -44 && jz < 34) || (jx > -110 && jx < -55 && jz > -90 && jz < -45);
        const p = r();
        if (p < (dense ? 0.78 : 0.5)) {
          const w = 4 + r() * 3;
          const d = 4 + r() * 3;
          if (posta && r() < 0.7) towers.push({ x: jx, z: jz, w: w + 1, d: d + 1, h: 10 + r() * 22, c: TOWER_COLORS[Math.floor(r() * TOWER_COLORS.length)] });
          else houses.push({ x: jx, z: jz, w, d, h: dense ? 3 + r() * 6 : 2.4 + r() * 2.6, c: HOUSE_COLORS[Math.floor(r() * HOUSE_COLORS.length)], pitched: r() < (dense ? 0.3 : 0.75), rc: ROOF_COLORS[Math.floor(r() * ROOF_COLORS.length)] });
        } else if (p < 0.8 && !isReserved(jx, jz, 4)) (jx > 60 || jz > 54 ? palms : trees).push([jx, jz, 0.7 + r() * 0.5]);
      }
    return { houses, towers, trees, palms };
  }, []);
}

function Instanced({ items, geometry, material, transform }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const p = new THREE.Vector3();
    const c = new THREE.Color();
    items.forEach((it, i) => {
      const t = transform(it);
      p.set(...t.pos);
      s.set(...t.scale);
      q.setFromEuler(new THREE.Euler(0, t.rot || 0, 0));
      m.compose(p, q, s);
      ref.current.setMatrixAt(i, m);
      if (t.color) ref.current.setColorAt(i, c.set(t.color));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [items, transform]);
  return <instancedMesh ref={ref} args={[geometry, material, items.length]} frustumCulled={false} />;
}

const NEON_PINK = new THREE.MeshBasicMaterial({ color: '#ec4899' });
const NEON_BLUE = new THREE.MeshBasicMaterial({ color: '#3b82f6' });
const NEON_CYAN = new THREE.MeshBasicMaterial({ color: '#22d3ee' });
const unitBox = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
const whiteMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
const towerMat = new THREE.MeshLambertMaterial({ color: '#ffffff' });
const roofMat = weather(lit({ color: '#ffffff', roughness: 0.7 }), 'roof');
// Four-sided hip roof (the classic Dar iron-sheet roof), base at y=0, apex at y=1.
const hipRoofGeo = new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).toNonIndexed().rotateY(Math.PI / 4).translate(0, 0.5, 0);
hipRoofGeo.computeVertexNormals(); // flat faces, so the iron sheets' ridges run straight

// ------------------------------------------------------- painted wall ads
// Hand-painted adverts on walls facing the main roads, Tinga-Tinga style (all brands made up).
const MURALS = [
  ['BONGO COLA', 'Baridi kabisa!', '#dc2626', '#ffffff', '🥤'],
  ['PESA SIMU', 'Tuma · Toa · Lipa', '#1d4ed8', '#fde047', '📱'],
  ['CHIPSI MAYAI', 'TSh 2,000 tu', '#f97316', '#ffffff', '🍟'],
  ['KINYOZI WA KISASA', 'Unyoaji · Saluni', '#16a34a', '#ffffff', '💈'],
  ['DUKA LA DAWA', 'Afya kwanza', '#ffffff', '#15803d', '💊'],
  ['UNGA SEMBE BORA', 'Ugali mtamu', '#facc15', '#7c2d12', '🌽'],
  ['BIA BARIDI', 'Hapa hapa!', '#b45309', '#fef3c7', '🍺'],
  ['BONGO TEL', 'Vocha hapa', '#7c3aed', '#ffffff', '📶'],
  ['MAFUTA YA ALIZETI', 'Safi kwa afya', '#fde047', '#166534', '🌻'],
  ['SABUNI YA MCHE', 'Usafi ni afya', '#0ea5e9', '#ffffff', '🧼'],
  ['MAMA NTILIE', 'Wali · Maharage', '#db2777', '#ffffff', '🍛'],
  ['BAJAJI KWA SIMU', 'Piga, tunafika', '#111827', '#facc15', '🛺'],
];
const muralCache = new Map();
function muralMat(i) {
  if (muralCache.has(i)) return muralCache.get(i);
  const [title, sub, bg, fg, emoji] = MURALS[i];
  const c = document.createElement('canvas');
  c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, 512, 256);
  // painted border + stripes
  x.strokeStyle = fg; x.lineWidth = 14; x.strokeRect(12, 12, 488, 232);
  x.fillStyle = fg; x.globalAlpha = 0.18;
  for (let k = 0; k < 6; k++) x.fillRect(0, 30 + k * 40, 512, 8);
  x.globalAlpha = 1;
  x.font = '120px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
  x.textBaseline = 'middle';
  x.fillText(emoji, 34, 128);
  x.fillStyle = fg;
  x.font = '900 64px "Archivo Variable","Archivo","Arial Narrow",sans-serif';
  x.fillText(title, 176, 104, 312);
  x.font = '700 34px "Plus Jakarta Sans",sans-serif';
  x.fillText(sub, 178, 172, 312);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const m = weather(lit({ map: tex, roughness: 0.8 }), 'wall');
  muralCache.set(i, m);
  return m;
}
const muralGeo = new THREE.PlaneGeometry(1, 1);
const Murals = memo(function Murals() {
  const { houses: all } = useFiller();
  const houses = useMemo(() => all.filter((h) => !zoneOf(h.x, h.z)), [all]);
  const items = useMemo(() => {
    const out = [];
    let n = 0;
    for (const h of houses) {
      if (h.h < 2.8) continue;
      // The nearest road decides which wall faces the street.
      let best = null;
      for (const [x1, z1, x2, z2, w] of ROADS) {
        const horiz = z1 === z2;
        const inside = horiz ? h.x > Math.min(x1, x2) && h.x < Math.max(x1, x2) : h.z > Math.min(z1, z2) && h.z < Math.max(z1, z2);
        if (!inside) continue;
        const d = horiz ? z1 - h.z : x1 - h.x;
        if (Math.abs(d) < 15 && (!best || Math.abs(d) < Math.abs(best.d))) best = { horiz, d };
      }
      if (!best || n++ % 3 === 2) continue;
      const fw = (best.horiz ? h.w : h.d) * 0.86;
      const fh = Math.min(h.h * 0.62, fw * 0.5);
      const s = Math.sign(best.d);
      const pos = best.horiz ? [h.x, h.h * 0.52, h.z + s * (h.d / 2 + 0.04)] : [h.x + s * (h.w / 2 + 0.04), h.h * 0.52, h.z];
      const ry = best.horiz ? (s > 0 ? 0 : Math.PI) : s > 0 ? Math.PI / 2 : -Math.PI / 2;
      out.push({ pos, ry, w: fw, h: fh, i: (out.length * 5) % MURALS.length });
      if (out.length >= 80) break;
    }
    return out;
  }, [houses]);
  return items.map((m, k) => <mesh key={k} geometry={muralGeo} material={muralMat(m.i)} position={m.pos} rotation={[0, m.ry, 0]} scale={[m.w, m.h, 1]} />);
});

// Daladala route boards: the destinations painted along both sides.
const ROUTES = ['KARIAKOO – MASAKI', 'POSTA – UBUNGO', 'MBEZI – KIVUKONI', 'TEMEKE – MWENGE', 'GONGO LA MBOTO – POSTA', 'SINZA – KARIAKOO', 'TEGETA – POSTA', 'BUGURUNI – MASAKI'];
const routeCache = new Map();
function routeMat(i) {
  if (!routeCache.has(i)) {
    const { texture } = labelTexture(ROUTES[i % ROUTES.length], { bg: '#111827', fg: '#fde047', size: 46, bold: 900 });
    routeCache.set(i, new THREE.MeshBasicMaterial({ map: texture, side: THREE.DoubleSide }));
  }
  return routeCache.get(i);
}
function RouteBoard({ i }) {
  const m = routeMat(i);
  return (
    <group>
      <mesh geometry={muralGeo} material={m} position={[0, 2.58, 0]} rotation={[0, Math.PI / 2, 0]} scale={[4.2, 0.5, 1]} />
      <mesh geometry={geo('box', 0.08, 0.3, 4.4)} material={mat('#111827')} position={[0, 2.29, 0]} />
    </group>
  );
}

/** Dense, regular lots for the detailed districts (city blocks between the roads, around plots and places). */
function zoneLots(only = null) {
  const r = rng(77);
  const out = [];
  const spec = {
    kariakoo: { step: 8.4, s: [6.4, 7.4], fill: 0.95 }, posta: { step: 10, s: [6.5, 8.5], fill: 0.9 }, masaki: { step: 9.5, s: [6, 7.4], fill: 0.85 },
    sinza: { step: 8.6, s: [5.6, 7], fill: 0.9 }, mlimani: { step: 9.5, s: [6.5, 8], fill: 0.8 }, kigamboni: { step: 10, s: [6, 7.5], fill: 0.7 }, stonetown: { step: 7.2, s: [5.6, 6.6], fill: 0.95 },
  };
  for (const [zone, Z] of Object.entries(ZONES)) {
    if (only && !only.includes(zone)) continue;
    const sp = spec[zone];
    for (let x = Z.x1 + sp.step / 2; x <= Z.x2; x += sp.step)
      for (let z = Z.z1 + sp.step / 2; z <= Z.z2; z += sp.step) {
        if (r() > sp.fill) continue;
        const w = sp.s[0] + r() * (sp.s[1] - sp.s[0]);
        const d = sp.s[0] + r() * (sp.s[1] - sp.s[0]);
        const half = Math.max(w, d) / 2;
        const ok = !isReserved(x, z, half + 0.6) && !onRoad(x, z, half + 0.9) && ![[1, 1], [1, -1], [-1, 1], [-1, -1]].some(([a, b]) => isWater(x + a * half, z + b * half));
        if (!ok) continue;
        out.push({ x, z, w, d, tower: zone === 'posta' && r() < 0.72, h: 14 + r() * 28 });
      }
  }
  return out;
}

/** Rotation that turns a building's front (+z) towards its nearest road. */
function faceOf(x, z) {
  let best = null;
  for (const [x1, z1, x2, z2] of ROADS) {
    const horiz = z1 === z2;
    const inside = horiz ? x > Math.min(x1, x2) - 4 && x < Math.max(x1, x2) + 4 : z > Math.min(z1, z2) - 4 && z < Math.max(z1, z2) + 4;
    if (!inside) continue;
    const dd = horiz ? z1 - z : x1 - x;
    if (!best || Math.abs(dd) < Math.abs(best.dd)) best = { horiz, dd };
  }
  if (!best) return 0;
  return best.horiz ? (best.dd > 0 ? 0 : Math.PI) : best.dd > 0 ? Math.PI / 2 : -Math.PI / 2;
}

/** Tell the camera and the player's feet where these buildings are. */
const lotBoxes = (lots) => lots.map((b) => { const side = Math.abs(Math.sin(faceOf(b.x, b.z))) > 0.5; return solidBox(b.x, b.z, side ? b.d : b.w, side ? b.w : b.d, b.tower ? b.h : 7); });
const houseBoxes = (list) => list.map((b) => solidBox(b.x, b.z, b.w, b.d, b.h + (b.pitched ? Math.max(1.1, Math.min(b.w, b.d) * 0.36) : 0.4)));
const OPEN_AIR = new Set(['beach', 'ferry', 'market', 'gesti', 'waterpark', 'golf', 'slipway', 'stage', 'karting', 'port', 'yard', 'farm', 'forest', 'safari', 'mountain', 'stadium', 'monument', 'grill', 'terminal', 'airport']);
// Landmark places only steer the camera: people walk up to (and into) them.
setSolids('landmarks', LANDMARKS.filter((l) => l.size).map((l) => ({ ...solidBox(l.pos[0], l.pos[1], l.size[0] * 0.8, l.size[1] * 0.8, l.kind === 'statue' ? 4 : 18), soft: true })));
setSolids('places', PLACES.filter((p) => !OPEN_AIR.has(p.type)).map((p) => ({ ...solidBox(p.pos[0], p.pos[1], p.size[0] * 0.86, p.size[1] * 0.86, p.h), soft: true })));

const Filler = memo(function Filler() {
  const all = useFiller();
  const { trees, palms } = all;
  // Posta, Kariakoo and Masaki get detailed, hand-shaped buildings instead of plain boxes.
  const houses = useMemo(() => all.houses.filter((h) => !zoneOf(h.x, h.z)), [all]);
  const towers = useMemo(() => all.towers.filter((h) => !zoneOf(h.x, h.z)), [all]);
  const detailed = useMemo(() => zoneLots(['kariakoo', 'posta', 'masaki', 'sinza', 'mlimani', 'kigamboni']), []);
  useMemo(() => setSolids('dar', [...houseBoxes(houses), ...houseBoxes(towers), ...lotBoxes(detailed)]), [houses, towers, detailed]);
  const flat = useMemo(() => houses.filter((h) => !h.pitched), [houses]);
  const pitched = useMemo(() => houses.filter((h) => h.pitched), [houses]);
  return (
    <group>
      <Instanced items={houses} geometry={unitBox} material={houseMat} transform={(h) => ({ pos: [h.x, 0, h.z], scale: [h.w, h.h, h.d], color: h.c })} />
      <Instanced items={flat} geometry={unitBox} material={roofMat} transform={(h) => ({ pos: [h.x, h.h, h.z], scale: [h.w + 0.4, 0.35, h.d + 0.4], color: '#9ca3af' })} />
      <Instanced items={pitched} geometry={unitBox} material={roofMat} transform={(h) => ({ pos: [h.x, h.h, h.z], scale: [h.w + 0.7, 0.18, h.d + 0.7], color: h.rc })} />
      <Instanced items={pitched} geometry={hipRoofGeo} material={roofMat} transform={(h) => ({ pos: [h.x, h.h + 0.18, h.z], scale: [h.w * 1.12, Math.max(1.1, Math.min(h.w, h.d) * 0.36), h.d * 1.12], color: h.rc })} />
      <RoofTanks houses={flat} />
      <DetailedDistricts items={detailed} faceOf={faceOf} />
      <Instanced items={towers} geometry={unitBox} material={towerGlowMat} transform={(h) => ({ pos: [h.x, 0, h.z], scale: [h.w, h.h, h.d], color: h.c })} />
      <Instanced items={towers} geometry={unitBox} material={roofMat} transform={(h) => ({ pos: [h.x, h.h, h.z], scale: [h.w + 0.3, 0.5, h.d + 0.3], color: '#64748b' })} />
      <LedScreens towers={towers} />
      <Trees items={trees} kind="mango" />
      <Trees items={palms} kind="palm" />
    </group>
  );
});

// -------------------------------------------------------------- places
function Sign({ text, w, y, z, bg = '#ffffff', fg = '#111827' }) {
  const { texture, aspect } = useMemo(() => labelTexture(text, { bg, fg, size: 44 }), [text, bg, fg]);
  const h = Math.min(1.6, (w * 0.9) / aspect);
  return (
    <mesh position={[0, y, z]}>
      <planeGeometry args={[h * aspect, h]} />
      <primitive object={signMat(texture)} attach="material" />
    </mesh>
  );
}
// Painted signs are bright by day and only softly lit at night.
const signMats = new Map();
const SIGN_DAY = new THREE.Color('#ffffff');
const SIGN_NIGHT = new THREE.Color('#a39c90');
function signMat(texture) {
  if (!signMats.has(texture)) {
    const m = new THREE.MeshBasicMaterial({ map: texture, transparent: true });
    m.color.copy(SIGN_DAY).lerp(SIGN_NIGHT, cityNight.v);
    signMats.set(texture, track(m, 'color', 1, { day: SIGN_DAY, night: SIGN_NIGHT }));
  }
  return signMats.get(texture);
}

function Box({ w, h, d, color, y = 0, x = 0, z = 0, m }) {
  // Big surfaces (walls) get a plaster grain; small trims stay flat colour.
  return <mesh geometry={unitBox} material={m || (w * h > 12 || d * h > 12 ? plasterMat(color) : mat(color))} position={[x, y, z]} scale={[w, h, d]} />;
}

function Umbrella({ x, z, c }) {
  return (
    <group position={[x, 0, z]}>
      <mesh geometry={geo('cyl', 0.06, 0.06, 2.4, 5)} material={mat('#e5e7eb')} position={[0, 1.2, 0]} />
      <mesh geometry={geo('cone', 1.4, 0.6, 8)} material={mat(c)} position={[0, 2.5, 0]} />
      <mesh geometry={geo('box', 0.7, 0.15, 1.6)} material={mat('#ffffff')} position={[1, 0.25, 0.3]} />
    </group>
  );
}

/** Kariakoo Market: the yellow hall with its inverted-umbrella roof, painted ad bands and stalls out front. */
function KariakooModel({ w, h, d }) {
  const cols = 5, rows = 3;
  const UMB = ['#ef4444', '#2563eb', '#f59e0b', '#16a34a', '#db2777', '#0ea5e9'];
  return (
    <group>
      <Box w={w} h={h} d={d} color="#fbbf24" />
      <Box w={w + 0.8} h={0.5} d={d + 0.8} color="#d97706" y={h} />
      {Array.from({ length: cols * rows }, (_, i) => {
        const x = -w / 2 + (w / cols) * ((i % cols) + 0.5);
        const z = -d / 2 + (d / rows) * (Math.floor(i / cols) + 0.5);
        return (
          <group key={i} position={[x, h + 0.5, z]}>
            <mesh geometry={geo('cyl', 0.25, 0.3, 1.2, 6)} material={mat('#fde68a')} position={[0, 0.6, 0]} />
            <mesh geometry={geo('cone', Math.min(w / cols, d / rows) * 0.46, 1.4, 10)} material={mat('#f59e0b')} position={[0, 1.9, 0]} rotation={[Math.PI, 0, 0]} />
          </group>
        );
      })}
      <Box w={w * 0.48} h={1.3} d={0.1} color="#dc2626" x={-w * 0.25} y={h - 1.6} z={d / 2 + 0.02} />
      <group position={[-w * 0.25, 0, 0]}><Sign text="BONGO COLA · LADHA HALISI" w={w * 0.44} y={h - 1.6} z={d / 2 + 0.1} bg="#dc2626" fg="#ffffff" /></group>
      <group position={[w * 0.25, 0, 0]}><Sign text="PESA SIMU · TUMA SASA" w={w * 0.42} y={h - 1.6} z={d / 2 + 0.1} bg="#1d4ed8" fg="#fde047" /></group>
      <Sign text="SOKO LA KARIAKOO" w={w * 0.5} y={h - 3.6} z={d / 2 + 0.1} bg="#ffffff" fg="#111827" />
      {[-0.42, -0.14, 0.14, 0.42].map((f, i) => <Box key={f} w={2.6} h={2.6} d={0.1} color="#3f2d0f" x={w * f} z={d / 2 + 0.02} />)}
      {Array.from({ length: 6 }, (_, i) => (
        <group key={i} position={[-w / 2 + 1.6 + i * ((w - 3.2) / 5), 0, d / 2 + 2.6]}>
          <mesh geometry={geo('cyl', 0.06, 0.06, 2.6, 5)} material={mat('#e5e7eb')} position={[0, 1.3, 0]} />
          <mesh geometry={geo('cone', 1.5, 0.6, 8)} material={mat(UMB[i % UMB.length])} position={[0, 2.75, 0]} />
          <Box w={1.8} h={0.8} d={0.9} color="#92400e" z={0.5} />
          {[0, 1, 2].map((k) => <mesh key={k} geometry={geo('sphere', 0.18, 7, 5)} material={mat(['#f97316', '#facc15', '#16a34a', '#dc2626'][(i + k) % 4])} position={[-0.5 + k * 0.5, 0.95, 0.5]} />)}
        </group>
      ))}
    </group>
  );
}

// ------------------------------------------------------------ crowds
// Cheap instanced crowds (a body + a head each) that make busy places feel packed.
const CROWD_SPOTS = [
  { id: 'kariakoo', n: 140, pad: 7 },
  { id: 'stendi', n: 50, pad: 5 },
  { id: 'posta', n: 40, pad: 5 },
  { id: 'ferry', n: 40, pad: 5 },
  { id: 'darajani', n: 45, pad: 5 },
  { id: 'forodhani', n: 35, pad: 5 },
  { id: 'maasai', n: 35, pad: 5 },
];
const CLOTHES = ['#a63a34', '#b98a3e', '#4c7a55', '#3b5f96', '#a34a6f', '#5f4a86', '#d9d6cf', '#2a2d33', '#5b8fa8', '#c9b45a', '#b2653a', '#4f8580', '#8a8f96', '#e2dccf'];
const SKINS = ['#3b2219', '#4a2c20', '#5c3826', '#704532', '#8a5a3c'];
// Three instanced parts: clothes (torso + sleeves), skin (head, neck, forearms) and darks (trousers, shoes, hair).
const crowdBody = mergeGeometries([
  new THREE.CapsuleGeometry(0.17, 0.36, 4, 10).scale(1.15, 1, 0.78).translate(0, 1.13, 0),
  ...[-1, 1].map((s) => new THREE.CapsuleGeometry(0.062, 0.2, 3, 6).rotateZ(s * 0.2).translate(s * 0.235, 1.22, 0)),
]);
const crowdHead = mergeGeometries([
  new THREE.SphereGeometry(0.112, 12, 10).scale(0.92, 1.18, 1).translate(0, 1.66, 0.01),
  new THREE.CylinderGeometry(0.05, 0.06, 0.12, 8).translate(0, 1.5, 0),
  ...[-1, 1].map((s) => new THREE.CapsuleGeometry(0.04, 0.24, 3, 6).rotateX(-0.45).translate(s * 0.27, 0.98, 0.07)),
]);
const crowdDark = mergeGeometries([
  ...[-1, 1].map((s) => new THREE.CapsuleGeometry(0.082, 0.62, 3, 7).translate(s * 0.095, 0.45, 0)),
  ...[-1, 1].map((s) => new THREE.SphereGeometry(0.08, 7, 5).scale(0.8, 0.6, 1.6).translate(s * 0.095, 0.05, 0.05)),
  new THREE.SphereGeometry(0.119, 12, 8, 0, 6.3, 0, 1.45).scale(0.95, 1.18, 1.02).translate(0, 1.675, -0.012),
]);
// Women in long kanga wraps with a headscarf: the skirt and scarf take the clothes colour.
const crowdWrap = mergeGeometries([
  crowdBody,
  new THREE.CylinderGeometry(0.17, 0.25, 0.86, 12, 1).translate(0, 0.5, 0),
  new THREE.SphereGeometry(0.128, 12, 9, 0, 6.3, 0, 1.75).scale(0.96, 1.16, 1.04).translate(0, 1.67, -0.02),
]);
const crowdFeet = mergeGeometries([-1, 1].map((s) => new THREE.SphereGeometry(0.075, 7, 5).scale(0.8, 0.6, 1.6).translate(s * 0.09, 0.05, 0.06)));
const crowdBodyMat = lit({ roughness: 0.9 });
const crowdHeadMat = lit({ roughness: 0.55 });
const DARKS = ['#1c2433', '#23201d', '#2b3648', '#3b2f26', '#141414', '#33373d'];
function Crowds() {
  const people = useCrowd();
  const [men, women] = useMemo(() => [people.filter((_, i) => i % 5 > 1), people.filter((_, i) => i % 5 <= 1)], [people]);
  return <><Crowd people={men} cloth={crowdBody} darks={crowdDark} /><Crowd people={women} cloth={crowdWrap} darks={crowdFeet} /></>;
}
function useCrowd() {
  return useMemo(() => {
    const r = rng(2024);
    const out = [];
    for (const { id, n, pad } of CROWD_SPOTS) {
      const p = PLACES.find((x) => x.id === id);
      if (!p) continue;
      const [w, d] = p.size;
      let tries = 0;
      for (let k = 0; k < n && tries < n * 12; tries++) {
        // Somewhere in a band around the building, never on the road or in the water.
        const side = r() * 4 | 0;
        const along = r() - 0.5;
        const out_ = 1.2 + r() * pad;
        const x = p.pos[0] + (side < 2 ? along * (w + pad) : (side === 2 ? -1 : 1) * (w / 2 + out_));
        const z = p.pos[1] + (side < 2 ? (side === 0 ? -1 : 1) * (d / 2 + out_) : along * (d + pad));
        if (onRoad(x, z, 0.6) || isWater(x, z)) continue;
        out.push({ x, z, ry: r() * Math.PI * 2, s: 0.92 + r() * 0.16, ph: r() * 6, c: CLOTHES[(r() * CLOTHES.length) | 0], k: SKINS[(r() * SKINS.length) | 0] });
        k++;
      }
    }
    return out;
  }, []);
}
function Crowd({ people, cloth, darks }) {
  const body = useRef();
  const head = useRef();
  const dark = useRef();
  useLayoutEffect(() => {
    const col = new THREE.Color();
    people.forEach((pp, i) => {
      body.current.setColorAt(i, col.set(pp.c));
      head.current.setColorAt(i, col.set(pp.k));
      dark.current.setColorAt(i, col.set(DARKS[i % DARKS.length]));
    });
    dark.current.instanceColor.needsUpdate = true;
    body.current.instanceColor.needsUpdate = true;
    head.current.instanceColor.needsUpdate = true;
  }, [people]);
  const m = useMemo(() => new THREE.Matrix4(), []);
  const q = useMemo(() => new THREE.Quaternion(), []);
  const v = useMemo(() => new THREE.Vector3(), []);
  const sc = useMemo(() => new THREE.Vector3(), []);
  const up = useMemo(() => new THREE.Vector3(0, 1, 0), []);
  useFrame(({ clock }) => {
    const t = clock.elapsedTime;
    people.forEach((pp, i) => {
      // A little sway and bounce, like people chatting and haggling.
      q.setFromAxisAngle(up, pp.ry + Math.sin(t * 0.6 + pp.ph) * 0.35);
      v.set(pp.x, 0.1 + Math.abs(Math.sin(t * 2.2 + pp.ph)) * 0.05, pp.z);
      sc.setScalar(pp.s);
      m.compose(v, q, sc);
      body.current.setMatrixAt(i, m);
      head.current.setMatrixAt(i, m);
      dark.current.setMatrixAt(i, m);
    });
    dark.current.instanceMatrix.needsUpdate = true;
    body.current.instanceMatrix.needsUpdate = true;
    head.current.instanceMatrix.needsUpdate = true;
  });
  return (
    <group>
      <instancedMesh ref={body} args={[cloth, crowdBodyMat, people.length]} frustumCulled={false} />
      <instancedMesh ref={head} args={[crowdHead, crowdHeadMat, people.length]} frustumCulled={false} />
      <instancedMesh ref={dark} args={[darks, crowdBodyMat, people.length]} frustumCulled={false} />
    </group>
  );
}

// ------------------------------------------------------------ landmarks
const GLASS_A = mat('#7dd3fc', { roughness: 0.2 });
const GLASS_B = mat('#38bdf8');
function clockTex() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const x = cv.getContext('2d');
  x.fillStyle = '#fffbeb'; x.beginPath(); x.arc(64, 64, 60, 0, 7); x.fill();
  x.strokeStyle = '#111827'; x.lineWidth = 6; x.stroke();
  for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2; x.fillRect(64 + Math.sin(a) * 48 - 2, 64 - Math.cos(a) * 48 - 2, 5, 5); }
  x.lineWidth = 6; x.beginPath(); x.moveTo(64, 64); x.lineTo(64, 28); x.moveTo(64, 64); x.lineTo(90, 64); x.stroke();
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}
let CLOCK_MAT = null;
function LandmarkModel({ l }) {
  const [w, d] = l.size || [6, 6];
  switch (l.kind) {
    case 'statue': return (
      <group>
        <mesh geometry={geo('cyl', 2, 2.3, 0.6, 16)} material={mat('#9ca3af')} position={[0, 0.3, 0]} />
        <Box w={1.6} h={3} d={1.6} color="#e5e7eb" y={0.6} />
        <mesh geometry={geo('capsule', 0.4, 1.2, 4, 8)} material={mat('#57534e')} position={[0, 4.6, 0]} />
        <mesh geometry={geo('sphere', 0.32, 10, 8)} material={mat('#57534e')} position={[0, 5.7, 0]} />
        <mesh geometry={geo('cyl', 0.05, 0.05, 1.8, 5)} material={mat('#44403c')} position={[0.5, 5, 0.3]} rotation={[0.6, 0, 0]} />
      </group>
    );
    case 'clock': {
      CLOCK_MAT ||= new THREE.MeshBasicMaterial({ map: clockTex() });
      return (
        <group>
          <Box w={2.6} h={11} d={2.6} color="#f5f5f4" />
          <Box w={3} h={0.4} d={3} color="#d6d3d1" y={11} />
          {[0, 1, 2, 3].map((i) => <mesh key={i} geometry={geo('plane', 1.8, 1.8)} material={CLOCK_MAT} position={[Math.sin(i * Math.PI / 2) * 1.32, 9.3, Math.cos(i * Math.PI / 2) * 1.32]} rotation={[0, i * Math.PI / 2, 0]} />)}
          <mesh geometry={geo('cone', 1.6, 2.2, 4)} material={mat('#b45309')} position={[0, 12.5, 0]} rotation={[0, Math.PI / 4, 0]} />
        </group>
      );
    }
    case 'cathedral': return (
      <group>
        <Box w={w * 0.7} h={8} d={d} color="#f8fafc" />
        <mesh geometry={geo('cone', w * 0.45, 3.5, 4)} material={mat('#64748b')} position={[0, 9.7, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1, 1, d / w * 1.3]} />
        {[-1, 1].map((s) => (
          <group key={s} position={[s * w * 0.3, 0, d / 2 - 1.2]}>
            <Box w={2.2} h={13} d={2.2} color="#f1f5f9" />
            <mesh geometry={geo('cone', 1.5, 5, 8)} material={mat('#475569')} position={[0, 15.5, 0]} />
          </group>
        ))}
        <Box w={1.6} h={3.5} d={0.1} color="#7c2d12" z={d / 2 + 0.02} />
      </group>
    );
    case 'church': return (
      <group>
        <Box w={w * 0.75} h={6} d={d} color="#fefce8" />
        <mesh geometry={geo('cone', w * 0.55, 3, 4)} material={mat('#b91c1c')} position={[0, 7.5, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1, 1, d / w * 1.3]} />
        <group position={[0, 0, d / 2 - 1]}>
          <Box w={2.4} h={11} d={2.4} color="#fefce8" />
          <mesh geometry={geo('cone', 1.8, 4, 4)} material={mat('#b91c1c')} position={[0, 13, 0]} rotation={[0, Math.PI / 4, 0]} />
        </group>
      </group>
    );
    case 'torch': return (
      <group>
        <Box w={4} h={1} d={4} color="#d6d3d1" />
        <mesh geometry={geo('cyl', 0.6, 1.1, 12, 4)} material={mat('#f8fafc')} position={[0, 7, 0]} rotation={[0, Math.PI / 4, 0]} />
        <mesh geometry={geo('cone', 0.7, 1.6, 8)} material={neonMat('#f97316')} position={[0, 13.8, 0]} />
        <mesh geometry={geo('cone', 0.4, 1.1, 8)} material={neonMat('#facc15')} position={[0, 14, 0]} />
      </group>
    );
    case 'twin': return (
      <group>
        {[-1, 1].map((s) => (
          <group key={s} position={[s * w * 0.27, 0, 0]}>
            <mesh geometry={facadeBox(w * 0.4, 34, d * 0.8)} material={districtGlass()} castShadow />
            <Box w={w * 0.42} h={0.6} d={d * 0.82} color="#0f172a" y={34} />
            <mesh geometry={geo('cyl', 0.08, 0.08, 6, 5)} material={mat('#e5e7eb')} position={[0, 37, 0]} />
          </group>
        ))}
      </group>
    );
    case 'tower': return (
      <group>
        <mesh geometry={facadeBox(w * 0.8, 44, d * 0.8)} material={districtGlass()} castShadow />
        <mesh geometry={geo('cyl', w * 0.35, w * 0.45, 3, 8)} material={GLASS_B} position={[0, 45.5, 0]} />
        <mesh geometry={geo('cyl', 0.1, 0.1, 8, 5)} material={mat('#e5e7eb')} position={[0, 51, 0]} />
      </group>
    );
    case 'wonders': return (
      <group>
        <Box w={w} h={9} d={d} color="#f8fafc" />
        {Array.from({ length: 7 }, (_, i) => <mesh key={i} geometry={geo('cyl', 0.25, 0.25, 9, 8)} material={mat('#e7e5e4')} position={[-w / 2 + 0.6 + i * ((w - 1.2) / 6), 4.5, d / 2 + 0.8]} />)}
        <Box w={w + 0.4} h={0.4} d={d + 2} color="#d6d3d1" y={9} />
        <Box w={2.6} h={4} d={2.6} color="#f5f5f4" y={9.4} />
        <mesh geometry={geo('cone', 1.7, 1.6, 4)} material={mat('#16a34a')} position={[0, 14.2, 0]} rotation={[0, Math.PI / 4, 0]} />
      </group>
    );
    case 'fort': return (
      <group>
        {[[0, -d / 2, w, 1.2], [0, d / 2, w, 1.2], [-w / 2, 0, 1.2, d], [w / 2, 0, 1.2, d]].map(([x, z, ww, dd], i) => <Box key={i} w={ww} h={5} d={dd} color="#a16207" x={x} z={z} />)}
        {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz]) => <mesh key={sx + ',' + sz} geometry={geo('cyl', 1.3, 1.5, 7, 10)} material={mat('#92400e')} position={[sx * w / 2, 3.5, sz * d / 2]} />)}
        {Array.from({ length: 8 }, (_, i) => <Box key={i} w={0.6} h={0.7} d={1.2} color="#a16207" x={-w / 2 + 0.6 + i * ((w - 1.2) / 7)} y={5} z={d / 2} />)}
      </group>
    );
    case 'bridge': return (
      <group>
        <Box w={5} h={0.7} d={40} color="#e7e5e4" y={1.5} />
        <Box w={5.2} h={0.25} d={40} color="#374151" y={2.2} />
        {[-2.45, 2.45].map((x) => <Box key={x} w={0.18} h={0.6} d={40} color="#f8fafc" x={x} y={2.45} />)}
        {Array.from({ length: 9 }, (_, i) => <mesh key={'p' + i} geometry={geo('cyl', 0.45, 0.55, 1.6, 8)} material={mat('#d6d3d1')} position={[0, 0.6, -18 + i * 4.5]} />)}
        {Array.from({ length: 10 }, (_, i) => <mesh key={'l' + i} geometry={geo('sphere', 0.14, 6, 4)} material={neonMat('#fde68a')} position={[i % 2 ? 2.4 : -2.4, 3.2, -18 + i * 4]} />)}
        {[-10, 10].map((pz) => (
          <group key={pz} position={[0, 2.2, pz]}>
            {[-1, 1].map((s) => <mesh key={s} geometry={geo('box', 0.55, 13.5, 0.7)} material={mat('#f5e6f0')} position={[s * 1.6, 6.5, 0]} rotation={[0, 0, s * 0.2]} />)}
            <mesh geometry={geo('box', 1.2, 1.4, 0.9)} material={mat('#f5e6f0')} position={[0, 13.2, 0]} />
            <mesh geometry={geo('cone', 0.5, 1.4, 6)} material={neonMat('#a78bfa')} position={[0, 14.6, 0]} />
            {Array.from({ length: 10 }, (_, i) => {
              const dz = (i < 5 ? -1 : 1) * (2 + (i % 5) * 1.8);
              const len = Math.hypot(dz, 12);
              return [-1, 1].map((s) => <mesh key={i + '' + s} geometry={geo('box', 0.035, len, 0.035)} material={mat('#f1f5f9')} position={[s * 1.1, 0.3 + 6, dz / 2]} rotation={[Math.atan2(dz, 12), 0, 0]} />);
            })}
          </group>
        ))}
      </group>
    );
    case 'flyover': return (
      <group>
        <Box w={44} h={0.8} d={6} color="#d6d3d1" y={5} />
        <Box w={6} h={0.8} d={44} color="#cbd5e1" y={8} />
        {[-14, -5, 5, 14].map((x) => <Box key={x} w={1.2} h={5} d={1.2} color="#9ca3af" x={x} />)}
        {[-14, -5, 5, 14].map((z) => <Box key={'z' + z} w={1.2} h={8} d={1.2} color="#9ca3af" z={z} />)}
        <Box w={44} h={0.6} d={0.3} color="#facc15" y={5.8} z={3} />
        <Box w={44} h={0.6} d={0.3} color="#facc15" y={5.8} z={-3} />
      </group>
    );
    default: return null;
  }
}
const Landmarks = memo(function Landmarks({ cityId, mapMode }) {
  const toast = useStore((s) => s.toast);
  return LANDMARKS.filter((l) => l.city === cityId).map((l) => (
    <group key={l.id} position={[l.pos[0], 0.05, l.pos[1]]} onClick={(e) => { e.stopPropagation(); toast(`${l.emoji} ${l.name} — ${L(l.blurb[0], l.blurb[1])}`); }}>
      <LandmarkModel l={l} />
      {(mapMode || l.kind === 'bridge' || l.kind === 'flyover') && <Marker emoji={l.emoji} y={mapMode ? 18 : 12} label={l.name} pill={mapMode} tone="#e0f2fe" scale={2.6} />}
    </group>
  ));
});

function PlaceModel({ place, owner }) {
  const [w, d] = place.size;
  const h = place.h;
  const c = place.color;
  switch (place.type) {
    case 'beach':
      return (
        <group>
          {Array.from({ length: Math.floor(d / 6) }, (_, i) => (
            <Umbrella key={i} x={(i % 2 ? -1 : 1) * 1.5} z={-d / 2 + 3 + i * 6} c={['#ef4444', '#f59e0b', '#3b82f6', '#22c55e', '#ec4899'][i % 5]} />
          ))}
        </group>
      );
    case 'hospital':
      // White ward blocks with blue glazing, a red cross on the roof and over the door, an ambulance bay.
      return (
        <group>
          <Box w={w} h={h * 0.7} d={d} color="#f8fafc" />
          <Box w={w * 0.55} h={h} d={d * 0.8} color="#f1f5f9" x={-w * 0.18} z={-d * 0.05} />
          {[0.25, 0.48, 0.7].map((k) => <Box key={k} w={w + 0.1} h={0.7} d={d + 0.1} color="#7dd3fc" y={h * 0.7 * k} />)}
          {[0.4, 0.62, 0.84].map((k) => <Box key={`u${k}`} w={w * 0.55 + 0.1} h={0.7} d={d * 0.8 + 0.1} color="#7dd3fc" x={-w * 0.18} z={-d * 0.05} y={h * k} />)}
          {/* entrance canopy */}
          <Box w={6} h={0.3} d={3} color="#0f766e" y={3} z={d / 2 + 1.4} />
          {[-1, 1].map((k) => <Box key={k} w={0.25} h={3} d={0.25} color="#e2e8f0" x={k * 2.7} z={d / 2 + 2.7} />)}
          {/* red crosses */}
          <group position={[-w * 0.18, h + 0.9, -d * 0.05]}>
            <Box w={3} h={0.9} d={0.9} color="#dc2626" />
            <Box w={0.9} h={0.9} d={3} color="#dc2626" />
          </group>
          <group position={[w * 0.3, h * 0.7 - 1.6, d / 2 + 0.15]}>
            <Box w={1.8} h={0.5} d={0.1} color="#dc2626" y={0.65} />
            <Box w={0.5} h={1.8} d={0.1} color="#dc2626" />
          </group>
          <mesh geometry={geo('box', 1.4, 0.3, 0.4)} material={NEON_CYAN} position={[0, 3.5, d / 2 + 2.6]} />
          {/* ambulance */}
          <group position={[w / 2 + 3, 0.1, d / 2 + 1]} rotation={[0, Math.PI / 2, 0]}><Car body="boxy" color="#f8fafc" /></group>
          <mesh geometry={geo('box', 1.6, 0.08, 0.5)} material={mat('#dc2626')} position={[w / 2 + 3, 1.2, d / 2 + 1]} />
          <mesh geometry={geo('box', 0.9, 0.18, 0.35)} material={NEON_BLUE} position={[w / 2 + 3, 1.95, d / 2 + 1]} />
          <Sign text={loc(place)} w={w} y={h * 0.7 - 0.6} z={d / 2 + 0.25} bg="#0f766e" fg="#ffffff" />
        </group>
      );
    case 'police':
      return (
        <group>
          <Box w={w} h={h} d={d} color="#f8fafc" />
          <Box w={w + 0.4} h={1.2} d={d + 0.4} color="#1e3a8a" y={h - 1.2} />
          <Box w={3} h={2.6} d={0.2} color="#1e3a8a" z={d / 2} />
          <mesh geometry={geo('box', 1.2, 0.3, 0.4)} material={NEON_BLUE} position={[0, h + 0.3, d / 2 - 0.5]} />
          <group position={[w / 2 + 3, 0.1, d / 2 + 2]} rotation={[0, Math.PI / 2, 0]}><Car body="sedan" color="#f8fafc" /></group>
          <mesh geometry={geo('box', 0.9, 0.18, 0.35)} material={NEON_BLUE} position={[w / 2 + 3, 1.75, d / 2 + 2]} />
          <Sign text={loc(place)} w={w} y={h - 0.6} z={d / 2 + 0.25} bg="#1e3a8a" fg="#ffffff" />
        </group>
      );
    case 'court':
      return (
        <group>
          <Box w={w} h={h} d={d} color="#f5f5f4" />
          <Box w={w + 1} h={0.8} d={d + 1} color="#d6d3d1" y={h} />
          <mesh geometry={geo('cone', w * 0.55, 2, 4)} material={mat('#e7e5e4')} position={[0, h + 1.8, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1, 1, d / w]} />
          {[-1, 1].map((k) => <Box key={k} w={w} h={0.3} d={1.2} color="#e7e5e4" y={k > 0 ? 0 : 0.3} z={d / 2 + (k > 0 ? 1.2 : 0.6)} />)}
          {Array.from({ length: 5 }, (_, i) => <mesh key={i} geometry={geo('cyl', 0.35, 0.4, h - 0.5, 10)} material={mat('#ffffff')} position={[-w / 2 + 1.5 + i * ((w - 3) / 4), (h - 0.5) / 2, d / 2 + 0.5]} />)}
          <Sign text={loc(place)} w={w} y={h - 0.9} z={d / 2 + 1} />
        </group>
      );
    case 'church':
      return (
        <group>
          <Box w={w * 0.8} h={h} d={d * 0.85} color={c} z={-d * 0.05} />
          <mesh geometry={geo('cone', w * 0.6, 4, 4)} material={mat('#b91c1c')} position={[0, h + 2, -d * 0.05]} rotation={[0, Math.PI / 4, 0]} scale={[1, 1, d / w * 1.2]} />
          {/* bell tower with a cross */}
          <group position={[0, 0, d / 2 - 1.6]}>
            <Box w={3} h={h + 6} d={3} color={c} />
            <mesh geometry={geo('cone', 2.2, 4, 4)} material={mat('#b91c1c')} position={[0, h + 8, 0]} rotation={[0, Math.PI / 4, 0]} />
            <Box w={0.25} h={2.4} d={0.25} color="#facc15" y={h + 10} />
            <Box w={1.3} h={0.25} d={0.25} color="#facc15" y={h + 11.4} />
            <Box w={1.3} h={2.2} d={0.1} color="#78350f" z={1.55} />
          </group>
          {[-1, 1].map((k) => <Box key={k} w={1.2} h={3} d={0.1} color="#60a5fa" x={k * w * 0.4 + 0.01} y={2.5} z={0} />)}
          <Sign text={loc(place)} w={w} y={3.4} z={d / 2 + 0.15} bg="#7f1d1d" fg="#ffffff" />
        </group>
      );
    case 'mosque':
      return (
        <group>
          <Box w={w * 0.85} h={h} d={d * 0.85} color={c} />
          <mesh geometry={geo('sphere', w * 0.3, 20, 12)} material={mat('#16a34a')} position={[0, h, 0]} scale={[1, 0.9, 1]} />
          <Box w={0.2} h={1.6} d={0.2} color="#facc15" y={h + w * 0.27} />
          {/* minarets */}
          {[-1, 1].map((k) => (
            <group key={k} position={[k * (w / 2 - 0.6), 0, d / 2 - 0.6]}>
              <mesh geometry={geo('cyl', 0.7, 0.8, h + 9, 10)} material={mat(c)} position={[0, (h + 9) / 2, 0]} />
              <mesh geometry={geo('cyl', 1.05, 1.05, 0.4, 10)} material={mat('#d6d3d1')} position={[0, h + 6, 0]} />
              <mesh geometry={geo('cone', 0.85, 2.2, 10)} material={mat('#16a34a')} position={[0, h + 10.1, 0]} />
            </group>
          ))}
          {/* arched doorway */}
          <Box w={2.4} h={3.4} d={0.15} color="#0f766e" z={d * 0.425 + 0.02} />
          <Sign text={loc(place)} w={w} y={h - 0.9} z={d * 0.425 + 0.1} bg="#14532d" fg="#ffffff" />
        </group>
      );
    case 'salon':
    case 'grill':
      return (
        <group>
          <Box w={w} h={h} d={d} color={c} />
          <Box w={w + 0.6} h={0.4} d={d + 0.6} color={place.type === 'grill' ? '#78350f' : '#be185d'} y={h} />
          <mesh geometry={geo('box', w + 1, 0.15, 3)} material={mat(place.type === 'grill' ? '#16a34a' : '#f472b6')} position={[0, 2.8, d / 2 + 1.3]} rotation={[0.25, 0, 0]} />
          {place.type === 'salon' ? (
            <group position={[w / 2 - 0.6, 0, d / 2 + 0.4]}>
              <mesh geometry={geo('cyl', 0.18, 0.18, 1.6, 10)} material={mat('#f8fafc')} position={[0, 1.6, 0]} />
              {[0, 1, 2].map((i) => <mesh key={i} geometry={geo('torus', 0.19, 0.04, 6, 12)} material={mat(i % 2 ? '#1d4ed8' : '#dc2626')} position={[0, 1.1 + i * 0.5, 0]} rotation={[Math.PI / 2, 0, 0.4]} />)}
            </group>
          ) : (
            <group position={[-w / 2 + 2, 0, d / 2 + 2.5]}>
              <Box w={2.2} h={0.9} d={1} color="#374151" />
              <mesh geometry={geo('sphere', 0.5, 8, 6)} material={mat('#9ca3af')} position={[0, 2, 0]} scale={[1.2, 0.7, 1]} />
              {[2.5, 5, 7.5].map((x) => <group key={x} position={[x, 0, 0]}><Umbrella x={0} z={0.5} c="#dc2626" /></group>)}
            </group>
          )}
          <Sign text={loc(place)} w={w} y={h - 1.2} z={d / 2 + 0.12} />
        </group>
      );
    case 'waterpark':
      return (
        <group>
          <mesh geometry={geo('box', w, 0.3, d)} material={mat('#e0f2fe')} position={[0, 0.15, 0]} />
          <mesh geometry={geo('box', w * 0.55, 0.32, d * 0.5)} material={mat('#38bdf8')} position={[-w * 0.15, 0.17, d * 0.1]} />
          <Box w={3} h={h} d={3} color="#f97316" x={w / 2 - 3} z={-d / 2 + 3} />
          {[['#ef4444', 0], ['#facc15', 1.2], ['#22c55e', 2.4]].map(([col, o]) => (
            <mesh key={col} geometry={geo('torus', 4 + o * 0.6, 0.35, 6, 18, Math.PI)} material={mat(col)} position={[w / 2 - 6 - o, h / 2 + 0.5, -d / 2 + 5 + o]} rotation={[0, 0.7, 0]} />
          ))}
          <Sign text={loc(place)} w={w * 0.6} y={3} z={d / 2 + 0.2} />
        </group>
      );
    case 'museum':
      return (
        <group>
          {[[-4, -2], [0, 2], [4, -1.5], [-2, 4]].map(([x, z], i) => (
            <group key={i} position={[x, 0, z]}>
              <mesh geometry={geo('cyl', 1.6, 1.6, 2, 10)} material={mat(i % 2 ? '#a16207' : '#d6b77a')} position={[0, 1, 0]} />
              <mesh geometry={geo('cone', 2.2, 2, 10)} material={mat('#713f12')} position={[0, 3, 0]} />
            </group>
          ))}
          <Sign text={loc(place)} w={w} y={4.5} z={d / 2 + 0.2} />
        </group>
      );
    case 'golf':
      return (
        <group>
          <mesh geometry={geo('box', w, 0.12, d)} material={mat('#86efac')} position={[0, 0.06, 0]} />
          <mesh geometry={geo('circle', 3, 18)} material={mat('#4ade80')} rotation={[-Math.PI / 2, 0, 0]} position={[w / 4, 0.14, -d / 4]} />
          <mesh geometry={geo('cyl', 0.05, 0.05, 2.4, 6)} material={mat('#f8fafc')} position={[w / 4, 1.2, -d / 4]} />
          <mesh geometry={geo('box', 0.9, 0.5, 0.04)} material={mat('#dc2626')} position={[w / 4 + 0.45, 2.1, -d / 4]} />
          <mesh geometry={geo('circle', 2, 14)} material={mat('#fde68a')} rotation={[-Math.PI / 2, 0, 0]} position={[-w / 4, 0.14, d / 6]} />
          <Box w={6} h={h} d={4} color="#f8fafc" x={-w / 2 + 4} z={d / 2 - 3} />
          <group position={[-w / 2 + 4, 0, 0]}><Sign text={loc(place)} w={8} y={h + 0.8} z={d / 2 - 0.9} /></group>
        </group>
      );
    case 'slipway':
      return (
        <group>
          <Box w={w} h={h} d={d * 0.6} color={c} z={-d * 0.2} />
          <mesh geometry={geo('box', w + 6, 0.2, 4)} material={mat('#a16207')} position={[4, 0.2, d / 2 + 1]} />
          <group position={[w / 2 + 6, 0, d / 2 + 1]} rotation={[0, Math.PI / 2, 0]}><Boat color="#f5f5f4" /></group>
          <Sign text={loc(place)} w={w} y={h - 1} z={d * 0.1 + 0.12} />
        </group>
      );
    case 'stage':
      return (
        <group>
          <mesh geometry={geo('box', w, 0.1, d)} material={mat('#d6b77a')} position={[0, 0.05, 0]} />
          <Box w={w * 0.6} h={1.4} d={4} color="#111827" z={-d / 2 + 2} />
          {[-1, 1].map((sx) => <Box key={sx} w={1.6} h={4.5} d={1.6} color="#1f2937" x={sx * (w * 0.3 + 1)} z={-d / 2 + 2} />)}
          <Box w={w * 0.62} h={0.4} d={0.4} color="#a855f7" y={5.5} z={-d / 2 + 2} />
          <mesh geometry={geo('box', w * 0.62, 0.25, 0.05)} material={NEON_PINK} position={[0, 5.1, -d / 2 + 2.2]} />
          <Sign text={loc(place)} w={w * 0.6} y={6.4} z={-d / 2 + 2.25} bg="#111827" fg="#e9d5ff" />
        </group>
      );
    case 'karting':
      return (
        <group>
          <mesh geometry={geo('box', w, 0.1, d)} material={mat('#374151')} position={[0, 0.05, 0]} />
          <mesh geometry={geo('box', w - 6, 0.12, d - 6)} material={mat('#4ade80')} position={[0, 0.06, 0]} />
          {Array.from({ length: 14 }, (_, i) => <mesh key={i} geometry={geo('box', 1, 0.4, 0.4)} material={mat(i % 2 ? '#dc2626' : '#f8fafc')} position={[-w / 2 + 1 + i * ((w - 2) / 13), 0.2, d / 2 - 0.3]} />)}
          <KartLoop w={w} d={d} />
          <Sign text={loc(place)} w={w * 0.5} y={2.6} z={d / 2 + 0.3} />
        </group>
      );
    case 'hotel':
      return (
        <group>
          <mesh geometry={unitBox} material={towerFacade(c)} scale={[w, h, d]} />
          <Box w={w + 0.4} h={0.6} d={d + 0.4} color="#0f766e" y={h} />
          <mesh geometry={geo('box', w * 0.6, 0.15, d * 0.5)} material={mat('#38bdf8')} position={[0, h + 0.7, 0]} />
          <Box w={4} h={2.8} d={2} color="#a16207" z={d / 2 + 0.6} />
          <Sign text={loc(place)} w={w} y={4} z={d / 2 + 1.7} bg="#0f766e" fg="#fef3c7" />
        </group>
      );
    case 'stadium':
      return (
        <group>
          <mesh geometry={geo('cyl', w / 2, w / 2 + 1, h, 28, 1, true)} material={mat('#e5e7eb', { side: THREE.DoubleSide })} position={[0, h / 2, 0]} scale={[1, 1, d / w]} />
          <mesh geometry={geo('cyl', w / 2 - 1, w / 2 - 1, 0.3, 28)} material={mat('#4ade80')} position={[0, 0.15, 0]} scale={[0.8, 1, (d / w) * 0.8]} />
          <mesh geometry={geo('box', 0.2, 0.05, d * 0.55)} material={mat('#ffffff')} position={[0, 0.33, 0]} />
          <Sign text={L('UWANJA WA TAIFA', 'NATIONAL STADIUM')} w={w * 0.7} y={h + 1} z={d / 2 + 0.6} />
        </group>
      );
    case 'ferry':
      return (
        <group>
          <Box w={w} h={0.8} d={d} color="#94a3b8" />
          <group position={[0, 0, place.id === 'ferry' ? d / 2 + 6 : -d / 2 - 6]}>
            <Boat />
          </group>
        </group>
      );
    case 'yard':
      return (
        <group>
          <Box w={w} h={0.12} d={d} color="#d1d5db" />
          {[['car', '#e5e7eb', -4, -2], ['suv', '#111827', 0, -2], ['van', '#1f2937', 4, -2], ['moto', '#dc2626', -4, 3], ['bajaji', '#facc15', 0.5, 3], ['suv', '#7f1d1d', 4.5, 3]].map(([k, col, x, z], i) => (
            <group key={i} position={[x, 0.12, z]} rotation={[0, 0.4, 0]} scale={0.8}>
              <Vehicle kind={k} color={col} />
            </group>
          ))}
          <mesh geometry={geo('box', w, 0.8, 0.1)} material={mat('#2fb06f')} position={[0, 3.2, d / 2]} />
          <Sign text={L('YADI YA MAGARI', 'CAR YARD')} w={w * 0.8} y={3.2} z={d / 2 + 0.06} bg="#2fb06f" fg="#ffffff" />
          {[-w / 2, w / 2].map((x) => <mesh key={x} geometry={geo('box', 0.2, 3.6, 0.2)} material={mat('#6b7280')} position={[x, 1.8, d / 2]} />)}
        </group>
      );
    case 'terminal':
      return (
        <group>
          <Box w={w} h={0.12} d={d} color="#d1d5db" />
          <Box w={w} h={0.5} d={d * 0.5} color="#60a5fa" y={5} z={-d * 0.2} />
          {[-w / 2 + 1, 0, w / 2 - 1].map((x) => <mesh key={x} geometry={geo('box', 0.4, 5, 0.4)} material={mat('#e5e7eb')} position={[x, 2.5, 0]} />)}
          <group position={[-3, 0.1, 3]}><Vehicle kind="bus" color="#f8fafc" /></group>
          <group position={[3, 0.1, 3]}><Vehicle kind="bus" color="#fde047" /></group>
          <Sign text="STENDI YA MAGUFULI" w={w} y={6} z={-d * 0.2 + d * 0.25 + 0.02} />
        </group>
      );
    case 'airport':
      return (
        <group>
          <AirportTraffic w={w} z={d / 2 + 5} />
          <Box w={w} h={0.1} d={6} color="#4b5563" z={d / 2 + 5} />
          <Box w={w * 0.7} h={h} d={d * 0.6} color={c} />
          <Box w={w * 0.72} h={0.6} d={d * 0.64} color="#64748b" y={h} />
          <Box w={3} h={h + 8} d={3} color="#e2e8f0" x={w * 0.42} />
          <Box w={4.5} h={2.5} d={4.5} color="#93c5fd" x={w * 0.42} y={h + 8} />
          <Sign text="JULIUS NYERERE INT'L AIRPORT" w={w * 0.7} y={h - 2} z={d * 0.3 + 0.02} />
        </group>
      );
    case 'market':
      if (place.id === 'kariakoo') return <KariakooModel w={w} h={h} d={d} />;
      return (
        <group>
          <Box w={w} h={h} d={d} color={c} />
          <Box w={w + 0.6} h={0.5} d={d + 0.6} color="#b45309" y={h} />
          {Array.from({ length: 5 }, (_, i) => (
            <mesh key={i} geometry={geo('box', w / 5 - 0.3, 0.12, 2.2)} material={mat(['#ef4444', '#22c55e', '#3b82f6', '#f97316', '#a855f7'][i])} position={[-w / 2 + (i + 0.5) * (w / 5), 3, d / 2 + 1]} rotation={[0.35, 0, 0]} />
          ))}
          <Sign text={loc(place).toUpperCase()} w={w * 0.8} y={h - 1.6} z={d / 2 + 0.02} />
        </group>
      );
    case 'casino':
      return (
        <group>
          <Box w={w} h={h} d={d} color={c} />
          <Box w={w + 0.4} h={0.5} d={d + 0.4} color="#fbbf24" y={h} />
          <mesh geometry={geo('box', w + 0.1, 0.2, d + 0.1)} material={mat('#fbbf24', { emissive: '#f59e0b', emissiveIntensity: 0.8 })} position={[0, 1.4, 0]} />
          {[-w / 3, 0, w / 3].map((x) => <mesh key={x} geometry={geo('cyl', 0.35, 0.35, h, 10)} material={mat('#fde68a')} position={[x, h / 2, d / 2 + 0.4]} />)}
          <Sign text="LE GRANDE CASINO" w={w * 0.85} y={h - 1.6} z={d / 2 + 0.8} bg="#7f1d1d" fg="#fde047" />
        </group>
      );
    case 'club':
    case 'lounge':
      return (
        <group>
          <Box w={w} h={h} d={d} color={c} />
          <mesh geometry={geo('box', w + 0.1, 0.25, d + 0.1)} material={neonMat('#ec4899')} position={[0, h - 0.6, 0]} />
          <mesh geometry={geo('box', w + 0.1, 0.25, d + 0.1)} material={neonMat('#22d3ee')} position={[0, 1.2, 0]} />
          <mesh geometry={geo('box', 0.2, h, 0.2)} material={neonMat('#a855f7')} position={[w / 2 + 0.05, h / 2, d / 2 + 0.05]} />
          <mesh geometry={geo('box', 0.2, h, 0.2)} material={neonMat('#a855f7')} position={[-w / 2 - 0.05, h / 2, d / 2 + 0.05]} />
          <Sign text={loc(place).toUpperCase()} w={w * 0.85} y={h - 2} z={d / 2 + 0.06} bg="#111827" fg="#f472b6" />
        </group>
      );
    case 'tower':
    case 'bank':
    case 'office':
      return (
        <group>
          <mesh geometry={unitBox} material={towerFacade(c)} scale={[w, h, d]} />
          <Box w={w + 0.4} h={0.6} d={d + 0.4} color="#64748b" y={h} />
          <Box w={3} h={2.6} d={0.2} color="#1f2937" z={d / 2} />
          <Sign text={loc(place)} w={w} y={3.6} z={d / 2 + 0.05} />
        </group>
      );
    case 'gym':
      return <GymBuilding place={place} />;
    default:
      return (
        <group>
          <Box w={w} h={h} d={d} color={c} />
          <Box w={w + 0.5} h={0.5} d={d + 0.5} color="#6b7280" y={h} />
          {/* shopfront glass that glows warm at night, with a door in the middle */}
          <mesh geometry={unitBox} material={shopGlassMat} position={[0, 0.4, d / 2 + 0.02]} scale={[w * 0.82, Math.min(2.2, h * 0.5), 0.12]} />
          <Box w={2.2} h={2.4} d={0.2} color="#374151" z={d / 2 + 0.05} />
          {place.type === 'food' && <mesh geometry={geo('box', w + 1, 0.15, 3)} material={mat('#f97316')} position={[0, 2.8, d / 2 + 1.3]} rotation={[0.25, 0, 0]} />}
          {place.type === 'campus' && <Box w={3} h={h + 6} d={3} color="#fef3c7" x={w / 2 - 2} />}
          {place.type === 'mall' && <Box w={w * 0.5} h={2} d={0.3} color="#7c3aed" y={h - 2.4} z={d / 2 + 0.1} />}
          <Sign text={loc(place)} w={w} y={Math.max(3.4, h - 1.4)} z={d / 2 + 0.12} />
        </group>
      );
  }
}

// Which offices still have the lights on: one lit pattern per 4×4 block of windows.
let lightsTex = null;
function towerLights() {
  if (lightsTex) return lightsTex;
  const src = windowTexture().image;
  const c = document.createElement('canvas');
  c.width = src.width * 4; c.height = src.height * 4;
  const x = c.getContext('2d');
  const r = rng(99);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    x.drawImage(src, i * src.width, j * src.height);
    x.globalCompositeOperation = 'source-over';
  }
  // Keep only the dark panes of the day texture, then switch some of them off.
  const d = x.getImageData(0, 0, c.width, c.height);
  const on = Array.from({ length: 256 }, () => r() < 0.42);
  for (let p = 0; p < d.data.length; p += 4) {
    const px = (p / 4) % c.width, py = Math.floor(p / 4 / c.width);
    const cell = Math.floor(px / (c.width / 16)) + Math.floor(py / (c.height / 16)) * 16;
    const pane = d.data[p] < 190 && on[cell];
    d.data[p] = pane ? 255 : 0; d.data[p + 1] = pane ? 236 : 0; d.data[p + 2] = pane ? 190 : 0;
  }
  x.putImageData(d, 0, 0);
  lightsTex = new THREE.CanvasTexture(c);
  lightsTex.colorSpace = THREE.SRGBColorSpace;
  lightsTex.wrapS = lightsTex.wrapT = THREE.RepeatWrapping;
  lightsTex.repeat.set(3 / 4, 8 / 4);
  return lightsTex;
}
const glowTrack = (m, base) => { track(m, 'emissive', base); m.emissiveIntensity = base * cityNight.v; };
const facadeCache = new Map();
function towerFacade(color) {
  if (facadeCache.has(color)) return facadeCache.get(color);
  const t = windowTexture().clone();
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 8);
  t.needsUpdate = true;
  const m = weather(lit({ color, map: t, roughness: 0.35, metalness: 0.15, emissive: new THREE.Color('#ffe2a8'), emissiveMap: towerLights(), emissiveIntensity: 0 }), 'glass');
  glowTrack(m, 0.9);
  facadeCache.set(color, m);
  return m;
}

/**
 * Map icon: a constant on-screen size (like a map pin) at any zoom.
 * `scale` is the old world size; it maps to a fraction of the screen height.
 */
// Floating icons only show near you while you play, so the skyline stays clean; the map shows them all.
const markers = new Set();
const markerAt = new THREE.Vector3();
function MarkerFade({ off }) {
  const acc = useRef(1);
  useFrame((_, dt) => {
    acc.current += dt;
    if (acc.current < 0.25) return;
    acc.current = 0;
    for (const g of markers) {
      g.getWorldPosition(markerAt);
      const d = Math.hypot(markerAt.x - local.x, markerAt.z - local.z);
      g.visible = off || d < g.userData.near;
    }
  });
  return null;
}
const nearMarker = (near) => (g) => {
  if (!g) return undefined;
  g.userData.near = near;
  markers.add(g);
  return () => markers.delete(g);
};

export function Marker({ emoji, y, scale = 3.2, label, onClick, ring, pill, tone }) {
  // Map view: a dark icon badge + outlined name, coloured by what kind of place it is.
  const pillTex = useMemo(() => (pill && label ? mapLabelTexture(label, emoji, tone || '#ffffff') : null), [pill, label, emoji, tone]);
  // Map markers keep their disc: bare emojis are too small to spot over buildings on a phone.
  const tex = useMemo(() => emojiTexture(emoji, { ring }), [emoji, ring]);
  const lab = useMemo(() => (label && !pill ? labelTexture(label, { size: 60, bold: 700 }) : null), [label, pill]);
  // React 18 calls the ref with null on unmount, so clean up in an effect.
  const markRef = useRef();
  useEffect(() => nearMarker(scale > 3 ? 62 : 34)(markRef.current), [scale, pill]);
  if (pillTex) {
    const ph = 0.036;
    return (
      <group position={[0, y, 0]}>
        <sprite scale={[ph * pillTex.aspect, ph, 1]} onClick={onClick} renderOrder={6}>
          <spriteMaterial map={pillTex.texture} depthWrite={false} depthTest={false} sizeAttenuation={false} />
        </sprite>
      </group>
    );
  }
  const s = scale * 0.0115;
  const lh = 0.018;
  return (
    <group ref={markRef} position={[0, y, 0]}>
      <sprite scale={[s, s, 1]} onClick={onClick} renderOrder={5}>
        <spriteMaterial map={tex} depthWrite={false} sizeAttenuation={false} />
      </sprite>
      {lab && (
        <sprite scale={[lh * lab.aspect, lh, 1]} center={[0.5, 1 + (s * 0.55) / lh]} renderOrder={5}>
          <spriteMaterial map={lab.texture} depthWrite={false} sizeAttenuation={false} />
        </sprite>
      )}
    </group>
  );
}

// Map label colours by kind of place (food orange, nightlife pink, shops yellow, transport blue…).
const TONES = [
  [['food', 'restaurant', 'grill', 'fish', 'market'], '#fdba74'],
  [['club', 'lounge', 'bar', 'stage', 'casino', 'studio'], '#f9a8d4'],
  [['shop', 'mall', 'salon', 'stonetown'], '#fde047'],
  [['airport', 'ferry', 'terminal', 'port', 'yard', 'slipway'], '#7dd3fc'],
  [['beach', 'museum', 'safari', 'mountain', 'forest', 'farm', 'monument', 'stadium', 'golf', 'waterpark', 'karting'], '#86efac'],
];
const toneOf = (p) => TONES.find(([types]) => types.includes(p.type))?.[1] || '#ffffff';

const Places = memo(function Places({ onPlace, businesses, showLabels, mapMode }) {
  return PLACES.map((p) => {
    const click = (e) => {
      if (e.delta > 10) return;
      e.stopPropagation();
      onPlace?.(p.id);
    };
    const [w, d] = p.size;
    return (
      <group key={p.id} position={[p.pos[0], 0, p.pos[1]]}>
        {p.type !== 'beach' && p.type !== 'ferry' && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.09, 0]} material={surfaceMat('paving', PAD)}>
            <planeGeometry args={[w + 5, d + 5]} />
          </mesh>
        )}
        <PlaceModel place={p} owner={businesses?.[p.id]} />
        <mesh position={[0, Math.max(2, p.h) / 2, 0]} onClick={click} visible={false}>
          <boxGeometry args={[w + 2, Math.max(4, p.h), d + 2]} />
        </mesh>
        <Marker emoji={p.icon} y={Math.max(p.h, 2) + 3.4} label={showLabels || mapMode ? loc(p) : null} pill={mapMode} tone={toneOf(p)} onClick={click} />
      </group>
    );
  });
});

// --------------------------------------------------------------- gyms
// Hollow building with a clear glass front so you can see people training inside.
const GYM_GLASS = new THREE.MeshPhongMaterial({ color: '#cfe8ff', transparent: true, opacity: 0.18, shininess: 140, specular: new THREE.Color('#ffffff'), depthWrite: false });
const GYM_FLOOR = lit({ color: '#94a3b8', roughness: 0.4 });
const GYM_LIGHT = new THREE.MeshBasicMaterial({ color: '#fff7d6', toneMapped: false });
const GYM_LIFT = { current: { mode: 'lift' } };
const GYM_RUN = { current: { moving: true, mode: 'run', speed: 1.2 } };
const GYM_PEOPLE = [
  { body: 'man', skin: 2, hair: 'kiduku', hairColor: 0, outfit: 'gym', accent: 1 },
  { body: 'woman', skin: 3, hair: 'mkia', hairColor: 0, outfit: 'gym', accent: 3 },
  { body: 'man', skin: 4, hair: 'kipara', hairColor: 0, outfit: 'gym', accent: 0 },
  { body: 'woman', skin: 1, hair: 'misuko', hairColor: 1, outfit: 'gym', accent: 5 },
];
function Treadmill({ x, z, runner }) {
  return (
    <group position={[x, 0, z]}>
      <Box w={0.9} h={0.22} d={1.9} color="#111827" />
      <Box w={0.8} h={0.03} d={1.6} color="#475569" y={0.22} />
      {[-0.42, 0.42].map((sx) => <Box key={sx} w={0.07} h={1.25} d={0.07} color="#9ca3af" x={sx} z={-0.85} />)}
      <Box w={0.95} h={0.32} d={0.12} color="#1f2937" y={1.2} z={-0.85} />
      <Box w={0.5} h={0.18} d={0.02} m={mat('#22d3ee', { emissive: '#22d3ee', emissiveIntensity: 1 })} y={1.27} z={-0.78} />
      {runner && <group position={[0, 0.24, 0]} rotation-y={Math.PI}><Avatar appearance={runner} motion={GYM_RUN} /></group>}
    </group>
  );
}
function GymBuilding({ place }) {
  const [w, d] = place.size;
  const h = place.h;
  const c = place.color;
  const t = 0.3; // wall thickness
  return (
    <group>
      {/* shell: floor, back + side walls, roof, front pillars — the front is glass */}
      <mesh geometry={unitBox} material={GYM_FLOOR} scale={[w, 0.1, d]} />
      <Box w={w} h={h} d={t} color="#e2e8f0" z={-d / 2 + t / 2} />
      {[-1, 1].map((sx) => <Box key={sx} w={t} h={h} d={d} color="#e2e8f0" x={sx * (w / 2 - t / 2)} />)}
      <Box w={w + 0.5} h={0.5} d={d + 0.5} color={c} y={h} />
      {[-1, 0, 1].map((k) => <Box key={k} w={0.25} h={h} d={0.25} color="#111827" x={k * (w / 2 - 0.2)} z={d / 2 - 0.15} />)}
      <mesh geometry={unitBox} material={GYM_GLASS} position={[0, 0.1, d / 2 - 0.1]} scale={[w - 0.4, h - 0.2, 0.06]} />
      {/* accent wall + mirror + ceiling light strips */}
      <Box w={w - 0.8} h={h * 0.55} d={0.06} color={c} y={h * 0.25} z={-d / 2 + t + 0.04} />
      <Box w={w * 0.5} h={1.6} d={0.04} m={mat('#dbeafe', { emissive: '#93c5fd', emissiveIntensity: 0.25 })} y={0.6} z={-d / 2 + t + 0.1} />
      {[-0.3, 0, 0.3].map((f) => <mesh key={f} geometry={unitBox} material={GYM_LIGHT} position={[f * w, h - 0.15, 0]} scale={[0.15, 0.06, d - 1]} />)}
      <pointLight color="#fff4d6" intensity={7} distance={w + 6} position={[0, h - 0.8, 0.5]} />
      {/* treadmills along the glass, two of them with runners */}
      {[-0.32, -0.12, 0.08].map((f, i) => <Treadmill key={i} x={f * w} z={d / 2 - 1.6} runner={i !== 1 ? GYM_PEOPLE[i] : null} />)}
      {/* squat rack with a lifter */}
      <group position={[w * 0.3, 0, -d * 0.12]}>
        {[-0.7, 0.7].map((x) => [-0.4, 0.4].map((z) => <Box key={`${x}${z}`} w={0.1} h={2.3} d={0.1} color="#64748b" x={x} z={z} />))}
        <Box w={1.6} h={0.08} d={0.95} color="#64748b" y={2.25} />
        <Box w={2} h={0.06} d={0.06} color="#cbd5e1" y={1.55} />
        {[-0.95, 0.95].map((x) => <mesh key={x} geometry={geo('cyl', 0.32, 0.32, 0.12, 16)} material={mat('#111827')} position={[x, 1.55, 0]} rotation={[0, 0, Math.PI / 2]} />)}
        <group position={[0, 0.05, 0.1]} rotation-y={Math.PI}><Avatar appearance={GYM_PEOPLE[2]} motion={GYM_LIFT} /></group>
      </group>
      {/* bench press + dumbbell rack */}
      <group position={[-w * 0.25, 0, -d * 0.12]}>
        <Box w={0.45} h={0.45} d={1.4} color="#111827" />
        <Box w={1.7} h={0.05} d={0.05} color="#cbd5e1" y={1.05} z={-0.4} />
        {[-0.85, 0.85].map((x) => <mesh key={x} geometry={geo('cyl', 0.26, 0.26, 0.1, 14)} material={mat('#1f2937')} position={[x, 1.05, -0.4]} rotation={[0, 0, Math.PI / 2]} />)}
      </group>
      <group position={[0, 0, -d / 2 + t + 0.6]}>
        <Box w={w * 0.4} h={0.7} d={0.5} color="#374151" />
        {Array.from({ length: 8 }, (_, i) => <Box key={i} w={0.3} h={0.14} d={0.14} color={i % 2 ? '#f5b800' : '#111827'} x={-w * 0.17 + i * (w * 0.34 / 7)} y={0.72} />)}
      </group>
      {/* punching bag with a boxer */}
      <group position={[-w * 0.36, 0, d * 0.1]}>
        <Box w={0.05} h={0.6} d={0.05} color="#9ca3af" y={h - 0.7} />
        <mesh geometry={geo('cyl', 0.3, 0.3, 1.2, 14)} material={mat('#b91c1c')} position={[0, h - 1.4, 0]} />
        <group position={[0.75, 0, 0]} rotation-y={-Math.PI / 2}><Avatar appearance={GYM_PEOPLE[3]} motion={GYM_LIFT} /></group>
      </group>
      {/* entrance canopy + roof dumbbell sign */}
      <Box w={2.2} h={0.12} d={1} color={c} y={2.6} z={d / 2 + 0.5} x={w * 0.36} />
      <Box w={1.6} h={2.3} d={0.08} color="#111827" z={d / 2 - 0.05} x={w * 0.36} />
      <group position={[0, h + 1.6, 0]}>
        <Box w={3.2} h={0.3} d={0.3} color="#e5e7eb" y={-0.15} />
        {[-1.6, 1.6].map((x) => <mesh key={x} geometry={geo('cyl', 0.9, 0.9, 0.5, 16)} material={mat(c, { emissive: c, emissiveIntensity: 0.35 })} position={[x, 0, 0]} rotation={[0, 0, Math.PI / 2]} />)}
      </group>
      {/* outdoor pull-up bars */}
      <group position={[w / 2 + 1.6, 0, d / 2 - 1]}>
        {[-0.8, 0.8].map((z) => <Box key={z} w={0.1} h={2.4} d={0.1} color="#64748b" z={z} />)}
        <Box w={0.08} h={0.08} d={1.7} color="#cbd5e1" y={2.3} />
      </group>
      <Sign text={loc(place)} w={w} y={h + 0.75} z={d / 2 + 0.3} />
    </group>
  );
}

// --------------------------------------------------------------- plots
// Special builds: farm, container home, hostel, eco resort, home of tomorrow.
function SignBoard({ text, y, z, w = 3, bg = '#111827', fg = '#ffffff' }) {
  const t = useMemo(() => labelTexture(text, { size: 56, bold: 900, bg, fg }), [text, bg, fg]);
  return (
    <mesh position={[0, y, z]}>
      <planeGeometry args={[w, w / t.aspect]} />
      <meshBasicMaterial map={t.texture} transparent />
    </mesh>
  );
}
const Palm = ({ x, z, h = 4 }) => <Plant x={x} z={z} size={h / 5.2} />;
function Farm({ size, color }) {
  const half = size / 2;
  return (
    <group>
      <Box w={size - 0.4} h={0.06} d={size - 0.4} color="#7c5a3a" y={0.1} />
      {Array.from({ length: 6 }, (_, r) => (
        <group key={r} position={[-half + 1.2 + r * ((size - 4) / 5), 0, 1]}>
          <Box w={0.5} h={0.12} d={size * 0.55} color="#5b3d22" y={0.12} />
          {Array.from({ length: 7 }, (_, k) => (
            <mesh key={k} geometry={geo('cone', 0.22, r % 3 === 2 ? 0.6 : 1.1, 5)} material={mat(r % 3 === 2 ? '#dc2626' : r % 2 ? '#65a30d' : '#16a34a')} position={[0, r % 3 === 2 ? 0.45 : 0.7, -size * 0.25 + k * (size * 0.5 / 6)]} />
          ))}
        </group>
      ))}
      {/* barn */}
      <group position={[half - 2.2, 0, -half + 1.8]}>
        <Box w={3} h={2.2} d={2.6} color={color} />
        <mesh geometry={geo('cyl', 1.5, 1.5, 2.6, 3)} material={mat('#7f1d1d')} position={[0, 2.2, 0]} rotation={[Math.PI / 2, Math.PI / 2, 0]} scale={[1, 1, 0.55]} />
        <Box w={1.2} h={1.5} d={0.06} color="#f8fafc" z={1.31} />
      </group>
      {/* water tank */}
      <group position={[-half + 1.4, 0, -half + 1.4]}>
        {[[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]].map(([x, z], i) => <Box key={i} w={0.1} h={2.6} d={0.1} color="#78716c" x={x} z={z} />)}
        <mesh geometry={geo('cyl', 0.7, 0.7, 1.1, 12)} material={mat('#1d4ed8')} position={[0, 3.1, 0]} />
      </group>
      {/* tractor */}
      <group position={[half - 1.6, 0, half - 1.4]} rotation={[0, -0.6, 0]}>
        <Box w={1} h={0.7} d={1.6} color="#16a34a" y={0.35} />
        <Box w={0.8} h={0.7} d={0.7} color="#16a34a" y={1.05} z={-0.3} />
        {[[-0.55, -0.45, 0.45], [0.55, -0.45, 0.45], [-0.5, 0.55, 0.3], [0.5, 0.55, 0.3]].map(([x, z, r], i) => <mesh key={i} geometry={geo('cyl', r, r, 0.25, 12)} material={mat('#111827')} position={[x, r, z]} rotation={[0, 0, Math.PI / 2]} />)}
      </group>
    </group>
  );
}
const CONTAINER_COLS = ['#f97316', '#1d4ed8', '#16a34a', '#dc2626', '#facc15', '#0f766e'];
function Containers({ size, floors, color }) {
  const out = [];
  for (let f = 0; f < floors; f++)
    for (let i = 0; i < 2; i++) {
      const c = f === 0 && i === 0 ? color : CONTAINER_COLS[(f * 2 + i + 1) % CONTAINER_COLS.length];
      const x = (i ? 1.3 : -1.3) + (f % 2 ? 0.6 : 0);
      out.push(
        <group key={`${f}${i}`} position={[x, f * 2.6, f % 2 ? -0.4 : 0]} rotation={[0, f % 2 ? 0.12 : 0, 0]}>
          <Box w={2.4} h={2.55} d={6} color={c} />
          {Array.from({ length: 9 }, (_, k) => <Box key={k} w={2.46} h={2.3} d={0.06} color="#00000022" m={mat('#000000', { transparent: true, opacity: 0.12 })} y={0.12} z={-2.7 + k * 0.68} />)}
          <Box w={2.0} h={1.8} d={0.06} m={districtGlass()} y={0.4} z={3.01} />
        </group>,
      );
    }
  const H = floors * 2.6;
  return (
    <group>
      {out}
      {/* rooftop deck */}
      <Box w={3.2} h={0.08} d={3} color="#a16207" y={H} x={0.6} />
      {[-1, 1].map((sx) => <Box key={sx} w={0.05} h={0.9} d={3} color="#e5e7eb" y={H} x={0.6 + sx * 1.6} />)}
      <mesh geometry={geo('cone', 0.9, 0.5, 8)} material={mat('#ef4444')} position={[0.6, H + 1.9, 0]} />
      <mesh geometry={geo('cyl', 0.04, 0.04, 1.9, 5)} material={mat('#e5e7eb')} position={[0.6, H + 0.95, 0]} />
      {/* stairs */}
      {Array.from({ length: Math.max(1, floors - 1) * 6 }, (_, k) => <Box key={k} w={0.8} h={0.12} d={0.35} color="#475569" x={-3.1} y={k * 0.43} z={-2.4 + k * 0.32} />)}
    </group>
  );
}
function Hostel({ size, floors, color }) {
  const s = size * 0.62;
  const fh = 2.6;
  const H = floors * fh;
  return (
    <group>
      <mesh geometry={facadeBox(s, H, s * 0.7, 1.4, fh, color)} material={districtMat('residential')} />
      {Array.from({ length: floors }, (_, i) => <Box key={i} w={s + 0.3} h={0.12} d={s * 0.7 + 0.5} color={['#facc15', '#22d3ee', '#f472b6'][i % 3]} y={(i + 1) * fh - 0.1} />)}
      <Box w={s + 0.6} h={0.4} d={s * 0.7 + 0.6} color="#1f2937" y={H} />
      <SignBoard text="🎒 BACKPACKERS HOSTEL" y={H + 1} z={s * 0.35 + 0.05} w={s * 0.95} bg="#7c3aed" />
      <Box w={1.6} h={2.1} d={0.15} color="#1f2937" z={s * 0.35} />
      {/* hammocks + bikes in the yard */}
      {[-1, 1].map((sx) => (
        <group key={sx} position={[sx * s * 0.45, 0, s * 0.35 + 1.8]}>
          <Box w={0.08} h={1.4} d={0.08} color="#7c5a3a" x={-0.9} /><Box w={0.08} h={1.4} d={0.08} color="#7c5a3a" x={0.9} />
          <mesh geometry={geo('sphere', 0.9, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)} material={mat(sx > 0 ? '#f97316' : '#22c55e')} position={[0, 1.1, 0]} scale={[1, 0.4, 0.4]} />
        </group>
      ))}
      <Palm x={-s * 0.6} z={-s * 0.3} />
    </group>
  );
}
function Resort({ size }) {
  const r = size * 0.32;
  return (
    <group>
      <Box w={size * 0.42} h={0.08} d={size * 0.32} color="#22d3ee" y={0.08} m={mat('#38bdf8', { emissive: '#0ea5e9', emissiveIntensity: 0.2 })} />
      <Box w={size * 0.46} h={0.06} d={size * 0.36} color="#f5e6c8" y={0.06} />
      {[0, 1, 2, 3].map((i) => {
        const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
        return (
          <group key={i} position={[Math.cos(a) * r * 1.15, 0, Math.sin(a) * r * 1.15]}>
            <mesh geometry={geo('cyl', 1.1, 1.1, 1.8, 10)} material={mat('#fef3c7')} position={[0, 0.9, 0]} />
            <mesh geometry={geo('cone', 1.7, 1.6, 10)} material={mat('#a16207')} position={[0, 2.6, 0]} />
            <Box w={0.6} h={1.3} d={0.08} color="#7c2d12" z={1.08} />
          </group>
        );
      })}
      {[-1, 1].map((sx) => <group key={sx} position={[sx * 1.2, 0, size * 0.22]}><Box w={0.6} h={0.25} d={1.6} color="#f8fafc" /></group>)}
      <Palm x={size * 0.38} z={0} h={4.5} /><Palm x={-size * 0.38} z={0} h={4} /><Palm x={0} z={-size * 0.4} h={5} />
    </group>
  );
}
const ledMat = mat('#67e8f9', { emissive: '#22d3ee', emissiveIntensity: 1.2 });
function Future({ size, floors }) {
  const r = size * 0.3;
  const drone = useRef();
  useFrame(({ clock }) => {
    if (!drone.current) return;
    const t = clock.elapsedTime;
    drone.current.position.set(Math.cos(t * 0.6) * r * 0.9, floors * 1.6 + 3 + Math.sin(t * 2) * 0.3, Math.sin(t * 0.6) * r * 0.9);
    drone.current.rotation.y = -t * 0.6;
  });
  return (
    <group>
      {/* glowing ground ring */}
      <mesh geometry={geo('torus', r + 0.6, 0.06, 6, 40)} material={ledMat} rotation={[Math.PI / 2, 0, 0]} position={[0, 0.15, 0]} />
      {/* stacked floors: white pods with LED bands */}
      {Array.from({ length: floors }, (_, i) => (
        <group key={i} position={[0, i * 1.6, 0]}>
          <mesh geometry={geo('cyl', r * (1 - i * 0.12), r * (1 - i * 0.08), 1.5, 32)} material={mat('#f8fafc')} position={[0, 0.75, 0]} />
          <mesh geometry={geo('cyl', r * (1 - i * 0.12) + 0.02, r * (1 - i * 0.08) + 0.02, 0.7, 32, 1, true)} material={districtGlass()} position={[0, 0.85, 0]} />
          <mesh geometry={geo('torus', r * (1 - i * 0.1) + 0.05, 0.05, 6, 40)} material={ledMat} rotation={[Math.PI / 2, 0, 0]} position={[0, 1.5, 0]} />
        </group>
      ))}
      {/* glass dome + solar canopy */}
      <mesh geometry={geo('sphere', r * (1 - floors * 0.1), 24, 12, 0, Math.PI * 2, 0, Math.PI / 2)} material={districtGlass()} position={[0, floors * 1.6, 0]} />
      <mesh geometry={geo('cyl', r * 1.25, r * 1.25, 0.08, 6)} material={mat('#1e3a8a', { emissive: '#1d4ed8', emissiveIntensity: 0.25 })} position={[r * 0.3, floors * 1.6 + r * 0.75, 0]} rotation={[0.08, 0, 0.12]} />
      {/* glass lift tube */}
      <mesh geometry={geo('cyl', 0.45, 0.45, floors * 1.6 + 1, 16)} material={districtGlass()} position={[r + 0.3, (floors * 1.6 + 1) / 2, 0]} />
      {/* drone pad + drone */}
      <group position={[-r - 0.6, 0, r * 0.6]}>
        <mesh geometry={geo('cyl', 1, 1, 0.1, 24)} material={mat('#334155')} position={[0, 0.1, 0]} />
        <mesh geometry={geo('torus', 0.85, 0.04, 6, 24)} material={ledMat} rotation={[Math.PI / 2, 0, 0]} position={[0, 0.17, 0]} />
      </group>
      <group ref={drone}>
        <Box w={0.5} h={0.12} d={0.5} color="#111827" />
        {[[-0.35, -0.35], [0.35, -0.35], [-0.35, 0.35], [0.35, 0.35]].map(([x, z], i) => <mesh key={i} geometry={geo('cyl', 0.18, 0.18, 0.02, 10)} material={ledMat} position={[x, 0.12, z]} />)}
      </group>
      {/* sleek car pod */}
      <mesh geometry={geo('sphere', 0.8, 16, 10)} material={mat('#e5e7eb')} position={[r * 0.4, 0.45, r + 1.6]} scale={[1, 0.5, 1.8]} />
    </group>
  );
}

// ---- industry & care
const SMOKE_MAT = new THREE.MeshBasicMaterial({ color: '#e5e7eb', transparent: true, opacity: 0.55, depthWrite: false });
function Smoke({ x = 0, y, z = 0 }) {
  const ref = useRef();
  useFrame(({ clock }) => {
    ref.current?.children.forEach((c, i) => {
      const k = (clock.elapsedTime * 0.25 + i / 4) % 1;
      c.position.set(Math.sin(k * 5 + i) * 0.4, k * 4, Math.cos(k * 3) * 0.3);
      c.scale.setScalar(0.5 + k * 1.6);
    });
  });
  return <group ref={ref} position={[x, y, z]}>{[0, 1, 2, 3].map((i) => <mesh key={i} geometry={geo('sphere', 0.6, 8, 6)} material={SMOKE_MAT} />)}</group>;
}
function Truck({ x, z, ry = 0, color = '#dc2626' }) {
  return (
    <group position={[x, 0, z]} rotation={[0, ry, 0]}>
      <Box w={1.6} h={1.5} d={1.4} color={color} y={0.35} z={2.2} />
      <Box w={1.5} h={0.5} d={0.06} m={districtGlass()} y={1.25} z={2.92} />
      <Box w={1.8} h={1.9} d={4.2} color="#e5e7eb" y={0.4} z={-0.6} />
      {[[-0.8, 2.3], [0.8, 2.3], [-0.8, -1.8], [0.8, -1.8]].map(([wx, wz], i) => <mesh key={i} geometry={geo('cyl', 0.38, 0.38, 0.3, 12)} material={mat('#111827')} position={[wx, 0.38, wz]} rotation={[0, 0, Math.PI / 2]} />)}
    </group>
  );
}
function Factory({ size, variant, color }) {
  const half = size / 2;
  const fence = (
    <group>
      {[[0, -half + 0.2, size - 0.4, 0.1], [-half + 0.2, 0, 0.1, size - 0.4], [half - 0.2, 0, 0.1, size - 0.4], [-size * 0.28, half - 0.2, size * 0.4, 0.1], [size * 0.28, half - 0.2, size * 0.4, 0.1]].map(([fx, fz, w, d], i) => <Box key={i} w={w} h={1.4} d={d} color="#94a3b8" x={fx} z={fz} />)}
      <Box w={size - 0.6} h={0.03} d={size - 0.6} color="#6b7280" y={0.11} />
    </group>
  );
  if (variant === 'warehouse') {
    return (
      <group>
        {fence}
        <Box w={size * 0.78} h={4.2} d={size * 0.55} color="#e2e8f0" z={-size * 0.12} />
        <mesh geometry={geo('cyl', size * 0.3, size * 0.3, size * 0.78, 16, 1, false, 0, Math.PI)} material={mat(color)} position={[0, 4.2, -size * 0.12]} rotation={[0, 0, Math.PI / 2]} scale={[1, 1, 0.92]} />
        {[-0.25, 0, 0.25].map((f) => <Box key={f} w={size * 0.18} h={2.6} d={0.1} color="#64748b" x={f * size} z={size * 0.16} />)}
        {[0, 1, 2].map((i) => <Box key={i} w={1.2} h={1.25} d={3} color={['#f97316', '#0ea5e9', '#16a34a'][i]} x={-half + 1.6 + i * 1.5} z={half - 2.4} />)}
        <Truck x={size * 0.22} z={half - 3} ry={Math.PI} color="#1d4ed8" />
      </group>
    );
  }
  if (variant === 'textile') {
    return (
      <group>
        {fence}
        <Box w={size * 0.82} h={3.4} d={size * 0.6} color="#f1f5f9" z={-size * 0.08} />
        {/* sawtooth roof with glass */}
        {Array.from({ length: 5 }, (_, i) => (
          <group key={i} position={[0, 3.4, -size * 0.38 + i * (size * 0.6 / 5) + size * 0.06]}>
            <mesh geometry={geo('box', size * 0.82, 0.08, 1.6)} material={mat(color)} position={[0, 0.55, 0]} rotation={[0.6, 0, 0]} />
            <Box w={size * 0.82} h={1} d={0.06} m={districtGlass()} z={-0.65} />
          </group>
        ))}
        <mesh geometry={geo('cyl', 0.45, 0.6, 9, 12)} material={mat('#991b1b')} position={[size * 0.35, 4.5, -size * 0.3]} />
        <Smoke x={size * 0.35} y={9} z={-size * 0.3} />
        <Truck x={-size * 0.25} z={half - 3} ry={Math.PI} color="#c026d3" />
      </group>
    );
  }
  if (variant === 'food') {
    return (
      <group>
        {fence}
        <Box w={size * 0.55} h={4} d={size * 0.5} color="#f8fafc" x={-size * 0.15} z={-size * 0.12} />
        <Box w={size * 0.57} h={0.3} d={size * 0.52} color={color} x={-size * 0.15} y={4} z={-size * 0.12} />
        {[0, 1, 2].map((i) => (
          <group key={i} position={[size * 0.28, 0, -size * 0.32 + i * 2.6]}>
            <mesh geometry={geo('cyl', 1.1, 1.1, 5.5, 18)} material={mat('#e5e7eb')} position={[0, 2.75, 0]} />
            <mesh geometry={geo('cone', 1.15, 0.7, 18)} material={mat('#cbd5e1')} position={[0, 5.85, 0]} />
          </group>
        ))}
        {[0, 1].map((i) => <mesh key={i} geometry={geo('cyl', 0.8, 0.8, 2.4, 14)} material={mat('#16a34a')} position={[-size * 0.32 + i * 1.8, 1.2, size * 0.2]} rotation={[0, 0, Math.PI / 2]} />)}
        <Truck x={size * 0.05} z={half - 3} ry={Math.PI} color="#16a34a" />
      </group>
    );
  }
  // cement
  return (
    <group>
      {fence}
      {[0, 1, 2].map((i) => <mesh key={i} geometry={geo('cyl', 1.3, 1.3, 10, 18)} material={mat('#a8a29e')} position={[-size * 0.3 + i * 2.8, 5, -size * 0.28]} />)}
      <Box w={size * 0.5} h={5} d={size * 0.3} color="#78716c" x={size * 0.15} z={size * 0.05} />
      <mesh geometry={geo('box', 0.6, 0.4, 9)} material={mat('#57534e')} position={[size * 0.05, 6.5, -size * 0.12]} rotation={[0.55, 0.4, 0]} />
      <mesh geometry={geo('cyl', 0.5, 0.7, 14, 12)} material={mat('#e7e5e4')} position={[size * 0.38, 7, -size * 0.32]} />
      <Box w={0.8} h={0.5} d={0.1} color="#dc2626" y={11} x={size * 0.38} z={-size * 0.32 + 0.6} />
      <Smoke x={size * 0.38} y={14} z={-size * 0.32} />
      <mesh geometry={geo('cone', 2, 1.6, 10)} material={mat('#9ca3af')} position={[-size * 0.25, 0.8, size * 0.25]} />
      <Truck x={size * 0.25} z={half - 3} ry={Math.PI} color="#ca8a04" />
    </group>
  );
}
const SOLAR_MAT = mat('#1e3a8a', { emissive: '#1d4ed8', emissiveIntensity: 0.15 });
function SolarFarm({ size }) {
  const rows = 6;
  const cols = 4;
  return (
    <group>
      <Box w={size - 0.4} h={0.04} d={size - 0.4} color="#a3a380" y={0.1} />
      {Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => (
        <group key={`${r}${c}`} position={[-size * 0.36 + c * (size * 0.72 / (cols - 1)), 0, -size * 0.38 + r * (size * 0.76 / (rows - 1))]}>
          <Box w={0.08} h={0.9} d={0.08} color="#9ca3af" />
          <mesh geometry={geo('box', size * 0.2, 0.06, 1.2)} material={SOLAR_MAT} position={[0, 1, 0]} rotation={[-0.45, 0, 0]} />
        </group>
      )))}
      <Box w={1.6} h={1.8} d={1.2} color="#e5e7eb" x={size * 0.4} z={size * 0.4} />
    </group>
  );
}
function RetirementHome({ size, color, floors }) {
  const s = size * 0.7;
  const H = floors * 2.6;
  return (
    <group>
      <Box w={size - 0.4} h={0.05} d={size - 0.4} color="#86b36a" y={0.1} />
      <mesh geometry={facadeBox(s, H, s * 0.5, 2.2, 2.6, color)} material={districtMat('residential')} position={[0, 0, -s * 0.2]} />
      <mesh geometry={geo('cone', s * 0.6, 1.6, 4)} material={mat('#b45309')} position={[0, H + 0.8, -s * 0.2]} rotation={[0, Math.PI / 4, 0]} scale={[1.3, 1, 0.6]} />
      {/* veranda, ramp, gazebo, benches, flower beds */}
      <Box w={s} h={0.2} d={1.2} color="#e7e5e4" z={s * 0.08} />
      {[-0.45, -0.15, 0.15, 0.45].map((f) => <Box key={f} w={0.12} h={2.4} d={0.12} color="#f8fafc" x={f * s} z={s * 0.12} />)}
      <Box w={s + 0.2} h={0.15} d={1.4} color="#7c2d12" y={2.4} z={s * 0.08} />
      <mesh geometry={geo('box', 1, 0.08, 2.6)} material={mat('#d6d3d1')} position={[s * 0.6, 0.25, s * 0.1]} rotation={[0.15, 0, 0]} />
      <group position={[-size * 0.3, 0, size * 0.32]}>
        <mesh geometry={geo('cyl', 1.2, 1.2, 0.15, 8)} material={mat('#e7e5e4')} position={[0, 0.1, 0]} />
        {[0, 1, 2, 3, 4, 5].map((i) => <Box key={i} w={0.08} h={2} d={0.08} color="#f8fafc" x={Math.cos(i * 1.05) * 1.05} z={Math.sin(i * 1.05) * 1.05} />)}
        <mesh geometry={geo('cone', 1.5, 0.8, 8)} material={mat('#16a34a')} position={[0, 2.4, 0]} />
      </group>
      {[0.1, 0.35].map((f) => <Box key={f} w={1.2} h={0.4} d={0.4} color="#92400e" x={f * size} z={size * 0.36} />)}
      {[-1, 1].map((sx) => <Box key={sx} w={size * 0.2} h={0.25} d={0.8} color="#f472b6" x={sx * size * 0.3} z={size * 0.15} />)}
    </group>
  );
}

function House({ b, size, up = {} }) {
  if (b.kind) {
    const floors = b.floors + (up.floors || 0);
    const color = up.color || b.color;
    if (b.kind === 'farm') return <Farm size={size} color={color} />;
    if (b.kind === 'container') return <Containers size={size} floors={floors} color={color} />;
    if (b.kind === 'hostel') return <Hostel size={size} floors={floors} color={color} />;
    if (b.kind === 'resort') return <Resort size={size} />;
    if (b.kind === 'future') return <Future size={size} floors={floors} />;
    if (b.kind === 'factory') return <Factory size={size} variant={b.variant} color={color} />;
    if (b.kind === 'solar') return <SolarFarm size={size} />;
    if (b.kind === 'retire') return <RetirementHome size={size} color={color} floors={floors} />;
  }
  const s = size * 0.62;
  const fh = 2.6;
  const floors = b.floors + (up.floors || 0);
  const H = floors * fh;
  const color = up.color || b.color;
  const f = new Set(up.features || []);
  const pool = b.pool || f.has('pool');
  // Rental blocks and hotels look like towers; homes stay homes however many storeys they get.
  const tower = b.id === 'ghorofa' || b.id === 'hoteli';
  return (
    <group>
      {tower ? <Box w={s} h={H} d={s} m={towerFacade(color)} /> : <mesh geometry={facadeBox(s, H, s, 2.6, fh, color)} material={districtMat('residential')} castShadow />}
      {/* storey lines so added floors read clearly */}
      {Array.from({ length: Math.max(0, floors - 1) }, (_, i) => <Box key={'fl' + i} w={s + 0.12} h={0.14} d={s + 0.12} color="#e7e5e4" y={(i + 1) * fh - 0.07} />)}
      {f.has('wall') && [[0, -size / 2 + 0.3, size - 0.6, 0.3], [-size / 2 + 0.3, 0, 0.3, size - 0.6], [size / 2 - 0.3, 0, 0.3, size - 0.6], [-size * 0.3, size / 2 - 0.3, size * 0.38, 0.3], [size * 0.3, size / 2 - 0.3, size * 0.38, 0.3]].map(([x, z, w, d], i) => <Box key={'w' + i} w={w} h={1.6} d={d} color="#f1ece2" x={x} z={z} />)}
      {f.has('wall') && <Box w={size * 0.22} h={1.4} d={0.15} color="#1f2937" z={size / 2 - 0.3} />}
      {f.has('garden') && [[-1, 1], [1, 1], [-1, -1]].map(([sx, sz], i) => (
        <group key={'g' + i} position={[sx * size * 0.36, 0, sz * size * 0.36]}>
          <mesh geometry={geo('cyl', 0.12, 0.16, 1.4, 6)} material={mat('#7c5a3a')} position={[0, 0.7, 0]} />
          <mesh geometry={geo('sphere', 0.8, 8, 6)} material={mat('#3f9b4a')} position={[0, 1.8, 0]} />
        </group>
      ))}
      {f.has('garden') && <Box w={size * 0.9} h={0.04} d={size * 0.25} color="#7fb069" z={size * 0.33} y={0.08} />}
      {f.has('garage') && <group position={[s / 2 + 1.4, 0, s / 4]}><Box w={2.6} h={2.2} d={3.2} color={color} /><Box w={2.8} h={0.2} d={3.4} color="#64748b" y={2.2} /><Box w={2} h={1.7} d={0.08} color="#9ca3af" z={1.62} /></group>}
      {f.has('solar') && Array.from({ length: 4 }, (_, i) => <mesh key={'s' + i} geometry={geo('box', s * 0.36, 0.06, s * 0.2)} material={mat('#1e3a8a', { emissive: '#1d4ed8', emissiveIntensity: 0.15 })} position={[(i % 2 ? 1 : -1) * s * 0.2, H + (tower ? 0.6 : 0.7), (i < 2 ? -1 : 1) * s * 0.14]} rotation={[-0.25, 0, 0]} />)}
      {f.has('terrace') && tower && <group position={[0, H + 0.5, 0]}><Box w={s * 0.3} h={0.05} d={s * 0.3} color="#a16207" x={-s * 0.2} /><mesh geometry={geo('cone', 0.9, 0.5, 8)} material={mat('#ef4444')} position={[s * 0.2, 1.8, 0]} /><mesh geometry={geo('cyl', 0.04, 0.04, 1.8, 5)} material={mat('#e5e7eb')} position={[s * 0.2, 0.9, 0]} /></group>}
      {!tower ? (
        <mesh geometry={geo('cone', s * 0.78, 2.2, 4)} material={mat('#b45309')} position={[0, H + 1.1, 0]} rotation={[0, Math.PI / 4, 0]} />
      ) : (
        <Box w={s + 0.4} h={0.5} d={s + 0.4} color="#64748b" y={H} />
      )}
      <Box w={1.4} h={2.1} d={0.15} color="#7c2d12" z={s / 2} />
      {pool && <Box w={s * 0.6} h={0.1} d={1.8} color="#38bdf8" z={s / 2 + 1.6} x={-0.5} y={0.05} />}
      {!tower && !f.has('wall') && <Box w={size - 0.6} h={0.9} d={0.25} color="#f8fafc" z={size / 2 - 0.3} />}
    </group>
  );
}

const Plots = memo(function Plots({ plots, onPlot, myUsername }) {
  useEffect(() => setSolids('plots', PLOTS.flatMap((p) => {
    const b = plots?.[p.id]?.building && buildingById[plots[p.id].building];
    return b ? [{ ...solidBox(p.pos[0], p.pos[1], p.size * 0.62, p.size * 0.62, Math.max(1, b.floors) * 2.6 + 1), soft: true }] : [];
  })), [plots]);
  return PLOTS.map((p) => {
    const st = plots?.[p.id];
    const b = st?.building && buildingById[st.building];
    const click = (e) => {
      if (e.delta > 10) return;
      e.stopPropagation();
      onPlot?.(p.id);
    };
    const mine = st && st.owner === myUsername;
    return (
      <group key={p.id} position={[p.pos[0], 0, p.pos[1]]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.1, 0]} material={mat(st ? (mine ? '#bbf7d0' : '#e7e5e4') : '#e8d9b5')} onClick={click}>
          <planeGeometry args={[p.size, p.size]} />
        </mesh>
        {b ? (
          <House b={b} size={p.size} up={st.up} />
        ) : (
          <group>
            {[[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sz], i) => (
              <mesh key={i} geometry={geo('box', 0.2, 1, 0.2)} material={mat('#78716c')} position={[(sx * p.size) / 2, 0.5, (sz * p.size) / 2]} />
            ))}
          </group>
        )}
        <Marker
          emoji={b ? (mine ? '🏡' : '🏠') : st ? '🚧' : '🏷️'}
          y={b ? (b.floors + (st?.up?.floors || 0)) * 2.6 + 4.5 : 3}
          scale={2.4}
          label={st ? `@${st.owner}` : `TSh ${fmtShort(p.price)}`}
          ring={mine ? '#f5b800' : undefined}
          onClick={click}
        />
      </group>
    );
  });
});

// ----------------------------------------------------------- billboards
/** Digital screen: ads on this board take turns every AD_ROTATE_SECONDS. */
function Billboard({ slot, ads, onClick, big }) {
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (ads.length < 2) return setIdx(0);
    const tick = () => setIdx(Math.floor(Date.now() / (AD_ROTATE_SECONDS * 1000)) % ads.length);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [ads.length]);
  const ad = ads[idx % Math.max(1, ads.length)] || null;
  // One texture per ad, reused as the board rotates.
  const cache = useMemo(() => new Map(), []);
  useEffect(() => () => cache.forEach((t) => t.dispose()), [cache]);
  const key = ad ? `${ad.id}:${ad.image}` : 'empty';
  if (!cache.has(key)) cache.set(key, adTexture(ad, loc(slot)));
  const tex = cache.get(key);
  const click = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    onClick?.(slot.id);
  };
  return (
    <group position={[slot.pos[0], 0, slot.pos[1]]} rotation={[0, slot.rot, 0]} scale={big ? 2.2 : 1}>
      {[-2.6, 2.6].map((x) => <mesh key={x} geometry={geo('box', 0.3, 5, 0.3)} material={mat('#374151')} position={[x, 2.5, 0]} />)}
      <mesh geometry={geo('box', 8.4, 4.4, 0.3)} material={mat('#111827')} position={[0, 6.6, -0.1]} />
      <mesh position={[0, 6.6, 0.06]} onClick={click}>
        <planeGeometry args={[8, 4]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      <mesh position={[0, 6.6, -0.26]} rotation={[0, Math.PI, 0]} onClick={click}>
        <planeGeometry args={[8, 4]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
      {ads.length > 1 && (
        <group position={[0, 4.25, 0.07]}>
          {ads.map((a, i) => <mesh key={a.id} geometry={geo('circle', 0.09, 10)} material={i === idx ? DOT_ON : DOT_OFF} position={[(i - (ads.length - 1) / 2) * 0.3, 0, 0]} />)}
        </group>
      )}
    </group>
  );
}
const DOT_ON = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const DOT_OFF = new THREE.MeshBasicMaterial({ color: '#6b7280' });

const Billboards = memo(function Billboards({ ads, onBillboard, big }) {
  const bySlot = useMemo(() => {
    const m = {};
    for (const a of ads || []) (m[a.slot_id] ||= []).push(a);
    return m;
  }, [ads]);
  return BILLBOARDS.map((b) => <Billboard key={b.id} slot={b} ads={bySlot[b.id] || []} onClick={onBillboard} big={big} />);
});

// -------------------------------------------------------------- traffic
// Dar traffic is mostly bodaboda, bajaji and daladala, with private cars in between.
const TRAFFIC_KINDS = [
  ['moto', '#dc2626'], ['bus', '#fde047'], ['bajaji', '#facc15'], ['car', '#e5e7eb'], ['moto', '#111827'],
  ['bajaji', '#16a34a'], ['suv', '#111827'], ['moto', '#2563eb'], ['bus', '#f8fafc'], ['car', '#1d4ed8'],
  ['moto', '#16a34a'], ['van', '#f8fafc'], ['bajaji', '#2563eb'], ['car', '#7f1d1d'], ['moto', '#f97316'],
  ['bus', '#fde047'], ['suv', '#f8fafc'], ['moto', '#7c3aed'], ['car', '#94a3b8'], ['bajaji', '#dc2626'],
];
const roadCity = ([x1, z1, x2, z2]) => cityAt((x1 + x2) / 2, (z1 + z2) / 2)?.id || 'dar';

/** Vehicles going up and down the roads of the city you're in. */
function Traffic({ cityId = 'dar', lowEnd = false }) {
  const refs = useRef([]);
  const state = useMemo(() => {
    const r = rng(7 + cityId.length);
    const roads = ROADS.filter((rd) => roadCity(rd) === cityId);
    const n = Math.round(roads.length * (lowEnd ? 2.5 : cityId === 'dar' ? 4.5 : 3));
    return Array.from({ length: n }, (_, i) => {
      const [kind, color] = TRAFFIC_KINDS[i % TRAFFIC_KINDS.length];
      const road = roads[i % roads.length];
      const base = kind === 'bus' ? 7 : kind === 'moto' ? 13 : kind === 'bajaji' ? 9 : 10;
      return { kind, color, road, t: r(), dir: r() < 0.5 ? 1 : -1, speed: base * (0.75 + r() * 0.5) };
    });
  }, [cityId, lowEnd]);
  useEffect(() => { trafficCars.length = 0; }, [state]);
  useFrame((_, dt) => {
    dt = Math.min(dt, 0.1);
    state.forEach((s, i) => {
      const g = refs.current[i];
      if (!g) return;
      const [x1, z1, x2, z2] = s.road;
      const len = Math.hypot(x2 - x1, z2 - z1);
      s.t += (s.dir * s.speed * dt) / len;
      if (s.t > 1) { s.t = 1; s.dir = -1; }
      if (s.t < 0) { s.t = 0; s.dir = 1; }
      const horiz = z1 === z2;
      // Bodas weave closer to the kerb than cars do.
      const lane = s.dir * (s.kind === 'moto' ? 2.3 : 1.6);
      const x = x1 + (x2 - x1) * s.t + (horiz ? 0 : lane);
      const z = z1 + (z2 - z1) * s.t + (horiz ? -lane : 0);
      g.position.set(x, 0.1, z);
      const dx = (x2 - x1) * s.dir;
      const dz = (z2 - z1) * s.dir;
      g.rotation.y = Math.atan2(dx, dz);
      // Shared with the player for collisions: half-length along travel, half-width across.
      const c = trafficCars[i] || (trafficCars[i] = {});
      // A car someone just jacked disappears from traffic for a while.
      const gone = c.stolenAt && Date.now() - c.stolenAt < 45_000;
      g.visible = !gone;
      c.gone = gone;
      c.kind = s.kind; c.color = s.color;
      c.x = gone ? 1e6 : x; c.z = gone ? 1e6 : z; c.horiz = horiz; c.len = s.kind === 'bus' ? 3.2 : s.kind === 'moto' || s.kind === 'bajaji' ? 1.1 : 2.1; c.wid = s.kind === 'moto' ? 0.5 : 1;
    });
  });
  useEffect(() => () => { trafficCars.length = 0; }, []);
  return state.map((s, i) => (
    <group key={`${cityId}-${i}`} ref={(el) => (refs.current[i] = el)}>
      <Vehicle lite kind={s.kind} color={s.color} body={s.kind === 'car' ? (i % 3 === 0 ? 'sedan' : 'hatch') : s.kind === 'suv' && i % 2 ? 'suv-big' : undefined} />
      {s.kind === 'bus' && <RouteBoard i={i} />}
      {s.kind === 'moto' && <BodaRider i={i} />}
      <Headlights kind={s.kind} />
    </group>
  ));
}

// --------------------------------------------------------------- karts
/** Little karts lapping the go-kart track. */
function KartLoop({ w, d }) {
  const refs = useRef([]);
  useFrame(({ clock }) => {
    refs.current.forEach((g, i) => {
      if (!g) return;
      const t = clock.elapsedTime * 0.35 + i * 0.8;
      const a = (w - 3) / 2;
      const b = (d - 3) / 2;
      g.position.set(Math.cos(t) * a, 0.1, Math.sin(t) * b);
      g.rotation.y = Math.atan2(-Math.sin(t) * a, Math.cos(t) * b);
    });
  });
  return ['#ef4444', '#3b82f6', '#facc15'].map((col, i) => (
    <group key={col} ref={(el) => (refs.current[i] = el)} scale={0.5}>
      <Car body="sports" color={col} />
    </group>
  ));
}

// ------------------------------------------------------- airport traffic
/** A plane that taxis, takes off over the runway and later lands again, on a loop. */
function AirportTraffic({ w, z }) {
  const ref = useRef();
  const marks = useMemo(() => Array.from({ length: 8 }, (_, i) => -w / 2 + 2 + i * ((w - 4) / 7)), [w]);
  useFrame(({ clock }) => {
    const g = ref.current;
    if (!g) return;
    const T = 48; // seconds per loop
    const t = clock.elapsedTime % T;
    // 0–14 take-off roll + climb (east), 14–30 gone, 30–44 approach + touchdown (from the east), 44–48 parked
    let x = 0, y = 0.75, pitch = 0, vis = true, dir = 1;
    if (t < 14) {
      const k = t / 14;
      x = -w / 2 + 4 + k * k * (w + 120);
      y = 0.75 + Math.max(0, x - 6) * 0.25;
      pitch = x > 6 ? -0.18 : 0;
    } else if (t < 30) vis = false;
    else if (t < 44) {
      const k = (t - 30) / 14;
      dir = -1;
      x = 140 - (1 - (1 - k) * (1 - k)) * (140 + w / 2 - 6);
      y = 0.75 + Math.max(0, x - 4) * 0.22;
      pitch = x > 4 ? 0.05 : 0;
    } else x = -w / 2 + 6, dir = -1;
    g.visible = vis;
    g.position.set(x, y, z);
    g.rotation.set(pitch * dir, dir > 0 ? Math.PI / 2 : -Math.PI / 2, 0, 'YXZ');
  });
  return (
    <group>
      {marks.map((x) => <mesh key={x} geometry={geo('box', 2, 0.02, 0.3)} material={mat('#f8fafc')} position={[x, 0.12, z]} />)}
      <group ref={ref} scale={0.45}><Plane /></group>
    </group>
  );
}

// ------------------------------------------------------------ walkers
/** Which city the player is in (re-checked every few seconds). */
function useCityId() {
  const [id, setId] = useState(() => cityAt(local.x, local.z)?.id || 'dar');
  useEffect(() => {
    const t = setInterval(() => setId(cityAt(local.x, local.z)?.id || 'dar'), 3000);
    return () => clearInterval(t);
  }, []);
  return id;
}

function Walkers({ count = 10, cityId = 'dar' }) {
  const pool = useMemo(() => PLACES.filter((p) => !p.comingSoon && (cityAt(...p.pos)?.id || 'dar') === cityId), [cityId]);
  const items = useMemo(() => {
    const r = rng(42 + cityId.length);
    return Array.from({ length: count }, () => {
      const p = pool[Math.floor(r() * pool.length)] || PLACES[0];
      const pos = [p.pos[0] + (r() - 0.5) * 8, p.pos[1] + p.size[1] / 2 + 3];
      return { appearance: randomAppearance(), pos, target: null, wait: r() * 4, motion: { current: { moving: false } } };
    });
  }, [count, pool]);
  const refs = useRef([]);
  useFrame((_, dt) => {
    dt = Math.min(dt, 0.1);
    items.forEach((w, i) => {
      const g = refs.current[i];
      if (!g) return;
      if (!w.target) {
        w.wait -= dt;
        w.motion.current.moving = false;
        if (w.wait <= 0) {
          const near = pool.filter((p) => Math.hypot(p.pos[0] - w.pos[0], p.pos[1] - w.pos[1]) < 70);
          const p = near[Math.floor(Math.random() * near.length)] || PLACES[0];
          const t = [p.pos[0] + (Math.random() - 0.5) * p.size[0], p.pos[1] + p.size[1] / 2 + 2.5];
          if (!isWater(t[0], t[1])) w.target = t;
          else w.wait = 1;
        }
      } else {
        const dx = w.target[0] - w.pos[0];
        const dz = w.target[1] - w.pos[1];
        const d = Math.hypot(dx, dz);
        if (d < 0.3) {
          w.target = null;
          w.wait = 2 + Math.random() * 5;
        } else {
          const sp = 3.2 * dt;
          w.pos[0] += (dx / d) * sp;
          w.pos[1] += (dz / d) * sp;
          g.rotation.y = Math.atan2(dx, dz);
          w.motion.current.moving = true;
        }
      }
      g.position.set(w.pos[0], 0.1, w.pos[1]);
    });
  });
  return items.map((w, i) => (
    <group key={i} ref={(el) => (refs.current[i] = el)}>
      <Avatar appearance={w.appearance} motion={w.motion} />
    </group>
  ));
}

// ------------------------------------------------------------ street life
// Roadside Dar: mama ntilie stalls, machinga, fruit carts, kahawa sellers, people waiting for the
// daladala, boda stands, friends chatting and people asking for help. Only the spots near you are drawn.
const STREET_KINDS = [
  ['mamantilie', 22], ['machinga', 14], ['matunda', 13], ['kahawa', 10], ['omba', 9], ['stendi', 10], ['stori', 12], ['boda', 10],
];
const STREET_LINES = {
  mamantilie: [['Wali maharage 2,000! 🍛', 'Rice & beans, 2,000! 🍛'], ['Chipsi mayai moto moto! 🍳', 'Hot chipsi mayai! 🍳'], ['Karibu ule, mwanangu 🍲', 'Come and eat, my child 🍲']],
  machinga: [['Viatu bei poa! 👟', 'Shoes, good price! 👟'], ['Mia tano mia tano! 🧢', 'Five hundred each! 🧢'], ['Chagua chagua! 👕', 'Pick, pick! 👕']],
  matunda: [['Embe, nanasi, tikiti! 🍍', 'Mango, pineapple, melon! 🍍'], ['Machungwa matamu! 🍊', 'Sweet oranges! 🍊']],
  kahawa: [['Kahawa chungu, kashata! ☕', 'Bitter coffee, kashata! ☕'], ['Kikombe mia mbili ☕', 'Two hundred a cup ☕']],
  omba: [['Saidia chochote, Mungu akubariki 🙏🏾', 'Anything helps, God bless 🙏🏾'], ['Asante kwa moyo wako 🙏🏾', 'Thank you for your kindness 🙏🏾']],
  stendi: [['Posta! Posta! Kariakoo! 🚌', 'Posta! Posta! Kariakoo! 🚌'], ['Gari imejaa, subiri inayofuata 😅', "Bus is full, wait for the next 😅"]],
  stori: [['Mambo vipi? Poa kichizi! 😂', "What's up? All good! 😂"], ['Simba au Yanga leo? ⚽', 'Simba or Yanga today? ⚽'], ['Umesikia ngoma mpya? 🎶', 'Heard the new song? 🎶']],
  boda: [['Boda boda? Twende! 🏍️', 'Bodaboda? Let\'s go! 🏍️'], ['Buku tu mpaka Sinza 🏍️', 'Just a thousand to Sinza 🏍️']],
};
const look = (body, outfits, extra = {}) => ({ ...randomAppearance(), body, outfit: outfits[Math.floor(Math.random() * outfits.length)], ...extra });
const SIT = { current: { mode: 'sit' } };
const EAT = { current: { mode: 'eat' } };
const COOK = { current: { mode: 'type' } };
const STAND = { current: { moving: false } };

function streetSpots(cityId) {
  const r = rng(99 + cityId.length * 13);
  const total = STREET_KINDS.reduce((n, [, w]) => n + w, 0);
  const pick = () => { let x = r() * total; for (const [k, w] of STREET_KINDS) if ((x -= w) < 0) return k; return 'stori'; };
  const out = [];
  for (const [x1, z1, x2, z2, w] of ROADS.filter((rd) => roadCity(rd) === cityId)) {
    const horiz = z1 === z2;
    const len = Math.hypot(x2 - x1, z2 - z1);
    for (let d = 8; d < len - 8; d += 11) {
      if (r() > 0.55) continue;
      const side = r() < 0.5 ? -1 : 1;
      const off = w / 2 + 2.6;
      const t = d / len;
      const x = x1 + (x2 - x1) * t + (horiz ? 0 : side * off);
      const z = z1 + (z2 - z1) * t + (horiz ? side * off : 0);
      if (isReserved(x, z, 1) || isWater(x, z) || onRoad(x, z, 0.5)) continue;
      // Face the road.
      const rot = horiz ? (side > 0 ? Math.PI : 0) : -side * Math.PI / 2;
      out.push({ id: out.length, kind: pick(), x, z, rot, seed: r() });
    }
  }
  return out;
}

function StreetSpot({ spot, talking, onTap }) {
  const { kind } = spot;
  const people = useMemo(() => {
    const W = ['kitenge', 'kanga', 'sketi-kitenge', 'buibui', 'maxi'];
    const M = ['shati', 'tshirt', 'kikoi', 'shati-check', 'jezi-simba', 'jezi-yanga', 'polo'];
    switch (kind) {
      case 'mamantilie': return [look('woman', ['kitenge', 'kanga', 'sketi-kitenge']), look(spot.seed < 0.5 ? 'man' : 'woman', spot.seed < 0.5 ? M : W)];
      case 'kahawa': return [look('man', ['kanzu'], { hair: 'kofia' }), look('man', M)];
      case 'omba': return [look(spot.seed < 0.5 ? 'man' : 'woman', spot.seed < 0.5 ? ['kikoi', 'tshirt'] : ['kanga'])];
      case 'stendi': return [look('man', M), look('woman', W), look('man', ['shati', 'suti'])];
      case 'stori': return [look('man', M), look('man', M), look('woman', W)];
      case 'boda': return [look('man', ['reflekta']), look('man', ['reflekta'])];
      default: return [look(spot.seed < 0.6 ? 'man' : 'woman', spot.seed < 0.6 ? M : W)];
    }
  }, [kind, spot.seed]);
  const line = useMemo(() => { const ls = STREET_LINES[kind]; return ls[Math.floor(spot.seed * ls.length)]; }, [kind, spot.seed]);
  const bubble = useMemo(() => (talking ? bubbleTexture(L(line[0], line[1])) : null), [talking, line]);
  const tap = (e) => { e.stopPropagation(); onTap(spot.id); };
  const P = (i, pos, rot = 0, motion = STAND) => (
    <group key={i} position={pos} rotation-y={rot}><Avatar appearance={people[i]} motion={motion} /></group>
  );
  let body = null;
  switch (kind) {
    case 'mamantilie':
      body = (<>
        <Umbrella x={-1.6} z={-0.4} c={spot.seed < 0.5 ? '#f97316' : '#16a34a'} />
        <Box w={2.2} h={0.85} d={0.9} color="#92400e" z={0.2} />
        <mesh geometry={geo('cyl', 0.32, 0.28, 0.4, 10)} material={mat('#9ca3af')} position={[-0.5, 1.05, 0.2]} />
        <mesh geometry={geo('cyl', 0.28, 0.24, 0.35, 10)} material={mat('#6b7280')} position={[0.4, 1.02, 0.2]} />
        <mesh geometry={geo('cyl', 0.22, 0.22, 0.1, 10)} material={mat('#fde68a')} position={[0.4, 1.22, 0.2]} />
        <Box w={2} h={0.45} d={0.4} color="#a16207" z={1.7} />
        {P(0, [0, 0, -0.6], 0, COOK)}
        {P(1, [0.3, 0, 1.55], Math.PI, EAT)}
      </>);
      break;
    case 'machinga':
      body = (<>
        <Box w={2.6} h={0.04} d={1.5} color={spot.seed < 0.5 ? '#1d4ed8' : '#b91c1c'} z={0.6} />
        {[-0.9, -0.3, 0.3, 0.9].map((x, i) => <Box key={x} w={0.4} h={0.18} d={0.55} color={['#f8fafc', '#111827', '#f59e0b', '#16a34a'][i]} x={x} y={0.04} z={0.5} />)}
        {[-0.6, 0, 0.6].map((x, i) => <Box key={x} w={0.45} h={0.08} d={0.5} color={['#ec4899', '#38bdf8', '#facc15'][i]} x={x} y={0.04} z={1.05} />)}
        {P(0, [0, 0, -0.5])}
      </>);
      break;
    case 'matunda':
      body = (<>
        <Box w={1.8} h={0.25} d={1.1} color="#78350f" y={0.75} z={0.4} />
        <mesh geometry={geo('cyl', 0.35, 0.35, 0.12, 12)} material={mat('#111827')} rotation-z={Math.PI / 2} position={[0.95, 0.35, 0.4]} />
        <mesh geometry={geo('cyl', 0.35, 0.35, 0.12, 12)} material={mat('#111827')} rotation-z={Math.PI / 2} position={[-0.95, 0.35, 0.4]} />
        {Array.from({ length: 12 }, (_, i) => (
          <mesh key={i} geometry={geo('sphere', 0.17, 8, 6)} material={mat(['#f97316', '#facc15', '#65a30d', '#ef4444'][i % 4])} position={[-0.65 + (i % 4) * 0.43, 1.12 + Math.floor(i / 8) * 0.18, 0.1 + Math.floor((i % 8) / 4) * 0.5]} />
        ))}
        {P(0, [0, 0, -0.7])}
      </>);
      break;
    case 'kahawa':
      body = (<>
        <mesh geometry={geo('cyl', 0.18, 0.28, 0.9, 10)} material={mat('#b45309')} position={[0.6, 0.45, 0.3]} />
        <mesh geometry={geo('cone', 0.18, 0.3, 10)} material={mat('#92400e')} position={[0.6, 1.05, 0.3]} />
        <mesh geometry={geo('cyl', 0.5, 0.5, 0.1, 6)} material={mat('#1f2937')} position={[0.6, 0.05, 0.3]} />
        <Box w={0.5} h={0.4} d={0.5} color="#a16207" x={-0.6} z={1.2} />
        {P(0, [0, 0, -0.2])}
        {P(1, [-0.6, 0, 1.35], Math.PI, SIT)}
      </>);
      break;
    case 'omba':
      body = (<>
        <Box w={1.4} h={0.03} d={1} color="#a8a29e" z={0} />
        <mesh geometry={geo('cyl', 0.22, 0.15, 0.14, 10)} material={mat('#9ca3af')} position={[0, 0.07, 0.75]} />
        {P(0, [0, 0, 0], 0, SIT)}
      </>);
      break;
    case 'stendi':
      body = (<>
        <Box w={0.12} h={2.6} d={0.12} color="#374151" x={-1.6} z={-0.6} />
        <Box w={0.12} h={2.6} d={0.12} color="#374151" x={1.6} z={-0.6} />
        <Box w={3.6} h={0.12} d={1.6} color="#facc15" y={2.6} z={-0.1} />
        <Box w={3} h={0.35} d={0.4} color="#a8a29e" z={-0.6} />
        {P(0, [-1, 0, -0.55], 0, SIT)}
        {P(1, [0.2, 0, 0.4])}
        {P(2, [1.2, 0, 0.6], -0.4)}
      </>);
      break;
    case 'stori':
      body = (<>
        {P(0, [-0.7, 0, 0], Math.PI / 2)}
        {P(1, [0.7, 0, 0], -Math.PI / 2)}
        {P(2, [0, 0, 0.75], Math.PI)}
      </>);
      break;
    case 'boda':
      body = (<>
        <group position={[-1.2, 0, 0.6]} rotation-y={0.3}><Vehicle kind="moto" color="#dc2626" /></group>
        <group position={[0.4, 0, 0.7]} rotation-y={0.2}><Vehicle kind="moto" color="#111827" /></group>
        {P(0, [-0.4, 0, -0.6])}
        {P(1, [1.4, 0, -0.3], -0.5)}
      </>);
      break;
  }
  return (
    <group position={[spot.x, 0.1, spot.z]} rotation-y={spot.rot} onClick={tap}>
      {body}
      {bubble && (
        <sprite position={[0, 3.4, 0]} scale={[1.3 * bubble.aspect, 1.3, 1]} renderOrder={7}>
          <spriteMaterial map={bubble.texture} depthWrite={false} depthTest={false} />
        </sprite>
      )}
    </group>
  );
}

function StreetLife({ cityId = 'dar', max = 14 }) {
  const spots = useMemo(() => streetSpots(cityId), [cityId]);
  const [near, setNear] = useState([]);
  const [talking, setTalking] = useState(null);
  useEffect(() => {
    const pickNear = () => {
      const ids = spots
        .map((s) => [s, Math.hypot(s.x - local.x, s.z - local.z)])
        .filter(([, d]) => d < 80)
        .sort((a, b) => a[1] - b[1])
        .slice(0, max)
        .map(([s]) => s.id)
        .sort((a, b) => a - b);
      setNear((prev) => (prev.join() === ids.join() ? prev : ids));
    };
    pickNear();
    const t = setInterval(pickNear, 1500);
    return () => clearInterval(t);
  }, [spots, max]);
  useEffect(() => {
    if (talking == null) return;
    const t = setTimeout(() => setTalking(null), 4000);
    return () => clearTimeout(t);
  }, [talking]);
  return near.map((id) => <StreetSpot key={`${cityId}-${id}`} spot={spots[id]} talking={talking === id} onTap={setTalking} />);
}

function Districts() {
  return DISTRICTS.map((d) => <FlatText key={d.id} text={d.name.toUpperCase()} pos={[d.pos[0], d.pos[1] + 12]} size={3.2} color="rgba(55,65,81,.35)" />);
}

/** Grass keeps off roads, pavements, water, buildings, forecourts and plots. */
const noGrass = (x, z) => onRoad(x, z, 2.6) || isWater(x, z) || heightAt(x, z, 0.3) > 0 || isReserved(x, z, -1.5);

export function City({ world, ads, onPlace, onPlot, onBillboard, onGround, myUsername, walkers = 10, showLabels = true, mapMode = false, lowEnd = false, grass = false }) {
  const cityId = useCityId();
  return (
    <group>
      <Terrain onGround={onGround} mapMode={mapMode} />
      <MarkerFade off={mapMode} />
      {CITIES.filter((c) => c.id !== 'dar').map((c) => <CityGround key={c.id} city={c} onGround={onGround} />)}
      <Roads onGround={onGround} />
      <Streets lowEnd={lowEnd} />
      {mapMode && <StreetNames />}
      <Filler />
      <Murals />
      {mapMode && <Districts />}
      {grass && <Grass blocked={noGrass} />}
      <Places onPlace={onPlace} businesses={world?.businesses} showLabels={showLabels} mapMode={mapMode} />
      <Plots plots={world?.plots} onPlot={onPlot} myUsername={myUsername} />
      <Billboards ads={ads} onBillboard={onBillboard} big={mapMode} />
      <Traffic cityId={cityId} lowEnd={lowEnd} />
      {!mapMode && <StreetLife cityId={cityId} max={lowEnd ? 7 : 14} />}
      {!mapMode && <Crowds />}
      <Landmarks cityId={cityId} mapMode={mapMode} />
      {walkers > 0 && <Walkers key={cityId} count={walkers} cityId={cityId} />}
    </group>
  );
}
