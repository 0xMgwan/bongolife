// The ocean, trees, palms and grass. Water shades from turquoise shallows to deep blue using a map of
// how far each point is from the shore; plants are leaf cards that sway in the wind.
import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cityById, isWater, cityAt } from '@shared/world.js';
import { local } from '../net.js';
import { U, TIER, lit, foliage } from './gfx.js';

const rng = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

// ------------------------------------------------------------------ ocean
const SHORE = 128; // cells across the city
/** Distance to land (0 at the shore … 1 at 40 m out) over a city, as a small texture. */
function shoreTexture(city) {
  const n = SHORE;
  const span = city.half * 2 + 80;
  const cell = span / n;
  const [cx, cz] = city.center;
  const land = [];
  const wet = new Uint8Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    // Outside the map is open sea (sampled at the nearest edge so the coast doesn't wrap round).
    const x = cx - span / 2 + (i + 0.5) * cell, z = cz - span / 2 + (j + 0.5) * cell;
    const kx = Math.max(cx - city.half + 1, Math.min(cx + city.half - 1, x)), kz = Math.max(cz - city.half + 1, Math.min(cz + city.half - 1, z));
    wet[j * n + i] = isWater(kx, kz) ? 1 : 0;
  }
  // Two-pass chamfer distance transform.
  const d = new Float32Array(n * n).fill(1e6);
  for (let k = 0; k < n * n; k++) if (!wet[k]) { d[k] = 0; land.push(k); }
  const at = (i, j) => (i < 0 || j < 0 || i >= n || j >= n ? 1e6 : d[j * n + i]);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) d[j * n + i] = Math.min(at(i, j), at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + 1.414, at(i + 1, j - 1) + 1.414);
  for (let j = n - 1; j >= 0; j--) for (let i = n - 1; i >= 0; i--) d[j * n + i] = Math.min(at(i, j), at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + 1.414, at(i - 1, j + 1) + 1.414);
  const px = new Uint8Array(n * n * 4);
  for (let k = 0; k < n * n; k++) px.set([Math.min(255, (d[k] * cell / 40) * 255), 0, 0, 255], k * 4);
  const t = new THREE.DataTexture(px, n, n, THREE.RGBAFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return { t, box: new THREE.Vector4(cx - span / 2, cz - span / 2, span, span) };
}

