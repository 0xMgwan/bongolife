// The sky and everything it lights: a sun that follows real Dar es Salaam time, drifting clouds,
// moon and stars, image-based light baked from that sky, and sun shadows that follow the player.
import { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { gameClock } from '@shared/world.js';
import { setCityNight } from './CityDecor.jsx';
import { weatherHere, gloomOf, rainOf, isStorm } from './Weather.jsx';
import { local, view } from '../net.js';
import { U } from './gfx.js';

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const C = (h) => new THREE.Color(h);
const PAL = {
  day: { zenith: C('#1a5cc0'), horizon: C('#abd2ee') },
  gold: { zenith: C('#41608f'), horizon: C('#f2a765') },
  night: { zenith: C('#050a1a'), horizon: C('#1b2745') },
  storm: { zenith: C('#4a5462'), horizon: C('#8d98a3') },
};

const skyMaterial = () => new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  depthTest: false,
  fog: false,
  uniforms: {
    uZenith: { value: C('#2566bd') }, uHorizon: { value: C('#b4d3ea') }, uGround: { value: C('#6b5a42') },
    uSun: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: C('#ffffff') }, uNight: { value: 0 }, uCloud: { value: 0.4 },
    uGloom: { value: 0 }, uBake: { value: 0 }, uFlash: { value: 0 }, uTime: U.uTime, uNoise: U.uNoise,
  },
  vertexShader: /* glsl */ `
    varying vec3 vDir;
    void main() {
      vDir = position;
      vec4 p = projectionMatrix * mat4( mat3( modelViewMatrix ) ) * vec4( position, 1.0 );
      gl_Position = p.xyww;
    }`,
  fragmentShader: /* glsl */ `
    varying vec3 vDir;
    uniform vec3 uZenith, uHorizon, uGround, uSun, uSunCol;
    uniform float uNight, uCloud, uGloom, uBake, uFlash, uTime;
    uniform sampler2D uNoise;
    void main() {
      vec3 d = normalize( vDir );
      float h = max( d.y, 0.0 );
      float sd = max( dot( d, uSun ), 0.0 );
      vec3 col = mix( uHorizon, uZenith, 1.0 - pow( 1.0 - h, 2.6 ) );
      // light scattered around the sun, strongest near the horizon
      float glow = ( pow( sd, 6.0 ) * 0.3 + pow( sd, 48.0 ) * 0.45 ) * ( 1.0 - uGloom ) * ( 1.0 - uNight * 0.85 );
      col += uSunCol * glow * ( 0.45 + 0.55 * pow( 1.0 - h, 3.0 ) );
      if ( uBake < 0.5 ) {
        // stars and the moon
        vec2 sp = d.xz / ( d.y + 0.35 ) * 90.0;
        vec2 cell = floor( sp );
        float r = fract( sin( dot( cell, vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
        float star = step( 0.985, r ) * smoothstep( 0.42, 0.0, length( fract( sp ) - 0.5 ) ) * ( 0.6 + 0.4 * sin( uTime * 2.0 + r * 80.0 ) );
        col += star * uNight * ( 1.0 - uGloom ) * smoothstep( 0.02, 0.3, d.y );
        float disc = smoothstep( 0.99935, 0.9997, dot( d, uSun ) );
        col = mix( col, mix( uSunCol * 1.6 + 0.3, vec3( 0.93, 0.95, 1.0 ), uNight ), disc * ( 1.0 - uGloom ) );
      }
      // two decks of cloud drifting inland
      if ( d.y > 0.012 ) {
        vec2 p = d.xz / ( d.y + 0.09 );
        float a = texture2D( uNoise, p * 0.055 + vec2( uTime * 0.0011, uTime * 0.0004 ) ).r;
        float b = texture2D( uNoise, p * 0.17 + vec2( uTime * 0.0021, 0.3 ) ).g;
        float c = texture2D( uNoise, p * 0.52 - vec2( uTime * 0.003, 0.1 ) ).r;
        float dens = a * 0.58 + b * 0.29 + c * 0.13;
        float cover = 0.66 - uCloud * 0.4;
        float cl = smoothstep( cover, cover + 0.2, dens ) * smoothstep( 0.012, 0.14, d.y );
        float thick = smoothstep( cover + 0.05, cover + 0.4, dens );
        vec3 lit_ = mix( vec3( 1.0 ), uSunCol, 0.55 ) * mix( 1.0, 0.13, uNight );
        vec3 shade = mix( uZenith, uHorizon, 0.65 ) * mix( 0.78, 0.6, uGloom );
        vec3 cc = mix( lit_, shade, clamp( thick * 0.75 + uGloom * 0.5, 0.0, 1.0 ) );
        cc += uSunCol * pow( sd, 14.0 ) * 0.4 * ( 1.0 - thick ) * ( 1.0 - uNight );
        col = mix( col, cc, cl * 0.92 );
      }
      col = mix( col, uGround, smoothstep( 0.0, -0.06, d.y ) * uBake );
      col += uFlash * vec3( 0.55, 0.6, 0.75 );
      gl_FragColor = vec4( col, 1.0 );
      #include <colorspace_fragment>
    }`,
});

