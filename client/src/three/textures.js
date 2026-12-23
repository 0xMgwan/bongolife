import * as THREE from 'three';
import { isEn } from '../i18n.js';
import { lit, weather } from './gfx.js';

const FONT = "'Plus Jakarta Sans', system-ui, sans-serif";
const EMOJI_FONT = "'Apple Color Emoji','Segoe UI Emoji','Noto Color Emoji',sans-serif";

// ---------------------------------------------------------- materials
const matCache = new Map();
export function mat(color, opts) {
  const key = color + (opts ? JSON.stringify(opts) : '');
  let m = matCache.get(key);
  if (!m) {
    m = lit({ color, ...opts });
    matCache.set(key, m);
  }
  return m;
}

const geoCache = new Map();
export function geo(kind, ...args) {
  const key = kind + args.join(',');
  let g = geoCache.get(key);
  if (!g) {
    const C = { box: THREE.BoxGeometry, sphere: THREE.SphereGeometry, cyl: THREE.CylinderGeometry, cone: THREE.ConeGeometry, plane: THREE.PlaneGeometry, torus: THREE.TorusGeometry, capsule: THREE.CapsuleGeometry, circle: THREE.CircleGeometry }[kind];
    g = new C(...args);
    geoCache.set(key, g);
  }
  return g;
}

function canvasTex(w, h, draw, { repeat, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) {
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...repeat);
  }
  return t;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// ------------------------------------------------------- sprites
const emojiCache = new Map();
/**
 * White circle marker with an emoji, like the map pins in the reference. `bare` drops the circle:
 * the emoji floats on its own with a drop shadow and a soft shadow on the "ground" below it.
 */
