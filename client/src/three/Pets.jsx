// Pets walking with their owner: a dog, a cat or a goat trotting at your heel, or a parrot
// flying by your shoulder. Low-poly, built from a handful of shared shapes; legs trot, tails wag,
// the parrot flaps. Everyone sees everyone's pet.
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../store.js';
import { local, remotes } from '../net.js';

const G = {
  box: new THREE.BoxGeometry(1, 1, 1),
  ball: new THREE.SphereGeometry(0.5, 12, 10),
  cone: new THREE.ConeGeometry(0.5, 1, 8),
  leg: new THREE.CylinderGeometry(0.5, 0.42, 1, 7).translate(0, -0.5, 0),
  tail: new THREE.CylinderGeometry(0.35, 0.5, 1, 6).translate(0, 0.5, 0),
};
const mats = new Map();
const mat = (c) => {
  if (!mats.has(c)) mats.set(c, new THREE.MeshLambertMaterial({ color: c }));
  return mats.get(c);
};
const M = (props) => <mesh castShadow {...props} />;

/** Four-legged pets share one rig: body, head, legs that trot, a tail that wags. */
const QUAD = {
  dog: { fur: '#a16207', dark: '#5b3a12', size: 1, legH: 0.3, body: [0.32, 0.26, 0.62], head: [0.26, 0.24, 0.3], snout: true, ears: 'flop', tail: 'up' },
  cat: { fur: '#f97316', dark: '#9a3412', size: 0.72, legH: 0.24, body: [0.26, 0.24, 0.56], head: [0.26, 0.24, 0.24], snout: false, ears: 'point', tail: 'tall' },
  goat: { fur: '#e7e5e4', dark: '#57534e', size: 1.05, legH: 0.42, body: [0.36, 0.32, 0.66], head: [0.22, 0.26, 0.32], snout: true, ears: 'side', tail: 'stub', horns: true, beard: true },
};