const oceanCache = new Map();
/** Sea (or lake) material for a city: waves, sky reflections, sun glitter, shallows and foam. */
export function oceanMat(cityId = 'dar') {
  if (oceanCache.has(cityId)) return oceanCache.get(cityId);
  const lake = cityId === 'mwz';
  const { t, box } = shoreTexture(cityById[cityId]);
  const m = lit({ color: '#ffffff', roughness: 0.1, metalness: 0 });
  const std = m.isMeshStandardMaterial;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U, {
      uShore: { value: t }, uBox: { value: box },
      uShallow: { value: new THREE.Color(lake ? '#3f8f8a' : '#35b8b4') }, uMid: { value: new THREE.Color(lake ? '#1d5f70' : '#0f7f9d') }, uDeep: { value: new THREE.Color(lake ? '#0c3347' : '#063a5c') },
    });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', '#include <project_vertex>\nvWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vWP; uniform float uTime, uWet, uWind; uniform sampler2D uNoise, uShore; uniform vec4 uBox; uniform vec3 uShallow, uMid, uDeep;
        float blFoam = 0.0;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        float off = texture2D( uShore, ( vWP.xz - uBox.xy ) / uBox.zw ).r * 40.0;
        vec4 w1 = texture2D( uNoise, vWP.xz * 0.018 + uTime * vec2( 0.004, 0.002 ) );
        vec4 w2 = texture2D( uNoise, vWP.zx * 0.11 + uTime * vec2( -0.012, 0.009 ) );
        float reef = off + ( w1.r - 0.5 ) * 12.0;
        vec3 sea = mix( uShallow, uMid, smoothstep( 1.0, 14.0, reef ) );
        sea = mix( sea, uDeep, smoothstep( 9.0, 36.0, reef ) );
        // light rippling on the sand in the shallows
        float ca = 1.0 - abs( texture2D( uNoise, vWP.xz * 0.16 + uTime * 0.013 ).r - texture2D( uNoise, vWP.zx * 0.18 - uTime * 0.012 ).g ) * 5.0;
        sea += vec3( 0.12, 0.17, 0.14 ) * max( ca, 0.0 ) * smoothstep( 9.0, 1.0, off );
        // breakers rolling in, and a lacy edge where the water meets the land
        float roll = fract( off * 0.13 + uTime * 0.09 + w1.g * 0.9 );
        float line = smoothstep( 0.86, 0.97, roll ) * smoothstep( 1.0, 0.985, roll ) * smoothstep( 15.0, 4.0, off );
        float lace = smoothstep( 0.42, 0.62, w2.r * 0.6 + w2.g * 0.45 );
        float edge = smoothstep( 2.4 + sin( uTime * 0.7 + w1.r * 9.0 ) * 0.7, 0.2, off );
        float caps = smoothstep( 0.8, 0.95, w2.g * 0.5 + w1.g * 0.55 ) * uWind * 0.5;
        blFoam = clamp( line * lace * 1.1 + edge * ( 0.45 + lace * 0.55 ) + caps, 0.0, 1.0 );
        diffuseColor.rgb = mix( sea * 0.72, vec3( 0.9, 0.94, 0.95 ), blFoam );`);
    if (std) sh.fragmentShader = sh.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( 0.09, 0.85, blFoam );')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          float far = clamp( 1.0 - length( vViewPosition ) / 420.0, 0.12, 1.0 );
          vec2 g = ( texture2D( uNoise, vWP.xz * 0.035 + uTime * vec2( 0.011, 0.007 ) ).rg - 0.5 ) * 0.34;
          g += ( texture2D( uNoise, vWP.zx * 0.12 + uTime * vec2( -0.021, 0.016 ) ).gr - 0.5 ) * 0.3;
          g += ( texture2D( uNoise, vWP.xz * 0.47 + uTime * vec2( 0.045, -0.038 ) ).rg - 0.5 ) * 0.2;
          normal = normalize( normal + ( viewMatrix * vec4( g.x, 0.0, g.y, 0.0 ) ).xyz * far * ( 0.7 + uWind * 0.6 ) );
        }`);
  };
  m.customProgramCacheKey = () => 'bl-ocean';
  oceanCache.set(cityId, m);
  return m;
}

// ------------------------------------------------------------------ leaves
function leafCanvas(w, h, draw) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
/** A spray of small broad leaves (mango / almond trees). */
const sprayTex = () => leafCanvas(256, 256, (x) => {
  const r = rng(41);
  for (let i = 0; i < 230; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 104;
    const px = 128 + Math.cos(a) * d, py = 128 + Math.sin(a) * d;
    const l = 20 + (i / 230) * 26 + r() * 10; // brighter leaves on top
    x.save();
    x.translate(px, py);
    x.rotate(a + (r() - 0.5) * 2);
    x.fillStyle = `hsl(${88 + r() * 26},${42 + r() * 16}%,${l}%)`;
    x.beginPath(); x.ellipse(0, 0, 15 + r() * 7, 5.5 + r() * 3, 0, 0, 7); x.fill();
    x.strokeStyle = `hsla(80,45%,${l + 14}%,.55)`; x.lineWidth = 1;
    x.beginPath(); x.moveTo(-14, 0); x.lineTo(14, 0); x.stroke();
    x.restore();
  }
});
/** One coconut frond: a midrib with long hanging leaflets. */
const frondTex = () => leafCanvas(128, 512, (x) => {
  const r = rng(77);
  for (let y = 14; y < 500; y += 5) {
    const k = y / 512;
    const len = 60 * Math.sin(Math.PI * Math.min(1, 0.16 + k * 0.9)) + 4;
    for (const s of [-1, 1]) {
      x.strokeStyle = `hsl(${84 + r() * 22},${48 + r() * 14}%,${25 + r() * 17}%)`;
      x.lineWidth = 4.4;
      x.beginPath(); x.moveTo(64, y); x.quadraticCurveTo(64 + s * len * 0.6, y - 6, 64 + s * len, y - 26 - r() * 9); x.stroke();
    }
  }
  x.strokeStyle = '#8d9a4a'; x.lineWidth = 5; x.beginPath(); x.moveTo(64, 512); x.lineTo(64, 20); x.stroke();
});
const LOW = TIER === 'low';

