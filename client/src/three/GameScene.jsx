import { Suspense, useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gameClock, CITIES } from '@shared/world.js';
import { City } from './City.jsx';
import { LocalPlayer, RemotePlayers, ParkedCar } from './Players.jsx';
import { AudioDriver } from './AudioDriver.jsx';
import { ActivityScene, SCENES, SCENE_ORIGIN, sceneCam, sceneFocus } from './Scenes.jsx';
import { Effects } from './Effects.jsx';
import { cameraHook } from '../ui/Camera.jsx';
import { setCityNight } from './CityDecor.jsx';
import { HomeScene, HOME_ORIGIN, homeView, homeAvatar } from './HomeScene.jsx';
import { livePartyAt } from '../ui/events.js';
import { MapPins } from './MapPins.jsx';
import { StreetLayer } from './Street.jsx';
import { GuardsLayer } from './Guards.jsx';
import { PetsLayer } from './Pets.jsx';
import { useStore } from '../store.js';
import { Rain, weatherHere, gloomOf, isStorm } from './Weather.jsx';
import { local, view } from '../net.js';

const zoom = { value: 1, target: 1 };
export const setZoom = (z) => (zoom.target = Math.max(0.45, Math.min(2.6, z)));
export const getZoom = () => zoom.target;

/**
 * Camera gestures on the canvas:
 *  - wheel / two-finger pinch: zoom
 *  - one-finger (or mouse) drag: rotate + tilt around the player, or pan in map mode
 * Taps still reach the 3D scene; R3F ignores clicks that moved more than ~10px.
 */
function useCameraGestures(modeRef) {
  const { gl } = useThree();
  useEffect(() => {
    const el = gl.domElement;
    const isMap = () => modeRef.current === 'map';
    const isHome = () => modeRef.current === 'home';
    const wheel = (e) => {
      e.preventDefault();
      const f = 1 + Math.sign(e.deltaY) * 0.1;
      if (isMap()) view.mapDist = Math.max(50, Math.min(280, view.mapDist * f));
      else if (isHome()) view.homeDist = Math.max(3.5, Math.min(48, view.homeDist * f));
      else setZoom(zoom.target * f);
    };
    let pinch = null;
    let drag = null;
    const pts = new Map();
    const down = (e) => {
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()];
        pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: zoom.target, m: view.mapDist, h: view.homeDist };
        drag = null;
      } else if (pts.size === 1) drag = { x: e.clientX, y: e.clientY };
    };
    const move = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.set(e.pointerId, [e.clientX, e.clientY]);
      if (pinch && pts.size === 2) {
        const [a, b] = [...pts.values()];
        const ratio = pinch.d / Math.max(20, Math.hypot(a[0] - b[0], a[1] - b[1]));
        if (isMap()) view.mapDist = Math.max(50, Math.min(280, pinch.m * ratio));
        else if (isHome()) view.homeDist = Math.max(3.5, Math.min(48, pinch.h * ratio));
        else setZoom(pinch.z * ratio);
        return;
      }
      if (!drag || useStore.getState().placing) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (isMap()) {
        // Pan along the ground, relative to the current camera yaw.
        const k = view.mapDist / 450;
        const c = Math.cos(view.yaw);
        const s = Math.sin(view.yaw);
        // Pan within whichever city the map is showing.
        const city = CITIES.reduce((a, b) => (Math.hypot(view.mapX - b.center[0], view.mapZ - b.center[1]) < Math.hypot(view.mapX - a.center[0], view.mapZ - a.center[1]) ? b : a));
        view.mapX = Math.max(city.center[0] - city.half, Math.min(city.center[0] + city.half, view.mapX - (dx * c + dy * s) * k));
        view.mapZ = Math.max(city.center[1] - city.half, Math.min(city.center[1] + city.half, view.mapZ - (-dx * s + dy * c) * k));
      } else if (isHome()) {
        view.homeYaw -= dx * 0.008;
        view.homePitch = Math.max(0.12, Math.min(1.45, view.homePitch + dy * 0.005));
      } else {
        view.lastDrag = performance.now();
        view.yaw -= dx * 0.008;
        view.pitch = Math.max(0.35, Math.min(1.4, view.pitch + dy * 0.005));
      }
    };
    const up = (e) => {
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (pts.size === 0) drag = null;
    };
    el.addEventListener('wheel', wheel, { passive: false });
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('wheel', wheel);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [gl, modeRef]);
}

