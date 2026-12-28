import * as THREE from 'three';
import { getBuffer } from './net';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Room props modelled in Blender (blender/scripts/20_build_props.py → public/models/props.glb).
 * Each prop is a node named after the prop; its material slots are named M_<name> so the game
 * can bind its own procedural textures (wood grain, carbon, fabric…) onto them.
 */
const library = new Map<string, THREE.Object3D>();
const overrides = new Map<string, THREE.Material>();

export async function loadProps(url: string) {
  const gltf = await new GLTFLoader().parseAsync(await getBuffer(url), '');
  for (const child of gltf.scene.children) library.set(child.name, child);
}

export function hasProp(name: string) {
  return library.has(name);
}

/** Bind a game material to a Blender material slot name ("woodDark" → M_woodDark). */
export function bindPropMaterial(slot: string, mat: THREE.Material) {
  overrides.set('M_' + slot, mat);
}

const tuned = new WeakSet<THREE.Material>();
function tune(m: THREE.Material) {
  if (tuned.has(m)) return m;
  tuned.add(m);
  const s = m as THREE.MeshStandardMaterial;
  if (m.name === 'M_palette') {
    // one material for all small parts: break up the flat colours with fine moulded-plastic / metal variation
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = 'varying vec3 vObj;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position;');
      sh.fragmentShader = `varying vec3 vObj;
        float h31(vec3 p){ p = fract(p * .1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
        float n31(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }\n` + sh.fragmentShader
        .replace('#include <map_fragment>', '#include <map_fragment>\nfloat gn = n31(vObj * 26.) * .6 + n31(vObj * 90.) * .4; diffuseColor.rgb *= .8 + .34 * gn; diffuseColor.rgb += vec3(.018,.017,.015) * smoothstep(.45,.9,gn);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor + (n31(vObj * 420.) - .5) * .1 + (gn - .5) * .34, .06, 1.);');
    };
  }
  if (m.name === 'M_led') { s.emissive.set('#37ff7a'); s.emissiveIntensity = 1.5; }
  if (m.name === 'M_laptopScreen') { s.emissive.set('#ffffff'); s.emissiveMap = s.map; s.emissiveIntensity = 0.75; }
  if (m.name === 'M_glass' || m.name === 'M_sprayBody') {
    s.transparent = true;
    s.opacity = 0.55;
    s.depthWrite = false;
  }
  if (m.name === 'M_screenBlack') {
    s.roughness = 0.08;
    s.metalness = 0.2;
  }
  return m;
}

/** A fresh instance of a prop, or null if the library failed to load. */
export function prop(name: string, cast = true, receive = true): THREE.Object3D | null {
  const src = library.get(name);
  if (!src) return null;
  const o = src.clone(true);
  o.position.set(0, 0, 0);
  o.quaternion.identity();
  o.scale.set(1, 1, 1);
  o.traverse((c) => {
    const me = c as THREE.Mesh;
    if (!me.isMesh) return;
    me.castShadow = cast;
    me.receiveShadow = receive;
    const swap = (m: THREE.Material) => overrides.get(m.name) ?? tune(m);
    me.material = Array.isArray(me.material) ? me.material.map(swap) : swap(me.material);
  });
  return o;
}
