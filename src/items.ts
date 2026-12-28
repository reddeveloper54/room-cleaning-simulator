import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Physics, GROUP } from './physics';
import * as T from './textures';
import { pick, rand, fbm } from './util';
import { prop } from './props';
import { pbr, metricUV, tex } from './pbr';
import { localBox } from './grips';
import type { GrimeSurface } from './grime';

/** electronics & workshop items: modelled in Blender (blender/scripts/40_build_electronics.py) */
export type TechKind =
  | 'gpu' | 'mobo' | 'ram' | 'cpu' | 'cooler' | 'psu' | 'fan' | 'ssd' | 'hdd' | 'partsbox'
  | 'pccase' | 'laptop' | 'monitor' | 'tv' | 'crt' | 'cable' | 'charger'
  | 'screwdriver' | 'pliers' | 'wrench' | 'multimeter' | 'ewaste';

/** prop + label per variant, real-world weight in kg */
export const TECH: Record<TechKind, { v: [prop: string, name: string][]; mass: number[] }> = {
  gpu: { v: [['gpu_0', 'VOLTIX RTZ 5080 Titan Slayer'], ['gpu_1', 'White Dual-Fan Graphics Card'], ['gpu_2', 'Vintage Blower Graphics Card']], mass: [1.9, 1.1, 0.9] },
  mobo: { v: [['mobo_0', 'KORVAX X790 Motherboard'], ['mobo_1', 'PENTATRON P5 Motherboard (Antique)'], ['mobo_2', 'Spare X790 Motherboard']], mass: [1.3, 0.8, 1.1] },
  ram: { v: [['ram_0', 'RGB RAM Stick (+20% FPS)'], ['ram_1', 'Green RAM Stick'], ['ram_0', 'RGB RAM Stick (+20% FPS)']], mass: [0.05, 0.03, 0.05] },
  cpu: { v: [['cpu', 'KORVAX Core K9 Processor'], ['cpu', 'Processor With One Bent Pin']], mass: [0.04, 0.04] },
  cooler: { v: [['cooler_0', 'Tower CPU Cooler'], ['cooler_1', 'Stock CPU Cooler']], mass: [0.9, 0.35] },
  psu: { v: [['psu', 'Thunderbrick 850W Power Supply']], mass: [1.9] },
  fan: { v: [['fan_0', '120mm Case Fan'], ['fan_1', 'RGB Case Fan']], mass: [0.15, 0.17] },
  ssd: { v: [['ssd', 'NEBULA 1TB SSD']], mass: [0.06] },
  hdd: { v: [['hdd', 'Hard Drive "HOMEWORK"']], mass: [0.65] },
  partsbox: { v: [['parts_box', 'Box of PC Parts (FRAGILE!!)']], mass: [5] },
  pccase: { v: [['pc_open', 'Half-Finished Gaming PC'], ['pc_gaming', 'RGB Gaming PC'], ['pc_office', 'OfficePro 2003 Computer']], mass: [10, 12, 9] },
  laptop: { v: [['laptop0', 'Gaming Laptop'], ['laptop1', 'Silver Laptop'], ['laptop2', 'Ancient Laptop']], mass: [2.4, 1.3, 3.1] },
  monitor: { v: [['monitor_spare', 'Spare Monitor']], mass: [4.8] },
  tv: { v: [['tv_flat', '43" Television']], mass: [9] },
  crt: { v: [['tv_crt', 'Prehistoric Television']], mass: [13] },
  cable: { v: [['cable_0', 'HDMI Cable'], ['cable_1', 'Ethernet Cable'], ['cable_2', 'Power Cable'], ['cable_3', 'USB Cable'], ['cable_4', 'VGA Cable (Why?)'], ['cable_5', 'Yellow Ethernet Cable']], mass: [0.2, 0.2, 0.3, 0.1, 0.25, 0.25] },
  charger: { v: [['charger', 'Phone Charger']], mass: [0.12] },
  screwdriver: { v: [['screwdriver_0', 'Phillips Screwdriver'], ['screwdriver_1', 'Flathead Screwdriver'], ['screwdriver_2', 'Good Screwdriver']], mass: [0.15, 0.15, 0.15] },
  pliers: { v: [['pliers', 'Pliers']], mass: [0.3] },
  wrench: { v: [['wrench', 'Adjustable Wrench']], mass: [0.6] },
  multimeter: { v: [['multimeter', 'Multimeter']], mass: [0.5] },
  ewaste: { v: [['ewaste_0', 'Shattered Phone'], ['ewaste_1', 'Exploded Router'], ['ewaste_2', 'Half a Keyboard'], ['ewaste_3', 'Burnt Circuit Board'], ['monitor_dead', 'Cracked Monitor']], mass: [0.18, 0.4, 0.5, 0.15, 4.5] },
};
export const isTech = (k: Kind): k is TechKind => k in TECH;

export type Kind =
  | 'pizza' | 'bottle' | 'can' | 'paper' | 'chips'
  | 'sock' | 'tshirt' | 'pants' | 'boxers'
  | 'folded'
  | 'keyboard' | 'mouse' | 'headset' | 'controller'
  | 'book' | 'shoe' | 'pillow'
  | 'vacuum' | 'spray' | 'duster'
  | 'ball' | 'duck' | 'chair'
  | TechKind;

export type Category = 'garbage' | 'dirty' | 'clean' | 'desk' | 'book' | 'shoe' | 'pillow' | 'tool' | 'fun' | 'chair'
  | 'gpu' | 'mobo' | 'chips' | 'part' | 'pc' | 'laptop' | 'screen' | 'cable' | 'handtool' | 'ewaste';

export const CATEGORY: Record<Kind, Category> = {
  pizza: 'garbage', bottle: 'garbage', can: 'garbage', paper: 'garbage', chips: 'garbage',
  sock: 'dirty', tshirt: 'dirty', pants: 'dirty', boxers: 'dirty',
  folded: 'clean',
  keyboard: 'desk', mouse: 'desk', headset: 'desk', controller: 'desk',
  book: 'book', shoe: 'shoe', pillow: 'pillow',
  vacuum: 'tool', spray: 'tool', duster: 'tool',
  ball: 'fun', duck: 'fun', chair: 'chair',
  gpu: 'gpu', mobo: 'mobo', ram: 'chips', cpu: 'chips', cooler: 'part', psu: 'part', fan: 'part', ssd: 'part', hdd: 'part', partsbox: 'part',
  pccase: 'pc', laptop: 'laptop', monitor: 'screen', tv: 'screen', crt: 'screen', cable: 'cable', charger: 'cable',
  screwdriver: 'handtool', pliers: 'handtool', wrench: 'handtool', multimeter: 'handtool', ewaste: 'ewaste',
};
/** worth real money: the trash bin refuses these */
export const VALUABLE = new Set<Category>(['gpu', 'mobo', 'chips', 'part', 'pc', 'laptop', 'screen', 'desk', 'handtool', 'cable']);