function CameraRig({ mode, sceneKey }) {
  const { camera, size } = useThree();
  // Portrait phones need a wider lens to see enough of the street.
  useEffect(() => {
    const aspect = size.width / size.height;
    camera.fov = mode === 'overview' ? (aspect < 1 ? 62 : 45) : aspect < 1 ? 52 : 40;
    camera.updateProjectionMatrix();
  }, [camera, size, mode]);
  const focus = useRef(new THREE.Vector3(local.x, 0, local.z));
  const t = useRef(0);
  const drive = useRef(0);
  const sceneLerp = useRef({ pos: [0, 5, 10], look: [0, 1, 0] });
  const modeRef = useRef(mode);
  modeRef.current = mode;
  // Opening the map: show the city you're in.
  useEffect(() => {
    if (mode !== 'map') return;
    const here = CITIES.find((c) => Math.abs(local.x - c.center[0]) <= c.half && Math.abs(local.z - c.center[1]) <= c.half);
    const showing = CITIES.find((c) => Math.abs(view.mapX - c.center[0]) <= c.half && Math.abs(view.mapZ - c.center[1]) <= c.half);
    if (here && showing !== here) { view.mapX = local.x; view.mapZ = local.z; }
  }, [mode]);
  useCameraGestures(modeRef);
  useFrame((_, dt) => {
    dt = Math.min(dt, 0.1);
    zoom.value += (zoom.target - zoom.value) * Math.min(1, dt * 8);
    if (sceneKey && SCENES[sceneKey]) {
      // Interior camera with a slow handheld sway.
      t.current += dt;
      const [ox, oy, oz] = SCENE_ORIGIN;
      if (SCENES[sceneKey].dynamic) {
        const a = 1 - Math.exp(-dt * 3);
        sceneLerp.current.pos.forEach((v, i) => (sceneLerp.current.pos[i] += (sceneCam.pos[i] - v) * a));
        sceneLerp.current.look.forEach((v, i) => (sceneLerp.current.look[i] += (sceneCam.look[i] - v) * a));
        // Snap when switching between far-apart views (cabin ⇄ sky).
        if (Math.hypot(...sceneCam.pos.map((v, i) => v - sceneLerp.current.pos[i])) > 120) {
          sceneLerp.current.pos = [...sceneCam.pos];
          sceneLerp.current.look = [...sceneCam.look];
        }
        const p = sceneLerp.current.pos;
        const l = sceneLerp.current.look;
        camera.position.set(ox + p[0], oy + p[1], oz + p[2]);
        camera.lookAt(ox + l[0], oy + l[1], oz + l[2]);
        return;
      }
      const { pos, look: look0 } = SCENES[sceneKey].camera;
      sceneFocus.x += (sceneFocus.tx - sceneFocus.x) * Math.min(1, dt * 2.5);
      sceneFocus.z += (sceneFocus.tz - sceneFocus.z) * Math.min(1, dt * 2.5);
      const look = [look0[0] + sceneFocus.x, look0[1], look0[2] + sceneFocus.z];
      // Portrait screens are narrow: pull back so the whole room fits.
      const k = size.width / size.height < 1 ? 1.35 : 1;
      const px = look[0] + (pos[0] - look0[0]) * k;
      const py = look[1] + (pos[1] - look0[1]) * k;
      const pz = look[2] + (pos[2] - look0[2]) * k;
      camera.position.set(ox + px + Math.sin(t.current * 0.25) * 0.8, oy + py + Math.sin(t.current * 0.4) * 0.15, oz + pz);
      camera.lookAt(ox + look[0], oy + look[1], oz + look[2]);
      return;
    }
    if (mode === 'overview') {
      t.current += dt * 0.035;
      const cx = Math.sin(t.current) * 45;
      const cz = Math.cos(t.current * 0.7) * 35 - 10;
      camera.position.set(cx, 85, cz + 70);
      camera.lookAt(cx, 0, cz);
      return;
    }
    if (mode === 'home') {
      // Build mode glides the camera over to the yard beside the house.
      // Close in: follow your Sim like a third-person camera. Zoomed out: frame the whole house.
      // Build mode glides over to the yard.
      const build = useStore.getState().building;
      // Buy mode always frames the whole house so you can place furniture anywhere.
      const shopMode = useStore.getState().tab === 'shop';
      const over = shopMode ? 1 : Math.max(0, Math.min(1, (view.homeDist - 8) / 16));
      const wantX = build ? 14 : homeAvatar.x + (homeView.cx - homeAvatar.x) * over;
      const wantZ = build ? 0 : homeAvatar.z + (homeView.cz - homeAvatar.z) * over;
      const k = Math.min(1, dt * 5);
      view.homeFx = (view.homeFx ?? 0) + (wantX - (view.homeFx ?? 0)) * k;
      view.homeFz = (view.homeFz ?? 0) + (wantZ - (view.homeFz ?? 0)) * k;
      view.homeFy = (view.homeFy ?? 0) + ((build ? 0 : (homeAvatar.y || 0) * (1 - over)) - (view.homeFy ?? 0)) * k;
      const ox = HOME_ORIGIN[0] + view.homeFx;
      const oz = HOME_ORIGIN[2] + view.homeFz;
      const dist = (shopMode ? Math.max(24, view.homeDist) : view.homeDist) + homeView.extra * over;
      const flat = Math.cos(view.homePitch) * dist;
      const lookY = view.homeFy + 1 - over * 0.5;
      camera.position.set(ox + Math.sin(view.homeYaw) * flat, lookY + Math.sin(view.homePitch) * dist, oz + Math.cos(view.homeYaw) * flat);
      camera.lookAt(ox, lookY, oz);
      return;
    }
    const a = 1 - Math.exp(-dt * 6);
    const map = mode === 'map';
    const fx = map ? view.mapX : local.x;
    const fz = map ? view.mapZ : local.z;
    focus.current.x += (fx - focus.current.x) * a;
    focus.current.z += (fz - focus.current.z) * a;
    if (!map && Math.hypot(fx - focus.current.x, fz - focus.current.z) > 40) focus.current.set(fx, 0, fz);
    // Driving (own car or a ride): low chase camera that swings in behind the vehicle.
    const want = !map && local.driving ? 1 : 0;
    drive.current += (want - drive.current) * Math.min(1, dt * 2.5);
    const k = drive.current;
    if (k > 0.05 && (local.moving || local.ride) && performance.now() - (view.lastDrag || 0) > 2500) {
      let diff = local.ry + Math.PI - view.yaw;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      view.yaw += diff * Math.min(1, dt * (local.ride ? 3 : 1.6)) * k;
    }
    const dist = map ? view.mapDist : 31 * zoom.value * (1 - k * 0.55);
    const pitch = map ? 1.1 : view.pitch + (0.3 - view.pitch) * k;
    const flat = Math.cos(pitch) * dist;
    camera.position.set(focus.current.x + Math.sin(view.yaw) * flat, 1 + Math.sin(pitch) * dist, focus.current.z + Math.cos(view.yaw) * flat);
    // Look a little ahead of the car so you see the road.
    const ahead = 4 * k;
    camera.lookAt(focus.current.x + Math.sin(local.ry) * ahead, 1 + k * 0.8, focus.current.z + Math.cos(local.ry) * ahead);
  });
  return null;
}

