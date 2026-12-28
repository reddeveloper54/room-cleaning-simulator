import * as THREE from 'three';
import type { Kind } from './items';

/**
 * Per-item grip profiles.
 *
 * Every grip is expressed in the item's local space (or a named child node, e.g. the vacuum's
 * upright tube):
 *   pos   – where the centre of the palm touches the item
 *   n     – palm normal, pointing from the palm INTO the item
 *   f     – direction the fingers point (before they curl)
 *   curl  – per finger curl 0..1  [thumb, index, middle, ring, pinky]
 * The character solves arm IK so the palm frame matches the grip frame, then curls the fingers.
 */
export interface HandGrip {
  pos: THREE.Vector3;
  n: THREE.Vector3;
  f: THREE.Vector3;
  curl: [number, number, number, number, number];
  node?: string; // userData key of a child object the grip is relative to
}

export type HoldMode = 'one' | 'two' | 'vacuum';

export interface GripProfile {
  mode: HoldMode;
  right?: HandGrip;
  left?: HandGrip;
  /** item orientation relative to the character while carried */
  rot: THREE.Quaternion;
  /** 'one': palm target, 'two': item centre — both in character space (x = the player's left, z = forward) */
  hold: THREE.Vector3;
  anim: 'carry_small' | 'carry_large';
  /** how strongly the carry bends the spine back (heavy/wide items) */
  heavy: number;
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const Q = (x = 0, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z));
const C = (t: number, i: number, m: number, r: number, p: number): HandGrip['curl'] => [t, i, m, r, p];
const all = (c: number, t = c * 0.85): HandGrip['curl'] => [t, c, c, c, c];

/** Bounding box of an object in its own local space (ignores its world transform). */
export function localBox(obj: THREE.Object3D) {
  const box = new THREE.Box3();
  obj.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(obj.matrixWorld).invert();
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.geometry) return;
    if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox!.clone();
    b.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    box.union(b);
  });
  return box;
}

// palm surface sits ~1.5cm off the item surface
const PAD = 0.016;

/** monitor held by the left and right edges of its panel */
function screenEdges(hx: number, y: number, z: number, holdY: number, heavy: number): GripProfile {
  const curl = C(0.4, 0.6, 0.64, 0.66, 0.68), f = V(0, 0.15, 1).normalize();
  return {
    mode: 'two', rot: Q(), hold: V(0, holdY - y * 0.6, 0.3), anim: 'carry_large', heavy,
    right: { pos: V(-hx - PAD, y - 0.03, z - 0.035), n: V(1, 0, 0), f, curl },
    left: { pos: V(hx + PAD, y - 0.03, z - 0.035), n: V(-1, 0, 0), f, curl },
  };
}
/** big TV: both hands under the bottom edge, panel resting against the chest */
function screenUnder(hx: number, bottom: number, z: number, holdY: number, heavy: number): GripProfile {
  const curl = C(0.0, -0.8, -0.8, -0.8, -0.75);
  return {
    mode: 'two', rot: Q(-0.06, 0, 0), hold: V(0, holdY, 0.33), anim: 'carry_large', heavy,
    right: { pos: V(-hx, bottom - PAD, z - 0.03), n: V(0, 1, 0), f: V(0.12, 0, 1).normalize(), curl },
    left: { pos: V(hx, bottom - PAD, z - 0.03), n: V(0, 1, 0), f: V(-0.12, 0, 1).normalize(), curl },
  };
}

/** side wrap: right palm against the item's -X side, thumb up, fingers wrapping forward */
function wrapRight(x: number, y: number, z: number, curl: HandGrip['curl']): HandGrip {
  return { pos: V(x - PAD, y, z), n: V(1, 0, 0), f: V(0, 0, 1), curl };
}

function one(right: HandGrip, hold = V(-0.2, 1.0, 0.3), rot = Q()): GripProfile {
  return { mode: 'one', right, rot, hold, anim: 'carry_small', heavy: 0 };
}

function twoSides(hx: number, y: number, z: number, curl: HandGrip['curl'], holdY: number, depth: number, heavy = 0.3): GripProfile {
  return {
    mode: 'two',
    right: { pos: V(-hx - PAD, y, z), n: V(1, 0, 0), f: V(0, 0.25, 1).normalize(), curl },
    left: { pos: V(hx + PAD, y, z), n: V(-1, 0, 0), f: V(0, 0.25, 1).normalize(), curl },
    rot: Q(),
    hold: V(0, holdY, 0.17 + depth + 0.03),
    anim: 'carry_large',
    heavy,
  };
}