/** Leaf cards scattered over blobs; normals point out of the crown so it is lit as one soft volume. */
function crown(blobs, per, size, seed) {
  const r = rng(seed);
  const parts = [];
  const q = new THREE.Quaternion(), e = new THREE.Euler(), v = new THREE.Vector3();
  for (const [bx, by, bz, br, flat = 1] of blobs) for (let i = 0; i < per; i++) {
    const u = r() * 2 - 1, a = r() * Math.PI * 2, d = br * (0.55 + r() * 0.45);
    v.set(Math.sqrt(1 - u * u) * Math.cos(a), u * flat, Math.sqrt(1 - u * u) * Math.sin(a)).multiplyScalar(d);
    const g = new THREE.PlaneGeometry(size * (0.8 + r() * 0.5), size * (0.8 + r() * 0.5));
    q.setFromEuler(e.set((r() - 0.5) * 2.4 - 0.6, r() * 6.3, (r() - 0.5) * 1.6));
    g.applyQuaternion(q);
    g.translate(bx + v.x, by + v.y, bz + v.z);
    const n = g.attributes.normal, p = g.attributes.position;
    for (let k = 0; k < n.count; k++) {
      v.set(p.getX(k), (p.getY(k) - blobs[0][1]) * 1.1 + 0.45, p.getZ(k)).normalize();
      n.setXYZ(k, v.x, v.y, v.z);
    }
    parts.push(g);
  }
  return mergeGeometries(parts);
}
/** A tapered, slightly crooked limb between points. */
function limb(points, r0, r1, seg = 6) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const g = new THREE.TubeGeometry(curve, 6, 1, seg, false);
  const p = g.attributes.position;
  for (let i = 0; i <= 6; i++) {
    const c = curve.getPointAt(i / 6), rad = r0 + (r1 - r0) * (i / 6);
    for (let j = 0; j <= seg; j++) { const k = i * (seg + 1) + j; p.setXYZ(k, c.x + (p.getX(k) - c.x) * rad, c.y + (p.getY(k) - c.y) * rad, c.z + (p.getZ(k) - c.z) * rad); }
  }
  return g;
}
const MODELS = {
  // Broad shade tree
  mango: () => ({
    wood: mergeGeometries([limb([[0, 0, 0], [0.08, 0.9, 0.04], [0, 2, 0]], 0.3, 0.17), limb([[0, 1.5, 0], [0.5, 2.3, 0.2], [1, 2.9, 0.4]], 0.14, 0.05), limb([[0, 1.6, 0], [-0.5, 2.3, -0.3], [-0.9, 3, -0.6]], 0.14, 0.05), limb([[0, 1.8, 0], [0.1, 2.6, -0.5], [0.2, 3.3, -0.8]], 0.12, 0.04)]),
    leaf: crown([[0, 3.3, 0, 1.35, 0.8], [1, 3, 0.4, 0.95, 0.8], [-0.95, 3.1, -0.45, 1, 0.8], [0.15, 3.9, -0.4, 0.9, 0.8], [-0.2, 2.9, 0.95, 0.85, 0.75]], LOW ? 9 : 22, LOW ? 1.3 : 0.95, 9),
  }),
  // Flat-topped umbrella acacia
  acacia: () => ({
    wood: mergeGeometries([limb([[0, 0, 0], [0.12, 1.2, 0], [-0.05, 2.4, 0.05]], 0.2, 0.12), limb([[0, 2.2, 0], [0.7, 3.2, 0.2], [1.6, 3.8, 0.4]], 0.09, 0.03), limb([[0, 2.2, 0], [-0.7, 3.3, -0.2], [-1.6, 3.85, -0.5]], 0.09, 0.03), limb([[0, 2.3, 0], [0.1, 3.2, -0.8], [0.2, 3.9, -1.5]], 0.08, 0.03), limb([[0, 2.3, 0], [0, 3.2, 0.7], [-0.2, 3.9, 1.5]], 0.08, 0.03)]),
    leaf: crown([[0, 4.1, 0, 1.5, 0.22], [1.4, 3.95, 0.3, 1.1, 0.22], [-1.4, 4, -0.4, 1.1, 0.22], [0.1, 4, -1.4, 1.05, 0.22], [-0.2, 4, 1.4, 1.05, 0.22]], LOW ? 8 : 18, LOW ? 1.2 : 0.85, 23),
  }),
  // Coconut palm: leaning ringed trunk, arching fronds
  palm: () => {
    const top = [0.75, 5.2, 0.1];
    const fronds = [];
    const n = LOW ? 8 : 13;
    for (let i = 0; i < n; i++) {
      const g = new THREE.PlaneGeometry(0.95, 2.7, 2, 6).rotateX(-Math.PI / 2).translate(0, 0, -1.35);
      const up = i % 3 === 0 ? 0.75 : i % 3 === 1 ? 0.35 : 0.02;
      const p = g.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const t = -p.getZ(k) / 2.7;
        // rise, then droop; leaflets hang from the midrib
        p.setY(k, up * t * 1.9 - t * t * (1.5 + up * 0.6) - Math.abs(p.getX(k)) * 0.5);
        p.setZ(k, p.getZ(k) * (1 - t * 0.16));
      }
      g.computeVertexNormals();
      const nn = g.attributes.normal;
      for (let k = 0; k < nn.count; k++) nn.setY(k, Math.abs(nn.getY(k)) + 0.35);
      g.rotateY((i / n) * Math.PI * 2 + (i % 2) * 0.2);
      g.translate(...top);
      fronds.push(g);
    }
    const nuts = [0, 1, 2, 3].map((i) => new THREE.SphereGeometry(0.13, 7, 5).translate(top[0] + Math.cos(i * 1.6) * 0.2, top[1] - 0.2, top[2] + Math.sin(i * 1.6) * 0.2));
    return { wood: mergeGeometries([limb([[0, 0, 0], [0.1, 1.6, 0], [0.38, 3.5, 0.05], top], 0.2, 0.1, 7), ...nuts]), leaf: mergeGeometries(fronds) };
  },
};
const models = new Map();
const model = (k) => { if (!models.has(k)) models.set(k, MODELS[k]()); return models.get(k); };
let M = null;
const mats = () => (M ||= {
  wood: lit({ color: '#6d5440', roughness: 0.95 }),
  palmWood: lit({ color: '#8f7a5e', roughness: 0.95 }),
  leaf: foliage(lit({ map: sprayTex(), alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.78 }), { sway: 0.05, from: 2 }),
  frond: foliage(lit({ map: frondTex(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.6 }), { sway: 0.07, from: 3 }),
});

function Many({ items, geometry, material, scale = 1 }) {
  const ref = useRef();
  useLayoutEffect(() => {
    if (!ref.current) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), e = new THREE.Euler();
    items.forEach(([x, z, k], i) => {
      // Every plant is turned, stretched and leaned a little differently.
      const a = Math.abs(Math.sin(x * 12.99 + z * 78.23) * 43758.5) % 1;
      m.compose(p.set(x, 0.02, z), q.setFromEuler(e.set((a - 0.5) * 0.09, a * 6.28, (0.5 - a) * 0.07)), s.set(k * scale * (0.92 + a * 0.2), k * scale * (0.86 + ((a * 7) % 1) * 0.34), k * scale * (0.92 + a * 0.2)));
      ref.current.setMatrixAt(i, m);
    });
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [items, scale]);
  if (!items.length) return null;
  return <instancedMesh ref={ref} args={[geometry, material, items.length]} frustumCulled={false} />;
}
/** Instanced trees of one kind: 'mango' | 'acacia' | 'palm'. `items` = [x, z, size]. */
export const Trees = memo(function Trees({ items, kind = 'mango' }) {
  const g = model(kind);
  const mt = mats();
  const palm = kind === 'palm';
  return (
    <>
      <Many items={items} geometry={g.wood} material={palm ? mt.palmWood : mt.wood} scale={palm ? 1.15 : 1.25} />
      <Many items={items} geometry={g.leaf} material={palm ? mt.frond : mt.leaf} scale={palm ? 1.15 : 1.25} />
    </>
  );
});
const ONE = [[0, 0, 1]];
/** A single plant for gardens and resorts. */
export function Plant({ x = 0, z = 0, size = 1, kind = 'palm' }) {
  return <group position={[x, 0, z]} scale={size}><Trees items={ONE} kind={kind} /></group>;
}

// ------------------------------------------------------------------ grass
const bladeTex = () => leafCanvas(128, 128, (x) => {
  const r = rng(5);
  for (let i = 0; i < 46; i++) {
    const bx = 14 + r() * 100, tip = bx + (r() - 0.5) * 46, h = 50 + r() * 72;
    x.fillStyle = `hsl(${62 + r() * 40},${34 + r() * 22}%,${34 + r() * 24}%)`;
    x.beginPath(); x.moveTo(bx - 3, 128); x.quadraticCurveTo(bx - 1, 128 - h * 0.6, tip, 128 - h); x.quadraticCurveTo(bx + 3, 128 - h * 0.5, bx + 3, 128); x.fill();
  }
});
/** Tufts of grass around the player, on open ground only. `blocked(x, z)` says where nothing grows. */
export function Grass({ blocked, count = 5200, radius = 36 }) {
  const ref = useRef();
  const last = useRef([1e9, 1e9]);
  const geometry = useMemo(() => mergeGeometries([0, 1.05, 2.1].map((a) => {
    const g = new THREE.PlaneGeometry(0.62, 0.34).translate(0, 0.16, 0).rotateY(a);
    const n = g.attributes.normal;
    for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
    return g;
  })), []);
  const material = useMemo(() => foliage(lit({ color: '#b9b9a4', map: bladeTex(), alphaTest: 0.35, side: THREE.DoubleSide, roughness: 0.9 }), { sway: 0.28, from: 0.05 }), []);
  useFrame(() => {
    const im = ref.current;
    if (!im || Math.hypot(local.x - last.current[0], local.z - last.current[1]) < 6) return;
    last.current = [local.x, local.z];
    // A fixed grid of candidate spots, hashed, so tufts stay put as you walk past them.
    const cell = Math.sqrt((Math.PI * radius * radius) / (count * 1.5));
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), p = new THREE.Vector3(), s = new THREE.Vector3();
    let n = 0;
    const i0 = Math.floor((local.x - radius) / cell), i1 = Math.ceil((local.x + radius) / cell);
    const j0 = Math.floor((local.z - radius) / cell), j1 = Math.ceil((local.z + radius) / cell);
    for (let i = i0; i <= i1 && n < count; i++) for (let j = j0; j <= j1 && n < count; j++) {
      const h = Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1;
      const clump = Math.sin(i * cell * 0.21) * Math.cos(j * cell * 0.17) + Math.sin(i * cell * 0.06 + j * cell * 0.09);
      if (h > 0.62 + clump * 0.3) continue;
      const x = (i + ((h * 13) % 1)) * cell, z = (j + ((h * 29) % 1)) * cell;
      const d = Math.hypot(x - local.x, z - local.z);
      if (d > radius || blocked(x, z) || !cityAt(x, z)) continue;
      const k = (0.55 + ((h * 7) % 1) * 0.8) * Math.min(1, (radius - d) / 7);
      m.compose(p.set(x, 0.03, z), q.setFromAxisAngle(up, h * 40), s.set(k * 1.1, k, k * 1.1));
      im.setMatrixAt(n++, m);
    }
    im.count = n;
    im.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[geometry, material, count]} frustumCulled={false} userData={{ flat: true }} />;
}

// ------------------------------------------------------------------ rain on the ground
/** Splash rings where drops land around the camera. */
export function Splashes({ count = 160 }) {
  const ref = useRef();
  const mat = useMemo(() => new THREE.MeshBasicMaterial({
    transparent: true, depthWrite: false, opacity: 0.5, color: '#e6f0f7',
    map: leafCanvas(64, 64, (x) => { x.strokeStyle = 'rgba(255,255,255,.9)'; x.lineWidth = 3; x.beginPath(); x.arc(32, 32, 26, 0, 7); x.stroke(); }),
  }), []);
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), []);
  const drops = useMemo(() => Array.from({ length: count }, () => ({ x: 0, z: 0, t: Math.random() })), [count]);
  const o = useMemo(() => new THREE.Object3D(), []);
  useFrame((_, dt) => {
    const im = ref.current;
    const wet = U.uWet.value;
    im.visible = wet > 0.3;
    if (!im.visible) return;
    const live = Math.floor(count * Math.min(1, wet));
    for (let i = 0; i < live; i++) {
      const d = drops[i];
      d.t += Math.min(dt, 0.05) * 3.2;
      if (d.t > 1) { d.t = 0; const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 22; d.x = local.x + Math.cos(a) * r; d.z = local.z + Math.sin(a) * r; }
      o.position.set(d.x, 0.125, d.z);
      o.scale.setScalar(0.04 + Math.sin(d.t * Math.PI) * 0.2);
      o.updateMatrix();
      im.setMatrixAt(i, o.matrix);
    }
    im.count = live;
    im.instanceMatrix.needsUpdate = true;
  });
  return <instancedMesh ref={ref} args={[geo, mat, count]} frustumCulled={false} renderOrder={3} />;
}
