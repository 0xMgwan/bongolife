// Rendering foundation shared by the whole city: the graphics tier, a filmic tone curve for every
// lit material, and world-space "weathering" (dust, rain streaks, rust, puddles) that is added to
// walls, roofs and roads in the shader, so nothing is a flat colour and no image files are needed.
import * as THREE from 'three';

// ------------------------------------------------------------------ tier
export const isPhone = () => {
  try { return matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent); } catch { return false; }
};
/** 'low' | 'phone' | 'high' for a quality setting ('auto' looks at the device). */
export function tierOf(quality) {
  if (quality === 'low' || quality === 'high') return quality;
  const mem = navigator.deviceMemory || 4;
  if (mem <= 2 || (navigator.hardwareConcurrency || 4) <= 4) return 'low';
  return isPhone() ? 'phone' : 'high';
}
/** The tier this page started with. Materials are built once, so they follow it until a reload. */
export const TIER = tierOf((() => { try { return localStorage.getItem('bl_q') || 'auto'; } catch { return 'auto'; } })());
const LOW = TIER === 'low';

// ------------------------------------------------------------------ tone curve
// Applied inside lit materials only: signs, labels, neon and the sky keep their exact colours, and
// it works the same with and without post-processing.
THREE.ShaderChunk.tonemapping_fragment = /* glsl */ `
#if defined( STANDARD ) || defined( LAMBERT ) || defined( PHONG )
{
  vec3 blC = max( gl_FragColor.rgb, 0.0 );
  gl_FragColor.rgb = clamp( ( blC * ( 2.51 * blC + 0.03 ) ) / ( blC * ( 2.43 * blC + 0.59 ) + 0.14 ), 0.0, 1.0 );
}
#endif
#if defined( TONE_MAPPING )
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`;

// ------------------------------------------------------------------ shared uniforms
/** Live values every weathered material reads: seconds, 0..1 wetness, 0..1 wind. */
export const U = { uTime: { value: 0 }, uWet: { value: 0 }, uWind: { value: 0.5 }, uNoise: { value: null } };

/** Tileable noise: R and G are soft fractal clouds, B is fine grain. */
function noiseTexture(size = 256) {
  let s = 1337;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const layer = (cells) => {
    const g = Float32Array.from({ length: cells * cells }, rnd);
    return (x, y) => {
      const fx = (x / size) * cells, fy = (y / size) * cells;
      const x0 = Math.floor(fx), y0 = Math.floor(fy);
      const u = fx - x0, v = fy - y0;
      const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
      const at = (i, j) => g[((j + cells) % cells) * cells + ((i + cells) % cells)];
      return (at(x0, y0) * (1 - a) + at(x0 + 1, y0) * a) * (1 - b) + (at(x0, y0 + 1) * (1 - a) + at(x0 + 1, y0 + 1) * a) * b;
    };
  };
  const fbm = () => { const l = [4, 8, 16, 32, 64].map(layer); return (x, y) => l.reduce((n, f, i) => n + f(x, y) * 0.5 ** (i + 1), 0) / 0.96875; };
  const [r, g] = [fbm(), fbm()];
  const d = new Uint8Array(size * size * 4);
  const stretch = (v) => Math.max(0, Math.min(255, ((v - 0.5) * 1.9 + 0.5) * 255));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) d.set([stretch(r(x, y)), stretch(g(x, y)), rnd() * 255, 255], (y * size + x) * 4);
  const t = new THREE.DataTexture(d, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}
U.uNoise.value = noiseTexture();

// ------------------------------------------------------------------ materials
/** A lit material: physically based normally, plain Lambert on Low graphics. */
export function lit(o = {}) {
  if (!LOW) return new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0, ...o });
  const { roughness, metalness, envMapIntensity, normalMap, normalScale, bumpMap, bumpScale, ...rest } = o;
  return new THREE.MeshLambertMaterial(rest);
}

