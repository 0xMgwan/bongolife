import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { isWater, vehicleById, placeById, HEALTH } from '@shared/world.js';
import { Avatar } from './Avatar.jsx';
import { Vehicle, riderOffset } from './Vehicle.jsx';
import { labelTexture, bubbleTexture, emojiTexture } from './textures.js';
import { local, input, remotes, bubbles, emotes, sendMove, view, trafficCars, lifts, riderOf } from '../net.js';
import { TOGETHER_ANIM } from '../ui/together.js';
import { api } from '../api.js';
import { sfx } from '../audio.js';
import { useStore } from '../store.js';
import { walled } from './solids.js';

const WALK_SPEED = 7.5;
const RUN_SPEED = 13;
const JUMP_MS = 560;
const JUMP_H = 1.4;
/**
 * A together-interaction in progress ({ kind, until, other }): the animation to play and the
 * direction to face (toward the other sim), or null once it's over.
 */
function togetherPose(action, x, z) {
  if (!action || performance.now() > action.until) return null;
  const o = action.other === useStore.getState().myId ? local : remotes.get(action.other);
  const ox = o ? o.tx ?? o.x : x;
  const oz = o ? o.tz ?? o.z : z;
  return { mode: TOGETHER_ANIM[action.kind] || 'cheer', face: Math.hypot(ox - x, oz - z) > 0.2 ? Math.atan2(ox - x, oz - z) : null };
}

/** Height above the ground for a hop started at `at` (performance.now()), 0 once landed. */
function jumpHeight(at) {
  const t = (performance.now() - (at || 0)) / JUMP_MS;
  return t > 0 && t < 1 ? 4 * JUMP_H * t * (1 - t) : 0;
}

const DANCE = new Set(['cheza', 'vip', 'mzunguko', 'sundowner', 'dabi']);
const SIT = new Set(['lala', 'pumzika', 'sinema', 'mpira', 'kijiweni', 'kozi', 'maktaba']);
export function busyMode(busy) {
  if (!busy) return null;
  if (busy.kind === 'job') return 'idle';
  if (DANCE.has(busy.id)) return 'dance';
  if (SIT.has(busy.id)) return 'sit';
  return 'idle';
}

/** Name tag, chat bubble, emote & busy indicator above a player. */
export function Overhead({ id, username, height, getBusy, mine = false }) {
  const tagRef = useRef();
  const mayor = useStore((s) => s.world?.mayor?.username === username);
  const tag = useMemo(() => labelTexture(mayor ? `👑 @${username}` : `@${username}`, { size: 30, bg: mayor ? 'rgba(180,83,9,.9)' : 'rgba(37,99,235,.9)', fg: '#ffffff', bold: 700 }), [username, mayor]);
  const bubbleRef = useRef();
  const iconRef = useRef();
  const state = useRef({ text: null, icon: null });
  useFrame(() => {
    const now = Date.now();
    // In street view the camera is right behind you, so your own name would fill the screen.
    if (mine && tagRef.current) tagRef.current.visible = !view.street;
    const b = bubbles.get(id);
    const text = b && b.until > now ? b.text : null;
    if (text !== state.current.text) {
      state.current.text = text;
      const s = bubbleRef.current;
      if (s.material.map) s.material.map.dispose();
      if (text) {
        const { texture, aspect } = bubbleTexture(text);
        s.material.map = texture;
        s.material.needsUpdate = true;
        s.scale.set(1.3 * aspect, 1.3, 1);
        s.visible = true;
      } else {
        s.material.map = null;
        s.visible = false;
      }
    }
    const e = emotes.get(id);
    const busy = getBusy?.();
    const icon = e && e.until > now ? e.e : busy?.emoji || null;
    if (icon !== state.current.icon) {
      state.current.icon = icon;
      const s = iconRef.current;
      s.visible = !!icon;
      if (icon) {
        s.material.map = emojiTexture(icon);
        s.material.needsUpdate = true;
      }
    }
    if (iconRef.current.visible) iconRef.current.position.y = height + 1.0 + Math.sin(now / 250) * 0.08;
  });
  return (
    <group>
      <sprite ref={tagRef} scale={[0.5 * tag.aspect, 0.5, 1]} position={[0, height + 0.35, 0]} renderOrder={6}>
        <spriteMaterial map={tag.texture} depthWrite={false} depthTest={false} />
      </sprite>
      <sprite ref={iconRef} scale={[0.9, 0.9, 1]} position={[0, height + 1, 0]} visible={false} renderOrder={6}>
        <spriteMaterial depthWrite={false} depthTest={false} />
      </sprite>
      <sprite ref={bubbleRef} position={[0, height + 1.9, 0]} visible={false} renderOrder={7}>
        <spriteMaterial depthWrite={false} depthTest={false} />
      </sprite>
    </group>
  );
}

