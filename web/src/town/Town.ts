// The live 3D town. It only shows state it is given; it never changes a conversation.
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { assign, heading, HUB, LAKE, lane, LINES, LOTS, mood, onHub, onLake, ROADS, toRoad, type P, type TownRow } from './layout.ts';
import { script, seconds, type Facts, type Scene, type SceneName } from './script.ts';
import { Voice } from './voice.ts';
import { Life, person, rickshaw, STALL, stride } from './life.ts';
import { depot, glow, grain, hash, house, lampPost, mesh, parcel, pin, random, ribbon, solid, storeys, tree, van } from './models.ts';

type Move = (u: number, eye: THREE.Vector3, look: THREE.Vector3) => void;
interface Shot extends Scene { secs: number; run: Move }
export interface Insets { left: number; right: number; top: number; bottom: number }
interface House { row: TownRow; lot: number; root: THREE.Group; panes: THREE.MeshStandardMaterial; pin: THREE.Sprite; light: THREE.SpriteMaterial; hit: THREE.Mesh; height: number; front: number; door: number; born: number; lit: number }
interface Van { model: ReturnType<typeof van>; path: P[]; line: number; d: number; speed: number; cruise: number; stopAt: number; wait: number; oneTrip: boolean; to?: House; hold: number; onStop?: () => void }

const V = THREE.Vector3;
const STEP = 0.25; // distance between points on a lane
const PARKED = 8.2; // seconds a van waits at the door
const SKIES = {
  day: { top: '#3f97dc', low: '#cfe7f2', sun: '#fff0d6', power: 3.1, from: new V(-40, 38, 24), fill: 0.62, ground: '#9dae7d', env: 0.42, lamps: 0, exposure: 1 },
  golden: { top: '#6d9cc8', low: '#ffd8ac', sun: '#ffc796', power: 3.6, from: new V(-46, 21, 20), fill: 0.6, ground: '#a3977f', env: 0.42, lamps: 0.5, exposure: 1 },
  night: { top: '#0d1b36', low: '#34507a', sun: '#a9c2ff', power: 1.35, from: new V(-28, 40, 22), fill: 1.05, ground: '#26334a', env: 0.35, lamps: 1, exposure: 1.15 },
};
const pop = (t: number) => (t >= 1 ? 1 : 1 + 2.2 * (t - 1) ** 3 + 1.2 * (t - 1) ** 2);
/** Moves a towards b at a rate that does not depend on the frame rate. */
const damp = (a: number, b: number, rate: number, dt: number) => a + (b - a) * (1 - Math.exp(-rate * dt));

/** Top speed behind another van: stop at 3.4 units, otherwise ease up to its speed. */
const following = (gap: number, speed: number) => (gap < 3.4 ? 0 : speed + (gap - 3.4) * 2);