const DAY_SKY = new THREE.Color('#cfe6f7');
const DUSK_SKY = new THREE.Color('#f6c48f');
const NIGHT_SKY = new THREE.Color('#2c3e66');
const STORM_SKY = new THREE.Color('#6b7785');

function DayNight({ interior }) {
  const { scene } = useThree();
  const hemi = useRef();
  const sun = useRef();
  const last = useRef(-1);
  const flashUntil = useRef(0);
  useMemo(() => {
    scene.background = DAY_SKY.clone();
    scene.fog = new THREE.Fog(DAY_SKY.clone(), 220, 560);
  }, [scene]);
  useFrame(() => {
    if (interior) {
      // Indoor scenes set their own mood: fixed backdrop + dimmed world light.
      if (interior.bg) {
        scene.background.set(interior.bg);
        scene.fog.color.set(interior.bg);
      }
      hemi.current.intensity = 1.3 * (interior.light ?? 1);
      sun.current.intensity = 1.2 * (interior.light ?? 1);
      last.current = -1;
      if (interior.bg) return;
    }
    const { totalMin } = gameClock();
    // Live weather: grey skies, closer fog, dimmer light; lightning flashes in storms.
    const wx = weatherHere();
    const gloom = gloomOf(wx?.code);
    const t = performance.now();
    if (isStorm(wx?.code) && t > flashUntil.current + 2500 && Math.random() < 0.004) flashUntil.current = t + 140;
    if (t < flashUntil.current) {
      hemi.current.intensity = 3.2;
      scene.background.set('#c7d2fe');
      last.current = -1;
      return;
    }
    const key = totalMin * 100 + Math.round(gloom * 50);
    if (key === last.current) return;
    last.current = key;
    const h = totalMin / 60;
    // daylight 0..1 with soft dawn (5–7) and dusk (18–20)
    const day = h < 5 || h > 20 ? 0 : h < 7 ? (h - 5) / 2 : h > 18 ? (20 - h) / 2 : 1;
    const duskness = Math.max(0, 1 - Math.abs(h - 18.8) / 1.4) + Math.max(0, 1 - Math.abs(h - 6) / 1.2);
    const sky = NIGHT_SKY.clone().lerp(DAY_SKY, day).lerp(DUSK_SKY, Math.min(0.55, duskness * 0.5)).lerp(STORM_SKY, gloom * 0.65);
    scene.background.copy(sky);
    scene.fog.color.copy(sky);
    scene.fog.near = 220 - gloom * 150;
    scene.fog.far = 560 - gloom * 320;
    hemi.current.intensity = (1.0 + day * 0.6) * (1 - gloom * 0.35);
    sun.current.intensity = (0.55 + day * 1.2) * (1 - gloom * 0.6);
    hemi.current.color.set(day > 0.3 ? '#ffffff' : '#9fb4ff');
    // Golden hour: a warm, low sun at dawn and dusk.
    sun.current.color.set('#fff6e8').lerp(GOLDEN, Math.min(1, duskness));
    setCityNight(Math.min(1, Math.max(0, 1 - day * 1.25)));
    const ang = ((h - 6) / 12) * Math.PI;
    sun.current.position.set(Math.cos(ang) * 80, 40 + Math.max(0, Math.sin(ang)) * 80, 40);
  });
  return (
    <>
      <hemisphereLight ref={hemi} args={['#ffffff', '#8aa36b', 1.3]} />
      <directionalLight ref={sun} position={[60, 100, 40]} intensity={1.6} />
    </>
  );
}

