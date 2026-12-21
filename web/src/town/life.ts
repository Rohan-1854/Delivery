// Small things that make the town feel lived in: people, birds, clouds, boats, a chai stall and fairy lights.
// They are scenery only. Nothing here stands for a customer or a delivery.
import * as THREE from 'three';
import { heading, LAKE, ROADS, type P } from './layout.ts';
import { box, merge, mesh, paint, random, solid, tube, van } from './models.ts';

export const STALL: P = { x: -9, z: -17.5 };
const V = THREE.Vector3;

export interface Person { root: THREE.Group; legs: THREE.Object3D[]; arms: THREE.Object3D[] }
const SKIN = ['#8d5a3b', '#a86f49', '#c08a5f', '#74482f'];
const CLOTHES = ['#d5493b', '#2d6fb0', '#e8b23a', '#3c8f6a', '#8a4fae', '#f0ece2', '#d9778f', '#2f4858'];

/** A person about as tall as a door. Faces +z. */
export function person(seed: number): Person {
  const r = random(seed), pick = (a: string[]) => a[Math.floor(r() * a.length)]!;
  const skin = pick(SKIN), top = pick(CLOTHES), low = pick(['#2b3440', '#6b5a48', '#e6dfd0', '#3b4a63']), long = r() < 0.5;
  const body = [
    paint(new THREE.CapsuleGeometry(0.13, 0.24, 4, 10).translate(0, 0.66, 0), top),
    paint(new THREE.SphereGeometry(0.105, 14, 10).translate(0, 1.0, 0), skin), tube(0.045, 0.08, 0, 0.89, 0, skin, 0.045, 8),
    paint(new THREE.SphereGeometry(0.115, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55).rotateX(-0.35).translate(0, 1.015, -0.012), '#1d1714'),
  ];
  if (long) body.push(tube(0.19, 0.34, 0, 0.42, 0, top, 0.13, 12));
  if (r() < 0.4) body.push(paint(new THREE.SphereGeometry(0.06, 8, 8).translate(0, 0.98, -0.12), '#1d1714'));
  const root = new THREE.Group();
  root.add(mesh(merge(body), solid));
  const limb = (x: number, y: number, len: number, rad: number, a: string, b: string) => {
    const m = mesh(merge([tube(rad, len, 0, -len / 2, 0, a, rad, 8), paint(new THREE.SphereGeometry(rad * 1.25, 8, 6).translate(0, -len, 0.01), b)]), solid);
    m.position.set(x, y, 0); m.castShadow = false; root.add(m); return m;
  };
  const legs = [limb(-0.065, 0.5, 0.46, 0.05, low, '#2a2320'), limb(0.065, 0.5, 0.46, 0.05, low, '#2a2320')];
  const arms = [limb(-0.165, 0.8, 0.32, 0.036, top, skin), limb(0.165, 0.8, 0.32, 0.036, top, skin)];
  arms[0]!.rotation.z = -0.12; arms[1]!.rotation.z = 0.12;
  root.scale.setScalar(1.12);
  return { root, legs, arms };
}
/** Swings arms and legs. `beat` grows with the distance walked. */
export function stride(p: Person, beat: number, size = 0.55) {
  p.legs.forEach((l, i) => { l.rotation.x = Math.sin(beat + i * Math.PI) * size; });
  p.arms.forEach((a, i) => { a.rotation.x = Math.sin(beat + (1 - i) * Math.PI) * size * 0.8; });
  p.root.position.y = 0.06 + Math.abs(Math.cos(beat)) * 0.025 * (size ? 1 : 0);
}