function twoUnder(hx: number, hy: number, hz: number, curl: HandGrip['curl'], holdY: number, heavy = 0.25): GripProfile {
  curl = curl.map((c, i) => (i ? -0.85 + c * 0.2 : -0.9)) as HandGrip['curl']; // flat hands: fingers support from below, they don't pierce it
  const x = Math.max(0.07, hx - 0.06);
  const z = -hz + Math.min(0.09, hz * 0.6);
  return {
    mode: 'two',
    right: { pos: V(-x, -hy - PAD, z), n: V(0, 1, 0), f: V(0.25, 0, 1).normalize(), curl },
    left: { pos: V(x, -hy - PAD, z), n: V(0, 1, 0), f: V(-0.25, 0, 1).normalize(), curl },
    rot: Q(),
    hold: V(0, holdY, 0.17 + hz + 0.02),
    anim: 'carry_large',
    heavy,
  };
}

/** Cloth-like things hang from a pinch at their top edge (collar / waistband / cuff). */
function hang(top: THREE.Vector3, upLocal: THREE.Vector3, palmLocal: THREE.Vector3, rot: THREE.Quaternion, hold = V(-0.17, 1.18, 0.36)): GripProfile {
  return one({ pos: top.clone().addScaledVector(palmLocal, -0.012), n: palmLocal, f: upLocal, curl: C(0.75, 0.8, 0.85, 0.85, 0.85) }, hold, rot);
}

/** Flat parts (boards, sticks, drives): pinched at the -X edge and tilted up so the label faces away from the player. */
function flatEdge(hx: number, curl: HandGrip['curl'], tilt = Math.PI / 2, hold = V(-0.2, 1.04, 0.3)): GripProfile {
  return one({ pos: V(-hx - PAD * 0.6, 0, 0), n: V(1, 0, 0), f: V(0, 1, 0), curl }, hold, Q(tilt, 0, 0));
}
/** Flat wide parts carried by both short edges, tilted towards the viewer. */
function flatTwo(hx: number, holdY: number, depth: number, tilt: number, curl = C(0.4, 0.55, 0.58, 0.6, 0.6)): GripProfile {
  const g = twoSides(hx, 0, 0, curl, holdY, depth, 0.15);
  g.rot = Q(tilt, 0, 0);
  const f = V(0, 0.2, 1).normalize().applyQuaternion(g.rot.clone().invert());
  g.right!.f = f.clone();
  g.left!.f = f;
  return g;
}