export const NAMES: Record<Kind, string> = {
  pizza: 'Ancient Pizza Box', bottle: 'Empty Bottle', can: 'Empty Can', paper: 'Paper Ball', chips: 'Empty Chip Bag',
  sock: 'Dirty Sock', tshirt: 'Smelly T-Shirt', pants: 'Crusty Jeans', boxers: 'Heart Boxers (!!)',
  folded: 'Clean Folded Clothes',
  keyboard: 'RGB Keyboard', mouse: 'Gaming Mouse', headset: 'Headset', controller: 'Controller',
  book: 'Book', shoe: 'Sneaker', pillow: 'Pillow',
  vacuum: 'Vacuum Cleaner 3000', spray: 'Glass Cleaner Spray', duster: 'Feather Duster',
  ball: 'Basketball', duck: 'Rubber Duck', chair: 'Gaming Chair',
  ...(Object.fromEntries(Object.entries(TECH).map(([k, t]) => [k, t.v[0][1]])) as Record<TechKind, string>),
};

export const HINT: Partial<Record<Category, string>> = {
  garbage: 'Trash bin (next to the desk)',
  dirty: 'Laundry basket (by the wardrobe)',
  clean: 'Wardrobe shelves (open the doors with E)',
  desk: 'Its place on the desk',
  gpu: 'Component rack, upper shelf',
  mobo: 'Component rack, motherboard shelf',
  chips: 'Parts tray on the component rack',
  part: 'Component rack',
  pc: 'Component rack, bottom shelf (dust it first)',
  laptop: 'Front row of the big table',
  screen: 'Back row of the big table',
  cable: 'Blue CABLURI crate',
  handtool: 'Pegboard above the cable crate',
  ewaste: 'Green E-WASTE crate by the door',
  book: 'Bookshelf gap',
  shoe: 'Shoe mat by the door',
  pillow: 'Head of the bed',
};

let nextId = 1;

export class Item {
  id = nextId++;
  category: Category;
  name: string;
  held = false;
  done = false;
  inWorld = true;
  mysterious = false;
  underBed = false;
  thrownFrom: THREE.Vector3 | null = null;
  thrownAt = -10;
  suckT = 0;
  removed = false;
  tweening = false;
  /** picked up at least once (untouched clutter never snaps by itself) */
  touched = false;
  /** dirt that travels with the item */
  grimes: GrimeSurface[] = [];
  variant = 0;
  lidOpen = true;
  constructor(public kind: Kind, public mesh: THREE.Object3D, public body: CANNON.Body, public size: number) {
    this.category = CATEGORY[kind];
    this.name = NAMES[kind];
    mesh.userData.item = this;
    mesh.traverse((o) => {
      o.userData.item = this;
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true;
        o.receiveShadow = true;
      }
    });
  }
  /** laptops close when picked up and open again on their stand */
  updateLid(dt: number) {
    const lid = this.mesh.userData.lid as THREE.Object3D | undefined;
    if (lid) lid.rotation.x += ((this.lidOpen ? -0.32 : Math.PI / 2 - 0.005) - lid.rotation.x) * Math.min(1, dt * 9);
  }
  get light() {
    return this.body.mass <= 1.2;
  }
  sync() {
    if (this.held || !this.inWorld) return;
    this.mesh.position.set(this.body.position.x, this.body.position.y, this.body.position.z);
    this.mesh.quaternion.set(this.body.quaternion.x, this.body.quaternion.y, this.body.quaternion.z, this.body.quaternion.w);
  }
}

const rbox = (w: number, h: number, d: number, r = 0.01) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 0.001, h / 2 - 0.001, d / 2 - 0.001));
const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.7, ...o });
/** printed cloth with a scanned weave in the normal map */
function cloth(map: THREE.Texture, weave: string, tile: number) {
  const n = tex(weave + '_n').clone();
  n.repeat.set(1 / tile / 1.2, 1 / tile / 1.2);
  if (tile > 0.2) n.repeat.set(2.1, 2.1);
  n.needsUpdate = true;
  return std({ map, normalMap: n, normalScale: new THREE.Vector2(1.2, 1.2), alphaTest: tile > 0.2 ? 0.5 : 0, side: THREE.DoubleSide, roughness: 0.95 });
}
function add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
function crumple(geo: THREE.BufferGeometry, amp: number, seed: number) {
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const n = fbm(x * 9 + seed, y * 9 + z * 9 - seed, 3) - 0.5;
    p.setXYZ(i, x * (1 + n * amp), y * (1 + n * amp), z * (1 + n * amp));
  }
  geo.computeVertexNormals();
  return geo;
}

let _card: THREE.Material | null = null;
const cardboardMat = () => (_card ??= Object.assign(pbr('cardboard', { tile: 0.5 }), { name: 'cardboard' }));

/** Blender versions of the desk gadgets, kept in the frame the grips and desk slots expect */
function modelled(g: THREE.Group, p: THREE.Object3D, kind: 'keyboard' | 'mouse' | 'headset' | 'controller' | 'duck') {
  const B = (x: number, y: number, z: number) => new CANNON.Box(new CANNON.Vec3(x, y, z));
  g.add(p);
  if (kind === 'duck') {
    const s = localBox(p).getSize(new THREE.Vector3());
    p.scale.setScalar(0.16 / s.y);
    p.updateMatrix();
  }
  if (kind === 'keyboard') return { mesh: g, shapes: [[B(0.186, 0.014, 0.07)]] as [CANNON.Shape][], mass: 0.9, size: 0.19 };
  if (kind === 'mouse') return { mesh: g, shapes: [[B(0.032, 0.018, 0.059)]] as [CANNON.Shape][], mass: 0.1, size: 0.06 };
  if (kind === 'headset') return { mesh: g, shapes: [[B(0.115, 0.075, 0.045), new CANNON.Vec3(0, -0.075, 0)]] as [CANNON.Shape, CANNON.Vec3][], mass: 0.35, size: 0.12 };
  if (kind === 'controller') return { mesh: g, shapes: [[B(0.079, 0.024, 0.054)]] as [CANNON.Shape][], mass: 0.25, size: 0.09 };
  return { mesh: g, shapes: [[new CANNON.Sphere(0.07)]] as [CANNON.Shape][], mass: 0.1, size: 0.08 };
}