/** A three-wheeled auto-rickshaw with the same parts as a van, so it can drive the same way. */
export function rickshaw(): ReturnType<typeof van> {
  const g: THREE.BufferGeometry[] = [], green = '#1f7a45', yellow = '#f2b91d', dark = '#23282c';
  const side = new THREE.Shape();
  side.moveTo(-0.95, 0.25); side.lineTo(0.62, 0.25); side.quadraticCurveTo(0.98, 0.3, 0.92, 0.62); side.lineTo(0.72, 0.8); side.lineTo(-0.95, 0.72); side.closePath();
  g.push(paint(new THREE.ExtrudeGeometry(side, { depth: 0.84, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 }).translate(0, 0, -0.42), green));
  g.push(box(1.62, 0.1, 0.96, -0.2, 1.5, 0, yellow, 0.05), box(0.1, 0.78, 0.92, -0.95, 1.1, 0, yellow, 0.03), box(0.5, 0.36, 0.8, -0.62, 0.86, 0, dark, 0.04), box(0.3, 0.3, 0.4, 0.12, 0.84, 0, dark, 0.04));
  for (const s of [-1, 1]) g.push(box(0.05, 0.76, 0.05, 0.6, 1.12, s * 0.42, dark), box(0.05, 0.76, 0.05, -0.12, 1.12, s * 0.44, dark), box(1.3, 0.06, 0.02, -0.25, 0.52, s * 0.47, yellow));
  const root = new THREE.Group(), shell = new THREE.Group();
  const pane = mesh(new THREE.PlaneGeometry(0.8, 0.6).rotateY(Math.PI / 2).rotateZ(0.2).translate(0.68, 1.12, 0), new THREE.MeshStandardMaterial({ color: '#8fb3c2', transparent: true, opacity: 0.4, roughness: 0.05, side: THREE.DoubleSide })); pane.castShadow = false;
  const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 8).translate(0.95, 0.62, 0), new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff0c8', emissiveIntensity: 1.4 }));
  const driver = person(5); driver.root.position.set(0.12, 0.42, 0); driver.root.rotation.y = Math.PI / 2; driver.legs.forEach((l) => { l.rotation.x = -1.4; }); driver.arms.forEach((a) => { a.rotation.x = -1.1; });
  shell.add(mesh(merge(g), solid), pane, lamp, driver.root);
  const tyre = merge([paint(new THREE.CylinderGeometry(0.22, 0.22, 0.12, 18).rotateX(Math.PI / 2), '#1b1d20'), paint(new THREE.CylinderGeometry(0.1, 0.1, 0.14, 8).rotateX(Math.PI / 2), '#c9cdd0'), box(0.2, 0.04, 0.15, 0, 0, 0, '#7b8084')]);
  const wheels = [[0.72, 0], [-0.62, 0.44], [-0.62, -0.44]].map(([x, z]) => { const m = mesh(tyre, solid); m.position.set(x!, 0.22, z!); return m; });
  root.add(shell, ...wheels);
  return { root, shell, wheels };
}

interface Walker { who: Person; path: P[]; at: number; way: 1 | -1; speed: number; side: number }

export class Life {
  private readonly scene: THREE.Scene;
  private readonly glowMap: THREE.Texture;
  private readonly walkers: Walker[] = [];
  private readonly birds: { root: THREE.Group; wings: THREE.Object3D[]; lag: number }[] = [];
  private readonly drift: { o: THREE.Object3D; speed: number; edge: number }[] = [];
  private readonly floats: { o: THREE.Object3D; phase: number; r: number }[] = [];
  private readonly steam: THREE.Sprite[] = [];

  constructor(scene: THREE.Scene, glowMap: THREE.Texture, lamps: number, strings: { a: THREE.Vector3; b: THREE.Vector3 }[]) {
    this.scene = scene; this.glowMap = glowMap;
    this.people(); this.flock(); this.clouds(lamps); this.lake(); this.stall(lamps); this.lights(strings, lamps); this.yard();
    if (lamps === 1) this.night();
  }
  private add<T extends THREE.Object3D>(o: T) { this.scene.add(o); return o; }

  private people() {
    for (let i = 0; i < 12; i++) {
      const path = ROADS[i % ROADS.length]!, who = person(100 + i * 7);
      this.add(who.root);
      this.walkers.push({ who, path, at: 16 + ((i * 29) % (path.length - 30)), way: i % 3 ? 1 : -1, speed: 0.75 + (i % 4) * 0.12, side: i % 2 ? 1 : -1 });
    }
  }

