import * as THREE from 'three';
import { getBuffer } from './net';

/**
 * Scanned CC0 PBR materials (Poly Haven / ambientCG), converted by blender/scripts/30_process_textures.py.
 * Every material works in metres: geometry gets world-scale UVs (metricUV) and `tile` is the real size of one repeat.
 */
const SETS = ['floor', 'wall', 'ceil', 'woodDark', 'woodLight', 'woodWhite', 'doorWood', 'walnut', 'velvet', 'linen', 'jersey', 'waffle', 'fleece', 'caban',
  'melange', 'denim', 'wool', 'jacquard', 'carpet', 'leather', 'tiles', 'terry', 'brushed', 'plastic', 'plasticB', 'cardboard'] as const;
export type PbrName = (typeof SETS)[number];
const SINGLE = ['grime_dust', 'grime_smudge', 'floor_stains', 'outside_4k'] as const;

const texs = new Map<string, THREE.Texture>();
let cap = 0;

async function bitmap(url: string, max: number) {
  const b = await createImageBitmap(new Blob([await getBuffer(url)], { type: 'image/webp' }), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const k = max / Math.max(b.width, b.height);
  if (k >= 1) return b;
  const s = await createImageBitmap(b, { resizeWidth: Math.round(b.width * k), resizeHeight: Math.round(b.height * k), resizeQuality: 'high', premultiplyAlpha: 'none' });
  b.close();
  return s;
}

export const pbrFiles = () => [...SETS.flatMap((n) => ['c', 'n', 'm'].map((k) => `tex/${n}_${k}.webp`)), ...SINGLE.map((n) => `tex/${n}.webp`)];

/** Load (or re-load at another resolution) every texture. Existing Texture objects are kept, so materials stay valid. */
export async function loadPBR(maxSize: number, aniso = 8) {
  if (maxSize === cap) return;
  cap = maxSize;
  const jobs: [string, string, boolean][] = [];
  for (const n of SETS) for (const k of ['c', 'n', 'm']) jobs.push([`${n}_${k}`, `tex/${n}_${k}.webp`, k === 'c']);
  for (const n of SINGLE) jobs.push([n, `tex/${n}.webp`, n === 'floor_stains' || n === 'outside_4k']);
  await Promise.all(jobs.map(async ([key, url, srgb]) => {
    const img = await bitmap(url, key === 'outside_4k' ? Math.max(maxSize, 2048) : maxSize);
    if (cap !== maxSize) return;
    let t = texs.get(key);
    if (!t) {
      t = new THREE.Texture();
      t.flipY = false; // the bitmap is already flipped
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      texs.set(key, t);
    } else {
      t.dispose();
      for (const c of clones.get(key) ?? []) c.dispose();
    }
    t.anisotropy = aniso;
    t.source.data = img;
    t.source.needsUpdate = true;
    t.needsUpdate = true;
    for (const c of clones.get(key) ?? []) { c.anisotropy = aniso; c.needsUpdate = true; }
  }));
}

export const tex = (key: string) => {
  const t = texs.get(key);
  if (!t) throw new Error('texture not loaded: ' + key);
  return t;
};

const clones = new Map<string, THREE.Texture[]>();
const cloneCache = new Map<string, THREE.Texture>();
/** same image, different repeat — shares the GPU upload through the common Source */
function tiled(key: string, tile: number, rot: number) {
  const id = `${key}|${tile}|${rot}`;
  let c = cloneCache.get(id);
  if (!c) {
    c = tex(key).clone();
    c.repeat.set(1 / tile, 1 / tile);
    c.rotation = rot;
    c.needsUpdate = true;
    cloneCache.set(id, c);
    clones.set(key, [...(clones.get(key) ?? []), c]);
  }
  return c;
}

export interface PbrOpts {
  tile?: number;
  color?: string;
  rough?: number;
  metal?: number;
  normal?: number;
  rot?: number;
  side?: THREE.Side;
  /** clear lacquer layer */
  coat?: number;
  coatRough?: number;
  /** soft fabric rim */
  sheen?: string;
  env?: number;
}
export function pbr(name: PbrName, o: PbrOpts = {}): THREE.MeshStandardMaterial {
  const tile = o.tile ?? 1, rot = o.rot ?? 0;
  const m = tiled(name + '_m', tile, rot);
  const base = {
    map: tiled(name + '_c', tile, rot), normalMap: tiled(name + '_n', tile, rot), roughnessMap: m, metalnessMap: o.metal ? m : null,
    color: o.color ?? '#ffffff', roughness: o.rough ?? 1, metalness: o.metal ?? 0, side: o.side ?? THREE.FrontSide,
  };
  const mat = o.coat || o.sheen
    ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: o.coat ?? 0, clearcoatRoughness: o.coatRough ?? 0.25, ...(o.sheen ? { sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color(o.sheen) } : {}) })
    : new THREE.MeshStandardMaterial(base);
  const n = o.normal ?? 1;
  mat.normalScale.set(n, n);
  if (o.env !== undefined) mat.envMapIntensity = o.env;
  mat.userData.metric = true;
  return mat;
}

/** World-scale UVs (1 unit = 1 m): box projection for boxes, unrolled for cylinders. */
export function metricUV(geo: THREE.BufferGeometry, off = new THREE.Vector3()) {
  if (geo.userData.metric) return geo;
  geo.userData.metric = true;
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const p = (geo as unknown as { parameters?: Record<string, number> }).parameters ?? {};
  if (uv && (geo.type === 'CylinderGeometry' || geo.type === 'TorusGeometry' || geo.type === 'SphereGeometry' || geo.type === 'ConeGeometry')) {
    const r = p.radiusTop ?? p.radius ?? 0.1;
    const h = geo.type === 'TorusGeometry' ? 2 * Math.PI * (p.tube ?? 0.01) : geo.type === 'SphereGeometry' ? Math.PI * r : p.height ?? 0.1;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2 * Math.PI * Math.max(r, 0.01), uv.getY(i) * h);
    return geo;
  }
  const pos = geo.attributes.position, nor = geo.attributes.normal;
  const arr = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + off.x, y = pos.getY(i) + off.y, z = pos.getZ(i) + off.z;
    const ax = Math.abs(nor.getX(i)), ay = Math.abs(nor.getY(i)), az = Math.abs(nor.getZ(i));
    if (ax > ay && ax > az) arr.set([z, y], i * 2);
    else if (ay > az) arr.set([x, z], i * 2);
    else arr.set([x, y], i * 2);
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(arr, 2));
  return geo;
}