// ------------------------------------------------------------------ clothes & garbage (blender/scripts/41_build_clutter.py)
const pickBy = <T,>(a: T[], v: number) => a[((v % a.length) + a.length) % a.length];
const cache = new Map<string, THREE.Material>();
const memo = (key: string, make: () => THREE.Material) => {
  let m = cache.get(key);
  if (!m) cache.set(key, (m = make()));
  return m;
};
/** a clutter model with its C_* slots replaced by game materials */
function clutter(name: string, mats: Record<string, () => THREE.Material>) {
  const o = prop(name);
  if (!o) return null;
  o.traverse((c) => {
    const m = c as THREE.Mesh;
    if (!m.isMesh) return;
    const swap = (x: THREE.Material) => mats[x.name.replace(/^C_/, '').replace(/\.\d+$/, '')]?.() ?? x;
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
  });
  return o;
}
/** woven cloth on 0..1 pattern UVs: garment colour + print in the map, scanned weave in the normal map */
function garment(kind: 'tshirt' | 'pants' | 'boxers', color: string, print: string) {
  return memo('g' + kind + color + print, () => {
    const set = kind === 'pants' ? 'denim' : 'jersey';
    const n = tex(set + '_n').clone();
    n.repeat.set(2.6, 2.4);
    n.needsUpdate = true;
    return new THREE.MeshPhysicalMaterial({
      map: T.garmentTex(kind, color, print), normalMap: n, normalScale: new THREE.Vector2(1, 1), roughness: 0.95, side: THREE.DoubleSide,
      sheen: 0.35, sheenRoughness: 0.7, sheenColor: new THREE.Color(color).lerp(new THREE.Color('#ffffff'), 0.4), envMapIntensity: 0.8,
    });
  });
}
const film = (map: THREE.Texture, rough = 0.32) => new THREE.MeshPhysicalMaterial({ map, roughness: rough + 0.12, metalness: 0.05, clearcoat: 0.3, clearcoatRoughness: 0.35 });
const alu = () => memo('alu', () => new THREE.MeshStandardMaterial({ color: '#c9cccf', metalness: 1, roughness: 0.32 }));