export function emojiTexture(emoji, { ring = '#ffffff', bg = '#ffffff', bare = false } = {}) {
  const key = emoji + ring + bg + (bare ? ':bare' : '');
  if (emojiCache.has(key)) return emojiCache.get(key);
  const t = canvasTex(128, 128, (ctx) => {
    if (bare) {
      const g = ctx.createRadialGradient(64, 116, 2, 64, 116, 30);
      g.addColorStop(0, 'rgba(0,0,0,.32)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(64, 116, 30, 8, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.font = `78px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = 'rgba(0,0,0,.45)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 7;
      ctx.fillText(emoji, 64, 56);
      // Second pass without the shadow keeps the glyph crisp on top of its own shadow.
      ctx.shadowColor = 'transparent';
      ctx.fillText(emoji, 64, 56);
      return;
    }
    ctx.shadowColor = 'rgba(0,0,0,.25)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = ring;
    ctx.beginPath();
    ctx.arc(64, 60, 50, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(64, 60, 44, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `56px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 64, 64);
  });
  emojiCache.set(key, t);
  return t;
}

const labelCache = new Map();
/** Pill label. Returns { texture, aspect }. */
export function labelTexture(text, { bg = 'rgba(255,255,255,.95)', fg = '#111827', size = 40, bold = 700, emoji } = {}) {
  const key = [text, bg, fg, size, bold, emoji].join('|');
  if (labelCache.has(key)) return labelCache.get(key);
  const m = document.createElement('canvas').getContext('2d');
  m.font = `${bold} ${size}px ${FONT}`;
  const full = emoji ? `${emoji} ${text}` : text;
  const tw = Math.ceil(m.measureText(full).width);
  const pad = size * 0.6;
  const w = tw + pad * 2;
  const h = Math.round(size * 1.7);
  const paint = (ctx) => {
    ctx.clearRect(0, 0, w, h + 8);
    ctx.shadowColor = 'rgba(15,23,42,.22)';
    ctx.shadowBlur = Math.max(6, size * 0.1);
    ctx.shadowOffsetY = Math.max(2, size * 0.04);
    ctx.fillStyle = bg;
    roundRect(ctx, 2, 2, w - 4, h - 2, (h - 2) / 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = fg;
    ctx.font = `${bold} ${size}px ${FONT}`;
    ctx.textBaseline = 'middle';
    ctx.fillText(full, pad, h / 2 + 2, w - pad * 2);
  };
  const texture = canvasTex(w, h + 8, paint);
  // Labels are shown at screen size: no mipmaps, so the text stays sharp instead of smeared.
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const res = { texture, aspect: w / (h + 8), paint };
  if (labelCache.size > 400) labelCache.clear();
  labelCache.set(key, res);
  return res;
}

/** Speech bubble (not cached — chat text is unique). */
export function bubbleTexture(text) {
  const size = 34;
  const m = document.createElement('canvas').getContext('2d');
  m.font = `600 ${size}px ${FONT}`;
  const words = text.split(/\s+/);
  const lines = [];
  let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (m.measureText(test).width > 420 && line) {
      lines.push(line);
      line = w;
    } else line = test;
    if (lines.length === 3) break;
  }
  if (line && lines.length < 3) lines.push(line);
  const tw = Math.min(440, Math.max(...lines.map((l) => m.measureText(l).width)));
  const w = Math.ceil(tw + 40);
  const h = lines.length * 42 + 30;
  const texture = canvasTex(w, h + 18, (ctx) => {
    ctx.fillStyle = '#fff';
    ctx.shadowColor = 'rgba(0,0,0,.2)';
    ctx.shadowBlur = 8;
    roundRect(ctx, 4, 4, w - 8, h - 4, 22);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 12, h - 1);
    ctx.lineTo(w / 2, h + 14);
    ctx.lineTo(w / 2 + 12, h - 1);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.fillStyle = '#111827';
    ctx.font = `600 ${size}px ${FONT}`;
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => ctx.fillText(l, 20, 18 + i * 42, w - 40));
  });
  return { texture, aspect: w / (h + 18) };
}

// ------------------------------------------------------- fabrics
const fabricCache = new Map();
export function fabricTexture(pattern, color) {
  const key = pattern + color;
  if (fabricCache.has(key)) return fabricCache.get(key);
  const c = new THREE.Color(color);
  const hsl = {};
  c.getHSL(hsl);
  const alt = new THREE.Color().setHSL((hsl.h + 0.45) % 1, 0.75, 0.5).getStyle();
  const dark = new THREE.Color().setHSL(hsl.h, hsl.s, Math.max(0.12, hsl.l - 0.25)).getStyle();
  const t = canvasTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, w, h);
    if (pattern === 'kitenge') {
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const cx = x * 32 + (y % 2) * 16 + 8;
          const cy = y * 32 + 16;
          ctx.fillStyle = dark;
          ctx.beginPath();
          ctx.arc(cx, cy, 12, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = alt;
          ctx.beginPath();
          ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.fill();
        }
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 3;
      for (let y = 0; y < h; y += 32) {
        ctx.beginPath();
        for (let x = 0; x <= w; x += 8) ctx.lineTo(x, y + (x % 16 ? 4 : -4));
        ctx.stroke();
      }
    } else if (pattern === 'kanga') {
      ctx.fillStyle = dark;
      ctx.fillRect(0, 0, w, 14);
      ctx.fillRect(0, h - 14, w, 14);
      ctx.fillStyle = alt;
      for (let y = 26; y < h - 20; y += 22) for (let x = 10 + (y % 44 ? 11 : 0); x < w; x += 22) {
        ctx.beginPath();
        ctx.ellipse(x, y, 4, 7, Math.PI / 4, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (pattern === 'stripes') {
      ctx.fillStyle = alt;
      for (let y = 0; y < h; y += 32) ctx.fillRect(0, y, w, 6);
    } else if (pattern === 'shuka') {
      // Maasai shuka: bold red plaid with dark and blue bands.
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = '#111827';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(i * 32 + 6, 0, 8, h);
        ctx.fillRect(0, i * 32 + 6, w, 8);
      }
      ctx.fillStyle = '#1d4ed8';
      for (let i = 0; i < 4; i++) {
        ctx.fillRect(i * 32 + 20, 0, 3, h);
        ctx.fillRect(0, i * 32 + 20, w, 3);
      }
      ctx.globalAlpha = 1;
    } else if (pattern === 'dots') {
      ctx.fillStyle = '#ffffff';
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          ctx.beginPath();
          ctx.arc(x * 32 + (y % 2) * 16 + 8, y * 32 + 16, 6, 0, Math.PI * 2);
          ctx.fill();
        }
    } else if (pattern === 'denim') {
      ctx.globalAlpha = 0.18;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      for (let i = -h; i < w; i += 4) { ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i + h, h); ctx.stroke(); }
      ctx.globalAlpha = 0.5;
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(0, 60, w, 1.5);
      ctx.globalAlpha = 1;
    } else if (pattern === 'camo') {
      const cols = ['#3f6212', '#365314', '#78350f', '#1c1917'];
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = cols[i % 4];
        ctx.beginPath();
        ctx.ellipse((i * 53) % w, (i * 37) % h, 10 + (i % 5) * 3, 6 + (i % 3) * 3, i, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (pattern === 'floral') {
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const cx = x * 32 + (y % 2) * 16 + 10;
          const cy = y * 32 + 14;
          ctx.fillStyle = alt;
          for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(cx + Math.cos(k * 1.26) * 5, cy + Math.sin(k * 1.26) * 5, 4, 0, Math.PI * 2); ctx.fill(); }
          ctx.fillStyle = '#fde047';
          ctx.beginPath(); ctx.arc(cx, cy, 2.5, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#16a34a';
          ctx.fillRect(cx + 6, cy + 5, 6, 2);
        }
    } else if (pattern === 'ankara') {
      for (let y = 0; y < 4; y++)
        for (let x = 0; x < 4; x++) {
          const ox = x * 32;
          const oy = y * 32;
          ctx.fillStyle = (x + y) % 2 ? dark : alt;
          ctx.beginPath(); ctx.moveTo(ox, oy + 32); ctx.lineTo(ox + 16, oy); ctx.lineTo(ox + 32, oy + 32); ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath(); ctx.arc(ox + 16, oy + 22, 3, 0, Math.PI * 2); ctx.fill();
        }
    } else if (pattern === 'check') {
      ctx.fillStyle = 'rgba(255,255,255,.35)';
      for (let i = 0; i < 8; i++) {
        ctx.fillRect(i * 16, 0, 8, h);
        ctx.fillRect(0, i * 16, w, 8);
      }
    } else if (pattern === 'jersey') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 54, w, 12);
      ctx.font = `800 40px ${FONT}`;
      ctx.textAlign = 'center';
      ctx.fillText('10', 64, 110);
    }
  }, { repeat: pattern === 'jersey' ? [1, 1] : [2, 2] });
  fabricCache.set(key, t);
  return t;
}

// ------------------------------------------------------- facades
let windowTex;
export function windowTexture() {
  if (windowTex) return windowTex;
  windowTex = canvasTex(256, 256, (ctx) => {
    ctx.fillStyle = '#f4f3ef';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 24; y < 256; y += 64) for (let x = 24; x < 256; x += 64) {
      const g = ctx.createLinearGradient(x, y, x + 36, y + 40);
      const v = (x * 3 + y * 5) % 7;
      g.addColorStop(0, v > 3 ? '#8aa2b0' : '#647b89');
      g.addColorStop(1, '#25343e');
      ctx.fillStyle = g;
      ctx.fillRect(x, y, 36, 40);
      ctx.fillStyle = '#d2d0ca';
      ctx.fillRect(x + 17, y, 2, 40);
      ctx.fillRect(x - 3, y + 40, 42, 4);
    }
  }, { repeat: [1, 1] });
  return windowTex;
}

let dashTex;
export function roadDashTexture() {
  if (dashTex) return dashTex;
  dashTex = canvasTex(64, 8, (ctx) => {
    ctx.fillStyle = '#6b7280';
    ctx.fillRect(0, 0, 64, 8);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(4, 3, 30, 2);
  }, { repeat: [1, 1] });
  return dashTex;
}

// ------------------------------------------------------- billboards
const imgCache = new Map();
function loadImage(src) {
  if (imgCache.has(src)) return imgCache.get(src);
  const p = new Promise((res, rej) => {
    const im = new Image();
    im.crossOrigin = 'anonymous';
    im.onload = () => res(im);
    im.onerror = rej;
    im.src = src;
  });
  imgCache.set(src, p);
  return p;
}

export function adTexture(ad, slotName) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const ctx = c.getContext('2d');
  const drawText = () => {
    const g = ctx.createLinearGradient(0, 120, 0, 256);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, ad?.image ? 'rgba(0,0,0,.65)' : 'rgba(0,0,0,.15)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = '#fff';
    ctx.font = `800 46px ${FONT}`;
    ctx.fillText((ad?.title || (isEn() ? 'Advertise Here!' : 'Tangaza Hapa!')).slice(0, 26), 24, ad?.body ? 186 : 220, 464);
    if (ad?.body) {
      ctx.font = `600 24px ${FONT}`;
      ctx.fillText(ad.body.slice(0, 48), 24, 226, 464);
    }
    ctx.font = `700 16px ${FONT}`;
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.fillText(ad ? `${isEn() ? 'Ad' : 'Tangazo'} · @${ad.username}` : isEn() ? `📢 ${slotName} · Advertise via Phone → Ads` : `📢 ${slotName} · Weka tangazo kwenye Simu → Matangazo`, 24, 36, 464);
    tex.needsUpdate = true;
  };
  ctx.fillStyle = ad?.bg || '#2fb06f';
  ctx.fillRect(0, 0, 512, 256);
  if (!ad) {
    ctx.fillStyle = 'rgba(255,255,255,.12)';
    for (let i = 0; i < 8; i++) ctx.fillRect(i * 70 - 20, 0, 30, 256);
  }
  drawText();
  if (ad?.image) {
    loadImage(`/uploads/${ad.image}`).then((im) => {
      const s = Math.max(512 / im.width, 256 / im.height);
      ctx.drawImage(im, (512 - im.width * s) / 2, (256 - im.height * s) / 2, im.width * s, im.height * s);
      drawText();
    }).catch(() => {});
  }
  return tex;
}

// Safety net: if the brand font finishes loading after some labels were drawn with a fallback,
// repaint them in place (same canvas size; text is fitted to the width).
if (typeof document !== 'undefined' && document.fonts) {
  document.fonts.addEventListener?.('loadingdone', () => {
    for (const res of labelCache.values()) {
      const c = res.texture.image;
      if (!res.paint || !c?.getContext) continue;
      res.paint(c.getContext('2d'));
      res.texture.needsUpdate = true;
    }
  });
}

/**
 * Map label in the stylised-city look: a dark round icon badge + bold text with a dark outline,
 * coloured by category. Returns { texture, aspect } like labelTexture.
 */
export function mapLabelTexture(text, emoji, color = '#ffffff') {
  const key = ['map', text, emoji, color].join('|');
  if (labelCache.has(key)) return labelCache.get(key);
  const size = 64;
  const m = document.createElement('canvas').getContext('2d');
  m.font = `800 ${size}px ${FONT}`;
  const tw = Math.ceil(m.measureText(text).width);
  const badge = size * 1.5;
  const gap = size * 0.28;
  const stroke = size * 0.2;
  const w = Math.ceil(badge + gap + tw + stroke * 2 + 8);
  const h = Math.ceil(badge + 10);
  const paint = (ctx) => {
    ctx.clearRect(0, 0, w, h);
    const cy = h / 2;
    // badge
    ctx.shadowColor = 'rgba(0,0,0,.35)';
    ctx.shadowBlur = 10;
    ctx.shadowOffsetY = 3;
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(badge / 2 + 4, cy, badge / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 5;
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.arc(badge / 2 + 4, cy, badge / 2 - 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.font = `${size * 0.82}px ${EMOJI_FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji || '📍', badge / 2 + 4, cy + 3);
    // text with outline
    ctx.font = `800 ${size}px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round';
    ctx.lineWidth = stroke;
    ctx.strokeStyle = 'rgba(17,24,39,.92)';
    const tx = badge + gap + stroke / 2 + 4;
    ctx.strokeText(text, tx, cy + 3);
    ctx.fillStyle = color;
    ctx.fillText(text, tx, cy + 3);
  };
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  paint(c.getContext('2d'));
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const res = { texture, aspect: w / h, paint };
  labelCache.set(key, res);
  return res;
}

// ------------------------------------------------------- ground & wall surfaces
// Small tiling noise textures so grass, tarmac, sand and plaster aren't flat colour. Cheap on
// phones: one 128px texture each, tiled by UVs scaled to world metres (see tiledPlane).
function noisy(base, spots, { size = 128, seed = 7 } = {}) {
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return canvasTex(size, size, (ctx) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, size, size);
    for (const [color, n, rmin, rmax, alpha] of spots) {
      ctx.fillStyle = color;
      ctx.globalAlpha = alpha;
      for (let i = 0; i < n; i++) {
        const rad = rmin + r() * (rmax - rmin);
        const x = r() * size;
        const y = r() * size;
        // draw wrapped so the tile is seamless
        for (const dx of [-size, 0, size]) for (const dy of [-size, 0, size]) {
          ctx.beginPath();
          ctx.arc(x + dx, y + dy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
    ctx.globalAlpha = 1;
  }, { repeat: [1, 1] });
}
const surfaceCache = new Map();
/** Fine grain for each ground surface; the big patches, soil, cracks and puddles come from the shader. */
const GRAIN = {
  grass: (x, r, s) => {
    x.fillStyle = '#6d7a3c'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      const px = r() * s, py = r() * s, a = r() * 6.28, l = 3 + r() * 6;
      x.strokeStyle = `hsl(${58 + r() * 42},${26 + r() * 22}%,${20 + r() * 26}%)`; x.lineWidth = 0.7 + r() * 0.9;
      x.beginPath(); x.moveTo(px, py); x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); x.stroke();
    }
  },
  tarmac: (x, r, s) => {
    x.fillStyle = '#5b5c5e'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 16000; i++) { const v = 58 + r() * 82; x.fillStyle = `rgba(${v},${v},${v + 2},.55)`; const d = 0.6 + r() * 1.5; x.fillRect(r() * s, r() * s, d, d); }
  },
  sand: (x, r, s) => {
    x.fillStyle = '#dcc795'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 14000; i++) { const v = r(); x.fillStyle = v > 0.5 ? `rgba(255,243,212,${v * 0.4})` : `rgba(122,92,52,${v * 0.5})`; x.fillRect(r() * s, r() * s, 1.2, 1.2); }
  },
  paving: (x, r, s) => {
    x.fillStyle = '#b3aa9c'; x.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) { const v = r() * 255; x.fillStyle = `rgba(${v},${v},${v},.09)`; x.fillRect(r() * s, r() * s, 2, 2); }
  },
};
/** Ground material: 'grass' | 'tarmac' | 'sand' | 'paving'. `base` tints it per city. */
export function surfaceMat(kind, base) {
  const key = kind + base;
  if (surfaceCache.has(key)) return surfaceCache.get(key);
  let n = kind.length * 97 + 13;
  const r = () => ((n = (n * 16807) % 2147483647) - 1) / 2147483646;
  const t = canvasTex(512, 512, (x, w) => GRAIN[kind](x, r, w), { repeat: [1, 1] });
  t.anisotropy = 8;
  const m = weather(lit({ map: t, roughness: 0.95 }), kind);
  // Cities differ slightly: a hint of the city's own ground colour.
  if (kind === 'grass') m.color.set(base).lerp(new THREE.Color('#ffffff'), 0.62);
  surfaceCache.set(key, m);
  return m;
}
const planeCache = new Map();
/** A ground plane whose texture tiles every `tile` metres (UVs scaled to its size). */
export function tiledPlane(w, h, tile = 8) {
  const key = `${w}|${h}|${tile}`;
  let g = planeCache.get(key);
  if (!g) {
    g = new THREE.PlaneGeometry(w, h);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / tile, (uv.getY(i) * h) / tile);
    planeCache.set(key, g);
  }
  return g;
}
let plasterTex;
const plasterCache = new Map();
/** Painted wall: the colour with a faint plaster grain. */
export function plasterMat(color) {
  if (plasterCache.has(color)) return plasterCache.get(color);
  plasterTex ||= noisy('#ffffff', [['#d6d3d1', 700, 0.3, 0.9, 0.14], ['#a8a29e', 40, 1.5, 4, 0.03]], { seed: 31 });
  const m = weather(lit({ color, map: plasterTex, roughness: 0.88 }), 'wall');
  // Sun-faded paint: less saturated than the brand colour.
  const hsl = m.color.getHSL({});
  m.color.setHSL(hsl.h, hsl.s * 0.7, hsl.l * 0.94);
  plasterCache.set(color, m);
  return m;
}
