import * as THREE from 'three';

/**
 * The player's facial animation. Drives the MPFB expression-unit shape keys that were baked in Blender
 * (blink, squint, brow raise/lower, mouth open/smile/press, nose wrinkle) on the head, eyebrow and
 * eyelash meshes. Same public API as the 1.0 face (set / talking / update).
 */
export type Expression = 'neutral' | 'happy' | 'shock' | 'determined' | 'disgust' | 'dizzy' | 'pain' | 'smug' | 'scream' | 'asleep' | 'furious' | 'disbelief' | 'confused';

type W = Record<string, number>;
const both = (k: string, v: number): W => ({ [k.replace('*', 'left')]: v, [k.replace('*', 'right')]: v });
const mix = (...ws: W[]): W => Object.assign({}, ...ws);

const EXPR: Record<Expression, W> = {
  neutral: mix(both('eyebrows-*-up', 0.05)),
  happy: mix(both('eye-*-slit', 0.28), both('eyebrows-*-up', 0.3), { 'mouth-corner-puller': 0.62, 'mouth-elevation': 0.15, 'mouth-open': 0.06 }),
  shock: mix(both('eye-*-opened-up', 0.85), both('eyebrows-*-up', 0.95), { 'mouth-open': 0.55, 'mouth-retraction': 0.1 }),
  scream: mix(both('eye-*-opened-up', 0.6), both('eyebrows-*-inner-up', 0.9), both('eyebrows-*-up', 0.4), { 'mouth-open': 1.0, 'mouth-retraction': 0.45 }),
  determined: mix(both('eyebrows-*-down', 0.65), both('eye-*-slit', 0.32), { 'mouth-compression': 0.55, 'mouth-corner-puller': 0.08 }),
  disgust: mix(both('nose-*-elevation', 0.85), both('eyebrows-*-down', 0.55), both('eye-*-slit', 0.45), { 'mouth-upward-retraction': 0.55, 'mouth-depression': 0.25 }),
  dizzy: mix({ 'eye-left-closure': 0.5, 'eye-right-slit': 0.55, 'eyebrows-left-inner-up': 0.7, 'eyebrows-right-up': 0.45, 'mouth-open': 0.22, 'mouth-depression': 0.3 }),
  pain: mix(both('eye-*-closure', 0.75), both('eyebrows-*-inner-up', 0.95), both('nose-*-elevation', 0.4), { 'mouth-retraction': 0.7, 'mouth-open': 0.25 }),
  asleep: mix(both('eye-*-closure', 1), both('eyebrows-*-inner-up', 0.25)),
  furious: mix(both('eyebrows-*-down', 1), both('eye-*-opened-up', 0.35), both('nose-*-elevation', 0.45), { 'mouth-compression': 0.5, 'mouth-depression': 0.45 }),
  disbelief: mix(both('eye-*-opened-up', 1), both('eyebrows-*-up', 0.9), { 'mouth-open': 0.3, 'mouth-depression': 0.35 }),
  confused: mix({ 'eye-left-slit': 0.45, 'eye-right-slit': 0.15, 'eyebrows-left-down': 0.55, 'eyebrows-right-up': 0.95, 'mouth-open': 0.14, 'mouth-depression': 0.35 }),
  smug: mix(both('eye-*-slit', 0.42), { 'eyebrows-left-up': 0.6, 'eyebrows-right-down': 0.3, 'mouth-corner-puller': 0.38, 'mouth-pursing': 0.12 }),
};

/** mouth shapes for lip sync (names used by public/audio/visemes.json) */
export const VISEMES: Record<string, W> = {
  closed: {},
  m: { 'mouth-compression': 0.85 },
  f: { 'mouth-compression': 0.35, 'mouth-upward-retraction': 0.25, 'mouth-open': 0.06 },
  t: { 'mouth-open': 0.16, 'mouth-retraction': 0.2 },
  r: { 'mouth-open': 0.3 },
  u: { 'mouth-pursing': 0.95, 'mouth-open': 0.22 },
  e: { 'mouth-open': 0.36, 'mouth-retraction': 0.35, 'mouth-corner-puller': 0.15 },
  a: { 'mouth-open': 0.5, 'mouth-retraction': 0.12 },
  A: { 'mouth-open': 0.92, 'mouth-retraction': 0.25, 'mouth-upward-retraction': 0.2 },
  AA: { 'mouth-open': 1, 'mouth-retraction': 0.5, 'mouth-upward-retraction': 0.35, 'nose-left-elevation': 0.5, 'nose-right-elevation': 0.5 },
};