function buildClutter(kind: Kind, variant: number): { mesh: THREE.Object3D; shapes: [CANNON.Shape, CANNON.Vec3?][]; mass: number; size: number } | null {
  const g = new THREE.Group();
  const B = (x: number, y: number, z: number) => new CANNON.Box(new CANNON.Vec3(x, y, z));
  const done = (o: THREE.Object3D | null, shapes: [CANNON.Shape, CANNON.Vec3?][], mass: number, size: number) => (o ? (g.add(o), { mesh: g, shapes, mass, size }) : null);
  switch (kind) {
    case 'sock': {
      const [a, b] = pickBy([['#e9e7e1', '#a5362f'], ['#26272b', '#5b5d63'], ['#b4b8bb', '#30363c'], ['#d9a441', '#4b3f86'], ['#5f9e8a', '#a8426f']], variant);
      return done(clutter('sock_' + (variant % 2), { sock: () => memo('sock' + a, () => { const n = tex('jersey_n').clone(); n.repeat.set(1.2, 2.2); n.needsUpdate = true; return new THREE.MeshPhysicalMaterial({ map: T.sockTex(a, b), normalMap: n, normalScale: new THREE.Vector2(1.3, 1.3), roughness: 1, side: THREE.DoubleSide, sheen: 0.4, sheenColor: new THREE.Color(a), sheenRoughness: 0.8 }); }) }), [[B(0.1, 0.02, 0.08)]], 0.1, 0.12);
    }
    case 'tshirt': case 'pants': case 'boxers': {
      const color = kind === 'tshirt' ? pickBy(['#8e2f2b', '#3d6b52', '#b58a2f', '#d8d5cc'], variant) : kind === 'pants' ? '#3a4a63' : '#e4dfd6';
      const print = kind === 'tshirt' ? pickBy(['GAMER', 'NO SLEEP', 'LVL 99', 'I ♥ PIZZA'], variant) : '';
      const w = kind === 'pants' ? 0.34 : kind === 'boxers' ? 0.3 : 0.46, d = kind === 'pants' ? 0.5 : kind === 'boxers' ? 0.26 : 0.42;
      return done(clutter(kind === 'tshirt' ? 'tshirt_' + (variant % 2) : kind + '_0', { [kind]: () => garment(kind, color, print), [kind + '_back']: () => garment(kind, color, '') }), [[B(w * 0.42, 0.022, d * 0.42), new CANNON.Vec3(0, -0.01, 0)]], 0.3, 0.25);
    }
    case 'folded': {
      const c = ['#4c6b8a', '#a8673d', '#6d5684', '#4f8577', '#d5d1c6'];
      const f = (i: number) => () => memo('fold' + ((variant + i) % 5) + i, () => pbr(i === 1 ? 'jersey' : 'melange', { tile: 0.26, color: c[(variant + i) % 5], sheen: '#55585c' }));
      return done(clutter('folded_0', { fold0: f(0), fold1: f(1), fold2: f(2) }), [[B(0.15, 0.055, 0.12)]], 0.6, 0.16);
    }
    case 'paper':
      return done(clutter('paper_' + (variant % 3), { paper: () => memo('paper' + (variant % 3), () => new THREE.MeshStandardMaterial({ color: pickBy(['#dcdad2', '#e0d9bd', '#ccd2d4'], variant), roughness: 0.95, map: T.paperTex() })) }), [[new CANNON.Sphere(0.048)]], 0.04, 0.06);
    case 'can': {
      const crushed = variant % 3 === 2;
      const [bg, nm] = pickBy([['#a3201b', 'COLA'], ['#1c6b3a', 'ENERGY+'], ['#20303f', 'MEGA'], ['#5b2c83', 'ZAP']], variant);
      return done(clutter(crushed ? 'can_1' : 'can_0', { can: () => memo('can' + nm, () => new THREE.MeshPhysicalMaterial({ map: T.canTex(bg, nm), metalness: 0.75, roughness: 0.3, clearcoat: 0.6, clearcoatRoughness: 0.2 })), metal: alu, dark: () => memo('dk', () => new THREE.MeshStandardMaterial({ color: '#0a0a0a', roughness: 0.9 })) }),
        [[new CANNON.Cylinder(0.034, 0.034, crushed ? 0.075 : 0.115, 10)]], 0.08, 0.08);
    }
    case 'bottle': {
      const [tint, bg, nm, juice] = pickBy([['#dff0ea', '#8f2a22', 'FIZZ', '#7a3a10'], ['#e6f2f7', '#1f5c91', 'GLUG', '#9fb9c4'], ['#3f8f55', '#c2571a', 'SODA', '#3f6b2a'], ['#eef0ee', '#3b3b3f', 'GLUG', '#2a1206']], variant);
      return done(clutter(variant % 3 === 1 ? 'bottle_1' : 'bottle_0', {
        pet: () => memo('pet' + tint, () => new THREE.MeshPhysicalMaterial({ color: tint, transparent: true, opacity: 0.32, roughness: 0.06, clearcoat: 1, clearcoatRoughness: 0.04, side: THREE.DoubleSide, depthWrite: false, envMapIntensity: 1.6, specularIntensity: 1 })),
        label: () => memo('lab' + bg + nm, () => film(T.wrapLabelTex(bg, nm), 0.38)), cap: () => memo('cap' + bg, () => new THREE.MeshStandardMaterial({ color: bg, roughness: 0.42 })),
        drink: () => memo('dr' + juice, () => new THREE.MeshPhysicalMaterial({ color: juice, roughness: 0.05, transparent: true, opacity: 0.85 })),
      }), [[new CANNON.Cylinder(0.04, 0.04, 0.25, 10)]], 0.25, 0.13);
    }
    case 'chips':
      return done(clutter('chips_' + (variant % 2), { chips: () => memo('chips' + (variant % 2), () => film(T.chipsTex(variant % 2), 0.3)), chipsBack: () => memo('chipsB', () => new THREE.MeshStandardMaterial({ map: T.chipsTex(2), metalness: 0.55, roughness: 0.38 })) }), [[B(0.085, 0.018, 0.125)]], 0.05, 0.13);
    case 'book': {
      const [c, t] = pickBy([['#7c2b25', 'CLEANING FOR DUMMIES'], ['#2b4f6e', 'THE SOCK WARS'], ['#2f5c40', 'PIZZA: A LOVE STORY'], ['#54396b', 'DUST TO DUST'], ['#94521f', 'C++ IN 21 YEARS']], variant);
      return done(clutter('book', { cover: () => memo('bk' + c, () => pbr('linen', { tile: 0.12, color: c, env: 0.7 })), spine: () => memo('sp' + c, () => { const s = T.bookSpineTex(c, t).clone(); s.flipY = false; s.needsUpdate = true; return new THREE.MeshStandardMaterial({ map: s, roughness: 0.8 }); }), pages: () => memo('pg', () => new THREE.MeshStandardMaterial({ map: T.pagesTex(), roughness: 0.95 })) }), [[B(0.095, 0.128, 0.021)]], 0.5, 0.14);
    }
    case 'shoe': {
      const [c, tr] = pickBy([['#8c2a24', '#e6e2d8'], ['#2a333d', '#d9d6cd'], ['#33685f', '#1f2326']], Math.floor(variant / 2) + 1);
      return done(clutter('shoe', {
        shoeMain: () => memo('sm' + c, () => pbr('waffle', { tile: 0.09, color: c })), shoeTrim: () => memo('st' + tr, () => pbr('leather', { tile: 0.3, color: tr })), shoeTongue: () => memo('sg' + c, () => pbr('waffle', { tile: 0.09, color: c })),
        shoeSole: () => memo('ss', () => new THREE.MeshStandardMaterial({ color: '#c9c4b8', roughness: 0.75 })), shoeLining: () => memo('sl', () => pbr('terry', { tile: 0.2, color: '#3a3c40' })), shoeLace: () => memo('sc', () => new THREE.MeshStandardMaterial({ color: '#d8d4ca', roughness: 0.95 })),
      }), [[B(0.05, 0.05, 0.14)]], 0.4, 0.15);
    }
    case 'pillow':
      return done(clutter('pillow_' + (variant % 2), { pillow: () => memo('pil' + (variant % 2), () => pbr('linen', { tile: 0.27, color: variant % 2 ? '#8fa0b3' : '#d9d2c3', sheen: '#77736a' })) }), [[B(0.27, 0.07, 0.18)]], 0.6, 0.3);
    case 'pizza': {
      const open = variant % 2 === 1;
      const top = () => memo('pzt' + (variant % 2), () => { const t = T.pizzaLidTex(variant); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 0.399, 1 / 0.399); t.offset.set(0.5, -2.006); return new THREE.MeshStandardMaterial({ map: t, roughness: 0.88 }); });
      const m = { card: cardboardMat, cardTop: top, pizza: () => memo('pzs', () => new THREE.MeshPhysicalMaterial({ map: T.pizzaSliceTex(), roughness: 0.55, clearcoat: 0.35, clearcoatRoughness: 0.4 })), crust: () => memo('crust', () => new THREE.MeshStandardMaterial({ color: '#b27a3e', roughness: 0.85 })), pepperoni: () => memo('pep', () => new THREE.MeshPhysicalMaterial({ color: '#8c2417', roughness: 0.5, clearcoat: 0.4 })) };
      const base = clutter(open ? 'pizza_open' : 'pizza_box', m), lid = clutter(open ? 'pizza_lid_o' : 'pizza_lid_c', m);
      if (!base || !lid) return null;
      lid.position.set(0, 0.0235, -0.1985);
      lid.rotation.x = open ? -1.95 : 0;
      g.add(lid);
      return done(base, [[B(0.2, 0.023, 0.2)]], 0.35, 0.22);
    }
    default:
      return null;
  }
}

function buildTech(kind: TechKind, variant: number): { mesh: THREE.Object3D; shapes: [CANNON.Shape, CANNON.Vec3?][]; mass: number; size: number } {
  const t = TECH[kind], v = variant % t.v.length, name = t.v[v][0];
  const g = new THREE.Group();
  const B = (x: number, y: number, z: number) => new CANNON.Box(new CANNON.Vec3(Math.max(0.006, x), Math.max(0.006, y), Math.max(0.006, z)));
  let box: THREE.Box3;
  if (kind === 'laptop') {
    const base = prop(name + '_base'), lid = prop(name + '_lid');
    if (base) g.add(base);
    box = localBox(g);
    if (lid) {
      lid.position.set(0, box.max.y - 0.001, box.min.z + 0.007);
      lid.rotation.x = -0.32;
      g.add(lid);
      g.userData.lid = lid;
    }
  } else {
    const p = prop(name);
    if (p) g.add(p);
    box = localBox(g);
  }
  if (box.isEmpty()) box.set(new THREE.Vector3(-0.05, -0.05, -0.05), new THREE.Vector3(0.05, 0.05, 0.05));
  const s = box.getSize(new THREE.Vector3()).multiplyScalar(0.5), c = box.getCenter(new THREE.Vector3());
  const C = new CANNON.Vec3(c.x, c.y, c.z);
  let shapes: [CANNON.Shape, CANNON.Vec3?][];
  if (kind === 'tv') shapes = [[B(s.x, s.y * 0.9, 0.025), new CANNON.Vec3(0, s.y * 0.1, 0)], [B(s.x * 0.8, 0.02, s.z), new CANNON.Vec3(0, -s.y + 0.02, 0)]];
  else if (name.startsWith('monitor')) shapes = [[B(s.x, 0.156, 0.02), new CANNON.Vec3(0, 0.06, 0.035)], [B(0.115, s.y - 0.1, 0.02), new CANNON.Vec3(0, -0.1, 0)], [B(0.115, 0.01, s.z), new CANNON.Vec3(0, -s.y + 0.01, 0)]];
  else if (kind === 'partsbox') shapes = [[B(0.18, s.y * 0.78, 0.14), new CANNON.Vec3(0, -s.y * 0.2, 0)]];
  else if (kind === 'cable') shapes = [[B(s.x * 0.62, s.y * 0.7, s.z * 0.62), C]];
  else shapes = [[B(s.x, s.y, s.z), C]];
  return { mesh: g, shapes, mass: t.mass[v], size: Math.max(s.x, s.y, s.z) };
}

