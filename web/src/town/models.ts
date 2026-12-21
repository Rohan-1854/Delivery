// Everything in the town is built from simple shapes here, so there are no model files to download.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heading, type P } from './layout.ts';

type Geo = THREE.BufferGeometry;
export const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
export const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;

/** Colours a shape and darkens it near the ground, which reads as soft contact shadow. */
export function paint(g: Geo, color: string, shade = 0): Geo {
  const out = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color), pos = out.attributes.position!, col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const k = shade ? 1 - shade * Math.max(0, 1 - pos.getY(i) / 1.3) : 1;
    col.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.deleteAttribute('uv');
  return out;
}
export const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string, r = 0, shade = 0) =>
  paint((r ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d)).translate(x, y, z), color, shade);
export const tube = (r: number, h: number, x: number, y: number, z: number, color: string, top = r, n = 18) => paint(new THREE.CylinderGeometry(top, r, h, n).translate(x, y, z), color);
export const merge = (g: Geo[]) => mergeGeometries(g)!;

export const solid = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82 });
const gloss = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2 });
const glass = new THREE.MeshStandardMaterial({ color: '#16232c', roughness: 0.08, metalness: 0.55, envMapIntensity: 1.6, side: THREE.DoubleSide });
export const mesh = (g: Geo, m: THREE.Material) => { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; return o; };