/** Live lighting numbers other layers use (the ocean, headlights). */
export const skyState = { sun: new THREE.Vector3(0.4, 0.8, 0.3), night: 0, gold: 0, gloom: 0 };

const hourNow = () => {
  if (import.meta.env.DEV && Number.isFinite(window.__hour)) return window.__hour; // dev: preview any time of day
  return gameClock().totalMin / 60;
};

export function Sky({ interior, tier, mapMode, home = false }) {
  const { scene, gl, camera } = useThree();
  const hemi = useRef();
  const sun = useRef();
  const dome = useRef();
  const mat = useMemo(skyMaterial, []);
  const bakeMat = useMemo(skyMaterial, []);
  const target = useMemo(() => new THREE.Object3D(), []);
  const S = useRef({ key: '', bakeKey: '', flash: 0, env: null, wet: null, dark: false, frame: 0 }).current;
  const pmrem = useMemo(() => new THREE.PMREMGenerator(gl), [gl]);
  const bakeScene = useMemo(() => { const s = new THREE.Scene(); s.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 24), bakeMat)); return s; }, [bakeMat]);
  const shadows = tier !== 'low' && !interior && !home;
  const reach = tier === 'high' ? 62 : 34; // metres around the player that get sharp sun shadows
  const res = tier === 'high' ? 4096 : 1536;

  useMemo(() => { scene.fog = new THREE.Fog('#b4d3ea', 200, 560); scene.background = null; }, [scene]);
  useEffect(() => () => { S.env?.dispose(); pmrem.dispose(); mat.dispose(); bakeMat.dispose(); }, [S, pmrem, mat, bakeMat]);
  useEffect(() => { S.key = ''; }, [interior, home, S]);

  useFrame((state, dt) => {
    U.uTime.value = state.clock.elapsedTime;
    S.frame++;
    if (interior?.bg) {
      // Rooms set their own mood: a fixed backdrop and dimmed world light.
      if (!scene.background) scene.background = new THREE.Color();
      scene.background.set(interior.bg);
      scene.fog.color.set(interior.bg);
      const k = interior.light ?? 1;
      hemi.current.color.set('#ffffff');
      hemi.current.intensity = 1.15 * k;
      sun.current.color.set('#fff6e8');
      sun.current.intensity = 1.35 * k;
      sun.current.position.copy(target.position).add(new THREE.Vector3(60, 100, 40));
      scene.environmentIntensity = 0.35 * k;
      dome.current.visible = false;
      S.key = '';
      return;
    }
    dome.current.visible = true;
    if (scene.background) scene.background = null;
    const h = hourNow();
    const wx = weatherHere();
    const gloom = gloomOf(wx?.code);
    const rain = rainOf(wx?.code);
    // Streets get wet within half a minute of rain and dry over a few minutes.
    if (S.wet == null) S.wet = rain > 0 ? 0.35 + rain * 0.65 : 0;
    const wetTo = rain > 0 ? 0.35 + rain * 0.65 : 0;
    S.wet += (wetTo - S.wet) * Math.min(1, dt / (wetTo > S.wet ? 14 : 90));
    U.uWet.value = S.wet;
    U.uWind.value = 0.35 + gloom * 0.9;

    const t = performance.now();
    if (isStorm(wx?.code) && t > S.flash + 2500 && Math.random() < 0.004) S.flash = t + 160;
    const flash = t < S.flash ? 1 : 0;
    mat.uniforms.uFlash.value = flash * 0.7;

    // ---- time of day
    const arc = ((h - 6.2) / 12.35) * Math.PI; // sunrise ≈ 6:12, sunset ≈ 18:33
    const elev = Math.sin(arc); // <0 at night
    const key = `${Math.round(h * 60)}|${Math.round(gloom * 20)}|${flash}`;
    if (key !== S.key) {
      S.key = key;
      const day = smooth(-0.1, 0.22, elev);
      const gold = smooth(-0.22, 0.02, elev) * (1 - smooth(0.12, 0.5, elev)) * (1 - gloom * 0.7);
      const night = 1 - smooth(-0.2, 0.06, elev);
      const dark = elev < -0.03;
      // At night the "sun" light becomes a high moon.
      const dir = dark ? new THREE.Vector3(-0.45, 0.78, -0.35) : new THREE.Vector3(Math.cos(arc), Math.max(0.16, elev), 0.38);
      dir.normalize();
      skyState.sun.copy(dir);
      Object.assign(skyState, { night, gold, gloom });
      for (const m of [mat, bakeMat]) {
        const u = m.uniforms;
        for (const [name, k] of [['uZenith', 'zenith'], ['uHorizon', 'horizon']]) u[name].value.copy(PAL.night[k]).lerp(PAL.day[k], day).lerp(PAL.gold[k], gold * 0.85).lerp(PAL.storm[k], gloom * 0.8 * Math.max(0.15, 1 - night));
        u.uSun.value.copy(dark ? dir : new THREE.Vector3(Math.cos(arc), elev, 0.38).normalize());
        u.uSunCol.value.set('#fff4e0').lerp(C('#ff9a4a'), gold);
        u.uNight.value = night;
        u.uGloom.value = gloom;
        u.uCloud.value = 0.3 + gloom * 0.75;
        u.uGround.value.set('#7a654a').multiplyScalar(0.12 + day * 0.7);
      }
      bakeMat.uniforms.uBake.value = 1;
      const hz = mat.uniforms.uHorizon.value;
      scene.fog.color.copy(hz);
      sun.current.color.set('#fff1dc').lerp(C('#ff9850'), gold * 0.85);
      if (dark) sun.current.color.set('#9db8ff');
      sun.current.intensity = (dark ? 0.85 * night : 3.7 * smooth(-0.03, 0.3, elev) + 0.5 * gold) * (1 - gloom * 0.72);
      hemi.current.color.copy(mat.uniforms.uZenith.value).lerp(C('#fff6ea'), 0.78 * day + 0.12);
      hemi.current.groundColor.set('#8a7350').multiplyScalar(0.25 + day * 0.6);
      hemi.current.intensity = 0.95 + night * 0.55 + gloom * 0.35 + flash * 3;
      scene.environmentIntensity = 0.62 + night * 0.6;
      // Homes have their own window light; the sun only tops it up.
      if (home) { sun.current.intensity *= 0.32; hemi.current.intensity = Math.max(hemi.current.intensity, 1.35); scene.environmentIntensity *= 0.7; }
      setCityNight(Math.max(night, gloom > 0.6 ? 0.35 : 0));
    }
    // Image-based light is re-baked when the light has really changed (every few minutes).
    const bakeKey = `${Math.round(h * 12)}|${Math.round(gloom * 6)}`;
    if (tier !== 'low' && bakeKey !== S.bakeKey) {
      S.bakeKey = bakeKey;
      const old = S.env;
      S.env = pmrem.fromScene(bakeScene, 0, 0.1, 100);
      scene.environment = S.env.texture;
      old?.dispose();
    }
    scene.fog.near = mapMode ? 320 : 130 - gloom * 90;
    scene.fog.far = mapMode ? 900 : 560 - gloom * 280;

    // ---- the shadow box follows whoever the camera follows, snapped to whole texels so edges don't crawl
    const fx = mapMode ? view.mapX : local.x;
    const fz = mapMode ? view.mapZ : local.z;
    const step = (reach * 2) / res * 8;
    target.position.set(Math.round(fx / step) * step, 0, Math.round(fz / step) * step);
    target.updateMatrixWorld();
    sun.current.position.copy(target.position).addScaledVector(skyState.sun, 150);
    if (shadows) { gl.shadowMap.autoUpdate = false; if (S.frame % 2 === 0) gl.shadowMap.needsUpdate = true; }
    dome.current.position.copy(camera.position);
  });
  // Rooms have their own shadow light (see Shadows.jsx), so shadows update every frame there.
  useEffect(() => { if (interior || home) gl.shadowMap.autoUpdate = true; }, [interior, home, gl]);

  return (
    <>
      <mesh ref={dome} material={mat} renderOrder={-100} frustumCulled={false}><sphereGeometry args={[400, 48, 32]} /></mesh>
      <hemisphereLight ref={hemi} args={['#ffffff', '#8a7350', 1]} />
      <primitive object={target} />
      <directionalLight
        ref={sun}
        target={target}
        position={[60, 100, 40]}
        intensity={3}
        castShadow={shadows && !mapMode}
        shadow-mapSize={[res, res]}
        shadow-bias={-0.0004}
        shadow-normalBias={tier === 'high' ? 0.05 : 0.09}
        shadow-radius={2.2}
        shadow-camera-left={-reach}
        shadow-camera-right={reach}
        shadow-camera-top={reach}
        shadow-camera-bottom={-reach}
        shadow-camera-near={1}
        shadow-camera-far={330}
      />
    </>
  );
}

const SCALE = new THREE.Vector3();
/** Tags the city's solid meshes so they cast and receive sun shadows (new ones are picked up as they appear). */
export function SunShadows({ on, children, ...props }) {
  const group = useRef();
  const acc = useRef(9);
  useFrame((_, dt) => {
    if (!on || !group.current?.visible) return;
    acc.current += dt;
    if (acc.current < 1.5) return;
    acc.current = 0;
    group.current.traverse((o) => {
      if (!o.isMesh || o.userData.sunTag) return;
      o.userData.sunTag = true;
      const m = o.material;
      if (!m || m.isMeshBasicMaterial || m.isShaderMaterial || m.transparent || o.userData.noShadow) return;
      o.receiveShadow = true;
      // Tiny parts (eyes, fingers, bolts) cost a draw each but their shadow is never seen.
      o.geometry.boundingSphere || o.geometry.computeBoundingSphere();
      const size = o.isInstancedMesh ? 1 : o.geometry.boundingSphere.radius * o.getWorldScale(SCALE).length() * 0.58;
      o.castShadow = !o.userData.fine && !o.userData.flat && size > 0.13;
    });
  });
  return <group ref={group} {...props}>{children}</group>;
}