  private flock() {
    const wing = new THREE.BufferGeometry();
    wing.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0.14, 0, 0, -0.14, 0.62, 0.02, -0.1], 3)); wing.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: '#2b3138', side: THREE.DoubleSide, roughness: 0.9 });
    for (let i = 0; i < 9; i++) {
      const root = new THREE.Group(), left = new THREE.Mesh(wing, m), right = new THREE.Mesh(wing, m);
      right.scale.x = -1; root.add(left, right, new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.42, 6).rotateX(Math.PI / 2), m));
      this.add(root); this.birds.push({ root, wings: [left, right], lag: i });
    }
  }

  /** Soft clouds, each with a shadow that slides over the fields. */
  private clouds(lamps: number) {
    const r = random(33), puff = new THREE.SpriteMaterial({ map: this.glowMap, color: lamps === 1 ? '#5a6f95' : lamps ? '#ffe3c6' : '#ffffff', opacity: lamps === 1 ? 0.25 : 0.7, depthWrite: false, fog: false });
    for (let i = 0; i < 7; i++) {
      const cloud = new THREE.Group();
      for (let k = 0; k < 9; k++) { const s = new THREE.Sprite(puff), size = 9 + r() * 12; s.scale.set(size * 1.5, size, 1); s.position.set((r() - 0.5) * 26, (r() - 0.5) * 3 + (k % 3), (r() - 0.5) * 5); cloud.add(s); }
      cloud.position.set((r() - 0.5) * 320, 40 + r() * 26, -120 - r() * 60);
      this.drift.push({ o: this.add(cloud), speed: 0.8 + r() * 0.7, edge: 190 });
    }
    if (lamps === 1) return;
    const shade = new THREE.MeshBasicMaterial({ map: this.glowMap, color: '#0c1c28', transparent: true, opacity: 0.3, depthWrite: false });
    for (let i = 0; i < 4; i++) {
      const o = this.add(new THREE.Mesh(new THREE.PlaneGeometry(46, 26).rotateX(-Math.PI / 2), shade));
      o.position.set(-70 + i * 42, 0.13, [-20, 12, -6, 22][i]!); this.drift.push({ o, speed: 1.3, edge: 85 });
    }
  }

  private lake() {
    const hull = (c: string) => {
      const s = new THREE.Shape(); s.moveTo(-1.1, 0.34); s.quadraticCurveTo(-0.8, -0.08, -0.3, -0.08); s.lineTo(0.4, -0.08); s.quadraticCurveTo(0.95, -0.02, 1.3, 0.42); s.lineTo(1.1, 0.42); s.lineTo(-0.95, 0.3); s.closePath();
      return merge([paint(new THREE.ExtrudeGeometry(s, { depth: 0.6, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.08, bevelSegments: 2 }).translate(0, 0, -0.3), c), box(0.2, 0.05, 0.72, -0.35, 0.36, 0, '#e7d9bd'), box(0.2, 0.05, 0.72, 0.35, 0.36, 0, '#e7d9bd')]);
    };
    [['#b5462f', -5, -1.6], ['#2c6f8f', 4.5, 1.8]].forEach(([c, x, z], i) => { const o = this.add(mesh(hull(c as string), solid)); o.position.set(LAKE.x + (x as number), 0.1, LAKE.z + (z as number)); this.floats.push({ o, phase: i * 2, r: 1.2 }); });
    const duck = merge([paint(new THREE.SphereGeometry(0.17, 10, 8).scale(1.4, 0.8, 1), '#f7f5ee'), paint(new THREE.SphereGeometry(0.09, 8, 8).translate(0.2, 0.2, 0), '#f7f5ee'), box(0.09, 0.03, 0.05, 0.31, 0.19, 0, '#ee8a1d')]);
    for (let i = 0; i < 5; i++) { const o = this.add(mesh(duck, solid)); o.position.set(LAKE.x + 7 + i * 0.7, 0.12, LAKE.z - 2 + (i % 2) * 0.8); this.floats.push({ o, phase: 1 + i * 0.35, r: 2.2 }); }
    // Lotus leaves near the shore.
    const pads = random(4), pad = merge([paint(new THREE.CylinderGeometry(0.36, 0.36, 0.02, 14, 1, false, 0.3, 5.7), '#4c8f4a'), paint(new THREE.ConeGeometry(0.1, 0.16, 7).translate(0.05, 0.08, 0), '#ee8fb0')]);
    for (let i = 0; i < 16; i++) { const a = 0.2 + pads() * 1.5, k = 0.78 + pads() * 0.14, o = this.add(new THREE.Mesh(pad, solid)); o.position.set(LAKE.x + Math.cos(a) * LAKE.rx * k, 0.075, LAKE.z + Math.sin(a) * LAKE.rz * k); o.rotation.y = pads() * 6; }
  }

  private stall(lamps: number) {
    const g: THREE.BufferGeometry[] = [box(4.6, 0.06, 3.4, 0, 0.05, 0.3, '#c9b48c'), box(2.4, 0.86, 0.7, 0, 0.46, 0, '#2c6f8f'), box(2.6, 0.07, 0.86, 0, 0.92, 0, '#e8dcc2'), box(2.5, 1.0, 0.08, 0, 0.5, -1.1, '#8b5a34')];
    for (const x of [-1.25, 1.25]) for (const z of [-1.1, 0.6]) g.push(tube(0.04, 2.1, x, 1.05, z, '#5a4030', 0.04, 8));
    for (let i = 0; i < 8; i++) g.push(paint(new THREE.BoxGeometry(0.36, 0.05, 2.3).rotateX(0.16).translate(-1.26 + i * 0.36, 2.12, -0.2), i % 2 ? '#fdf8ec' : '#d8450f'));
    g.push(tube(0.16, 0.24, -0.7, 1.08, 0, '#b9bec2', 0.11), tube(0.03, 0.08, -0.7, 1.24, 0, '#23282c', 0.03, 8));
    for (let i = 0; i < 6; i++) g.push(tube(0.045, 0.1, 0.1 + i * 0.16, 1.01, 0.1, '#c98a4a', 0.055, 8));
    for (const x of [-1.5, 1.5]) g.push(box(1.3, 0.06, 0.36, x, 0.42, 1.5, '#9b6a3f'), box(0.08, 0.4, 0.3, x - 0.5, 0.22, 1.5, '#5a4030'), box(0.08, 0.4, 0.3, x + 0.5, 0.22, 1.5, '#5a4030'));
    const root = this.add(new THREE.Group()); root.position.set(STALL.x, 0, STALL.z); root.rotation.y = -1.98; root.add(mesh(merge(g), solid));
    [[0.1, -0.55, 0], [-0.9, 1.0, 2.9], [0.55, 1.05, 3.4]].forEach(([x, z, a], i) => { const p = person(40 + i * 3); p.root.position.set(x!, 0.08, z!); p.root.rotation.y = a!; if (i) p.arms[1]!.rotation.x = -1.3; root.add(p.root); });
    for (let i = 0; i < 4; i++) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowMap, color: '#ffffff', opacity: 0, depthWrite: false })); root.add(s); this.steam.push(s); }
    if (lamps) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowMap, color: '#ffc27a', opacity: 0.6 * lamps, blending: THREE.AdditiveBlending, depthWrite: false })); s.scale.setScalar(5); s.position.set(0, 1.5, 0.6); root.add(s); }
  }

  /** Fairy lights across the roads, from one street lamp to the next. */
  private lights(strings: { a: THREE.Vector3; b: THREE.Vector3 }[], lamps: number) {
    const line: number[] = [], bulbs: THREE.Vector3[] = [], at = (s: { a: THREE.Vector3; b: THREE.Vector3 }, t: number) => new V().lerpVectors(s.a, s.b, t).add(new V(0, -Math.sin(t * Math.PI) * 0.42, 0));
    for (const s of strings) for (let i = 0; i < 16; i++) { const p = at(s, i / 16), q = at(s, (i + 1) / 16); line.push(...p.toArray(), ...q.toArray()); if (i) bulbs.push(p); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(line, 3));
    this.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: '#2b3138' })));
    const m = this.add(new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 8, 6), new THREE.MeshBasicMaterial(), bulbs.length)), o = new THREE.Object3D(), c = new THREE.Color();
    m.frustumCulled = false;
    bulbs.forEach((p, i) => { o.position.copy(p).y -= 0.06; o.updateMatrix(); m.setMatrixAt(i, o.matrix); m.setColorAt(i, c.set(['#ffd27a', '#ff8f6b', '#ffe9b8', '#8fd0ff'][i % 4]!).multiplyScalar(lamps ? 1 + lamps * 1.6 : 0.85)); });
  }

  /** The depot at work: parked vans, crates and two people loading. */
  private yard() {
    [['#e2362f', -7.4], ['#0a9d5c', 7.4]].forEach(([c, x]) => { const v = van(c as string); v.root.position.set(x as number, 0.07, 5); v.root.rotation.y = -Math.PI / 2; this.add(v.root); });
    [[-0.95, 5.3, 1.2], [0.85, 5.3, -1.4]].forEach(([x, z, a], i) => { const p = person(71 + i * 5); p.root.position.set(x!, 0.06, z!); p.root.rotation.y = a!; p.arms.forEach((q) => { q.rotation.x = -1.15; }); const b = mesh(merge([box(0.36, 0.28, 0.3, 0, 0.72, 0.34, '#c58d55', 0.02), box(0.08, 0.285, 0.305, 0, 0.72, 0.34, '#eedcb6')]), solid); p.root.add(b); this.add(p.root); });
  }

  private night() {
    const r = random(9), pos: number[] = [];
    for (let i = 0; i < 700; i++) { const a = r() * Math.PI * 2, h = 0.08 + r() * 0.9, k = Math.sqrt(1 - h * h) * 270; pos.push(Math.cos(a) * k, h * 270, Math.sin(a) * k); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.add(new THREE.Points(g, new THREE.PointsMaterial({ color: '#dfe9ff', size: 1.8, sizeAttenuation: false, transparent: true, opacity: 0.8, fog: false })));
    const moon = this.add(new THREE.Mesh(new THREE.SphereGeometry(9, 28, 20), new THREE.MeshBasicMaterial({ color: new THREE.Color('#fff6dc').multiplyScalar(1.5), fog: false }))); moon.position.set(-90, 82, -210);
    const halo = this.add(new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glowMap, color: '#bcd0ff', opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))); halo.position.copy(moon.position); halo.scale.setScalar(70);
  }

  tick(dt: number, t: number) {
    for (const w of this.walkers) {
      w.at += (w.way * w.speed * dt) / 0.5;
      if (w.at > w.path.length - 5) w.way = -1; else if (w.at < 15) w.way = 1;
      const i = Math.floor(w.at), f = w.at - i, a = w.path[i]!, b = w.path[i + 1]!, h = heading(w.path, i), o = 2.02 * w.side;
      w.who.root.position.set(a.x + (b.x - a.x) * f + h.z * o, 0, a.z + (b.z - a.z) * f - h.x * o);
      w.who.root.rotation.y = Math.atan2(h.x * w.way, h.z * w.way);
      stride(w.who, w.at * 1.9);
    }
    for (const b of this.birds) {
      const a = t * 0.13 - b.lag * 0.045, side = (b.lag % 2 ? 1 : -1) * Math.ceil(b.lag / 2) * 0.9;
      b.root.position.set(Math.cos(a) * (34 + side), 13 + Math.sin(a * 2.3) * 2.5, Math.sin(a) * (20 + side) - 8); b.root.rotation.set(0, -a, 0.18);
      const flap = Math.sin(t * 8 + b.lag * 1.7) * 0.6 * (0.55 + 0.45 * Math.sin(t * 0.7 + b.lag)); b.wings[0]!.rotation.z = flap; b.wings[1]!.rotation.z = -flap;
    }
    for (const d of this.drift) { d.o.position.x += d.speed * dt; if (d.o.position.x > d.edge) d.o.position.x = -d.edge; }
    for (const f of this.floats) {
      const a = t * 0.09 + f.phase; f.o.position.x += Math.cos(a) * dt * 0.09 * f.r; f.o.position.z += Math.sin(a) * dt * 0.09 * f.r;
      f.o.rotation.set(Math.sin(t * 1.1 + f.phase) * 0.05, -a, Math.sin(t * 0.9 + f.phase * 2) * 0.04);
    }
    this.steam.forEach((s, i) => { const k = (t * 0.35 + i / 4) % 1; s.position.set(-0.7 + Math.sin(k * 5 + i) * 0.1, 1.3 + k * 1.1, 0); s.scale.setScalar(0.18 + k * 0.5); s.material.opacity = Math.sin(k * Math.PI) * 0.35; });
  }
}
