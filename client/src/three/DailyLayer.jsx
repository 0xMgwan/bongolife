// The daily games in the street: buried chests that burst open when you dig in the right place, and
// the race course with glowing gates, a guide arrow and the ghosts of other players.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useStore } from '../store.js';
import { local } from '../net.js';
import { race, raceFrame, ghostAt, secs } from '../daily.js';
import { Avatar } from './Avatar.jsx';
import { mat, geo, labelTexture } from './textures.js';
import { L } from '../i18n.js';

// ------------------------------------------------------------------ hunt
const GOLD = mat('#e0a92e', { roughness: 0.25, metalness: 0.9, emissive: '#6b4300', emissiveIntensity: 0.5 });
const COINS = Array.from({ length: 26 }, (_, i) => ({ a: i * 2.4, v: 1.4 + ((i * 7) % 10) / 8, up: 3.4 + ((i * 13) % 10) / 5 }));
function Chest({ at }) {
  const root = useRef();
  const lid = useRef();
  const coins = useRef([]);
  const born = useRef(performance.now());
  useFrame(() => {
    const t = (performance.now() - born.current) / 1000;
    root.current.position.y = -0.7 + Math.min(1, t * 2.2) * 0.75;
    lid.current.rotation.x = -Math.min(1, Math.max(0, t - 0.45) * 2.4) * 1.9;
    COINS.forEach((c, i) => {
      const m = coins.current[i];
      const k = t - 0.65;
      m.visible = k > 0;
      if (!m.visible) return;
      const y = 0.6 + c.up * k - 4.6 * k * k;
      const r = Math.min(k, 0.95) * c.v;
      m.position.set(Math.cos(c.a) * r, Math.max(0.05, y), Math.sin(c.a) * r);
      m.rotation.set(y > 0.06 ? t * 9 + i : Math.PI / 2, i, 0);
    });
  });
  const wood = mat('#6b3f1d', { roughness: 0.75 });
  return (
    <group position={[at.x, 0.1, at.z]}>
      <mesh geometry={geo('circle', 0.95, 24)} material={mat('#4a2f1c')} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.015, 0]} />
      {Array.from({ length: 9 }, (_, i) => <mesh key={i} geometry={geo('sphere', 0.17, 8, 6)} material={mat('#5b3a22')} position={[Math.cos(i * 0.7) * 0.9, 0.03, Math.sin(i * 0.7) * 0.9]} scale={[1.3, 0.6, 1]} />)}
      <group ref={root}>
        <mesh geometry={geo('box', 0.9, 0.42, 0.56)} material={wood} position={[0, 0.21, 0]} />
        {[-0.32, 0, 0.32].map((x) => <mesh key={x} geometry={geo('box', 0.07, 0.44, 0.58)} material={GOLD} position={[x, 0.21, 0]} />)}
        <mesh geometry={geo('box', 0.82, 0.08, 0.48)} material={GOLD} position={[0, 0.42, 0]} />
        <group ref={lid} position={[0, 0.42, -0.28]}>
          <mesh geometry={geo('cyl', 0.28, 0.28, 0.9, 16)} material={wood} rotation={[0, 0, Math.PI / 2]} position={[0, 0.01, 0.28]} scale={[0.55, 1, 1]} />
          {[-0.32, 0, 0.32].map((x) => <mesh key={x} geometry={geo('cyl', 0.29, 0.29, 0.07, 16)} material={GOLD} rotation={[0, 0, Math.PI / 2]} position={[x, 0.01, 0.28]} scale={[0.56, 1, 1]} />)}
          <mesh geometry={geo('box', 0.12, 0.15, 0.04)} material={GOLD} position={[0, -0.02, 0.57]} />
        </group>
        <pointLight color="#ffcf66" intensity={9} distance={7} position={[0, 1, 0.3]} />
      </group>
      {COINS.map((_, i) => <mesh key={i} ref={(el) => (coins.current[i] = el)} geometry={geo('cyl', 0.075, 0.075, 0.018, 12)} material={GOLD} visible={false} />)}
    </group>
  );
}
/** A freshly dug hole where there was nothing. */
function Hole({ at }) {
  return (
    <group position={[at.x, 0.12, at.z]}>
      <mesh geometry={geo('circle', 0.42, 20)} material={mat('#3a2415')} rotation={[-Math.PI / 2, 0, 0]} />
      {Array.from({ length: 7 }, (_, i) => <mesh key={i} geometry={geo('sphere', 0.12, 7, 5)} material={mat('#6b4327')} position={[0.35 + Math.cos(i) * 0.25, 0.03, Math.sin(i * 2.1) * 0.3]} scale={[1.2, 0.7, 1]} />)}
    </group>
  );
}