export const VERT_HEAD = /* glsl */ `
varying vec3 vWP; varying vec3 vWN;
uniform float uTime; uniform float uWind;
`;
export const VERT_WORLD = /* glsl */ `
{
  vec4 blw = vec4( transformed, 1.0 );
  vec3 bln = objectNormal;
  #ifdef USE_INSTANCING
    mat3 blm = mat3( instanceMatrix );
    blw = instanceMatrix * blw;
    bln = blm * ( bln / vec3( dot( blm[0], blm[0] ), dot( blm[1], blm[1] ), dot( blm[2], blm[2] ) ) );
  #endif
  vWP = ( modelMatrix * blw ).xyz;
  vWN = normalize( mat3( modelMatrix ) * bln );
}`;
const FRAG_HEAD = /* glsl */ `
varying vec3 vWP; varying vec3 vWN;
uniform float uTime; uniform float uWet; uniform sampler2D uNoise;
float blPuddle = 0.0; float blBump = 0.0;
`;
// What each surface does to the paint (COLOR), the shine (ROUGH) and the normal (NORMAL).
const KINDS = {
  // Painted plaster and concrete: cloudy fading, rain streaks from the top, red dust splashed at the base.
  wall: {
    color: `
      float along = abs( vWN.x ) > 0.6 ? vWP.z : vWP.x;
      vec4 n1 = texture2D( uNoise, vec2( along, vWP.y ) * 0.045 );
      float streak = texture2D( uNoise, vec2( along * 0.31, vWP.y * 0.018 ) ).g;
      float side = 1.0 - smoothstep( 0.5, 0.9, abs( vWN.y ) );
      diffuseColor.rgb *= mix( 0.8, 1.06, n1.r );
      diffuseColor.rgb *= 1.0 - side * smoothstep( 0.56, 0.95, streak ) * 0.26;
      float splash = side * smoothstep( 1.7, 0.0, vWP.y + n1.g * 0.9 );
      diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 0.66, 0.5, 0.37 ), splash * 0.75 );
      diffuseColor.rgb *= 1.0 - uWet * 0.16;`,
    rough: `roughnessFactor = clamp( roughnessFactor + ( n1.g - 0.5 ) * 0.22 - uWet * 0.2, 0.05, 1.0 );`,
  },
  // Glass curtain walls: slightly uneven panes, so reflections break up like the real thing.
  glass: {
    color: `vec4 n1 = texture2D( uNoise, vWP.xz * 0.02 + vWP.y * 0.013 );`,
    rough: `roughnessFactor = clamp( roughnessFactor + ( n1.r - 0.5 ) * 0.06, 0.03, 1.0 );`,
    normal: `normal = normalize( normal + ( viewMatrix * vec4( ( n1.rgr - 0.5 ) * 0.035, 0.0 ) ).xyz );`,
  },
  // Corrugated iron sheets on slopes (ridges run downhill), stained concrete where it is flat.
  roof: {
    color: `
      vec3 rn = normalize( vWN );
      float slope = smoothstep( 0.985, 0.95, rn.y ) * smoothstep( 0.15, 0.4, rn.y );
      vec3 rt = normalize( cross( rn, vec3( 0.0, 1.0, 0.0 ) ) + 1e-5 );
      float rs = dot( vWP, rt ) * 25.0;
      float fine = clamp( 1.0 - fwidth( rs ) * 0.45, 0.0, 1.0 ) * slope;
      vec4 n1 = texture2D( uNoise, vWP.xz * 0.055 );
      float rust = smoothstep( 0.56, 0.86, n1.r * 0.65 + texture2D( uNoise, vWP.xz * 0.31 ).g * 0.45 );
      diffuseColor.rgb *= mix( 0.78, 1.08, n1.g );
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.2, 0.075, 0.03 ), rust * 0.62 * slope );
      diffuseColor.rgb *= 1.0 - fine * 0.2 * ( 0.5 - 0.5 * cos( rs ) );
      float seam = smoothstep( 0.05, 0.0, abs( fract( vWP.y * 0.7 + n1.b * 0.004 ) - 0.5 ) - 0.012 ) * slope;
      diffuseColor.rgb *= 1.0 - seam * 0.18;`,
    rough: `roughnessFactor = clamp( mix( roughnessFactor, 0.42 + rust * 0.5, slope ) - uWet * 0.22, 0.08, 1.0 );`,
    normal: `normal = normalize( normal + ( viewMatrix * vec4( rt * sin( rs ) * 0.42 * fine, 0.0 ) ).xyz );`,
  },
  // Open ground: grass thins to dry straw and red laterite soil in patches.
  grass: {
    color: `
      vec4 n1 = texture2D( uNoise, vWP.xz * 0.011 );
      vec4 n2 = texture2D( uNoise, vWP.zx * 0.067 );
      vec4 n3 = texture2D( uNoise, vWP.xz * 0.43 );
      float lum = dot( diffuseColor.rgb, vec3( 0.33 ) );
      float dry = smoothstep( 0.42, 0.72, n1.r * 0.6 + n2.g * 0.4 );
      float soil = smoothstep( 0.6, 0.76, n1.g * 0.55 + n2.r * 0.35 + n3.r * 0.16 );
      vec3 straw = vec3( 0.42, 0.34, 0.15 ) * ( 0.55 + lum * 3.0 );
      vec3 earth = mix( vec3( 0.3, 0.145, 0.07 ), vec3( 0.43, 0.24, 0.13 ), n3.g ) * ( 0.8 + n3.b * 0.3 );
      diffuseColor.rgb *= mix( 0.72, 1.2, n2.r );
      diffuseColor.rgb = mix( diffuseColor.rgb, straw, dry * 0.55 );
      diffuseColor.rgb = mix( diffuseColor.rgb, earth, soil * 0.88 );
      blPuddle = uWet * smoothstep( 0.66, 0.74, n2.g + soil * 0.14 );
      diffuseColor.rgb *= 1.0 - uWet * 0.28 - blPuddle * 0.3;`,
    rough: `roughnessFactor = mix( clamp( 0.95 - uWet * 0.2, 0.0, 1.0 ), 0.06, blPuddle );`,
    normal: `normal = normalize( normal + ( viewMatrix * vec4( ( n3.r - 0.5 ) * 0.5, 0.0, ( n3.g - 0.5 ) * 0.5, 0.0 ) ).xyz * ( 1.0 - blPuddle ) );`,
  },
  // Tarmac: sun-bleached and patched, cracked, dusty; mirrors the sky in puddles after rain.
  tarmac: {
    color: `
      vec4 n1 = texture2D( uNoise, vWP.xz * 0.021 );
      vec4 n2 = texture2D( uNoise, vWP.xz * 0.13 );
      vec4 n3 = texture2D( uNoise, vWP.zx * 0.71 );
      diffuseColor.rgb *= mix( 0.7, 1.22, n1.r );
      float patchy = smoothstep( 0.63, 0.65, n1.g ) * 0.24;
      diffuseColor.rgb *= 1.0 - patchy;
      float crack = 1.0 - smoothstep( 0.0, 0.022, abs( n2.r - 0.5 + ( n3.r - 0.5 ) * 0.12 ) );
      diffuseColor.rgb *= 1.0 - crack * 0.42 * smoothstep( 0.42, 0.62, n1.r );
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.23, 0.14 ), smoothstep( 0.6, 0.92, n2.g ) * 0.3 );
      blPuddle = uWet * smoothstep( 0.55, 0.68, n1.g * 0.6 + n2.g * 0.45 );
      diffuseColor.rgb *= 1.0 - uWet * 0.42 - blPuddle * 0.28;`,
    rough: `roughnessFactor = mix( clamp( 0.93 - uWet * 0.55, 0.05, 1.0 ), 0.03, blPuddle );`,
    normal: `
      vec2 rip = ( texture2D( uNoise, vWP.xz * 0.6 + uTime * 0.11 ).rg - texture2D( uNoise, vWP.zx * 0.7 - uTime * 0.09 ).gr ) * 0.06;
      vec2 grit = ( n3.rg - 0.5 ) * 0.34;
      vec2 gg = mix( grit * ( 1.0 - uWet * 0.7 ), rip, blPuddle );
      normal = normalize( normal + ( viewMatrix * vec4( gg.x, 0.0, gg.y, 0.0 ) ).xyz );`,
  },
  paving: {
    color: `
      vec4 n1 = texture2D( uNoise, vWP.xz * 0.05 );
      vec4 n2 = texture2D( uNoise, vWP.xz * 0.37 );
      vec2 slab = abs( fract( vWP.xz / 0.9 ) - 0.5 );
      float gw = fwidth( vWP.x ) + fwidth( vWP.z );
      float joint = smoothstep( 0.465, 0.485, max( slab.x, slab.y ) ) * clamp( 1.0 - gw * 3.0, 0.0, 1.0 ) * smoothstep( 0.9, 0.97, vWN.y );
      diffuseColor.rgb *= mix( 0.74, 1.12, n1.r ) * ( 0.94 + n2.b * 0.1 );
      diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.42, 0.26, 0.15 ), smoothstep( 0.5, 0.85, n1.g ) * 0.35 );
      diffuseColor.rgb *= 1.0 - joint * 0.5;
      blPuddle = uWet * smoothstep( 0.62, 0.74, n1.g );
      diffuseColor.rgb *= 1.0 - uWet * 0.34 - blPuddle * 0.2;`,
    rough: `roughnessFactor = mix( clamp( 0.9 - uWet * 0.5, 0.05, 1.0 ), 0.05, blPuddle );`,
  },
  sand: {
    color: `
      vec4 n1 = texture2D( uNoise, vWP.xz * 0.05 );
      vec4 n3 = texture2D( uNoise, vWP.xz * vec2( 0.9, 0.35 ) );
      diffuseColor.rgb *= mix( 0.84, 1.1, n1.r );
      diffuseColor.rgb *= 1.0 - uWet * 0.3;`,
    rough: `roughnessFactor = 0.96 - uWet * 0.3;`,
    normal: `normal = normalize( normal + ( viewMatrix * vec4( ( n3.r - 0.5 ) * 0.55, 0.0, ( n3.g - 0.5 ) * 0.35, 0.0 ) ).xyz );`,
  },
};