function Quad({ kind, motion }) {
  const d = QUAD[kind];
  const legs = useRef([]);
  const tail = useRef();
  const head = useRef();
  const body = useRef();
  const t = useRef(Math.random() * 10);
  useFrame((_, dt) => {
    const m = motion.current;
    t.current += Math.min(dt, 0.1) * (m.mode === 'run' ? 14 : m.moving ? 9 : 2);
    const sw = m.moving ? (m.mode === 'run' ? 0.9 : 0.6) : 0;
    legs.current.forEach((l, i) => { if (l) l.rotation.x = Math.sin(t.current + (i === 0 || i === 3 ? 0 : Math.PI)) * sw; });
    if (tail.current) tail.current.rotation.z = Math.sin(t.current * (m.moving ? 1 : 3)) * (kind === 'dog' ? 0.6 : 0.25);
    if (head.current) head.current.rotation.y = m.moving ? 0 : Math.sin(t.current * 0.3) * 0.35;
    if (body.current) body.current.position.y = d.legH + (m.moving ? Math.abs(Math.sin(t.current)) * 0.03 : 0);
  });
  const [bw, bh, bl] = d.body;
  const [hw, hh, hl] = d.head;
  const fur = mat(d.fur);
  const dark = mat(d.dark);
  const lw = bw * 0.28;
  return (
    <group scale={d.size}>
      <group ref={body}>
        <M geometry={G.ball} material={fur} scale={[bw, bh, bl]} position={[0, bh * 0.5, 0]} />
        {/* head */}
        <group ref={head} position={[0, bh * 0.85 + (kind === 'goat' ? 0.1 : 0), bl * 0.48]}>
          <M geometry={G.ball} material={fur} scale={[hw, hh, hl]} />
          {d.snout && <M geometry={G.ball} material={fur} scale={[hw * 0.6, hh * 0.5, hl * 0.6]} position={[0, -hh * 0.15, hl * 0.42]} />}
          <M geometry={G.ball} material={mat('#111')} scale={0.05} position={[0, d.snout ? -hh * 0.05 : -hh * 0.08, hl * (d.snout ? 0.72 : 0.48)]} />
          {[-1, 1].map((s) => <M key={s} geometry={G.ball} material={mat('#111')} scale={0.045} position={[s * hw * 0.24, hh * 0.12, hl * 0.43]} />)}
          {d.ears === 'flop' && [-1, 1].map((s) => <M key={s} geometry={G.box} material={dark} scale={[0.05, 0.16, 0.1]} position={[s * hw * 0.48, hh * 0.05, -hl * 0.05]} rotation={[0, 0, s * 0.25]} />)}
          {d.ears === 'point' && [-1, 1].map((s) => <M key={s} geometry={G.cone} material={fur} scale={[0.09, 0.12, 0.06]} position={[s * hw * 0.3, hh * 0.5, -hl * 0.05]} rotation={[0, 0, s * -0.2]} />)}
          {d.ears === 'side' && [-1, 1].map((s) => <M key={s} geometry={G.ball} material={fur} scale={[0.14, 0.05, 0.07]} position={[s * hw * 0.55, hh * 0.18, -hl * 0.1]} />)}
          {d.horns && [-1, 1].map((s) => <M key={s} geometry={G.cone} material={mat('#78716c')} scale={[0.045, 0.18, 0.045]} position={[s * hw * 0.22, hh * 0.55, -hl * 0.22]} rotation={[-0.6, 0, s * 0.15]} />)}
          {d.beard && <M geometry={G.cone} material={mat('#d6d3d1')} scale={[0.06, 0.12, 0.06]} position={[0, -hh * 0.55, hl * 0.42]} rotation={[Math.PI, 0, 0]} />}
        </group>
        {/* tail */}
        <group ref={tail} position={[0, bh * 0.7, -bl * 0.48]} rotation={[d.tail === 'tall' ? -0.2 : d.tail === 'up' ? -0.7 : -1.2, 0, 0]}>
          <M geometry={G.tail} material={d.tail === 'stub' ? fur : dark} scale={[0.05, d.tail === 'tall' ? 0.42 : d.tail === 'up' ? 0.26 : 0.1, 0.05]} />
        </group>
      </group>
      {/* legs: front-left, front-right, back-left, back-right */}
      {[[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([sx, sz], i) => (
        <group key={i} ref={(el) => { legs.current[i] = el; }} position={[sx * bw * 0.28, d.legH + 0.03, sz * bl * 0.3]}>
          <M geometry={G.leg} material={i < 2 ? fur : dark} scale={[lw, d.legH + 0.03, lw]} />
        </group>
      ))}
    </group>
  );
}

function Parrot({ motion }) {
  const wings = useRef([]);
  const t = useRef(Math.random() * 10);
  useFrame((_, dt) => {
    t.current += Math.min(dt, 0.1) * (motion.current.moving ? 22 : 9);
    wings.current.forEach((w, i) => { if (w) w.rotation.z = (i ? -1 : 1) * (0.3 + Math.sin(t.current) * 0.7); });
  });
  const green = mat('#16a34a');
  return (
    <group scale={1.1}>
      <M geometry={G.ball} material={green} scale={[0.13, 0.16, 0.2]} />
      <M geometry={G.ball} material={green} scale={[0.12, 0.12, 0.12]} position={[0, 0.1, 0.1]} />
      <M geometry={G.ball} material={mat('#fde047')} scale={[0.08, 0.06, 0.06]} position={[0, 0.08, 0.15]} />
      <M geometry={G.cone} material={mat('#1f2937')} scale={[0.04, 0.07, 0.04]} position={[0, 0.07, 0.19]} rotation={[Math.PI / 2 + 0.4, 0, 0]} />
      {[-1, 1].map((s) => <M key={s} geometry={G.ball} material={mat('#111')} scale={0.025} position={[s * 0.05, 0.13, 0.14]} />)}
      <M geometry={G.box} material={mat('#dc2626')} scale={[0.07, 0.03, 0.22]} position={[0, -0.04, -0.2]} rotation={[0.35, 0, 0]} />
      {[-1, 1].map((s, i) => (
        <group key={s} ref={(el) => { wings.current[i] = el; }} position={[s * 0.07, 0.03, 0]}>
          <M geometry={G.box} material={mat(i ? '#15803d' : '#22c55e')} scale={[0.2, 0.02, 0.13]} position={[s * 0.1, 0, -0.02]} />
          <M geometry={G.box} material={mat('#2563eb')} scale={[0.1, 0.021, 0.06]} position={[s * 0.16, 0, -0.06]} />
        </group>
      ))}
    </group>
  );
}

// Where each pet keeps to, relative to the owner: [side, forward, height].
const SLOT = { dog: [-0.85, -0.7, 0], cat: [0.8, -0.6, 0], goat: [-0.95, -1, 0], parrot: [0.42, 0.05, 1.72] };

function Pet({ kind, boss }) {
  const g = useRef();
  const motion = useRef({ moving: false, mode: 'idle' });
  const p = useRef(null);
  const t = useRef(0);
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const b = boss();
    const el = g.current;
    if (!el) return;
    el.visible = !!b && !b.hidden;
    if (!b || b.hidden) { p.current = null; return; }
    const [sx, fz, h] = SLOT[kind];
    const c = Math.cos(b.ry);
    const s = Math.sin(b.ry);
    const tx = b.x + sx * c + fz * s;
    const tz = b.z - sx * s + fz * c;
    if (!p.current || Math.hypot(tx - p.current.x, tz - p.current.z) > 25) p.current = { x: tx, z: tz, ry: b.ry };
    const cur = p.current;
    const dx = tx - cur.x;
    const dz = tz - cur.z;
    const d = Math.hypot(dx, dz);
    const step = Math.min(d, Math.max(kind === 'parrot' ? 6 : 4.5, d * 3.2) * dt);
    if (d > 0.04) { cur.x += (dx / d) * step; cur.z += (dz / d) * step; }
    const want = d > 0.35 ? Math.atan2(dx, dz) : b.ry;
    let diff = want - cur.ry;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    cur.ry += diff * Math.min(1, dt * 7);
    motion.current.moving = d > 0.35;
    motion.current.mode = d > 2.2 ? 'run' : d > 0.35 ? 'walk' : 'idle';
    t.current += dt;
    el.position.set(cur.x, 0.1 + (h ? h + Math.sin(t.current * 3) * 0.06 : 0), cur.z);
    el.rotation.y = cur.ry;
  });
  return <group ref={g}>{kind === 'parrot' ? <Parrot motion={motion} /> : QUAD[kind] ? <Quad kind={kind} motion={motion} /> : null}</group>;
}

export function PetsLayer() {
  const mine = useStore((s) => s.me?.pet || null);
  useStore((s) => s.roster); // re-render when remote pets change
  const meBoss = useMemo(() => () => ({ x: local.x, z: local.z, ry: local.ry, hidden: !!useStore.getState().inside || !!useStore.getState().stolenCar || !!useStore.getState().me?.activeVehicle || local.driving }), []);
  const remoteBoss = (id) => () => { const x = remotes.get(id); return x ? { x: x.tx, z: x.tz, ry: x.tr || 0, hidden: !!x.v || !!x.inside } : null; };
  const others = [...remotes.values()].filter((r) => r.pet);
  return (
    <>
      {mine && <Pet key={`me-${mine}`} kind={mine} boss={meBoss} />}
      {others.map((r) => <Pet key={`${r.id}-${r.pet}`} kind={r.pet} boss={remoteBoss(r.id)} />)}
    </>
  );
}