export function gripFor(kind: Kind, mesh: THREE.Object3D): GripProfile {
  const box = localBox(mesh);
  const size = box.getSize(new THREE.Vector3());
  const ctr = box.getCenter(new THREE.Vector3());
  switch (kind) {
    case 'bottle':
      return one(wrapRight(-0.04, -0.03, 0, C(0.6, 0.66, 0.7, 0.72, 0.75)));
    case 'can':
      return one(wrapRight(-0.034, 0, 0, C(0.65, 0.72, 0.76, 0.78, 0.8)));
    case 'paper':
      return one(wrapRight(-0.05, 0, 0, all(0.62)));
    case 'duck':
      return one(wrapRight(-0.07, -0.01, 0, all(0.5)));
    case 'mouse':
      // palm resting on top of the mouse, fingers forward
      return one({ pos: V(0, 0.02 + PAD, 0.005), n: V(0, -1, 0), f: V(0, 0, 1), curl: C(0.45, 0.35, 0.35, 0.4, 0.45) }, V(-0.2, 1.02, 0.3));
    case 'controller':
      return one(wrapRight(-0.076, -0.004, 0.03, all(0.72)));
    case 'headset':
      // hooked over the head band
      return one({ pos: V(0, 0.012 + PAD, 0), n: V(0, -1, 0), f: V(0, 0, 1), curl: C(0.8, 0.95, 0.95, 0.95, 0.95) }, V(-0.2, 1.08, 0.3));
    case 'book':
      // pinched at the outer edge: thumb on one cover, fingers on the other
      return one(wrapRight(-0.095, -0.02, 0, C(0.5, 0.35, 0.38, 0.42, 0.45)), V(-0.2, 1.0, 0.3));
    case 'shoe':
      return one(wrapRight(-0.05, 0.03, -0.06, all(0.55)), V(-0.2, 1.0, 0.28));
    case 'spray':
      // palm behind the neck, fingers around the front, index on the trigger
      return one({ pos: V(0, 0.07, -0.042 - PAD), n: V(0, 0, 1), f: V(-1, 0, 0), curl: C(0.55, 0.32, 0.82, 0.85, 0.88) }, V(-0.2, 1.02, 0.3));
    case 'duster':
      return one(wrapRight(-0.013, -0.12, 0, C(0.7, 0.9, 0.92, 0.95, 0.95)), V(-0.21, 1.0, 0.28));
    case 'sock':
      // pinched at the cuff, foot dangling
      return hang(V(-0.11, 0, -0.03), V(-1, 0, 0), V(0, 0, 1), Q(0, 0, -Math.PI / 2), V(-0.2, 1.1, 0.34));
    case 'tshirt':
    case 'pants':
    case 'boxers': {
      // flat cloth plane: collar/waistband at local -z. Hang it facing forward.
      const top = V(0, 0, box.min.z + 0.035);
      return hang(top, V(0, 0, -1), V(0, 1, 0), Q(Math.PI / 2, 0, 0), V(-0.17, kind === 'pants' ? 1.3 : 1.2, 0.38));
    }
    case 'chips':
      return hang(V(0, 0, box.min.z + 0.02), V(0, 0, -1), V(0, 1, 0), Q(Math.PI / 2, 0, 0), V(-0.18, 1.12, 0.34));
    case 'pizza':
      return twoUnder(0.2, 0.025, 0.2, all(0.12, 0.3), 1.0, 0.2);
    case 'folded':
      return twoUnder(size.x / 2, size.y / 2, size.z / 2, all(0.18, 0.35), 1.0, 0.3);
    case 'keyboard':
      return twoSides(0.186, 0, 0, C(0.45, 0.6, 0.62, 0.65, 0.65), 1.05, 0.07, 0.15);
    case 'pillow':
      return twoSides(0.25, 0.0, 0, C(0.25, 0.28, 0.3, 0.32, 0.35), 1.12, 0.18, 0.35);
    case 'ball':
      return twoSides(0.12, 0, 0, all(0.32), 1.1, 0.12, 0.2);
    case 'vacuum':
      return {
        mode: 'vacuum',
        // palm on top of the handle loop, fingers curling over it
        right: { pos: V(0, 0.96 + 0.05 + 0.014 + PAD, 0), n: V(0, -1, 0), f: V(0, 0, 1), curl: C(0.75, 0.88, 0.9, 0.92, 0.92), node: 'upright' },
        rot: Q(),
        hold: V(0, 0, 0.72),
        anim: 'carry_small',
        heavy: 0,
      };
    // --- electronics. Small parts: one hand. Boards, laptops, screens and PC cases: both hands.
    case 'ram':
      return flatEdge(size.x / 2 - 0.028, C(0.55, 0.5, 0.54, 0.58, 0.62));
    case 'cpu':
      return flatEdge(size.x / 2 - 0.006, C(0.62, 0.6, 0.7, 0.8, 0.85), Math.PI / 2.4, V(-0.18, 1.12, 0.32));
    case 'ssd':
      return flatEdge(size.x / 2 - 0.02, C(0.5, 0.46, 0.5, 0.54, 0.58));
    case 'hdd':
      return flatEdge(size.x / 2 - 0.018, C(0.42, 0.42, 0.45, 0.48, 0.52));
    case 'fan':
      return flatEdge(size.x / 2, C(0.45, 0.48, 0.52, 0.55, 0.58));
    case 'psu':
      return twoUnder(size.x / 2 + 0.045, size.y / 2, 0.08, all(0.2, 0.4), 1.0, 0.3);
    case 'cooler':
      return size.y > 0.1 ? one(wrapRight(-size.x / 2, -0.01, 0, all(0.3, 0.35)), V(-0.21, 1.0, 0.32)) : one(wrapRight(-size.x / 2, 0, 0, all(0.42)));
    case 'gpu':
      return flatTwo(size.x / 2 - 0.012, 1.06, 0.07, 0.75);
    case 'mobo':
      return flatTwo(size.x / 2, 1.06, size.z / 2 - 0.03, 0.6);
    case 'laptop':
      return twoUnder(size.x / 2 - 0.02, -box.min.y, 0.11, all(0.14, 0.4), 1.0, 0.2);
    case 'monitor':
      return screenEdges(0.27, box.max.y - 0.156, box.max.z - 0.008, 1.02, 0.35);
    case 'tv':
      return screenUnder(0.27, -size.y / 2 + 0.034, 0, 1.12, 0.5);
    case 'crt':
      return twoUnder(size.x / 2 + 0.03, size.y / 2, size.z / 2, all(0.18, 0.35), 1.02, 0.6);
    case 'partsbox':
      return twoUnder(0.2, size.y / 2, 0.14, all(0.16, 0.35), 0.98, 0.5);
    case 'pccase': {
      // carried across the body: one hand under the front, one under the rear, glass side facing out
      const y = -size.y / 2 - PAD, z = size.z / 2 - 0.07, f = V(-1, 0, 0);
      return {
        mode: 'two', rot: Q(0, Math.PI / 2, 0), hold: V(0, 1.03, 0.17 + size.x / 2 + 0.05), anim: 'carry_large', heavy: 0.6,
        right: { pos: V(0.02, y, -z), n: V(0, 1, 0), f, curl: all(-0.8, 0) },
        left: { pos: V(0.02, y, z), n: V(0, 1, 0), f, curl: all(-0.8, 0) },
      };
    }
    case 'cable':
      return hang(V(-size.x / 2 + 0.035, 0, -0.005), V(-1, 0, 0), V(0, 0, 1), Q(0, 0, -Math.PI / 2), V(-0.2, 1.12, 0.33));
    case 'charger':
      return hang(V(0, 0, size.z / 2 - 0.035), V(0, 0, 1), V(0, 1, 0), Q(-Math.PI / 2, 0, 0), V(-0.19, 1.12, 0.33));
    case 'screwdriver':
      return one(wrapRight(-0.013, -size.y / 2 + 0.05, 0, C(0.7, 0.86, 0.9, 0.93, 0.94)), V(-0.21, 1.03, 0.3));
    case 'pliers':
    case 'wrench':
      return one(wrapRight(-0.016, -size.y / 2 + 0.06, 0, C(0.68, 0.82, 0.86, 0.9, 0.92)), V(-0.21, 1.0, 0.3));
    case 'multimeter':
      return one(wrapRight(-0.065, 0.01, 0.0, all(0.5)));
    case 'ewaste':
      if (size.y > 0.3) return screenEdges(0.27, box.max.y - 0.156, box.max.z - 0.008, 1.02, 0.35);
      if (size.x > 0.2) return flatTwo(size.x / 2 - 0.012, 1.06, size.z / 2, 0.4);
      return flatEdge(size.x / 2 - 0.004, C(0.5, 0.48, 0.52, 0.56, 0.6));
    default: {
      // generic: size-based — small things one-handed, big things two-handed
      if (Math.max(size.x, size.z) > 0.3) return twoSides(size.x / 2, ctr.y, ctr.z, all(0.35), 1.08, size.z / 2);
      const r = Math.min(size.x, size.z) / 2;
      return one(wrapRight(ctr.x - size.x / 2, ctr.y, ctr.z, all(clamp01(0.95 - r * 6))));
    }
  }
}

/**
 * Laundry basket (room fixture, origin on the floor): both hands through the side handle loops
 * (x = ±0.285, y = 0.47), palms facing the basket, fingers curled around the loop.
 * Carried in front of the belly; the hold height keeps both hands within arm's reach.
 */
export function basketGrip(): GripProfile {
  const hx = 0.285 + 0.012;
  const curl = C(0.7, 0.82, 0.85, 0.85, 0.85);
  return {
    mode: 'two',
    right: { pos: V(-hx - PAD, 0.47, 0), n: V(1, 0, 0), f: V(0, 0.45, 1).normalize(), curl },
    left: { pos: V(hx + PAD, 0.47, 0), n: V(-1, 0, 0), f: V(0, 0.45, 1).normalize(), curl },
    rot: Q(),
    hold: V(0, 0.55, 0.42),
    anim: 'carry_large',
    heavy: 0.45,
  };
}

function clamp01(v: number) {
  return Math.max(0, Math.min(1, v));
}