/** Hour in India. `?hour=21` shows another time of day. */
function hour() {
  const asked = new URLSearchParams(location.search).get('hour');
  if (asked !== null) return Number(asked);
  const d = new Date(Date.now() + 330 * 60_000);
  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

export class Town {
  onPick: (id: string) => void = () => {};
  onCaption: (text: string) => void = () => {};
  /** True while a film is playing, so the console can move its panels aside. */
  onFilm: (on: boolean) => void = () => {};
  private readonly box: HTMLElement;
  private readonly still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(33, 1, 1, 420);
  private readonly sky = SKIES[mood(hour())];
  private readonly houses = new Map<string, House>();
  private vans: Van[] = [];
  private readonly strips: THREE.MeshStandardMaterial[] = [];
  private readonly pins: Record<'waiting' | 'desk' | 'booked', THREE.SpriteMaterial>;
  private readonly glowMap = glow();
  private readonly label = document.createElement('div');
  private readonly eye = new V(-44, 13, 66);
  private readonly look = new V(0, 2, 0);
  private readonly wantEye = new V();
  private readonly wantLook = new V();
  private readonly time = { value: 0 };
  private readonly watch: ResizeObserver;
  private insets: Insets = { left: 0, right: 0, top: 0, bottom: 0 };
  private selected: string | null = null;
  private hover: string | null = null;
  private line = -1;
  private chase: Van | null = null;
  private film = false;
  private shot = '';
  private tour: { shots: Shot[]; i: number; t: number; rest: number } | null = null;
  private life!: Life;
  private readonly voice = new Voice();
  private online = false;
  private acts: ((dt: number) => boolean)[] = [];
  private composer!: EffectComposer;
  private glowing = true;
  private beat = 0;
  private every = 2;
  private entered = false;
  private known = false;
  private gone = false;
  private frame = 0;
  private last = 0;
  private slow = 0;
  private ratio = Math.min(devicePixelRatio, 1.75);
  private drag: { x: number; moved: boolean } | null = null;
  private swing = 0;
  private wantSwing = 0;

  constructor(box: HTMLElement) {
    this.box = box;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }));
    r.setPixelRatio(this.ratio); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = this.sky.exposure;
    this.label.className = 'town-label'; this.label.hidden = true;
    box.append(r.domElement, this.label);
    const sprite = (k: 'waiting' | 'desk' | 'booked') => new THREE.SpriteMaterial({ map: pin(k), depthTest: false, toneMapped: false, fog: false });
    this.pins = { waiting: sprite('waiting'), desk: sprite('desk'), booked: sprite('booked') };
    this.renderer.shadowMap.autoUpdate = false;
    this.lights(); this.life = new Life(this.scene, this.glowMap, this.sky.lamps, this.land()); this.life.tick(0, 0); this.traffic();
    // Bright things, such as windows and lamps, get a soft glow.
    this.composer = new EffectComposer(r, new THREE.WebGLRenderTarget(4, 4, { samples: 4, type: THREE.HalfFloatType }));
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.composer.addPass(new UnrealBloomPass(new THREE.Vector2(256, 256), [0.03, 0.02, 0.26][this.sky.lamps * 2]!, 0.5, [1.6, 1.25, 0.9][this.sky.lamps * 2]!));
    this.composer.addPass(new OutputPass());
    this.watch = new ResizeObserver(() => this.resize());
    this.watch.observe(box); this.resize();
    const el = r.domElement;
    el.addEventListener('pointermove', this.move); el.addEventListener('pointerdown', this.down); el.addEventListener('pointerleave', this.leave);
    addEventListener('pointerup', this.up); document.addEventListener('visibilitychange', this.wake);
    this.wake();
  }

  // ---- What the console tells the town ----
  /** Called once the person has signed in: the camera comes in from the hills. */
  enter() { this.entered = true; this.draw(); }
  setInsets(i: Insets) { this.insets = i; this.resize(); }
  setLine(reason: string) {
    this.line = LINES.findIndex((l) => l.reason === reason);
    this.strips.forEach((m, i) => { m.opacity = this.line < 0 || this.line === i ? 1 : 0.16; });
    this.draw();
  }
  setSelected(id: string | null) { if (id === this.selected) return; this.selected = id; this.endChase(); this.wantSwing = 0; this.onCaption(''); this.draw(); }

  setRows(rows: TownRow[]) {
    const plots = assign(rows, new Map([...this.houses].map(([id, h]) => [id, h.lot])));
    for (const [id, h] of this.houses) if (!plots.has(id)) this.remove(id, h);
    let i = 0;
    for (const row of rows) {
      const lot = plots.get(row.id);
      if (lot === undefined) continue;
      const h = this.houses.get(row.id);
      if (!h) { this.build(row, lot, this.known ? 0 : 0.35 + i++ * 0.05); continue; }
      const before = h.row.kind;
      h.row = row;
      if (before === row.kind) continue;
      this.dress(h);
      if (row.kind === 'booked') this.rescue(row.id, this.selected || this.film ? 'quiet' : 'follow');
    }
    if (rows.length) this.known = true;
    this.draw();
  }

  /** The signature moment: a van leaves the depot, reaches the house and the lights come on. */
  rescue(id: string, camera: 'film' | 'follow' | 'quiet' = 'film') {
    const h = this.houses.get(id);
    if (!h || this.still) return;
    const lot = LOTS[h.lot]!, path = lane(ROADS[lot.line]!);
    let near = 0, best = Infinity;
    for (let i = 0; i < path.length / 2; i++) { const d = Math.hypot(path[i]!.x - lot.road.x, path[i]!.z - lot.road.z); if (d < best) { best = d; near = i; } }
    h.lit = 0; h.pin.visible = true; h.pin.material = this.pins.waiting;
    const v: Van = { model: this.addVan(LINES[lot.line]!.color), path, line: lot.line, hold: camera === 'film' ? 2.6 : 0, d: 0.5, speed: 0, cruise: THREE.MathUtils.clamp((near * STEP) / 4, 2.4, 8), to: h, // every trip takes about as long
      stopAt: near * STEP, wait: 0, oneTrip: true, onStop: () => this.drop(h) };
    this.vans.push(v); this.place(v, 0);
    if (camera !== 'quiet') { this.chase = v; this.shot = ''; this.onCaption(`A new visit for ${h.row.name}`); }
    if (camera === 'film') this.setFilm(true);
    this.wake();
  }

  /** Ends the film early. The van still finishes its trip. */
  skip() { this.onCaption(''); this.endChase(); }
  private endChase() { this.chase = null; this.tour = null; this.voice.stop(); if (this.film) this.setFilm(false); }
  private setFilm(on: boolean) { this.film = on; this.onFilm(on); this.resize(); }

  /** A flight over the town with the live numbers, for showing it to people. */
  play(f: Facts) {
    if (this.still) return;
    this.endChase(); this.selected = null;
    const all = [...this.houses.values()], mix = (a: number[], b: number[]) => (u: number, v: THREE.Vector3) => v.set(a[0]! + (b[0]! - a[0]!) * u, a[1]! + (b[1]! - a[1]!) * u, a[2]! + (b[2]! - a[2]!) * u);
    const glide = (e: [number[], number[]], l: [number[], number[]]): Move => { const p = mix(...e), q = mix(...l); return (u, eye, look) => { p(u, eye); q(u, look); }; };
    const around = (h: House): Move => { const p = h.root.position, base = this.angle(p, 19); return (u, eye, look) => { const a = base - 0.4 + u * 0.8, d = 19 - u * 3; eye.set(p.x + Math.sin(a) * d, 10.5 - u * 1.5, p.z + Math.cos(a) * d); look.set(p.x, 2, p.z); }; };
    const count = LINES.map((_, i) => all.filter((h) => LOTS[h.lot]!.line === i).length), busy = count.indexOf(Math.max(...count)), road = ROADS[busy]!;
    const house = (kind: TownRow['kind'], other: Move) => { const h = all.find((q) => q.row.kind === kind); return h ? around(h) : other; };
    const high = glide([[34, 20, 30], [18, 26, 44]], [[2, 0, 0], [0, 0, -2]]);
    const moves: Record<SceneName, Move> = {
      town: glide([[7, 3.2, 24], [2, 25, 56]], [[0, 3, 0], [0, 1, -3]]),
      roads: glide([[-34, 30, 26], [6, 36, 40]], [[-4, 0, -4], [2, 0, -4]]),
      busiest: (u, eye, look) => { const at = (k: number) => { const i = Math.max(0, Math.min(road.length - 1.01, k)), n = Math.floor(i), a = road[n]!, b = road[n + 1]!; return [a.x + (b.x - a.x) * (i - n), a.z + (b.z - a.z) * (i - n)] as const; }; const k = 100 - u * 46, [x, z] = at(k), [q, s] = at(k - 24); eye.set(x, 6.6 - u * 0.6, z); look.set(q, 1.6, s); },
      agent: glide([[10, 7, 25], [-7, 5, 21]], [[0, 2.4, 3], [0, 2.4, 3]]),
      reply: house('waiting', high), booked: house('booked', high), desk: house('desk', high),
      safety: glide([[-19.5, 3, -23.5], [-15.2, 2, -20.4]], [[STALL.x, 1.3, STALL.z], [STALL.x, 1.2, STALL.z]]),
      end: glide([[-24, 9, 30], [4, 33, 66]], [[0, 2, 0], [0, 0, -4]]),
    };
    const shots = script(f, { reason: LINES[busy]!.reason, count: count[busy]! }).map((s) => ({ ...s, secs: seconds(s.say), run: moves[s.name] }));
    this.online = f.demo === true; // real totals are only read by a voice on this computer
    this.tour = { shots, i: 0, t: 0, rest: 0 }; this.setFilm(true); this.tell(); this.wake();
  }
  private tell() { const s = this.tour!.shots[this.tour!.i]!; this.onCaption(`${s.title}\n${s.say}`); this.voice.say(s.say, this.online); }
  /** Turns the tour's voice on or off. The words stay on screen either way. */
  setVoice(on: boolean) { this.voice.on = on; if (!on) this.voice.stop(); }

  /** The parcel is dropped at the gate, the door opens, and the customer comes out, waves and takes it in. */
  private drop(h: House) {
    const box = parcel(), who = person(hash(h.row.id) % 997), x = h.door, gate = h.front + 1.35, inside = h.front - 0.35, wood = new THREE.MeshStandardMaterial({ color: '#7a3f22', roughness: 0.7 });
    const hall = new THREE.Mesh(new THREE.BoxGeometry(0.74, 1.16, 0.02), new THREE.MeshStandardMaterial({ color: '#3a2413', emissive: '#ffb45a', emissiveIntensity: 0.55 })); hall.position.set(x, 0.76, h.front + 0.075);
    const leaf = mesh(new THREE.BoxGeometry(0.74, 1.16, 0.04).translate(0.37, 0, 0), wood); leaf.position.set(x - 0.37, 0.76, h.front + 0.1);
    who.root.visible = false; h.root.add(box, hall, leaf, who.root);
    const van = 4.5, ramp = (t: number, a: number, b: number) => THREE.MathUtils.smoothstep(t, a, b);
    let t = 0, lit = false;
    this.acts.push((dt) => {
      t += dt;
      const fly = Math.min(1, t / 0.95), hop = fly < 0.68 ? Math.sin((fly / 0.68) * Math.PI) * 1.5 : Math.sin(((fly - 0.68) / 0.32) * Math.PI) * 0.28;
      if (t < 5) { box.position.set(x * fly, 0.6 - 0.44 * fly + hop, van + (gate - van) * fly); box.rotation.y = (1 - fly) * 4; }
      if (!lit && t > 0.95) { lit = true; this.dress(h); this.onCaption(`${h.row.name}: ${h.row.note}`); }
      leaf.rotation.y = -1.9 * (ramp(t, 1.1, 1.7) - ramp(t, 6.7, 7.2));
      // Out of the door, a wave, then back in with the parcel.
      const out = ramp(t, 1.5, 2.7), back = ramp(t, 5.2, 6.6), walking = (t > 1.5 && t < 2.7) || (t > 5.2 && t < 6.6);
      who.root.visible = t > 1.45 && t < 6.7;
      who.root.position.set(x, 0.06, inside + (gate - 0.42 - inside) * (out - back));
      stride(who, t * 9, walking ? 0.5 : 0);
      who.root.rotation.y = back > 0 ? Math.PI * ramp(t, 5.0, 5.35) : 0;
      const wave = ramp(t, 2.8, 3.1) - ramp(t, 4.5, 4.8);
      who.arms[1]!.rotation.z = 0.12 + wave * (2.5 + Math.sin(t * 11) * 0.32);
      if (t >= 5) { who.arms.forEach((a) => { a.rotation.x = -1.2; }); const a = who.root.rotation.y; box.position.set(x + Math.sin(a) * 0.36, 0.62, who.root.position.z + Math.cos(a) * 0.36); box.rotation.y = a; box.scale.setScalar(0.7); box.visible = t < 6.7; }
      if (t < 7.6 && this.houses.get(h.row.id) === h) return true;
      h.root.remove(box, hall, leaf, who.root);
      if (!this.tour) this.onCaption('');
      return false;
    });
  }

  // ---- Building the place ----
  private add<T extends THREE.Object3D>(o: T) { this.scene.add(o); return o; }

  private lights() {
    const s = this.sky, low = new THREE.Color(s.low);
    this.scene.fog = new THREE.FogExp2(low, 0.0046);
    const dome = this.add(new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, uniforms: { a: { value: new THREE.Color(s.top) }, b: { value: low } },
      vertexShader: 'varying float h; void main(){ h = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
      fragmentShader: 'uniform vec3 a; uniform vec3 b; varying float h;\nvoid main(){ gl_FragColor = vec4(mix(b,a,smoothstep(0.02,.5,h)),1.);\n#include <colorspace_fragment>\n}',
    })));
    // A small copy of the sky and sun is what glass, water and paint reflect.
    const mirror = new THREE.Scene();
    const sunBall = new THREE.Mesh(new THREE.SphereGeometry(22, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color(s.sun).multiplyScalar(9) }));
    sunBall.position.copy(s.from).multiplyScalar(4);
    mirror.add(dome.clone(), sunBall, new THREE.Mesh(new THREE.CircleGeometry(290, 24).rotateX(-Math.PI / 2).translate(0, -3, 0), new THREE.MeshBasicMaterial({ color: s.ground })));
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromScene(mirror, 0.02, 1, 400).texture; this.scene.environmentIntensity = s.env; pm.dispose();
    this.add(new THREE.HemisphereLight(s.low, s.ground, s.fill));
    const sun = this.add(new THREE.DirectionalLight(s.sun, s.power));
    sun.position.copy(s.from); sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096); sun.shadow.radius = 3; sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.035;
    Object.assign(sun.shadow.camera, { left: -54, right: 54, top: 40, bottom: -40, near: 5, far: 150 });
    if (s.lamps) this.add(new THREE.PointLight('#ffc27a', 90 * s.lamps, 22, 1.7)).position.set(0, 3.2, 8);
  }

  /** Returns where the fairy lights hang. */
  private land() {
    const r = random(11), std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial(o);
    const flat = (geo: THREE.BufferGeometry, m: THREE.Material) => { const o = this.add(new THREE.Mesh(geo, m)); o.receiveShadow = true; return o; };
    const lift = (x: number, z: number) => { const out = Math.max(0, Math.hypot(x / 1.5, z) - 42); return out ? Math.min(13, out * 0.13) * (0.55 + 0.45 * Math.sin(x * 0.045 + 1) * Math.cos(z * 0.05)) : 0; };
    const g = new THREE.PlaneGeometry(420, 420, 90, 90).rotateX(-Math.PI / 2), gp = g.attributes.position!;
    for (let i = 0; i < gp.count; i++) gp.setY(i, lift(gp.getX(i), gp.getZ(i)));
    g.computeVertexNormals();
    flat(g, std({ map: grain('#8fae62', ['#7d9d52', '#a2bd72', '#6f9149', '#b3c583', '#9aa866'], 9000, 5, 34), roughness: 1 }));

    const tar = std({ map: grain('#54585d', ['#474b50', '#64686d', '#3d4145', '#75797d'], 16000, 2, 1), roughness: 0.93 });
    const path = std({ color: '#cfc6b5', roughness: 0.95 }), white = std({ color: '#f1efe8', roughness: 0.8 });
    ROADS.forEach((p, i) => {
      flat(ribbon(p, 4.8, 0.03), path); flat(ribbon(p, 3.7, 0.05 + i * 0.002), tar);
      for (const s of [-1, 1]) flat(ribbon(p, 0.07, 0.066, s * 1.7), white);
      const m = std({ color: LINES[i]!.color, roughness: 0.5, transparent: true, emissive: LINES[i]!.color, emissiveIntensity: 0.18 + this.sky.lamps * 0.35 });
      this.strips.push(m); flat(ribbon(p, 0.42, 0.075), m);
    });
    flat(new THREE.PlaneGeometry(HUB.w + 7, HUB.d + 7).rotateX(-Math.PI / 2).translate(0, 0.045, 0.6), tar);
    this.add(depot(HUB.w, HUB.d));

    const disc = (extra: number, y: number) => new THREE.CircleGeometry(1, 56).rotateX(-Math.PI / 2).scale(LAKE.rx + extra, 1, LAKE.rz + extra).translate(LAKE.x, y, LAKE.z);
    flat(disc(0.9, 0.03), std({ color: '#cdb98d', roughness: 1 }));
    const water = std({ color: '#2f7f95', roughness: 0.12, metalness: 0.35, envMapIntensity: 1.7 });
    water.onBeforeCompile = (s) => {
      s.uniforms.t = this.time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vw;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvw = position.xz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vw; uniform float t;')
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize(normal + .045*vec3(sin(vw.x*1.3+vw.y*.8+t*1.2)+.6*sin(vw.x*-2.3+vw.y*3.1-t*1.7), 0., cos(vw.y*1.7-vw.x*.6+t)+.6*sin(vw.x*3.3+vw.y*2.2+t*1.4)));');
    };
    flat(disc(0, 0.06), water);

    // Trees keep clear of roads, plots, the depot and the lake. They sway a little.
    const leaf = solid.clone();
    leaf.onBeforeCompile = (s) => {
      s.uniforms.t = this.time;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform float t;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat sway = max(0., position.y - .9) * .035; transformed.x += sin(t*1.4 + instanceMatrix[3].x) * sway; transformed.z += cos(t*1.1 + instanceMatrix[3].z) * sway;');
    };
    const spots: { x: number; z: number; s: number }[] = [];
    for (let i = 0; i < 9000 && spots.length < 430; i++) {
      const p = { x: (r() - 0.5) * 170, z: (r() - 0.5) * 120 - 8 };
      if (Math.abs(p.x) < 50 && Math.abs(p.z) < 30 && r() < 0.45) continue;
      if (Math.hypot(p.x - STALL.x, p.z - STALL.z) < 4.6 || onHub(p, 5) || onLake(p, 1.6) || toRoad(p) < 3.4 || LOTS.some((l) => Math.hypot(l.house.x - p.x, l.house.z - p.z) < 3.1) || spots.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 1.7)) continue;
      spots.push({ ...p, s: 0.75 + r() * 0.75 });
    }
    const d = new THREE.Object3D(), tint = new THREE.Color();
    const crowd = (geo: THREE.BufferGeometry, m: THREE.Material, n: number) => { const o = this.add(new THREE.InstancedMesh(geo, m, n)); o.frustumCulled = false; return o; };
    [3, 8, 21].forEach((seed, k) => {
      const mine = spots.filter((_, i) => i % 3 === k), m = crowd(tree(seed), leaf, mine.length);
      m.castShadow = m.receiveShadow = true;
      mine.forEach((p, i) => {
        d.position.set(p.x, lift(p.x, p.z) - 0.05, p.z); d.rotation.y = r() * 6.3; d.scale.setScalar(p.s); d.updateMatrix(); m.setMatrixAt(i, d.matrix);
        m.setColorAt(i, tint.setHSL(0.24 + r() * 0.06, 0.25, 0.78 + r() * 0.2));
      });
    });

    // Street lamps. From dusk each one has a halo and a pool of light on the road.
    const posts: { p: P; a: number }[] = [], strings: { a: THREE.Vector3; b: THREE.Vector3 }[] = [];
    for (const p of ROADS) for (let i = 16, s = 1; i < p.length - 4; i += 15, s = -s) {
      const h = heading(p, i), at = { x: p[i]!.x + h.z * 2.15 * s, z: p[i]!.z - h.x * 2.15 * s };
      const before = posts.at(-1);
      if (before && i > 31 && i < 80) strings.push({ a: new V(before.p.x, 2.68, before.p.z), b: new V(at.x, 2.68, at.z) });
      if (!onHub(at, 1.5)) posts.push({ p: at, a: Math.atan2(-h.x * s, -h.z * s) }); // the arm reaches over the road
    }
    const poles = crowd(lampPost(), solid, posts.length);
    poles.castShadow = true; d.scale.setScalar(1);
    const pool = this.sky.lamps ? crowd(new THREE.PlaneGeometry(7, 7).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.glowMap, color: '#ffbd6b', transparent: true, opacity: 0.34 * this.sky.lamps, blending: THREE.AdditiveBlending, depthWrite: false }), posts.length) : null;
    const halo = new THREE.SpriteMaterial({ map: this.glowMap, color: '#ffd08a', opacity: 0.8 * this.sky.lamps, blending: THREE.AdditiveBlending, depthWrite: false });
    posts.forEach(({ p, a }, i) => {
      d.rotation.y = a; d.position.set(p.x, 0.03, p.z); d.updateMatrix(); poles.setMatrixAt(i, d.matrix);
      if (!pool) return;
      const x = p.x + Math.cos(a) * 0.62, z = p.z - Math.sin(a) * 0.62;
      d.rotation.y = 0; d.position.set(x, 0.11, z); d.updateMatrix(); pool.setMatrixAt(i, d.matrix);
      const o = this.add(new THREE.Sprite(halo)); o.position.set(x, 2.6, z); o.scale.setScalar(1.3);
    });

    // A pale skyline far away gives the town some depth.
    this.add(new THREE.Mesh(mergeGeometries(Array.from({ length: 70 }, () => { const h = 5 + r() ** 2 * 22, w = 3 + r() * 5; const b = new THREE.BoxGeometry(w, h, w), uv = b.attributes.uv!; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * Math.round(w), uv.getY(i) * Math.round(h)); return b.translate((r() - 0.5) * 260, h / 2 + 2, -100 - r() * 50); }))!, std({ map: storeys(), roughness: 0.7, emissiveMap: storeys(true), emissive: '#ffcf87', emissiveIntensity: this.sky.lamps * 0.9 })));
    return strings;
  }

  private traffic() {
    LINES.forEach((l, i) => {
      const path = lane(ROADS[i]!), model = this.addVan(l.color);
      const v: Van = { model, path, line: i, hold: 0, d: path.length * STEP * ((i * 0.37 + 0.12) % 1), speed: 3, cruise: 3 + i * 0.22, stopAt: -1, wait: 0, oneTrip: false };
      const auto: Van = { ...v, model: this.addVan(''), d: (v.d + path.length * STEP * 0.5) % (path.length * STEP), cruise: 2.5 + i * 0.13 };
      this.vans.push(v, auto); this.place(v, 0); this.place(auto, 0);
    });
  }
  /** Adds a van, or an auto-rickshaw when no colour is given. From dusk it lights the road ahead. */
  private addVan(color: string) {
    const m = color ? van(color) : rickshaw();
    if (this.sky.lamps) {
      const beam = new THREE.Mesh(new THREE.PlaneGeometry(6.5, 2.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: this.glowMap, color: '#ffe7b0', transparent: true, opacity: 0.55 * this.sky.lamps, blending: THREE.AdditiveBlending, depthWrite: false }));
      beam.position.set(color ? 3.9 : 3.2, 0.04, 0); m.root.add(beam);
    }
    this.scene.add(m.root); return m;
  }

  private build(row: TownRow, lot: number, delay: number) {
    const l = LOTS[lot]!, made = house(hash(row.id)), root = new THREE.Group();
    const std = (color: string, roughness: number) => new THREE.MeshStandardMaterial({ color, roughness });
    const panes = new THREE.MeshStandardMaterial({ color: '#2a3c48', roughness: 0.12, metalness: 0.45, emissive: '#ffbf62', emissiveIntensity: 0 });
    const glassy = mesh(made.panes, panes); glassy.castShadow = false;
    const path = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.06, 1.3), std('#d5ccba', 0.95)); path.position.set(-0.75, 0.03, made.front + 0.62); path.receiveShadow = true;
    root.add(mesh(made.body, solid), glassy, path);
    // The metro stop on the road, in front of the house.
    for (const [rad, y, c] of [[0.62, 0.1, '#14191d'], [0.42, 0.115, '#ffffff']] as const) { const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, 0.05, 32), std(c, 0.5)); m.position.set(0, y, 4.5); m.receiveShadow = true; root.add(m); }
    const marker = new THREE.Sprite(this.pins.waiting); marker.center.set(0.5, 0); marker.renderOrder = 5;
    const light = new THREE.SpriteMaterial({ map: this.glowMap, color: '#ffb95e', opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false });
    const halo = new THREE.Sprite(light); halo.position.set(0, 1.5, made.front + 0.4); halo.scale.setScalar(6);
    const hit = new THREE.Mesh(new THREE.BoxGeometry(4.2, made.height + 1.4, 4.4).translate(0, made.height / 2 + 0.6, 0), new THREE.MeshBasicMaterial({ visible: false })); hit.userData.id = row.id;
    root.add(marker, halo, hit); root.position.set(l.house.x, 0, l.house.z); root.rotation.y = l.turn;
    const h: House = { row, lot, root, panes, pin: marker, light, hit, height: made.height, front: made.front, door: made.door, born: performance.now() + delay * 1000, lit: 0 };
    if (!this.still) root.scale.y = 0.001;
    this.houses.set(row.id, h); this.scene.add(root); this.dress(h);
  }

  private remove(id: string, h: House) {
    this.scene.remove(h.root); this.houses.delete(id);
    h.root.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    h.panes.dispose(); h.light.dispose();
  }

  private dress(h: House) {
    const k = h.row.kind;
    h.lit = k === 'booked' ? 1 : 0; h.pin.visible = k !== 'closed';
    if (k !== 'closed') h.pin.material = this.pins[k];
  }

  // ---- Movement ----
  private place(v: Van, dt: number) {
    const n = v.path.length;
    const at = (d: number) => { const f = ((d / STEP) % n + n) % n, i = Math.floor(f), a = v.path[i]!, b = v.path[(i + 1) % n]!, t = f - i; return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }; };
    const p = at(v.d - 0.75), q = at(v.d + 0.75), m = v.model;
    m.root.position.set((p.x + q.x) / 2, 0.07, (p.z + q.z) / 2); m.root.rotation.y = Math.atan2(p.z - q.z, q.x - p.x);
    for (const w of m.wheels) w.rotation.z -= (v.speed * dt) / 0.27;
    m.shell.position.y = Math.sin(v.d * 5) * 0.008;
  }

  private drive(dt: number) {
    if (!dt) return;
    this.vans = this.vans.filter((v) => {
      const before = v.speed;
      if (v.hold > 0) { v.hold -= dt; v.speed = 0; }
      else if (v.wait > 0) { v.wait -= dt; v.speed = 0; if (v.wait <= 0 && this.chase === v) this.endChase(); }
      else {
        const left = v.stopAt < 0 ? Infinity : v.stopAt - v.d, braking = left < 7;
        // Nobody drives through the van in front.
        const ahead = this.vans.find((u) => u !== v && u.line === v.line && u.d > v.d && u.d - v.d < 4.4);
        v.speed = damp(v.speed, braking ? Math.max(0.5, Math.min(v.cruise, left * 1.5)) : v.cruise, braking ? 6 : 1.3, dt);
        if (ahead) v.speed = Math.min(v.speed, following(ahead.d - v.d, ahead.speed));
        v.d += v.speed * dt; if (!v.oneTrip) v.d %= v.path.length * STEP;
        if (left <= 0.12) { v.speed = 0; v.wait = PARKED; v.stopAt = -1; v.onStop?.(); }
      }
      // The body leans back when it pulls away and dips when it brakes.
      const lean = v.model.shell.rotation;
      lean.z = damp(lean.z, THREE.MathUtils.clamp(((v.speed - before) / dt) * 0.011, -0.05, 0.05), 7, dt);
      if (v.oneTrip && v.d > v.path.length * STEP - 4) { this.scene.remove(v.model.root); return false; }
      this.place(v, dt);
      return true;
    });
  }

  /** The angle around a house with the fewest things in the way. */
  private angle(p: P, d: number, door?: P) {
    let best = 0.42, least = Infinity;
    for (const [i, a] of [0.42, -0.42, 0.85, -0.85, 1.25, -1.25, 1.8, -1.8, ...(door ? [2.3, -2.3, 2.8, -2.8] : [])].entries()) {
      let blocked = i * 0.1;
      // In a film the van at the door must be in view too.
      if (door) for (const k of [0.1, 0.25, 0.4, 0.55]) { const q = { x: door.x + (p.x + Math.sin(a) * d - door.x) * k, z: door.z + (p.z + Math.cos(a) * d - door.z) * k }; for (const h of this.houses.values()) if (Math.hypot(h.root.position.x - q.x, h.root.position.z - q.z) < 2.6) blocked += 2; if (onHub(q, 1)) blocked += 5; }
      for (const k of [0.25, 0.4, 0.55, 0.7, 0.9, 1.1]) {
        const q = { x: p.x + Math.sin(a) * d * k, z: p.z + Math.cos(a) * d * k };
        if (onHub(q, 3)) blocked += 5;
        if (k < 0.6) for (const h of this.houses.values()) if (h.root.position.x !== p.x && Math.hypot(h.root.position.x - q.x, h.root.position.z - q.z) < 3) blocked += 1;
      }
      if (blocked < least) { least = blocked; best = a; }
    }
    return best;
  }

  /** Decides where the camera wants to be, and returns how quickly it should get there. */
  private aim(now: number) {
    const w = this.box.clientWidth || 1, t = now / 1000, i = this.film ? { left: 0, right: 0 } : this.insets, free = Math.max(0.15, (w - i.left - i.right) / w);
    if (this.tour) {
      const { shots, i: n, t: s } = this.tour, shot = shots[n]!, u = Math.min(1, s / shot.secs);
      shot.run(u * u * (3 - 2 * u) * 0.6 + u * 0.4, this.wantEye, this.wantLook); this.eye.copy(this.wantEye); this.look.copy(this.wantLook);
      return 1;
    }
    if (this.chase?.to) {
      // The film: down from the sky, out of the depot, a ride behind the van, the arrival, and up again.
      const c = this.chase, v = c.model.root.position, home = c.to!.root.position, goal = LOTS[c.to!.lot]!.at * 0.5;
      const gone = c.wait ? PARKED - c.wait : 0;
      const shot = c.hold > 0 ? 'open' : gone > 1 && gone < 5.6 && this.film ? 'door' : c.wait > 0 || goal - c.d < Math.min(6, goal * 0.3) ? 'arrive' : c.d > 17 ? 'ride' : 'leave';
      const fresh = shot !== this.shot && !(shot === 'leave' && this.shot === 'open');
      this.shot = shot;
      if (shot === 'open' || shot === 'leave') {
        const at = c.path[Math.round(Math.min(c.path.length / 2 - 8, Math.max(goal + 7, 17) / STEP))]!;
        const high = Math.max(0, c.hold) / 2.6;
        this.wantEye.set(at.x * (1 + high * 1.1), 3.4 + c.d * 0.12 + high * 24, at.z * (1 + high * 1.1)); this.wantLook.copy(v).setY(1.1);
      } else if (shot === 'ride') {
        const a = c.model.root.rotation.y, dir = new V(Math.cos(a), 0, -Math.sin(a));
        this.wantEye.copy(v).addScaledVector(dir, -8.5).setY(3.7); this.wantLook.copy(v).addScaledVector(dir, 3).setY(1.2);
      } else if (shot === 'door') {
        // Between the van and the house, so nothing hides the customer.
        const to = c.to!, root = to.root, side = (k: number) => root.localToWorld(new V(to.door + k * 3.4, 1.5, to.front + 1.35));
        const room = (p: THREE.Vector3) => Math.min(99, ...[...this.houses.values()].filter((o) => o !== to).map((o) => Math.hypot(o.root.position.x - p.x, o.root.position.z - p.z)));
        const k = room(side(1)) >= room(side(-1)) ? 1 : -1, near = 1 - (gone - 1) * 0.06;
        this.wantEye.copy(root.localToWorld(new V(to.door + k * 3.4 * near, 1.5, to.front + 1.35))); this.wantLook.copy(root.localToWorld(new V(to.door, 0.8, to.front + 0.45)));
      } else {
        const a = this.angle(home, 17, LOTS[c.to!.lot]!.road) + Math.sin(t * 0.5) * 0.08, rise = THREE.MathUtils.smoothstep(gone, PARKED - 2.2, PARKED + 0.6), d = 16 - Math.min(5.5, gone * 1.3) + rise * 16;
        this.wantLook.set((home.x * 2 + v.x) / 3, 1.7, (home.z * 2 + v.z) / 3); this.wantEye.set(home.x + Math.sin(a) * d, 6 - Math.min(1.8, gone * 0.45) + rise * 13, home.z + Math.cos(a) * d);
      }
      if (fresh) { this.eye.copy(this.wantEye); this.look.copy(this.wantLook); } // a clean cut, like a film
      return shot === 'ride' ? 4 : 2.6;
    }
    const h = this.selected ? this.houses.get(this.selected) : undefined;
    if (h) {
      const p = h.root.position, d = 21 / Math.min(1, free * 2.6) ** 0.5;
      const a = this.angle(p, d) + this.swing + Math.sin(t * 0.16) * 0.1;
      this.wantLook.set(p.x, 1.9, p.z); this.wantEye.set(p.x + Math.sin(a) * d, 8.6 + (d - 21) * 0.4, p.z + Math.cos(a) * d);
      return 1.9;
    }
    // Fit the houses that exist, so a quiet day is seen from closer.
    const reach = Math.max(23, ...[...this.houses.values()].map((q) => Math.abs(q.root.position.x) + 7));
    const wide = reach / (Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) * this.camera.aspect * free);
    const d = Math.min(118, Math.max(46, wide)) * (this.entered ? 1 : 0.62), tilt = this.entered ? 0.5 : 0.2;
    const a = this.swing + (this.entered ? Math.sin(t * 0.07) * 0.05 : Math.sin(t * 0.05) * 0.5 - 0.4);
    this.wantLook.set(0, this.entered ? 0 : 3, this.entered ? -4 : 0);
    this.wantEye.set(Math.sin(a) * Math.cos(tilt) * d, Math.sin(tilt) * d, Math.cos(a) * Math.cos(tilt) * d - 3);
    return 1.5;
  }

  private tick = (now: number) => {
    this.frame = 0;
    if (document.hidden || this.gone) return;
    const gap = this.last ? now - this.last : 16, dt = Math.min(0.05, gap / 1000);
    this.last = now;
    // Slow computers get fewer pixels rather than a jerky picture.
    this.slow = gap > 24 && gap < 400 ? this.slow + 1 : Math.max(0, this.slow - 0.5);
    if (this.slow > 30 && this.every < 4) { this.every = 4; this.slow = 0; }
    else if (this.slow > 45 && this.glowing && this.film) { this.glowing = false; this.slow = 0; }
    else if (this.slow > 45 && this.ratio > 0.65) { this.ratio = Math.max(0.65, this.ratio * 0.78); this.slow = 0; this.renderer.setPixelRatio(this.ratio); this.composer.setPixelRatio(this.ratio); this.resize(); }
    this.time.value += dt; this.life.tick(dt, this.time.value); this.acts = this.acts.filter((a) => a(dt)); this.guide(Math.min(1, gap / 1000)); this.drive(dt); this.step(now, dt); this.schedule();
  };

  private guide(dt: number) {
    const g = this.tour;
    if (!g) return;
    g.t += dt;
    // The voice sets the pace. Without one, each scene lasts about as long as reading it.
    const { secs } = g.shots[g.i]!, voice = this.voice.state;
    if (voice === 'done') g.rest += dt;
    if (voice === 'done' ? g.rest < 0.6 : g.t < (voice === 'busy' ? secs * 1.6 + 4 : secs)) return;
    g.t = 0; g.rest = 0; g.i++;
    if (g.i < g.shots.length) this.tell();
    else { this.onCaption(''); this.endChase(); }
  }

  private step(now: number, dt: number) {
    const rate = this.still ? 1e6 : this.aim(now);
    if (this.still) this.aim(0);
    this.swing = damp(this.swing, this.wantSwing, 6, dt);
    for (const k of ['x', 'y', 'z'] as const) { this.eye[k] = damp(this.eye[k], this.wantEye[k], rate, dt); this.look[k] = damp(this.look[k], this.wantLook[k], rate * 1.25, dt); }
    this.camera.position.copy(this.eye); this.camera.lookAt(this.look); this.camera.updateMatrixWorld();
    const size = this.box.clientWidth < 700 ? 0.05 : 0.03, full = 0.55 + this.sky.lamps * 1.1;
    for (const h of this.houses.values()) {
      if (h.root.scale.y < 1) h.root.scale.y = Math.max(0.001, pop(Math.max(0, (now - h.born) / 700)));
      h.panes.emissiveIntensity = damp(h.panes.emissiveIntensity, h.lit * full, this.still ? 1e6 : 3, dt);
      h.light.opacity = (h.panes.emissiveIntensity / full) * (this.shot === 'door' && this.chase?.to === h ? 0.08 : 0.5) * this.sky.lamps;
      const active = h.row.id === this.selected || h.row.id === this.hover, dim = this.line >= 0 && LOTS[h.lot]!.line !== this.line;
      const s = this.eye.distanceTo(h.root.position) * size * (active ? 1.35 : dim ? 0.55 : 1);
      h.pin.scale.set(s * 0.85, s, 1); h.pin.visible = h.row.kind !== 'closed' && (!this.film || !!this.tour || this.chase?.to === h);
      h.pin.position.y = h.height + (h.row.kind === 'desk' && !this.still ? Math.abs(Math.sin(now / 420)) * 0.35 : 0);
    }
    // Shadows are the dearest part of a frame and nobody sees them skip one.
    this.renderer.shadowMap.needsUpdate = this.still || this.beat++ % this.every === 0;
    this.tag(); if (this.glowing && this.film) this.composer.render(dt); else this.renderer.render(this.scene, this.camera);
  }

  private tag() {
    const h = this.chase || this.film ? undefined : this.houses.get(this.hover ?? this.selected ?? '');
    this.label.hidden = !h;
    if (!h) return;
    const p = h.root.position.clone().setY(h.height + h.pin.scale.y).project(this.camera), text = `${h.row.name}\n${h.row.note}`;
    if (this.label.textContent !== text) this.label.textContent = text;
    this.label.style.transform = `translate(${((p.x + 1) / 2) * this.box.clientWidth}px, ${((1 - p.y) / 2) * this.box.clientHeight}px) translate(-50%, calc(-100% - 6px))`;
  }

  private schedule() { if (!this.frame && !document.hidden && !this.still && !this.gone) this.frame = requestAnimationFrame(this.tick); }
  private wake = () => { this.last = 0; if (this.still) this.draw(); else this.schedule(); };
  /** With reduced motion there is no loop, only a new picture when something changes. */
  private draw() { if (this.still && !this.gone) this.step(performance.now(), 1); }

  private resize() {
    const w = this.box.clientWidth, h = this.box.clientHeight, i = this.film ? { left: 0, right: 0, top: 0, bottom: 0 } : this.insets;
    if (!w || !h || this.gone) return;
    this.renderer.setSize(w, h, false); this.composer.setSize(w, h); this.camera.aspect = w / h;
    this.camera.setViewOffset(w, h, -(i.left - i.right) / 2, -(i.top - i.bottom) / 2, w, h);
    this.camera.updateProjectionMatrix();
    if (this.still) this.draw(); else if (this.last) this.step(performance.now(), 0);
  }

  // ---- Pointer ----
  private at(e: PointerEvent) {
    const b = this.renderer.domElement.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((e.clientX - b.left) / b.width) * 2 - 1, 1 - ((e.clientY - b.top) / b.height) * 2), this.camera);
    return (ray.intersectObjects([...this.houses.values()].map((h) => h.hit))[0]?.object.userData.id as string | undefined) ?? null;
  }
  private move = (e: PointerEvent) => {
    if (this.drag) {
      const dx = e.clientX - this.drag.x;
      if (Math.abs(dx) > 4) this.drag.moved = true;
      if (this.drag.moved) { this.wantSwing = THREE.MathUtils.clamp(this.wantSwing - dx * 0.0045, -0.9, 0.9); this.drag.x = e.clientX; this.draw(); }
      return;
    }
    const id = this.at(e);
    if (id !== this.hover) { this.hover = id; this.renderer.domElement.style.cursor = id ? 'pointer' : 'grab'; this.draw(); }
  };
  private down = (e: PointerEvent) => { this.drag = { x: e.clientX, moved: false }; };
  private up = (e: PointerEvent) => {
    const d = this.drag; this.drag = null;
    if (!d || d.moved || e.target !== this.renderer.domElement) return;
    const id = this.at(e);
    if (id) this.onPick(id);
  };
  private leave = () => { this.hover = null; this.draw(); };

  dispose() {
    this.voice.stop();
    this.gone = true; cancelAnimationFrame(this.frame); this.watch.disconnect();
    document.removeEventListener('visibilitychange', this.wake); removeEventListener('pointerup', this.up);
    this.scene.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.scene.environment?.dispose(); this.composer.dispose(); this.renderer.dispose(); this.renderer.domElement.remove(); this.label.remove();
  }
}