const GOLDEN = new THREE.Color('#ffb36b');

const isPhone = () => {
  try { return matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); } catch { return false; }
};

/** Renders at most `fps` frames a second (with frameloop="demand"); nothing while the tab is hidden. */
function FpsCap({ fps }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    const step = 1000 / fps;
    let last = 0;
    let id;
    const loop = (t) => {
      id = requestAnimationFrame(loop);
      if (t - last < step - 2) return;
      last = t;
      invalidate();
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [fps, invalidate]);
  return null;
}

export default function GameScene({ mode = 'play', me, world, ads, onPlace, onPlot, onBillboard, onGround, onPlayer, quality = 'auto', scene = null }) {
  const sceneCfg = scene && SCENES[scene.key];
  const home = mode === 'home';
  const events = useStore((s) => s.events);
  const visitingHost = useStore((s) => s.visiting?.host.id);
  const party = home ? livePartyAt(events, 'home', visitingHost || me?.id) : scene ? livePartyAt(events, scene.placeId) : null;
  // Graphics tiers. Phones on "Auto" get a lighter tier (no post-processing, capped resolution,
  // 30 fps) — full effects at 60–120 fps kept phones hot after a few minutes.
  const tier = useMemo(() => {
    if (quality === 'low') return 'low';
    if (quality === 'high') return 'high';
    const mem = navigator.deviceMemory || 4;
    if (mem <= 2 || (navigator.hardwareConcurrency || 4) <= 4) return 'low';
    return isPhone() ? 'phone' : 'high';
  }, [quality]);
  const lowEnd = tier === 'low';
  const phoneOpen = useStore((s) => !!s.phone); // the city is mostly hidden behind the phone
  const full = tier === 'high';
  return (
    <Canvas
      dpr={lowEnd ? [1, 1.25] : full ? [1, 2] : [1, 1.5]}
      gl={{ antialias: !lowEnd, powerPreference: full ? 'high-performance' : 'low-power', stencil: false }}
      camera={{ fov: 40, near: 0.5, far: 900, position: [0, 60, 60] }}
      shadows={lowEnd ? false : full ? 'soft' : true}
      frameloop={full ? 'always' : 'demand'}
      flat
      onCreated={(state) => {
        state.gl.setClearColor('#cfe6f7');
        // In-game camera: render a fresh frame and copy it (no preserveDrawingBuffer needed).
        cameraHook.grab = () => {
          const { gl, scene, camera } = state;
          gl.render(scene, camera);
          const c = document.createElement('canvas');
          c.width = gl.domElement.width; c.height = gl.domElement.height;
          c.getContext('2d').drawImage(gl.domElement, 0, 0);
          return c;
        };
        if (import.meta.env.DEV) window.__r3f = state;
      }}
    >
      {!full && <FpsCap fps={phoneOpen ? 8 : 30} />}
      <Suspense fallback={null}>
        {full && mode !== 'map' && <Effects interiorDark={!!sceneCfg?.dark} />}
        <DayNight interior={sceneCfg ? { bg: sceneCfg.bg, light: sceneCfg.light } : null} />
        <CameraRig mode={mode} sceneKey={sceneCfg ? scene.key : null} />
        <group visible={!sceneCfg && !home}>
        <City
          world={world}
          ads={ads}
          onPlace={onPlace}
          onPlot={onPlot}
          onBillboard={onBillboard}
          onGround={onGround}
          myUsername={me?.username}
          walkers={lowEnd ? 12 : 28}
          showLabels={mode === 'play'}
          mapMode={mode === 'map'}
          lowEnd={lowEnd}
        />
        {mode === 'play' && <Rain lowEnd={lowEnd} />}
        </group>
        {home && me && <HomeScene me={me} />}
        {mode === 'map' && <MapPins me={me} onPlayer={onPlayer} />}
        {(mode === 'play' || mode === 'map' || home) && me && (
          <>
            <LocalPlayer me={me} frozen={!!sceneCfg || home} />
            {!sceneCfg && !home && <ParkedCar me={me} />}
            {!sceneCfg && !home && mode === 'play' && <><StreetLayer /><GuardsLayer /><PetsLayer /></>}
            <AudioDriver me={me} scene={home ? 'home' : sceneCfg ? scene.key : null} placeId={!home && sceneCfg ? scene.placeId : null} party={!!party} />
            {sceneCfg && <ActivityScene scene={scene.key} placeId={scene.placeId} me={me} myBusy={scene.busy} />}
            <RemotePlayers onPlayer={onPlayer} />
          </>
        )}
      </Suspense>
    </Canvas>
  );
}