function buildMesh(kind: Kind, variant: number): { mesh: THREE.Object3D; shapes: [CANNON.Shape, CANNON.Vec3?][]; mass: number; size: number } {
  const g = new THREE.Group();
  const B = (x: number, y: number, z: number) => new CANNON.Box(new CANNON.Vec3(x, y, z));
  if (isTech(kind)) return buildTech(kind, variant);
  const real = buildClutter(kind, variant);
  if (real) return real;
  switch (kind) {
    case 'sock': {
      const colors: [string, string][] = [['#ffffff', '#d63031'], ['#222222', '#555555'], ['#bdc3c7', '#2d3436'], ['#fdcb6e', '#6c5ce7'], ['#55efc4', '#e84393']];
      const [a, b] = colors[variant % colors.length];
      const mat = cloth(T.stripeTex(a, b, 8), 'jersey', 0.05);
      const leg = add(g, new THREE.CapsuleGeometry(0.034, 0.13, 6, 12), mat, -0.03, 0, -0.03);
      leg.rotation.z = Math.PI / 2;
      leg.scale.set(1, 1, 0.65);
      const foot = add(g, new THREE.CapsuleGeometry(0.036, 0.1, 6, 12), std({ color: a, roughness: 1 }), 0.05, 0, 0.04);
      foot.rotation.x = Math.PI / 2;
      foot.scale.set(1, 1, 0.65);
      return { mesh: g, shapes: [[B(0.1, 0.025, 0.08)]], mass: 0.1, size: 0.12 };
    }
    case 'tshirt':
    case 'pants':
    case 'boxers': {
      const sil = kind === 'tshirt' ? 'shirt' : kind;
      const color = kind === 'tshirt' ? pick(['#e74c3c', '#2ecc71', '#f1c40f', '#ecf0f1']) : kind === 'pants' ? '#34495e' : '#ffffff';
      const print = kind === 'tshirt' ? pick(['GAMER', 'NO SLEEP', 'LVL 99', 'I ♥ PIZZA']) : '';
      const w = kind === 'pants' ? 0.5 : kind === 'boxers' ? 0.34 : 0.55;
      const h = kind === 'pants' ? 0.62 : kind === 'boxers' ? 0.34 : 0.55;
      const geo = new THREE.PlaneGeometry(w, h, 12, 12);
      const p = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) p.setZ(i, (fbm(p.getX(i) * 6 + variant, p.getY(i) * 6) - 0.5) * 0.07);
      geo.computeVertexNormals();
      geo.rotateX(-Math.PI / 2);
      const mat = cloth(T.silhouetteTex(sil as 'shirt', color, print), kind === 'pants' ? 'denim' : 'jersey', 0.5);
      add(g, geo, mat, 0, 0, 0);
      return { mesh: g, shapes: [[B(w * 0.4, 0.02, h * 0.4)]], mass: 0.3, size: 0.25 };
    }
    case 'folded': {
      const cols = ['#3498db', '#e67e22', '#9b59b6', '#1abc9c', '#ecf0f1'];
      for (let i = 0; i < 3; i++) {
        const c = cols[(variant + i) % cols.length];
        const m = add(g, metricUV(rbox(0.3, 0.035, 0.24, 0.012)), pbr(i % 2 ? 'jersey' : 'melange', { tile: 0.26, color: c }), rand(-0.01, 0.01), -0.035 + i * 0.036, rand(-0.01, 0.01));
        m.rotation.y = rand(-0.05, 0.05);
      }
      return { mesh: g, shapes: [[B(0.15, 0.055, 0.12)]], mass: 0.6, size: 0.16 };
    }
    case 'pizza': {
      const open = variant % 2 === 1, cb = cardboardMat();
      const top = std({ map: T.pizzaTopTex(variant), roughness: 0.85 });
      if (!open) {
        add(g, new THREE.BoxGeometry(0.4, 0.05, 0.4), [cb, cb, top, cb, cb, cb]);
      } else {
        const inside = std({ map: T.pizzaInsideTex(), roughness: 0.9 });
        add(g, new THREE.BoxGeometry(0.4, 0.04, 0.4), [cb, cb, inside, cb, cb, cb], 0, -0.005, 0);
        const lidPivot = new THREE.Group();
        lidPivot.position.set(0, 0.015, -0.2);
        lidPivot.rotation.x = -1.2;
        g.add(lidPivot);
        add(lidPivot, new THREE.BoxGeometry(0.4, 0.008, 0.4), [cb, cb, cb, top, cb, cb], 0, 0, 0.2);
      }
      return { mesh: g, shapes: [[B(0.2, 0.025, 0.2)]], mass: 0.35, size: 0.22 };
    }
    case 'bottle': {
      const pts: THREE.Vector2[] = [];
      const prof = [[0, 0], [0.038, 0], [0.04, 0.01], [0.04, 0.15], [0.03, 0.19], [0.014, 0.22], [0.014, 0.25], [0, 0.25]];
      for (const [r, y] of prof) pts.push(new THREE.Vector2(r, y - 0.125));
      const col = pick(['#2ecc71', '#a8e6ff', '#c0392b', '#7f8c8d']);
      const bm = new THREE.MeshPhysicalMaterial({ color: col, transparent: true, opacity: 0.55, roughness: 0.08, metalness: 0, clearcoat: 1 });
      add(g, new THREE.LatheGeometry(pts, 18), bm);
      add(g, new THREE.CylinderGeometry(0.041, 0.041, 0.07, 18, 1, true), std({ map: T.labelTex(pick(['#e74c3c', '#2980b9', '#f39c12']), '#fff', pick(['FIZZ', 'GLUG', 'SODA']), 'zero regrets'), side: THREE.DoubleSide }), 0, -0.04, 0);
      add(g, new THREE.CylinderGeometry(0.016, 0.016, 0.02, 12), std({ color: '#ecf0f1' }), 0, 0.13, 0);
      return { mesh: g, shapes: [[new CANNON.Cylinder(0.04, 0.04, 0.26, 10)]], mass: 0.25, size: 0.13 };
    }
    case 'can': {
      const crushed = variant % 3 === 2;
      const lbl = std({ map: T.labelTex(pick(['#c0392b', '#27ae60', '#2c3e50', '#8e44ad']), '#fff', pick(['COLA', 'ENERGY+', 'MEGA', 'ZAP']), '', 256, 128), metalness: 0.6, roughness: 0.3 });
      const metal = std({ color: '#cfd3d6', metalness: 0.9, roughness: 0.25 });
      const c = add(g, new THREE.CylinderGeometry(0.033, 0.033, 0.12, 20), [lbl, metal, metal]);
      if (crushed) {
        c.scale.set(1.15, 0.55, 0.85);
        crumple(c.geometry, 0.25, variant);
      }
      return { mesh: g, shapes: [[new CANNON.Cylinder(0.034, 0.034, crushed ? 0.07 : 0.12, 10)]], mass: 0.08, size: 0.08 };
    }
    case 'paper': {
      const geo = crumple(new THREE.IcosahedronGeometry(0.055, 2), 0.7, variant * 3.1);
      add(g, geo, std({ color: pick(['#f5f6fa', '#fdf5d0', '#dfe6e9']), roughness: 1, flatShading: true }));
      return { mesh: g, shapes: [[new CANNON.Sphere(0.05)]], mass: 0.04, size: 0.06 };
    }
    case 'chips': {
      const geo = crumple(new RoundedBoxGeometry(0.18, 0.045, 0.26, 3, 0.02), 0.25, variant);
      add(g, geo, std({ map: T.labelTex('#f1c40f', '#c0392b', 'CHIPZ', 'now with 0% chips', 256, 256), metalness: 0.5, roughness: 0.35 }));
      return { mesh: g, shapes: [[B(0.09, 0.022, 0.13)]], mass: 0.05, size: 0.13 };
    }
    case 'keyboard': {
      const pm = prop(variant ? 'keyboard_1' : 'keyboard_0');
      if (pm) return modelled(g, pm, 'keyboard');
      const kb = std({ map: T.keyboardTex(), emissive: '#ffffff', emissiveMap: T.keyboardTex(), emissiveIntensity: 0.35, roughness: 0.4 });
      const dark = std({ color: '#121216', roughness: 0.4 });
      add(g, new THREE.BoxGeometry(0.44, 0.028, 0.14), [dark, dark, kb, dark, dark, dark]);
      return { mesh: g, shapes: [[B(0.22, 0.014, 0.07)]], mass: 0.9, size: 0.22 };
    }
    case 'mouse': {
      const pm = prop(variant ? 'mouse_1' : 'mouse_0');
      if (pm) return modelled(g, pm, 'mouse');
      const m = add(g, new THREE.SphereGeometry(1, 20, 14), std({ color: '#111', roughness: 0.3 }));
      m.scale.set(0.034, 0.02, 0.058);
      const rgb = add(g, new THREE.BoxGeometry(0.004, 0.004, 0.06), std({ color: '#0ff', emissive: '#0ff', emissiveIntensity: 2 }), 0, 0.016, 0);
      void rgb;
      return { mesh: g, shapes: [[B(0.034, 0.018, 0.058)]], mass: 0.1, size: 0.06 };
    }
    case 'headset': {
      const pm = prop('headset');
      if (pm) return modelled(g, pm, 'headset');
      const black = std({ color: '#1b1b1f', roughness: 0.4 });
      const band = add(g, new THREE.TorusGeometry(0.09, 0.012, 8, 24, Math.PI), black, 0, -0.09, 0);
      void band;
      const accent = std({ color: '#e74c3c', emissive: '#e74c3c', emissiveIntensity: 0.8 });
      for (const sx of [-1, 1]) {
        const cup = add(g, new THREE.CylinderGeometry(0.045, 0.045, 0.035, 20), black, sx * 0.095, -0.1, 0);
        cup.rotation.z = Math.PI / 2;
        const ring = add(g, new THREE.TorusGeometry(0.03, 0.006, 6, 18), accent, sx * 0.114, -0.1, 0);
        ring.rotation.y = Math.PI / 2;
      }
      return { mesh: g, shapes: [[B(0.12, 0.07, 0.045), new CANNON.Vec3(0, -0.06, 0)]], mass: 0.35, size: 0.12 };
    }
    case 'controller': {
      const pm = prop(variant ? 'controller_1' : 'controller_0');
      if (pm) return modelled(g, pm, 'controller');
      const mat = std({ color: '#ecf0f1', roughness: 0.35 });
      add(g, rbox(0.15, 0.035, 0.08, 0.015), mat);
      for (const sx of [-1, 1]) {
        const grip = add(g, new THREE.SphereGeometry(0.035, 14, 10), mat, sx * 0.065, -0.005, 0.035);
        grip.scale.set(1, 0.8, 1.3);
        add(g, new THREE.CylinderGeometry(0.01, 0.012, 0.015, 10), std({ color: '#222' }), sx * 0.03, 0.022, 0.01);
      }
      const btns = ['#e74c3c', '#2ecc71', '#3498db', '#f1c40f'];
      btns.forEach((c, i) => add(g, new THREE.SphereGeometry(0.006, 8, 6), std({ color: c, emissive: c, emissiveIntensity: 0.4 }), 0.045 + (i % 2) * 0.012, 0.02, -0.01 + Math.floor(i / 2) * 0.012));
      return { mesh: g, shapes: [[B(0.09, 0.025, 0.055)]], mass: 0.25, size: 0.09 };
    }
    case 'book': {
      const c = pick(['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#d35400']);
      const mat = std({ color: c });
      const pages = std({ color: '#f5f0e1', roughness: 0.9 });
      const spine = std({ map: T.bookSpineTex(c, pick(['CLEANING FOR DUMMIES', 'THE SOCK WARS', 'PIZZA: A LOVE STORY', 'DUST TO DUST'])) });
      add(g, new THREE.BoxGeometry(0.19, 0.26, 0.045), [pages, spine, pages, pages, mat, mat]);
      return { mesh: g, shapes: [[B(0.095, 0.13, 0.0225)]], mass: 0.5, size: 0.14 };
    }
    case 'shoe': {
      const col = pick(['#e74c3c', '#2c3e50', '#16a085']);
      add(g, rbox(0.11, 0.03, 0.28, 0.012), std({ color: '#f5f5f5', roughness: 0.6 }), 0, -0.035, 0);
      add(g, rbox(0.1, 0.08, 0.17, 0.035), std({ color: col, roughness: 0.6 }), 0, 0.015, -0.04);
      const toe = add(g, new THREE.SphereGeometry(0.052, 14, 10), std({ color: col, roughness: 0.6 }), 0, -0.01, 0.07);
      toe.scale.set(1, 0.55, 1.3);
      add(g, new THREE.BoxGeometry(0.06, 0.005, 0.08), std({ color: '#fff' }), 0, 0.057, -0.02);
      return { mesh: g, shapes: [[B(0.055, 0.05, 0.14)]], mass: 0.4, size: 0.15 };
    }
    case 'pillow': {
      const geo = new RoundedBoxGeometry(0.55, 0.13, 0.36, 4, 0.06);
      const p = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        const f = 1 - Math.min(1, (x * x) / 0.08 + (z * z) / 0.035) * 0.55;
        p.setY(i, p.getY(i) * (0.6 + f * 0.8));
      }
      geo.computeVertexNormals();
      metricUV(geo);
      add(g, geo, pbr('linen', { tile: 0.27, color: variant ? '#b9c3cf' : '#e6e0d2', sheen: '#77736a' }));
      return { mesh: g, shapes: [[B(0.27, 0.065, 0.18)]], mass: 0.6, size: 0.3 };
    }
    case 'vacuum': {
      const vb = prop('vacuum_base');
      const vu = prop('vacuum_upright');
      if (vb && vu) {
        g.add(vb);
        vu.position.set(0, 0.07, -0.05);
        g.add(vu);
        add(vu, new THREE.CylinderGeometry(0.077, 0.077, 0.1, 24, 1, true), new THREE.MeshPhysicalMaterial({ color: '#c9c4ff', transparent: true, opacity: 0.35, roughness: 0.05, depthWrite: false }), 0, 0.22, 0);
        // dust collected so far, visible through the canister window (scaled by the game)
        const fillGeo = new THREE.CylinderGeometry(0.07, 0.07, 0.096, 20);
        fillGeo.translate(0, 0.048, 0);
        const fill = add(vu, fillGeo, std({ color: '#8d8476', roughness: 1 }), 0, 0.172, 0);
        fill.scale.y = 0.05;
        g.userData.dustFill = fill;
        add(vu, new THREE.BoxGeometry(0.12, 0.05, 0.004), std({ map: T.labelTex('#d63031', '#fff', 'SUCC 3000', '', 256, 96) }), 0, 0.36, 0.0765);
        g.userData.upright = vu;
        return { mesh: g, shapes: [[B(0.17, 0.04, 0.1), new CANNON.Vec3(0, 0.04, 0)], [B(0.08, 0.45, 0.07), new CANNON.Vec3(0, 0.55, -0.05)]], mass: 4, size: 0.5 };
      }
      const red = std({ color: '#d63031', roughness: 0.35, metalness: 0.2 });
      const grey = std({ color: '#2d3436', roughness: 0.5 });
      add(g, rbox(0.34, 0.07, 0.2, 0.03), red, 0, 0.04, 0);
      add(g, new THREE.BoxGeometry(0.3, 0.012, 0.03), grey, 0, 0.005, 0.07);
      for (const sx of [-1, 1]) {
        const w = add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.02, 14), grey, sx * 0.17, 0.03, -0.06);
        w.rotation.z = Math.PI / 2;
      }
      const upright = new THREE.Group();
      upright.position.set(0, 0.07, -0.05);
      g.add(upright);
      const canister = add(upright, new THREE.CapsuleGeometry(0.075, 0.3, 6, 16), red, 0, 0.28, 0);
      void canister;
      add(upright, new THREE.CylinderGeometry(0.078, 0.078, 0.1, 16), new THREE.MeshPhysicalMaterial({ color: '#a29bfe', transparent: true, opacity: 0.6, roughness: 0.1 }), 0, 0.22, 0);
      add(upright, new THREE.CylinderGeometry(0.014, 0.014, 0.5, 10), std({ color: '#b2bec3', metalness: 0.9, roughness: 0.2 }), 0, 0.68, 0);
      const grip = add(upright, new THREE.TorusGeometry(0.05, 0.014, 8, 16), grey, 0, 0.96, 0);
      void grip;
      add(upright, new THREE.BoxGeometry(0.12, 0.05, 0.004), std({ map: T.labelTex('#d63031', '#fff', 'SUCC 3000', '', 256, 96) }), 0, 0.36, 0.077);
      g.userData.upright = upright;
      return { mesh: g, shapes: [[B(0.17, 0.04, 0.1), new CANNON.Vec3(0, 0.04, 0)], [B(0.08, 0.45, 0.07), new CANNON.Vec3(0, 0.55, -0.05)]], mass: 4, size: 0.5 };
    }
    case 'spray': {
      const sp = prop('spray');
      if (sp) g.add(sp);
      else {
        const pts = [[0, 0], [0.04, 0], [0.042, 0.02], [0.042, 0.15], [0.03, 0.18], [0.015, 0.2], [0, 0.2]].map(([r, y]) => new THREE.Vector2(r, y - 0.1));
        add(g, new THREE.LatheGeometry(pts, 16), new THREE.MeshPhysicalMaterial({ color: '#4fc3f7', transparent: true, opacity: 0.75, roughness: 0.1 }));
        add(g, new THREE.BoxGeometry(0.04, 0.05, 0.08), std({ color: '#ffffff', roughness: 0.4 }), 0, 0.12, 0.015);
        add(g, new THREE.BoxGeometry(0.012, 0.04, 0.012), std({ color: '#ffffff' }), 0, 0.085, 0.04);
      }
      add(g, new THREE.CylinderGeometry(0.043, 0.043, 0.07, 16, 1, true), std({ map: T.labelTex('#fff', '#0277bd', 'SHINE', 'glass & screens'), side: THREE.DoubleSide }), 0, -0.03, 0);
      return { mesh: g, shapes: [[new CANNON.Cylinder(0.042, 0.042, 0.26, 10), new CANNON.Vec3(0, 0.02, 0)]], mass: 0.4, size: 0.14 };
    }
    case 'duster': {
      add(g, new THREE.CylinderGeometry(0.012, 0.014, 0.38, 10), std({ color: '#6d4c41' }), 0, 0, 0);
      const fluff = std({ color: '#ff7eb3', roughness: 1 });
      for (let i = 0; i < 14; i++) {
        const s = add(g, new THREE.SphereGeometry(rand(0.035, 0.055), 8, 6), fluff, rand(-0.04, 0.04), 0.24 + rand(-0.05, 0.08), rand(-0.04, 0.04));
        s.scale.y = 1.4;
      }
      return { mesh: g, shapes: [[B(0.05, 0.27, 0.05), new CANNON.Vec3(0, 0.08, 0)]], mass: 0.3, size: 0.2 };
    }
    case 'ball': {
      const [c, ctx] = (() => { const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128; return [cv, cv.getContext('2d')!] as const; })();
      ctx.fillStyle = '#e67e22';
      ctx.fillRect(0, 0, 256, 128);
      ctx.strokeStyle = '#2d1b0e';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(0, 64); ctx.lineTo(256, 64); ctx.moveTo(64, 0); ctx.lineTo(64, 128); ctx.moveTo(192, 0); ctx.lineTo(192, 128); ctx.stroke();
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      add(g, new THREE.SphereGeometry(0.12, 24, 16), std({ map: t, roughness: 0.8 }));
      return { mesh: g, shapes: [[new CANNON.Sphere(0.12)]], mass: 0.6, size: 0.12 };
    }
    case 'duck': {
      const pm = prop('duck_ph');
      if (pm) return modelled(g, pm, 'duck');
      const y = std({ color: '#ffd32a', roughness: 0.4 });
      const body = add(g, new THREE.SphereGeometry(0.07, 18, 12), y, 0, -0.01, 0);
      body.scale.set(1, 0.8, 1.25);
      add(g, new THREE.SphereGeometry(0.045, 16, 12), y, 0, 0.06, 0.05);
      const beak = add(g, new THREE.ConeGeometry(0.02, 0.05, 10), std({ color: '#ff7f27' }), 0, 0.055, 0.105);
      beak.rotation.x = Math.PI / 2;
      for (const sx of [-1, 1]) add(g, new THREE.SphereGeometry(0.008, 8, 6), std({ color: '#111' }), sx * 0.022, 0.075, 0.085);
      return { mesh: g, shapes: [[new CANNON.Sphere(0.07)]], mass: 0.1, size: 0.08 };
    }
    case 'chair': {
      const cp = prop('gaming_chair');
      if (cp) g.add(cp);
      else {
        const black = std({ color: '#1a1a1e', roughness: 0.5 });
        const red = std({ color: '#c0392b', roughness: 0.55 });
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2;
          const leg = add(g, new THREE.BoxGeometry(0.05, 0.035, 0.3), black, Math.sin(a) * 0.15, 0.07, Math.cos(a) * 0.15);
          leg.rotation.y = a;
          add(g, new THREE.SphereGeometry(0.03, 10, 8), black, Math.sin(a) * 0.29, 0.03, Math.cos(a) * 0.29);
        }
        add(g, new THREE.CylinderGeometry(0.03, 0.03, 0.32, 12), std({ color: '#888', metalness: 0.9, roughness: 0.2 }), 0, 0.25, 0);
        add(g, rbox(0.54, 0.1, 0.52, 0.04), black, 0, 0.46, 0);
        add(g, rbox(0.3, 0.012, 0.44, 0.005), red, 0, 0.512, 0);
        const back = new THREE.Group();
        back.position.set(0, 0.5, 0.24);
        back.rotation.x = 0.12;
        g.add(back);
        add(back, rbox(0.52, 0.78, 0.09, 0.05), black, 0, 0.42, 0);
        add(back, rbox(0.16, 0.7, 0.012, 0.005), red, 0, 0.42, -0.048);
        add(back, rbox(0.32, 0.14, 0.08, 0.04), red, 0, 0.88, -0.02);
        for (const sx of [-1, 1]) add(g, rbox(0.06, 0.04, 0.3, 0.015), black, sx * 0.3, 0.66, 0.02);
      }
      return {
        mesh: g,
        shapes: [
          [new CANNON.Cylinder(0.32, 0.32, 0.1, 10), new CANNON.Vec3(0, 0.05, 0)],
          [B(0.04, 0.15, 0.04), new CANNON.Vec3(0, 0.25, 0)],
          [B(0.27, 0.05, 0.26), new CANNON.Vec3(0, 0.46, 0)],
          [B(0.26, 0.4, 0.05), new CANNON.Vec3(0, 0.92, 0.27)],
        ],
        mass: 14,
        size: 0.6,
      };
    }
  }
}