// ------------------------------------------------------------------ race
const beamTex = () => {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 128;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 128);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, 'rgba(255,255,255,.85)');
  x.fillStyle = g; x.fillRect(0, 0, 4, 128);
  return new THREE.CanvasTexture(c);
};
const kit = (() => {
  let k = null;
  return () => (k ||= {
    beam: new THREE.MeshBasicMaterial({ map: beamTex(), color: '#ffc531', transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    faint: new THREE.MeshBasicMaterial({ map: beamTex(), color: '#7dd3fc', transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }),
    ring: new THREE.MeshBasicMaterial({ color: '#ffc531', transparent: true, opacity: 0.85, depthWrite: false }),
    arrow: new THREE.MeshBasicMaterial({ color: '#ffc531' }),
    // Ghosts: a see-through glow, brighter at the edges.
    ghost: new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { c: { value: new THREE.Color('#8fd8ff') } },
      vertexShader: 'varying vec3 n, v; void main() { vec4 p = modelViewMatrix * vec4( position, 1.0 ); n = normalize( normalMatrix * normal ); v = normalize( -p.xyz ); gl_Position = projectionMatrix * p; }',
      fragmentShader: 'varying vec3 n, v; uniform vec3 c; void main() { float r = 1.0 - abs( dot( normalize( n ), normalize( v ) ) ); gl_FragColor = vec4( c * ( 0.5 + r * 0.9 ), 0.2 + r * 0.6 ); }',
    }),
  });
})();
const beamGeo = new THREE.CylinderGeometry(1, 1, 1, 28, 1, true).translate(0, 0.5, 0);
const ringGeo = new THREE.TorusGeometry(1, 0.035, 8, 48).rotateX(-Math.PI / 2);
const arrowGeo = new THREE.ConeGeometry(0.26, 0.8, 4).rotateX(Math.PI / 2);

function Ghost({ g }) {
  const ref = useRef();
  const motion = useRef({ mode: 'idle', moving: false, speed: 1.1 });
  const { texture, aspect } = useMemo(() => labelTexture(`👻 ${g.me ? L('Wewe', 'You') : '@' + g.username} · ${secs(g.ms)}`, { size: 30, bg: g.me ? 'rgba(180,83,9,.85)' : 'rgba(14,116,144,.85)', fg: '#ffffff' }), [g]);
  // Swap every solid part of the avatar for the ghost material.
  const paint = () => ref.current?.traverse((o) => { if (o.isMesh && o.material !== kit().ghost) { if (o.material.isMeshBasicMaterial) o.visible = false; else { o.material = kit().ghost; o.userData.noShadow = true; o.castShadow = false; } } });
  useEffect(() => { paint(); const t = setInterval(paint, 700); return () => clearInterval(t); }, []);
  useFrame(() => {
    const t = Math.max(0, performance.now() - race.goAt);
    const [x, z, done] = ghostAt(g.path, t);
    const [ax, az] = ghostAt(g.path, t + 250);
    const go = race.phase === 'run' && !done && Math.hypot(ax - x, az - z) > 0.15;
    ref.current.position.set(x, 0.1, z);
    if (go) ref.current.rotation.y = Math.atan2(ax - x, az - z);
    motion.current.moving = go;
    motion.current.mode = go ? 'run' : done ? 'cheer' : 'idle';
  });
  return (
    <group ref={ref}>
      <Avatar appearance={g.appearance} motion={motion} />
      <sprite scale={[0.42 * aspect, 0.42, 1]} position={[0, 2.75, 0]} renderOrder={6}><spriteMaterial map={texture} depthWrite={false} /></sprite>
    </group>
  );
}

function Course({ live }) {
  const gate = useRef();
  const after = useRef();
  const arrow = useRef();
  const K = kit();
  useFrame(({ clock }) => {
    raceFrame();
    const p = race.points[race.next];
    if (!p || !gate.current) return;
    const t = clock.elapsedTime;
    gate.current.position.set(p[0], 0.12, p[1]);
    gate.current.children[1].scale.setScalar(5.2 + Math.sin(t * 5) * 0.35);
    const n = race.points[race.next + 1];
    after.current.visible = !!n;
    if (n) after.current.position.set(n[0], 0.12, n[1]);
    arrow.current.position.set(local.x, 2.75 + Math.sin(t * 4) * 0.08, local.z);
    arrow.current.rotation.y = Math.atan2(p[0] - local.x, p[1] - local.z);
  });
  return (
    <>
      <group ref={gate}>
        <mesh geometry={beamGeo} material={K.beam} scale={[4.6, 9, 4.6]} />
        <mesh geometry={ringGeo} material={K.ring} position={[0, 0.03, 0]} />
      </group>
      <mesh ref={after} geometry={beamGeo} material={K.faint} scale={[3.4, 6, 3.4]} />
      <mesh ref={arrow} geometry={arrowGeo} material={K.arrow} />
      {live.ghosts.map((g) => <Ghost key={`${g.username}${g.me}`} g={g} />)}
    </>
  );
}
/** The starting line, shown while you're on your way to it. */
function StartLine({ at }) {
  return (
    <group position={[at[0], 0.12, at[1]]}>
      <mesh geometry={beamGeo} material={kit().beam} scale={[3, 8, 3]} />
      <mesh geometry={ringGeo} material={kit().ring} position={[0, 0.03, 0]} scale={3.2} />
    </group>
  );
}

export function DailyLayer() {
  const chest = useStore((s) => s.huntChest);
  const live = useStore((s) => s.raceLive);
  const going = useStore((s) => s.raceGo);
  const course = useStore((s) => s.race);
  // Chests and holes tidy themselves away.
  useEffect(() => {
    if (!chest) return undefined;
    const t = setTimeout(() => useStore.setState({ huntChest: null }), chest.found ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [chest]);
  return (
    <>
      {chest && (chest.miss ? <Hole key={chest.at} at={chest} /> : chest.found ? <Chest key={chest.at} at={chest} /> : <Hole key={chest.at} at={{ x: local.x, z: local.z }} />)}
      {going && course && <StartLine at={course.points[0]} />}
      {live && <Course live={live} />}
    </>
  );
}