interface Target {
  mesh: THREE.Mesh;
  dict: Record<string, number>;
}

export class FaceRig {
  talking = false;
  expr: Expression = 'neutral';
  /** extra weights layered on top (e.g. effort while lifting) */
  extra: W = {};
  /** lip sync: while set, it owns every mouth shape */
  mouth: W | null = null;
  private targets: Target[] = [];
  private names: string[] = [];
  private cur: W = {};
  private exprTimer = 0;
  private blinkT = 2;
  private blink = 0;
  private talkPhase = 0;
  private time = 0;

  bind(meshes: THREE.Mesh[]) {
    const set = new Set<string>();
    for (const m of meshes) {
      if (!m.morphTargetDictionary || !m.morphTargetInfluences) continue;
      this.targets.push({ mesh: m, dict: m.morphTargetDictionary });
      for (const k of Object.keys(m.morphTargetDictionary)) set.add(k);
    }
    this.names = [...set];
    for (const n of this.names) this.cur[n] = 0;
  }

  get morphNames() {
    return this.names;
  }

  set(expr: Expression, duration = 1.6) {
    this.expr = expr;
    this.exprTimer = duration;
  }

  update(dt: number) {
    this.time += dt;
    if (this.exprTimer > 0) {
      this.exprTimer -= dt;
      if (this.exprTimer <= 0) this.expr = 'neutral';
    }
    // blinking (randomised, sometimes a double blink)
    this.blinkT -= dt;
    if (this.expr === 'asleep') this.blinkT = 0.6;
    if (this.blinkT <= 0) {
      this.blink = 0.16;
      this.blinkT = Math.random() < 0.18 ? 0.28 : 1.8 + Math.random() * 3.2;
    }
    let blinkW = 0;
    if (this.blink > 0) {
      this.blink -= dt;
      const k = 1 - Math.abs(this.blink / 0.16 - 0.5) * 2;
      blinkW = Math.max(0, Math.min(1, k * 1.6));
    }
    const want: W = {};
    for (const n of this.names) want[n] = 0;
    const base = EXPR[this.expr];
    for (const k in base) want[k] = base[k];
    for (const k in this.extra) want[k] = Math.max(want[k] ?? 0, this.extra[k]);
    // subtle idle life: tiny brow drift
    want['eyebrows-left-up'] = (want['eyebrows-left-up'] ?? 0) + Math.max(0, Math.sin(this.time * 0.7)) * 0.05;
    want['eyebrows-right-up'] = (want['eyebrows-right-up'] ?? 0) + Math.max(0, Math.sin(this.time * 0.7 + 0.4)) * 0.05;
    if (this.talking) {
      this.talkPhase += dt * (9 + Math.sin(this.time * 2.3) * 3);
      const syl = Math.max(0, Math.sin(this.talkPhase)) * (0.55 + 0.45 * Math.sin(this.talkPhase * 0.37 + 1));
      want['mouth-open'] = Math.max(want['mouth-open'] ?? 0, 0.08 + syl * 0.42);
      want['mouth-pursing'] = (want['mouth-pursing'] ?? 0) + Math.max(0, Math.sin(this.talkPhase * 0.61)) * 0.15;
    }
    if (this.mouth) {
      for (const n of this.names) if (n.startsWith('mouth')) want[n] = 0;
      for (const n in this.mouth) want[n] = Math.max(want[n] ?? 0, this.mouth[n]);
    }
    const k = 1 - Math.exp(-14 * dt), km = this.mouth ? 1 - Math.exp(-26 * dt) : k;
    for (const n of this.names) this.cur[n] += ((want[n] ?? 0) - this.cur[n]) * (n.startsWith('mouth') ? km : k);
    const lb = Math.max(this.cur['eye-left-closure'] ?? 0, blinkW);
    const rb = Math.max(this.cur['eye-right-closure'] ?? 0, blinkW);
    for (const t of this.targets) {
      const inf = t.mesh.morphTargetInfluences!;
      for (const n in t.dict) {
        let v = this.cur[n] ?? 0;
        if (n === 'eye-left-closure') v = lb;
        else if (n === 'eye-right-closure') v = rb;
        else if (blinkW > 0 && (n === 'eye-left-opened-up' || n === 'eye-right-opened-up')) v *= 1 - blinkW;
        inf[t.dict[n]] = Math.min(1, v);
      }
    }
  }
}