export function Body({ appearance, vehicle, motion }) {
  // Owned vehicles carry a model id; rides/NPC cars carry { kind, color } directly.
  const v = vehicle && (vehicleById[vehicle.model] || (vehicle.kind ? vehicle : null));
  if (!v) return <Avatar appearance={appearance} motion={motion} />;
  const seat = riderOffset(v.kind);
  return (
    <group>
      <Vehicle kind={v.kind} body={v.body || vehicle.body} lux={v.lux} model={vehicle.model} color={vehicle.color} />
      {seat && (
        <group position={seat}>
          <Avatar appearance={appearance} motion={{ current: { mode: 'sit' } }} />
        </group>
      )}
    </group>
  );
}
const overheadHeight = (vehicle) => {
  const v = vehicle && vehicleById[vehicle.model];
  if (!v) return 1.95;
  if (v.kind === 'bus') return 3.4;
  return riderOffset(v.kind) ? 1.9 : 2.3;
};

// ------------------------------------------------------------- lifts
/** Where a passenger sits in the driver's vehicle (local offset) and whether you can see them. */
function passengerSeat(vehicle, idx) {
  const v = vehicle && vehicleById[vehicle.model];
  if (v?.kind === 'moto') return { show: true, off: [0, 0.38, -0.62] };
  if (v?.kind === 'bajaji') return { show: true, off: [idx % 2 ? 0.3 : -0.3, 0.42, -0.45] };
  return { show: false, off: [idx % 2 ? 0.45 : -0.45, 0, -0.4 - Math.floor(idx / 2) * 0.8] };
}
/** If `id` is riding with someone: { x, y, z, ry, show } in world space, else null. */
function rideSpot(id, baseX, baseZ, ry) {
  const did = riderOf.get(id);
  if (did == null) return null;
  const myId = useStore.getState().myId;
  const vehicle = did === myId ? useStore.getState().me?.vehicles?.find((v) => v.id === useStore.getState().me.activeVehicle) : remotes.get(did)?.v;
  const idx = Math.max(0, (lifts.get(did) || []).findIndex((p) => p.id === id));
  const { show, off } = passengerSeat(vehicle, idx);
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  return { x: baseX + off[0] * c + off[2] * s, y: off[1], z: baseZ - off[0] * s + off[2] * c, ry, show };
}

// ------------------------------------------------------------- local
const HIT_GRACE_MS = HEALTH.accidentCooldownMs;
/** Pedestrian vs traffic: NPC cars, plus other players driving past. Returns the driver's username, '' for NPCs, or null. */
function hitBy() {
  for (const c of trafficCars) {
    const ax = c.horiz ? c.len : c.wid;
    const az = c.horiz ? c.wid : c.len;
    if (Math.abs(c.x - local.x) < ax + 0.3 && Math.abs(c.z - local.z) < az + 0.3) return '';
  }
  for (const r of remotes.values()) {
    if (!r.v || !r.m || r.inside) continue;
    const v = vehicleById[r.v.model];
    if (!v || v.kind === 'boat' || v.kind === 'bike') continue;
    if (Math.hypot(r.tx - local.x, r.tz - local.z) < 1.5) return r.username;
  }
  return null;
}
function knockDown(by) {
  const t = Date.now();
  local.lastHit = t;
  local.knockedUntil = t + 3500;
  local.target = null;
  local.arrive = null;
  sfx('crash');
  api('/accident', { method: 'POST', body: { by: by || null } })
    .then((r) => {
      if (!r.hit) return;
      useStore.setState({ me: r.me });
      setTimeout(() => useStore.setState({ accident: { health: r.me.health, by } }), 1400);
    })
    .catch(() => {});
}