/** Add world-space weathering of a kind to a lit material (static things only: it is fixed to the world). */
export function weather(m, kind) {
  const K = KINDS[kind];
  const std = m.isMeshStandardMaterial;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${VERT_HEAD}`).replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_WORLD}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${K.color}`);
    if (std) {
      sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${K.rough || ''}`);
      if (K.normal) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${K.normal}`);
    }
  };
  m.customProgramCacheKey = () => `bl-${kind}`;
  return m;
}

/** Leaves: they sway in the wind (more the higher they are) and each plant has its own shade of green. */
export function foliage(m, { sway = 0.12, from = 0 } = {}) {
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>\n${VERT_HEAD}\nvarying float vTint;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        {
          vec3 at = vec3( 0.0 );
          #ifdef USE_INSTANCING
            at = instanceMatrix[3].xyz;
          #endif
          float amt = max( 0.0, position.y - ${from.toFixed(2)} ) * ${sway.toFixed(3)} * ( 0.35 + uWind );
          float ph = at.x * 0.35 + at.z * 0.27;
          transformed.x += amt * ( sin( uTime * 1.3 + ph ) + 0.4 * sin( uTime * 3.7 + ph * 2.0 + position.y * 2.0 ) );
          transformed.z += amt * 0.6 * cos( uTime * 1.1 + ph * 1.3 + position.x );
          vTint = fract( sin( dot( floor( at.xz * 3.0 ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
        }`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${VERT_WORLD}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${FRAG_HEAD}\nvarying float vTint;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        diffuseColor.rgb *= mix( vec3( 0.72, 0.84, 0.66 ), vec3( 1.25, 1.08, 0.72 ), vTint ) * ( 1.0 - uWet * 0.12 );`);
    // Leaves are lit as part of the whole crown from both sides, not as separate flat cards.
    if (m.isMeshStandardMaterial) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', 'normal = normalize( vNormal );');
    else sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize( vNormal );');
  };
  m.customProgramCacheKey = () => `bl-leaf-${sway}-${from}`;
  return m;
}