function canvas(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void) {
  const el = document.createElement('canvas');
  el.width = w; el.height = h; draw(el.getContext('2d')!);
  const t = new THREE.CanvasTexture(el);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
/** Speckled surface, for grass and tarmac. */
export function grain(base: string, tones: string[], n: number, size: number, repeat: number) {
  const r = random(7);
  const t = canvas(512, 512, (c) => {
    c.fillStyle = base; c.fillRect(0, 0, 512, 512);
    for (let i = 0; i < n; i++) {
      c.fillStyle = tones[Math.floor(r() * tones.length)]!; c.globalAlpha = 0.1 + r() * 0.35;
      const s = size * (0.4 + r()); c.fillRect(r() * 512, r() * 512, s, s * (0.6 + r()));
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeat, repeat);
  return t;
}
/** One storey of a far tower. The lit version is what glows at night. */
export function storeys(lit = false) {
  const t = canvas(256, 256, (c) => {
    const r = random(5);
    c.fillStyle = lit ? '#000' : '#cfd3d4'; c.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 4; x++) for (let y = 0; y < 4; y++) { c.fillStyle = lit ? (r() < 0.4 ? '#fff' : '#000') : r() < 0.5 ? '#7f97a6' : '#93a9b5'; c.fillRect(x * 64 + 12, y * 64 + 14, 40, 34); }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(0.25, 0.25);
  return t;
}
export const glow = () => canvas(128, 128, (c) => {
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.3, 'rgba(255,255,255,.42)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
});

/** Flat strip that follows a road. */
export function ribbon(pts: P[], width: number, y: number, shift = 0): Geo {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [];
  pts.forEach((p, i) => {
    const h = heading(pts, i);
    for (const s of [-1, 1]) {
      const o = shift + (s * width) / 2, x = p.x + h.z * o, z = p.z - h.x * o;
      pos.push(x, y, z); uv.push(x / 6, z / 6);
    }
    if (i) { const k = i * 2; idx.push(k - 2, k - 1, k, k, k - 1, k + 1); }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  if (g.attributes.normal!.getY(0) < 0) { g.setIndex(idx.reverse()); g.computeVertexNormals(); }
  return g;
}

const WALLS = ['#f1e3c8', '#eec39a', '#d98f73', '#a9c7c4', '#e9b7a7', '#c9d3a8', '#f4f0e6', '#e5a75a', '#9fb9d6', '#d8a5b4'];

/** An Indian town house: flat roof with a water tank, or a tiled roof. Its front faces +z. */
export function house(seed: number) {
  const r = random(seed), pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)]!;
  const w = 3 + r() * 0.6, d = 2.8 + r() * 0.4, floors = r() < 0.25 ? 1 : r() < 0.7 ? 2 : 3, fh = 1.45, h = floors * fh, wall = pick(WALLS), trim = '#fbf7ee';
  const g: Geo[] = [box(w + 0.35, 0.18, d + 0.35, 0, 0.09, 0, '#b9b1a4'), box(w, h, d, 0, 0.18 + h / 2, 0, wall, 0.05, 0.34)];
  const panes: Geo[] = [];
  const a = 0.62, b = 0.72;
  const front = (x: number, y: number, z: number) => {
    const s = Math.sign(z);
    panes.push(box(a, b, 0.05, x, y, z, '#ffffff'));
    for (const e of [-1, 1]) g.push(box(0.08, b + 0.16, 0.05, x + e * (a / 2 + 0.03), y, z, trim));
    g.push(box(a + 0.3, 0.07, 0.22, x, y + b / 2 + 0.07, z + s * 0.07, trim), box(a + 0.2, 0.05, 0.12, x, y - b / 2 - 0.03, z, trim), box(0.035, b, 0.02, x, y, z + s * 0.03, trim));
  };
  const flank = (x: number, y: number) => {
    const s = Math.sign(x);
    panes.push(box(0.05, b, a, x, y, 0, '#ffffff'));
    for (const e of [-1, 1]) g.push(box(0.05, b + 0.16, 0.08, x, y, e * (a / 2 + 0.03), trim));
    g.push(box(0.22, 0.07, a + 0.3, x + s * 0.07, y + b / 2 + 0.07, 0, trim), box(0.12, 0.05, a + 0.2, x, y - b / 2 - 0.03, 0, trim), box(0.02, b, 0.035, x + s * 0.03, y, 0, trim));
  };
  for (let f = 0; f < floors; f++) {
    const y = 0.18 + f * fh + 0.86;
    if (f) g.push(box(w + 0.1, 0.09, d + 0.1, 0, 0.18 + f * fh, 0, trim));
    for (const x of f ? [-w * 0.27, w * 0.27] : [w * 0.27]) front(x, y, d / 2 + 0.01);
    for (const x of [-w * 0.27, w * 0.27]) front(x, y, -d / 2 - 0.01);
    for (const s of [-1, 1]) flank(s * (w / 2 + 0.01), y);
  }
  const dx = -w * 0.24, dz = d / 2;
  g.push(box(0.92, 1.28, 0.06, dx, 0.82, dz + 0.01, trim), box(0.74, 1.16, 0.08, dx, 0.76, dz + 0.02, pick(['#7a3f22', '#1f5b66', '#8c2f2b', '#355c3a'])), box(1.3, 0.09, 0.62, dx, 1.56, dz + 0.28, trim), box(1.1, 0.1, 0.5, dx, 0.05, dz + 0.36, '#cfc7b8'));
  if (floors > 1 && r() < 0.65) {
    const y = 0.18 + fh, z = dz + 0.36, rail = '#4a4f55';
    g.push(box(w * 0.86, 0.1, 0.72, 0, y, z, trim), box(w * 0.86, 0.05, 0.05, 0, y + 0.52, z + 0.32, rail));
    for (let i = 0; i <= 9; i++) g.push(box(0.025, 0.5, 0.025, -w * 0.42 + (i * w * 0.84) / 9, y + 0.27, z + 0.32, rail));
  }
  const top = 0.18 + h;
  if (r() < 0.62) {
    for (const [x, z, q, s] of [[0, dz, w + 0.12, 0.12], [0, -dz, w + 0.12, 0.12], [w / 2, 0, 0.12, d], [-w / 2, 0, 0.12, d]] as const) g.push(box(q, 0.42, s, x, top + 0.17, z, wall), box(q + 0.06, 0.06, s + 0.06, x, top + 0.41, z, trim));
    g.push(box(w - 0.1, 0.05, d - 0.1, 0, top + 0.02, 0, '#c4b9a6'), box(1, 0.8, 0.9, -w * 0.2, top + 0.4, -d * 0.18, wall), box(1.2, 0.08, 1.1, -w * 0.2, top + 0.83, -d * 0.18, trim));
    const tx = w * 0.26, tz = -d * 0.2;
    g.push(tube(0.36, 0.7, tx, top + 0.55, tz, '#23262a'), tube(0.36, 0.12, tx, top + 0.96, tz, '#23262a', 0.2), tube(0.12, 0.08, tx, top + 1.05, tz, '#3a3e43'), box(0.7, 0.2, 0.7, tx, top + 0.1, tz, '#a79c8a'));
    if (r() < 0.6) {
      const z = d * 0.36;
      for (const s of [-1, 1]) g.push(tube(0.02, 0.9, s * w * 0.4, top + 0.5, z, '#555555', 0.02, 6));
      g.push(box(w * 0.8, 0.015, 0.015, 0, top + 0.92, z, '#777777'), box(0.4, 0.42, 0.02, -0.5, top + 0.7, z, pick(['#d5493b', '#2d6fb0', '#e8b23a'])), box(0.5, 0.32, 0.02, 0.25, top + 0.75, z, '#f3efe6'));
    }
  } else {
    const rh = 1.05 + r() * 0.3;
    g.push(paint(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4).scale(w + 0.75, rh, d + 0.75).translate(0, top + rh / 2, 0), pick(['#a8472f', '#8d3b2b', '#b75c38'])), box(w + 0.75, 0.1, d + 0.75, 0, top, 0, '#6f3323'));
    for (let i = 1; i < 6; i++) { const k = 1 - i / 6; g.push(box((w + 0.8) * k, 0.035, (d + 0.8) * k, 0, top + (rh * i) / 6, 0, '#7d3526')); }
  }
  // Lived-in details: plants by the door, a cooling unit, a dish and a water pipe.
  for (let i = 0; i < 3; i++) {
    const x = w * 0.08 + i * 0.42, z = dz + 0.3, bloom = pick(['#e0567a', '#f0b429', '#f5f0e6', '#c75fd0']);
    g.push(tube(0.1, 0.2, x, 0.28, z, '#b5603c', 0.13, 10), paint(new THREE.IcosahedronGeometry(0.17, 1).translate(x, 0.5, z), '#4f8a45'));
    for (let k = 0; k < 4; k++) g.push(paint(new THREE.SphereGeometry(0.04, 6, 5).translate(x + Math.cos(k * 1.7) * 0.13, 0.58 + (k % 2) * 0.06, z + Math.sin(k * 1.7) * 0.13), bloom));
  }
  g.push(box(0.26, 0.36, 0.56, w / 2 + 0.14, 0.18 + h - 0.32, -d * 0.3, '#e4e6e4', 0.02), tube(0.13, 0.02, 0, 0, 0, '#6d7478').rotateZ(Math.PI / 2).translate(w / 2 + 0.28, 0.18 + h - 0.32, -d * 0.3));
  g.push(tube(0.03, h, -w / 2 - 0.04, 0.18 + h / 2, dz - 0.15, '#8f9699', 0.03, 6));
  if (r() < 0.5) g.push(paint(new THREE.SphereGeometry(0.34, 14, 8, 0, Math.PI * 2, 0, 0.8).rotateX(2.2).translate(-w * 0.34, 0.18 + h + 0.95, dz - 0.35), '#dfe3e4'), tube(0.025, 0.6, -w * 0.34, 0.18 + h + 0.4, dz - 0.35, '#5b6266', 0.025, 6));
  return { body: merge(g), panes: merge(panes), height: top + 1.3, front: dz, door: dx };
}

/** A delivery van that faces +x, with its line colour on the side. */
export function van(color: string) {
  const g: Geo[] = [], half = 0.52;
  const side = new THREE.Shape();
  side.moveTo(-1.45, 0.3); side.lineTo(1.4, 0.3); side.quadraticCurveTo(1.52, 0.32, 1.5, 0.6); side.quadraticCurveTo(1.48, 0.8, 1.26, 0.86);
  side.lineTo(0.82, 1.42); side.quadraticCurveTo(0.74, 1.54, 0.55, 1.56); side.lineTo(-1.34, 1.6); side.quadraticCurveTo(-1.48, 1.6, -1.48, 1.44); side.closePath();
  g.push(paint(new THREE.ExtrudeGeometry(side, { depth: half * 2 - 0.12, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.06, bevelSegments: 3, curveSegments: 8 }).translate(0, 0, -half + 0.06), '#f7f7f4'));
  for (const s of [-1, 1]) {
    const z = s * (half + 0.005);
    g.push(box(1.95, 0.2, 0.02, -0.42, 0.66, z, color), box(0.62, 0.42, 0.02, -0.72, 1.12, z, '#c98f56'), box(0.12, 0.42, 0.025, -0.72, 1.12, z, '#f0dcb4'));
    g.push(box(0.02, 1.0, 0.012, 0.14, 0.92, z, '#b9bcbc'), box(0.1, 0.16, 0.14, 0.92, 1.0, s * (half + 0.1), '#23272b'), box(0.16, 0.04, 0.02, 0.28, 0.84, z, '#444444'));
  }
  g.push(box(0.16, 0.16, 1.0, 1.44, 0.36, 0, '#2a2e33', 0.03), box(0.12, 0.16, 1.0, -1.47, 0.36, 0, '#2a2e33', 0.03), box(0.04, 0.14, 0.5, 1.515, 0.58, 0, '#30353a'), box(0.03, 0.14, 0.4, -1.52, 0.72, 0, '#f3c33c'));
  const pane = new THREE.Shape();
  pane.moveTo(0.24, 0.94); pane.lineTo(1.06, 0.94); pane.lineTo(0.76, 1.36); pane.lineTo(0.24, 1.38); pane.closePath();
  const windows = merge([
    new THREE.PlaneGeometry(0.6, 0.86).rotateY(Math.PI / 2).rotateX(Math.PI / 2).rotateZ(0.665).translate(1.095, 1.185, 0).toNonIndexed(),
    ...[-1, 1].map((s) => new THREE.ShapeGeometry(pane).translate(0, 0, s * (half + 0.012)).toNonIndexed()),
  ]);
  const lamps = (x: number, y: number) => merge([-1, 1].map((s) => box(0.05, 0.16, 0.2, x, y, s * 0.38, '#ffffff', 0.02)));
  const root = new THREE.Group(), shell = new THREE.Group();
  shell.add(mesh(merge(g), gloss), mesh(windows, glass),
    new THREE.Mesh(lamps(1.5, 0.66), new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff0c8', emissiveIntensity: 1.4 })),
    new THREE.Mesh(lamps(-1.52, 0.9), new THREE.MeshStandardMaterial({ color: '#c3241a', emissive: '#ff2a18', emissiveIntensity: 0.7 })));
  const disc = (r: number, w: number, c: string, n: number) => paint(new THREE.CylinderGeometry(r, r, w, n).rotateX(Math.PI / 2), c);
  const tyre = merge([disc(0.27, 0.2, '#1b1d20', 22), disc(0.15, 0.215, '#c9cdd0', 10), box(0.24, 0.05, 0.22, 0, 0, 0, '#7b8084'), box(0.05, 0.24, 0.22, 0, 0, 0, '#7b8084')]);
  const wheels = [[0.92, 1], [0.92, -1], [-0.92, 1], [-0.92, -1]].map(([x, s]) => { const m = mesh(tyre, solid); m.position.set(x!, 0.27, s! * 0.45); return m; });
  root.add(shell, ...wheels);
  return { root, shell, wheels };
}

export const parcel = () => mesh(merge([box(0.6, 0.46, 0.5, 0, 0.23, 0, '#c58d55', 0.02), box(0.13, 0.47, 0.51, 0, 0.232, 0, '#eedcb6'), box(0.2, 0.15, 0.01, 0.18, 0.28, 0.256, '#fdfcf7')]), solid);

/** The depot: a curved roof, two loading doors and the name over them. */
export function depot(w: number, d: number) {
  const dark = '#1e2429', orange = '#d8450f', f = d / 2;
  const g: Geo[] = [box(w + 1.4, 0.16, d + 1.4, 0, 0.08, 0, '#a9a59c'), box(w, 3.1, d, 0, 1.7, 0, '#f3efe6', 0.06, 0.25), box(w + 0.05, 0.5, d + 0.05, 0, 0.6, 0, orange)];
  const arc = new THREE.Shape();
  arc.moveTo(-w / 2 - 0.3, 0); arc.quadraticCurveTo(0, 2.5, w / 2 + 0.3, 0); arc.lineTo(w / 2 + 0.1, -0.12); arc.lineTo(-w / 2 - 0.1, -0.12); arc.closePath();
  g.push(paint(new THREE.ExtrudeGeometry(arc, { depth: d + 0.7, bevelEnabled: false, curveSegments: 28 }).translate(0, 3.3, -f - 0.35), '#5f7480'));
  for (let i = 0; i <= 16; i++) { const t = i / 16; g.push(box(0.07, 0.08, d + 0.76, (t * 2 - 1) * (w / 2 + 0.3), 3.34 + 5 * t * (1 - t), 0, '#4c5e68')); }
  for (const x of [-2.6, 2.6]) {
    g.push(box(2.9, 2.35, 0.1, x, 1.33, f + 0.02, '#3b444b'), box(2.6, 2.15, 0.12, x, 1.24, f + 0.03, dark));
    for (let i = 0; i < 4; i++) g.push(box(2.6, 0.07, 0.14, x, 2.25 - i * 0.15, f + 0.05, '#9aa4aa'));
  }
  for (const [x, y, z, s] of [[-0.5, 0.42, 4.7, 0.6], [0.15, 0.36, 4.75, 0.45], [-0.15, 0.85, 4.7, 0.42], [4.7, 0.42, 4.7, 0.6]] as const) g.push(box(s, s * 0.8, s, x, y, z, '#c58d55', 0.02), box(s * 0.2, s * 0.81, s * 1.01, x, y, z, '#eedcb6'));
  for (const s of [-1, 1]) {
    g.push(box(0.14, 2.2, 1.7, (s * w) / 2, 1.26, 0, dark));
    for (const z of [-2.7, 2.7]) g.push(box(0.1, 0.8, 1.3, (s * w) / 2, 2.2, z, '#1c3340'));
  }
  const sign = canvas(1024, 200, (c) => {
    c.fillStyle = orange; c.fillRect(0, 0, 1024, 200); c.fillStyle = '#fff';
    c.font = '800 142px "Figtree Variable", system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('Dellivery', 512, 104);
  });
  const face = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 1.0), new THREE.MeshStandardMaterial({ map: sign, emissiveMap: sign, emissive: '#ffffff', emissiveIntensity: 0.25, roughness: 0.6 }));
  face.position.set(0, 3.55, f + 0.61);
  g.push(box(5.4, 1.05, 0.2, 0, 3.55, f + 0.5, orange, 0.05));
  const root = new THREE.Group();
  root.add(mesh(merge(g), solid), face);
  return root;
}

export function tree(seed: number) {
  const r = random(seed), g: Geo[] = [tube(0.13, 1.3, 0, 0.65, 0, '#6b4a31', 0.08, 7)], tones = ['#4f8a45', '#5d9a4c', '#437a3f'], v = new THREE.Vector3();
  for (const [x, y, z, s] of [[0, 1.85, 0, 0.92], [0.5, 1.55, 0.2, 0.62], [-0.45, 1.6, -0.25, 0.66], [0.05, 1.5, -0.5, 0.56], [-0.1, 2.4, 0.1, 0.6]] as const) {
    const b = new THREE.IcosahedronGeometry(s, 2), p = b.attributes.position!;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = 1 + 0.11 * Math.sin(v.x * 9 + seed) * Math.sin(v.y * 8) * Math.cos(v.z * 9); p.setXYZ(i, v.x * n, v.y * n * 0.9, v.z * n); }
    // Round normals make each clump look soft instead of faceted.
    const nm = b.attributes.normal!;
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); nm.setXYZ(i, v.x, v.y, v.z); }
    const leaf = paint(b.translate(x, y, z), tones[Math.floor(r() * 3)]!), lc = leaf.attributes.color!;
    for (let i = 0; i < lc.count; i++) { const k = 0.8 + r() * 0.4; lc.setXYZ(i, lc.getX(i) * k, lc.getY(i) * k, lc.getZ(i) * k); }
    g.push(leaf);
  }
  const out = merge(g), p = out.attributes.position!, c = out.attributes.color!;
  for (let i = 0; i < p.count; i++) { const k = 0.62 + 0.38 * Math.min(1, Math.max(0, (p.getY(i) - 0.9) / 1.6)); c.setXYZ(i, c.getX(i) * k, c.getY(i) * k, c.getZ(i) * k); }
  return out;
}