export function createItem(kind: Kind, physics: Physics, pos: THREE.Vector3, rot = new THREE.Euler(), variant = 0) {
  const { mesh, shapes, mass, size } = buildMesh(kind, variant);
  const mat = kind === 'ball' ? physics.bouncyMat : physics.defaultMat;
  const body = new CANNON.Body({
    mass,
    material: mat,
    linearDamping: kind === 'chair' ? 0.5 : 0.08,
    angularDamping: kind === 'chair' ? 0.7 : 0.25,
    collisionFilterGroup: GROUP.ITEM,
    collisionFilterMask: GROUP.STATIC | GROUP.PLAYER | GROUP.ITEM | GROUP.RAGDOLL | GROUP.BOSS,
    allowSleep: true,
    sleepSpeedLimit: 0.15,
    sleepTimeLimit: 0.6,
  });
  for (const [s, off] of shapes) body.addShape(s, off);
  body.position.set(pos.x, pos.y, pos.z);
  const q = new THREE.Quaternion().setFromEuler(rot);
  body.quaternion.set(q.x, q.y, q.z, q.w);
  if (kind === 'chair') body.angularFactor = new CANNON.Vec3(0, 1, 0);
  physics.world.addBody(body);
  const item = new Item(kind, mesh, body, size);
  item.variant = variant;
  if (isTech(kind)) item.name = TECH[kind].v[variant % TECH[kind].v.length][1];
  item.sync();
  return item;
}

/** Translucent ghost of an item, used to show where something belongs */
export function createGhost(kind: Kind, variant = 0) {
  const { mesh } = buildMesh(kind, variant);
  const mat = new THREE.MeshBasicMaterial({ color: '#7dffb0', transparent: true, opacity: 0.25, depthWrite: false });
  mesh.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      (o as THREE.Mesh).material = mat;
      o.castShadow = false;
    }
  });
  mesh.userData.ghostMat = mat;
  return mesh;
}