export function LocalPlayer({ me, onArrive, frozen = false }) {
  const group = useRef();
  const motion = useRef({ moving: false, mode: 'idle', speed: 1 });
  const riding = useStore((s) => s.riding);
  const stolen = useStore((s) => s.stolenCar);
  const mine = useMemo(() => me.vehicles?.find((v) => v.id === me.activeVehicle) || null, [me.vehicles, me.activeVehicle]);
  const owned = stolen || mine;
  const vehicle = riding ? { kind: riding.kind, body: riding.body || (riding.mode === 'taxi' ? 'sedan' : undefined), lux: riding.lux, color: riding.color } : owned;
  const speedMult = vehicle ? vehicleById[vehicle.model]?.speed || 1 : 1;
  const busyRef = useRef(me.busy);
  busyRef.current = me.busy && me.busy.endsAt > Date.now() - 2000 ? me.busy : null;
  const energyRef = useRef(me.needs?.energy ?? 50);
  energyRef.current = me.needs?.energy ?? 50;
  const fitRef = useRef(0);
  fitRef.current = me.fitness || 0;
  const healthRef = useRef(100);
  healthRef.current = me.health ?? 100;
  const seen = useRef(local.teleported);
  const bodyRef = useRef();
  const smooth = useRef({ x: 0, z: 0, ry: 0, on: false });

  useEffect(() => {
    // Only seed from the server once; remounts (e.g. language switch) keep the live position.
    if (!local.ready) {
      local.x = me.x;
      local.z = me.z;
      local.ready = true;
    }
    local.target = null;
    group.current.position.set(local.x, 0.1, local.z);
    sendMove(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useFrame((_, dt) => {
    dt = Math.min(dt, 0.1);
    const g = group.current;
    if (seen.current !== local.teleported) {
      seen.current = local.teleported;
      g.position.set(local.x, 0.1, local.z);
    }
    const busy = busyRef.current;
    g.visible = !frozen;
    if (frozen) {
      local.moving = false;
      return;
    }
    // Passenger in someone's car: sit where they drive.
    if (riderOf.has(useStore.getState().myId)) {
      const sm = smooth.current;
      if (!sm.on) Object.assign(sm, { x: local.x, z: local.z, ry: local.ry, on: true });
      const a = 1 - Math.exp(-dt * 8);
      sm.x += (local.x - sm.x) * a;
      sm.z += (local.z - sm.z) * a;
      let dr = local.ry - sm.ry;
      dr = Math.atan2(Math.sin(dr), Math.cos(dr));
      sm.ry += dr * a;
      const spot = rideSpot(useStore.getState().myId, sm.x, sm.z, sm.ry);
      local.target = null;
      local.moving = false;
      motion.current.mode = 'sit';
      if (bodyRef.current) bodyRef.current.visible = spot.show;
      g.position.set(spot.x, 0.1 + spot.y, spot.z);
      g.rotation.y = sm.ry;
      return;
    }
    smooth.current.on = false;
    if (bodyRef.current) bodyRef.current.visible = true;
    // Riding a cab/daladala: follow the route, no steering.
    if (local.ride) {
      const R = local.ride;
      let step = R.speed * dt;
      while (step > 0 && R.seg < R.path.length - 1 && !R.skip) {
        const a = R.path[R.seg];
        const b = R.path[R.seg + 1];
        const segLen = Math.hypot(b[0] - a[0], b[1] - a[1]) || 0.001;
        const left = segLen - R.d;
        const want = Math.atan2(b[0] - a[0], b[1] - a[1]);
        let diff = want - local.ry;
        diff = Math.atan2(Math.sin(diff), Math.cos(diff));
        local.ry += diff * Math.min(1, dt * 6);
        if (step < left) {
          R.d += step;
          local.x = a[0] + ((b[0] - a[0]) * R.d) / segLen;
          local.z = a[1] + ((b[1] - a[1]) * R.d) / segLen;
          step = 0;
        } else {
          step -= left;
          R.seg++;
          R.d = 0;
        }
      }
      if (R.skip || R.seg >= R.path.length - 1) {
        local.ride = null;
        local.x = R.dest[0];
        local.z = R.dest[1];
        local.teleported++;
        useStore.setState({ riding: null });
        sendMove(true);
        R.onArrive?.();
      }
      local.moving = true;
      local.driving = true;
      motion.current.mode = 'sit';
      g.position.set(local.x, 0.1, local.z);
      g.rotation.y = local.ry;
      return;
    }
    local.driving = !!vehicle;
    const nowMs = Date.now();
    if (local.knockedUntil > nowMs) {
      local.moving = false;
      motion.current.mode = 'knocked';
      g.position.set(local.x, 0.1, local.z);
      return;
    }
    // On the starting line until "GO".
    if (local.freezeUntil > performance.now()) {
      local.moving = false;
      motion.current.mode = 'idle';
      motion.current.moving = false;
      g.position.set(local.x, 0.1, local.z);
      g.rotation.y = local.ry;
      return;
    }
    if (!vehicle && !busy && !local.racing && !(nowMs - (local.lastHit || 0) < HIT_GRACE_MS)) {
      const by = hitBy();
      if (by !== null) return knockDown(by);
    }
    let dx = 0;
    let dz = 0;
    const k = input.keys;
    if (k.has('w') || k.has('arrowup')) dz -= 1;
    if (k.has('s') || k.has('arrowdown')) dz += 1;
    if (k.has('a') || k.has('arrowleft')) dx -= 1;
    if (k.has('d') || k.has('arrowright')) dx += 1;
    dx += input.jx;
    dz += input.jz;
    // Input is relative to where the camera looks.
    if (dx || dz) {
      const c = Math.cos(view.yaw);
      const sn = Math.sin(view.yaw);
      [dx, dz] = [dx * c + dz * sn, -dx * sn + dz * c];
    }
    let manual = Math.hypot(dx, dz) > 0.08;
    if (manual) {
      local.target = null;
      local.arrive = null;
    } else if (local.target) {
      dx = local.target[0] - local.x;
      dz = local.target[1] - local.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.5) {
        local.target = null;
        dx = dz = 0;
        const cb = local.arrive;
        local.arrive = null;
        cb?.();
      }
    }
    const len = Math.hypot(dx, dz);
    const moving = !busy && len > 0.05;
    // On foot you run when the stick is pushed most of the way (keys count as full), or when
    // heading somewhere further off; a gentle push still walks. Injured players can't run.
    const injured = healthRef.current < HEALTH.injuredBelow;
    const running = moving && !vehicle && !injured && (manual ? len > 0.75 : len > 6);
    local.running = running;
    if (moving) {
      const tired = (energyRef.current < 12 ? 0.6 : 1) * (injured ? 0.55 : 1);
      // Fit players are quicker on foot (up to +12% at 100 fitness).
      const fit = vehicle ? 1 : 1 + Math.min(100, fitRef.current) * 0.0012;
      const speed = (running ? RUN_SPEED : WALK_SPEED) * speedMult * tired * fit * Math.min(1, manual ? len : 1);
      const step = Math.min(speed * dt, manual ? Infinity : len);
      const nx = local.x + (dx / len) * step;
      const nz = local.z + (dz / len) * step;
      // Slide along walls. Someone who starts inside a building, or whose tapped route gets stuck, walks out freely.
      const inside = walled(local.x, local.z) || local.stuck > 0.6;
      const wall = (x, z) => !inside && walled(x, z);
      const was = [local.x, local.z];
      if (wall(nx, nz)) {
        if (!wall(nx, local.z) && !isWater(nx, local.z)) local.x = nx;
        else if (!wall(local.x, nz) && !isWater(local.x, nz)) local.z = nz;
        local.stuck = !manual && Math.hypot(local.x - was[0], local.z - was[1]) < step * 0.4 ? (local.stuck || 0) + dt : 0;
      } else if (!isWater(nx, nz)) {
        local.x = nx;
        local.z = nz;
      } else if (!isWater(nx, local.z)) local.x = nx;
      else if (!isWater(local.x, nz)) local.z = nz;
      else local.target = null;
      const want = Math.atan2(dx, dz);
      let diff = want - local.ry;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      local.ry += diff * Math.min(1, dt * 12);
    }
    if (manual || !local.target) local.stuck = 0;
    local.moving = moving;
    motion.current.moving = moving;
    motion.current.speed = Math.min(1.6, speedMult);
    const hop = vehicle ? 0 : jumpHeight(local.jumpAt);
    const pose = !moving && !vehicle ? togetherPose(local.action, local.x, local.z) : null;
    if (pose?.face != null) {
      let df = pose.face - local.ry;
      df = Math.atan2(Math.sin(df), Math.cos(df));
      local.ry += df * Math.min(1, dt * 10);
    }
    motion.current.mode = busy ? busyMode(busy) : hop > 0 ? 'jump' : performance.now() - (local.digAt || -1e9) < 900 && !moving ? 'lift' : pose ? pose.mode : running ? 'run' : moving ? 'walk' : 'idle';
    g.position.set(local.x, 0.1 + hop, local.z);
    g.rotation.y = local.ry;
    sendMove();
  });

  return (
    <group ref={group}>
      <group ref={bodyRef}><Body appearance={me.appearance} vehicle={vehicle} motion={motion} /></group>
      <Overhead id={me.id} username={me.username} height={overheadHeight(vehicle)} getBusy={() => busyRef.current} mine />
    </group>
  );
}

// ------------------------------------------------------------ remotes
function RemotePlayer({ r, onClick }) {
  const group = useRef();
  const bodyRef = useRef();
  const motion = useRef({ moving: false, mode: 'idle', speed: 1 });
  const pos = useRef({ x: r.x, z: r.z, ry: r.ry || 0 });
  useFrame(({ camera }, dt) => {
    const p = pos.current;
    const dist = Math.hypot(r.tx - p.x, r.tz - p.z);
    if (dist > 30) {
      p.x = r.tx;
      p.z = r.tz;
    } else {
      const a = 1 - Math.exp(-dt * 10);
      p.x += (r.tx - p.x) * a;
      p.z += (r.tz - p.z) * a;
    }
    let diff = (r.tr || 0) - p.ry;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    p.ry += diff * Math.min(1, dt * 10);
    const g = group.current;
    const hop = r.v ? 0 : jumpHeight(r.jumpAt);
    const pose = r.v ? null : togetherPose(r.action, p.x, p.z);
    if (pose?.face != null) {
      let df = pose.face - p.ry;
      df = Math.atan2(Math.sin(df), Math.cos(df));
      p.ry += df * Math.min(1, dt * 10);
    }
    g.position.set(p.x, 0.1 + hop, p.z);
    g.rotation.y = p.ry;
    const spot = rideSpot(r.id, p.x, p.z, p.ry);
    if (bodyRef.current) bodyRef.current.visible = !spot || spot.show;
    if (spot) {
      g.position.set(spot.x, 0.1 + spot.y, spot.z);
      motion.current.mode = 'sit';
      motion.current.moving = false;
      g.visible = Math.hypot(camera.position.x - p.x, camera.position.z - p.z) < 140;
      return;
    }
    // Cheap LOD: hide players far from the camera focus.
    g.visible = !r.inside && Math.hypot(camera.position.x - p.x, camera.position.z - p.z) < 140;
    const busy = r.busy && r.busy.endsAt > Date.now() ? r.busy : null;
    motion.current.moving = !!r.m || dist > 0.3;
    motion.current.mode = busy ? busyMode(busy) : hop > 0 ? 'jump' : pose ? pose.mode : r.m === 2 ? 'run' : motion.current.moving ? 'walk' : 'idle';
    motion.current.speed = r.v ? 1.5 : 1;
  });
  const click = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    onClick?.(r);
  };
  return (
    <group ref={group} onClick={click}>
      <group ref={bodyRef}><Body appearance={r.appearance} vehicle={r.v} motion={motion} /></group>
      <Overhead id={r.id} username={r.username} height={overheadHeight(r.v)} getBusy={() => (r.busy && r.busy.endsAt > Date.now() ? r.busy : null)} />
    </group>
  );
}

export function RemotePlayers({ onPlayer }) {
  const roster = useStore((s) => s.roster);
  const list = useMemo(() => [...remotes.values()].slice(0, 80), [roster]); // eslint-disable-line react-hooks/exhaustive-deps
  return list.map((r) => <RemotePlayer key={`${r.id}-${r.appearance?.outfit}-${r.appearance?.hair}-${r.v?.model}`} r={r} onClick={onPlayer} />);
}

export function placeDoor(placeId) {
  const p = placeById[placeId];
  const [px, pz] = p.pos;
  const cands = [[px, pz + p.size[1] / 2 + 2.2], [px, pz - p.size[1] / 2 - 2.2], [px - p.size[0] / 2 - 2.2, pz], [px + p.size[0] / 2 + 2.2, pz]];
  return cands.find(([x, z]) => !isWater(x, z)) || cands[0];
}

// ------------------------------------------------------------- parked car
const CARLIKE = ['car', 'van', 'suv', 'moto', 'bajaji', 'bike'];
const loadPark = () => { try { return JSON.parse(localStorage.getItem('bl_park') || 'null'); } catch { return null; } };
const savePark = (p) => { try { localStorage.setItem('bl_park', JSON.stringify(p)); } catch {} };
/** The car you own but aren't driving, parked where you left it. Tap it to drive. */
export function ParkedCar({ me }) {
  const riding = useStore((s) => s.riding);
  const run = useStore((s) => s.run);
  const g = useRef();
  const cars = (me.vehicles || []).filter((v) => CARLIKE.includes(vehicleById[v.model]?.kind));
  const pick = cars.find((v) => v.id === local.lastCar) || [...cars].sort((a, b) => (vehicleById[b.model]?.price || 0) - (vehicleById[a.model]?.price || 0))[0];
  const prevActive = useRef(me.activeVehicle);
  useEffect(() => {
    // Getting out: leave the car right here.
    if (prevActive.current && !me.activeVehicle) {
      local.lastCar = prevActive.current;
      local.parked = { x: local.x + Math.cos(local.ry) * 2.4, z: local.z - Math.sin(local.ry) * 2.4, ry: local.ry };
      savePark(local.parked);
    }
    prevActive.current = me.activeVehicle;
  }, [me.activeVehicle]);
  useFrame(() => {
    if (!g.current) return;
    if (!local.parked) local.parked = loadPark();
    // First time, or you're far away (took a cab / flew): the car is waiting next to you.
    const p = local.parked;
    if (!p || (!local.ride && Math.hypot(p.x - local.x, p.z - local.z) > 90) || isWater(p.x, p.z)) {
      local.parked = { x: local.x + 2.6, z: local.z + 0.6, ry: local.ry || 0 };
      savePark(local.parked);
    }
    g.current.position.set(local.parked.x, 0.05, local.parked.z);
    g.current.rotation.y = local.parked.ry;
  });
  if (!pick || me.activeVehicle || riding) return null;
  const v = vehicleById[pick.model];
  const drive = (e) => {
    if (e.delta > 10) return;
    e.stopPropagation();
    local.lastCar = pick.id;
    // Hop in where the car is.
    local.x = local.parked.x;
    local.z = local.parked.z;
    local.ry = local.parked.ry;
    local.teleported++;
    sfx('horn');
    run('/vehicle/use', { method: 'POST', body: { vehicleId: pick.id } });
  };
  return (
    <group ref={g} onClick={drive}>
      <Vehicle kind={v.kind} body={v.body} lux={v.lux} model={v.id} color={pick.color} />
    </group>
  );
}