export const lampPost = () => merge([tube(0.05, 2.7, 0, 1.35, 0, '#3b444b', 0.04, 8), box(0.75, 0.05, 0.06, 0.34, 2.7, 0, '#3b444b'), box(0.32, 0.06, 0.14, 0.62, 2.67, 0, '#e8e8e2')]);

/** Marker above a house. The shape differs as well as the colour. */
export function pin(kind: 'waiting' | 'desk' | 'booked') {
  const [fill, ink] = { waiting: ['#ffffff', '#12324a'], desk: ['#ffb400', '#12324a'], booked: ['#0a7d49', '#ffffff'] }[kind] as [string, string];
  return canvas(128, 150, (c) => {
    c.shadowColor = 'rgba(0,0,0,.3)'; c.shadowBlur = 10; c.shadowOffsetY = 4; c.fillStyle = fill;
    c.beginPath(); c.arc(64, 62, 48, Math.PI * 0.72, Math.PI * 2.28); c.lineTo(64, 138); c.closePath(); c.fill();
    c.shadowColor = 'transparent'; c.strokeStyle = c.fillStyle = ink; c.lineWidth = 13; c.lineCap = c.lineJoin = 'round';
    const dot = (x: number, y: number) => { c.beginPath(); c.arc(x, y, 7.5, 0, 7); c.fill(); };
    c.beginPath();
    if (kind === 'booked') { c.moveTo(43, 64); c.lineTo(58, 79); c.lineTo(87, 46); c.stroke(); }
    else if (kind === 'desk') { c.moveTo(64, 36); c.lineTo(64, 66); c.stroke(); dot(64, 88); }
    else for (const x of [42, 64, 86]) dot(x, 62);
  });
}
