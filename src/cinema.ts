import * as THREE from 'three';
import type { Game } from './game';
import { Father } from './father';
import { clamp, lerp, smooth, v3 } from './util';
import { VISEMES } from './face';

/**
 * The opening scene, played by the real characters in the real room:
 * The player snores in the mess → his father walks in → "FĂ CURAT, MĂĂĂ!" → the player gets out of bed → title → gameplay.
 * One continuous clock drives cameras, clips, light, sound and lip sync.
 */
interface Cam { t: number; from: V; to: V; look: V; look2?: V; fov?: number; fov2?: number; shake?: number }
type V = THREE.Vector3 | (() => THREE.Vector3);
const at = (v: V) => (typeof v === 'function' ? v() : v);

const BED = v3(-2.62, 0.585, -1.42); // The player's hips while lying
const EDGE = v3(-2.12, 0, -1.3);
const STAND = v3(-1.7, 0, -1.3);
const PAPA = v3(-1.42, 0, -0.42);
const DOORWAY = v3(-1.65, 0, 1.95);
const HEADV = v3(-2.62, 0.78, -2.1);

export const T = { steps: 11.2, open: 14.0, enter: 14.9, sw: 16.9, look: 17.7, walk: 23.5, shout: 26.6, wake: 29.1, point: 32.6, edge: 34.4, stand: 37.2, shake: 38.6, leave: 41.0, slam: 44.4, around: 43.4, sting: 45.6, title: 46.6, glide: 51.2, end: 53.2 };

export class Intro {
  t = 0;
  done = false;
  private fired = new Set<string>();
  private cams: Cam[];
  private black: HTMLElement;
  private camEnd: { p: THREE.Vector3; q: THREE.Quaternion; fov: number } | null = null;
  private speech: { actor: 'papa' | 'player'; cue: [number, string][]; start: number } | null = null;
  private bub = 0;
  private snore: { stop: () => void } | null = null;
  private baseFov: number;
  private red = 0;
  private hinge = 0;
  private hingeTo = 0;

  constructor(private g: Game, public papa: Father) {
    this.baseFov = g.camera.fov;
    this.black = document.createElement('div');
    this.black.style.cssText = 'position:absolute;inset:0;background:#000;z-index:4;pointer-events:none;opacity:1';
    document.getElementById('ui')!.appendChild(this.black);
    g.scene.add(papa.root);
    papa.root.position.set(-1.65, 0, 3.5);
    papa.root.rotation.y = Math.PI;
    papa.root.visible = false;
    papa.onStep = (n) => this.step(n, 1);
    const c = g.char;
    c.root.position.copy(BED);
    c.root.rotation.y = 0;
    c.playCine('sleep', { loop: true, blend: 0 });
    c.face.set('asleep', 999);
    g.room.setMorning(1);
    g.room.setCeiling(false);
    g.room.showHall(true);
    const ph = () => papa.head(), ah = () => g.headPos();
    const fwdP = (d: number, side = 0, h = 0) => () => { const a = papa.root.rotation.y; return ph().add(v3(Math.sin(a) * d + Math.cos(a) * side, h, Math.cos(a) * d - Math.sin(a) * side)); };
    this.cams = [
      // --- scene 1: the crime scene
      { t: 0, from: v3(2.5, 1.55, 1.25), to: v3(1.75, 1.2, 1.15), look: v3(1.0, 0.78, 0.2), look2: v3(0.9, 0.8, -0.9), fov: 42 },
      { t: 4.4, from: v3(0.15, 0.42, 1.7), to: v3(-0.95, 0.34, 1.0), look: v3(-1.4, 0.12, 0.0), look2: v3(-1.75, 0.3, -1.1), fov: 48 },
      { t: 8.2, from: v3(-1.55, 1.55, -0.55), to: v3(-2.05, 1.32, -1.35), look: v3(-2.6, 0.62, -1.5), look2: HEADV, fov: 46, fov2: 38 },
      // --- scene 2: footsteps. the door. him.
      { t: 13.0, from: v3(-1.15, 0.62, 0.3), to: v3(-1.3, 0.75, 0.0), look: v3(-1.7, 1.12, 2.5), look2: v3(-1.62, 1.3, 2.0), fov: 46, fov2: 47 },
      { t: 17.4, from: fwdP(0.95, 0.12, -0.05), to: fwdP(0.78, 0.08, -0.02), look: ph, fov: 36 },
      { t: 19.5, from: v3(-1.6, 1.62, 1.75), to: v3(-1.6, 1.62, 1.75), look: v3(-3.2, 0.5, -0.8), look2: v3(1.5, 0.55, -0.6), fov: 56 },
      { t: 21.4, from: fwdP(1.35, -0.25, -0.1), to: fwdP(1.1, -0.2, -0.06), look: () => ph().add(v3(0, -0.12, 0)), fov: 40 },
      { t: 23.5, from: () => papa.root.position.clone().add(v3(0.34, 0.2, -0.86)), to: () => papa.root.position.clone().add(v3(0.2, 0.24, -1.05)), look: () => papa.root.position.clone().add(v3(0, 0.16, -0.05)), fov: 44 },
      { t: 25.4, from: v3(-3.3, 0.98, -2.28), to: v3(-3.18, 0.94, -2.3), look: v3(-1.75, 1.12, -0.8), look2: () => ph().add(v3(-0.4, -0.2, 0)), fov: 52 },
      // --- scene 3: the line
      { t: 27.0, from: fwdP(0.92, 0.1, -0.12), to: fwdP(0.5, 0.05, -0.05), look: ph, fov: 40, fov2: 47, shake: 1 },
      { t: 29.0, from: v3(-1.5, 1.35, -0.75), to: v3(-1.72, 1.3, -0.92), look: v3(-2.58, 0.95, -1.75), look2: () => ah().add(v3(0, -0.1, 0)), fov: 46, fov2: 40 },
      { t: 32.5, from: v3(-3.35, 1.72, -2.2), to: v3(-3.3, 1.66, -2.15), look: v3(-1.5, 1.12, -0.4), look2: v3(-0.9, 1.05, -0.2), fov: 54 },
      { t: 34.9, from: v3(-0.72, 1.12, -2.2), to: v3(-0.62, 1.34, -2.12), look: v3(-1.95, 0.78, -1.05), look2: v3(-1.68, 1.12, -0.95), fov: 56 },
      { t: 38.6, from: v3(-2.32, 1.56, -0.92), to: v3(-2.24, 1.56, -0.88), look: ph, fov: 34 },
      // --- scene 4: alone with the final boss
      { t: 41.0, from: v3(-2.55, 1.72, -2.1), to: v3(-2.5, 1.68, -2.0), look: v3(-1.5, 1.0, 1.6), look2: v3(-1.62, 1.0, 2.2), fov: 52 },
      { t: 44.8, from: v3(-0.62, 1.42, -0.62), to: v3(-0.8, 1.5, -0.74), look: () => ah().add(v3(0, -0.06, 0)), fov: 40 },
      { t: 46.4, from: v3(1.2, 1.7, 0.9), to: v3(2.9, 2.35, 2.05), look: v3(-1.2, 0.85, -0.7), look2: v3(-0.9, 0.55, -0.5), fov: 50, fov2: 58 },
    ];
  }

  private once(id: string, t: number, fn: () => void) {
    if (this.t >= t && !this.fired.has(id)) { this.fired.add(id); fn(); }
  }
  private step(n: number, vol: number, far = false) { this.g.audio.clip('slipper_' + ((n + Math.floor(Math.random() * 2)) % 3), vol * (far ? 0.6 : 0.75), far ? 700 : 0); }
  private speak(actor: 'papa' | 'player', file: string, key: string, ro: string, en: string, vol = 1) {
    this.g.audio.clip(file, vol);
    this.speech = { actor, cue: this.g.audio.visemes[key] ?? [[0, 'a'], [0.4, 'closed']], start: this.t };
    this.g.hud.caption(ro, en);
  }

  update(dt: number) {
    const g = this.g, c = g.char, p = this.papa, hud = g.hud;
    this.t += dt;
    const t = this.t;

    // black → first light
    this.black.style.opacity = String(1 - smooth(clamp((t - 0.6) / 2, 0, 1)));

    // ---------------- cues
    for (const s of [0.7, 5.1, 9.5]) this.once('sn' + s, s, () => (this.snore = g.audio.clip('snore', t < 8 ? 0.55 : 0.85)));
    this.once('cs', 1.6, () => hud.caption('Sfor... sfor...', '♪ peaceful snoring'));
    this.once('cs2', 4.2, () => hud.caption(null));
    for (let i = 0; i < 6; i++) this.once('st' + i, T.steps + i * 0.5, () => this.step(i, 0.35 + i * 0.12, true));
    this.once('vis', 13.2, () => { p.root.visible = true; p.root.position.set(-1.65, 0, 3.18); p.face.set('furious', 999); });
    this.once('open', T.open, () => { p.play('door', 0.1, 0.05); g.audio.clip('door_open', 1); });
    this.once('open2', T.open + 0.38, () => { this.hingeTo = 1.72; });
    this.once('bump', T.open + 0.72, () => { g.audio.clip('slipper_0', 0.7, 400); g.effects.dust(v3(-2.1, 0.1, 1.6), 14); });
    this.once('enter', T.enter, () => { this.snore?.stop(); p.walk([v3(-1.65, 0, 2.3), DOORWAY], 1.05, () => p.play('idle', 0, 0.35)); });
    this.once('sw', T.sw - 0.45, () => p.play('door', 0.0, 0.25));
    this.once('sw2', T.sw, () => { g.room.setCeiling(true); g.audio.play('squeak', 0.6); });
    this.once('look', T.look, () => { p.play('look', 0, 0.35); p.face.set('disbelief', 999); });
    this.once('ce', 21.5, () => this.speak('papa', 'tata_ce_i_asta', 'ce_i_asta', 'TATA: — Ce-i asta?!', '“What IS this?!”', 0.95));
    this.once('ce2', 23.3, () => hud.caption(null));
    this.once('walk', T.walk, () => { p.face.set('furious', 999); p.walk([v3(-1.6, 0, 1.2), v3(-1.5, 0, 0.3), PAPA], 1.38, () => p.play('idle', 0, 0.3)); });
    this.once('snA', 25.5, () => (this.snore = g.audio.clip('snore', 0.8)));
    this.once('shout', T.shout, () => { p.play('shout', 0, 0.22); p.face.set('furious', 999); });
    this.once('voice', T.shout + 0.43, () => { this.snore?.stop(); this.speak('papa', 'tata_fa_curat', 'fa_curat', 'TATA: — FĂ CURAT, MĂĂĂ!', '“CLEAN UP, MAAAN!”', 1.25); hud.root.classList.add('shout'); });
    this.once('wake', T.wake, () => { c.playCine('wake', { blend: 0.08 }); c.face.set('shock', 999); g.effects.puff(v3(-2.62, 0.75, -1.9), '#cfc7b5', 9); g.audio.play('boing'); });
    this.once('conf', T.wake + 1.2, () => { c.playCine('sit_confused', { loop: true, blend: 0.35 }); c.face.set('confused', 999); hud.root.classList.remove('shout'); });
    this.once('aa', T.wake + 0.95, () => this.speak('player', 'player_aa', 'player_aa', 'TU: — Ăă?...', '“Uh?...”', 0.8));
    this.once('ce3', T.wake + 1.9, () => this.speak('player', 'player_ce', 'player_ce', 'TU: — Ce?', '“What?”', 0.8));
    this.once('un', T.wake + 2.6, () => this.speak('player', 'player_unde', 'player_unde', 'TU: — Unde?!', '“Where?!”', 0.8));
    this.once('point', T.point, () => { p.play('point', 0, 0.3); hud.caption(null); g.audio.play('whoosh', 0.5); });
    this.once('edge', T.edge, () => { c.playCine('bed_edge', { blend: 0.3 }); c.face.set('pain', 1.4); });
    this.once('sad', T.edge + 1.6, () => c.face.set('dizzy', 999));
    this.once('stand', T.stand, () => c.playCine('bed_stand', { blend: 0.2 }));
    this.once('shake', T.shake, () => { p.play('shake', 0, 0.3); p.face.set('disgust', 999); });
    this.once('leave', T.leave, () => { p.face.set('furious', 999); p.walk([v3(-1.5, 0, 0.3), v3(-1.62, 0, 1.3), v3(-1.65, 0, 2.4), v3(-1.65, 0, 3.3)], 1.4); });
    this.once('close', T.slam - 0.32, () => (this.hingeTo = 0));
    this.once('slam', T.slam, () => { g.audio.clip('door_slam', 1); p.root.visible = false; this.bub = 0.35; g.effects.dust(v3(-1.65, 1.9, 2.4), 10); });
    this.once('around', T.around, () => { c.playCine('look_mess', { blend: 0.35, speed: 1.35 }); c.face.set('confused', 2.2); });
    this.once('det', 46.2, () => c.face.set('shock', 1.4));
    this.once('sting', T.sting, () => { g.audio.setMusic('off'); g.audio.clip('sting', 1.05); });
    this.once('t1', T.title, () => hud.titleCard('', 'ROOM CLEANING SIMULATOR', ''));
    this.once('t2', T.title + 2.1, () => { hud.titleCard('', 'ROOM CLEANING SIMULATOR', 'THE FINAL BOSS', true); c.stopCine(); c.face.set('determined', 6); this.bub = 0.25; });
    this.once('glide', T.glide, () => {
      hud.titleCard(null);
      hud.cinema(false);
      this.settle();
      this.camEnd = { p: g.camera.position.clone(), q: g.camera.quaternion.clone(), fov: g.camera.fov };
    });

    // ---------------- light: grey dawn → he hits the switch
    g.room.setMorning(1 - smooth(clamp((t - T.sw) / 0.18, 0, 1)));

    // ---------------- the player: bed → edge → feet
    if (t < T.glide) {
      const e = t - T.edge, s = t - T.stand, r = c.root;
      if (e < 0) { r.position.copy(BED); r.rotation.y = 0; }
      else if (s < 0) {
        const k = smooth(clamp((e - 0.25) / 0.9, 0, 1));
        r.position.lerpVectors(BED, EDGE, k);
        r.rotation.y = lerp(0, Math.PI / 2, smooth(clamp(e / 1.05, 0, 1)));
      } else {
        const k = smooth(clamp((s - 0.4) / 0.75, 0, 1));
        r.position.lerpVectors(EDGE, STAND, k);
        const f = smooth(clamp((t - T.leave - 0.6) / 1.4, 0, 1)); // turns to watch him go, then faces the room
        r.rotation.y = lerp(Math.PI / 2, 1.0, f);
      }
    }

    // ---------------- father
    if (p.root.visible) {
      const bed = c.headWorld;
      p.lookAt = t > T.sw - 0.3 && t < T.look + 0.2 ? v3(-1.2, 1.0, -0.5) : t > 25 && t < T.point && t > T.walk + 1.5 ? bed : t > T.point + 2.4 && t < T.leave ? bed : null;
      if (!p.walking) {
        if (t > T.sw - 0.7 && t < T.sw + 0.35) p.turn(Math.PI - 0.62, dt, 6);
        else if (t < T.walk && t > T.enter) p.turn(Math.PI, dt, 5);
        else if (t > T.walk + 1 && t < T.leave) { const q = p.root.position; p.turn(Math.atan2(-2.45 - q.x, -1.75 - q.z), dt, 6); }
      }
      p.update(dt);
    }

    // ---------------- door on its hinge
    this.hinge += (this.hingeTo - this.hinge) * (1 - Math.exp(-(this.hingeTo > 0 ? 9 : 11) * dt));
    g.room.frontDoor.rotation.y = this.hinge;

    // he goes properly red while shouting
    this.red += ((this.speech?.actor === 'papa' && t > T.shout && t < T.wake + 1 ? 1 : 0) - this.red) * (1 - Math.exp(-3 * dt));
    p.blush(this.red);

    // ---------------- lip sync: visemes read from the synthesis script's own timing
    this.lips();

    // ---------------- camera
    this.camera(dt);
    if (t >= T.end) this.finish();
  }

  private lips() {
    const s = this.speech;
    const papa = this.papa.face, player = this.g.char.face;
    // snoring opens his mouth
    if (this.t < T.wake) { const b = ((this.t - 0.7) % 4.4) / 4.4; player.mouth = { 'mouth-open': 0.1 + 0.16 * Math.max(0, Math.sin(b * Math.PI * 2 * 1.0)), 'nose-left-elevation': 0.2, 'nose-right-elevation': 0.2 }; }
    else if (s?.actor !== 'player') player.mouth = null;
    if (!s) { papa.mouth = null; return; }
    const u = this.t - s.start, f = s.actor === 'papa' ? papa : player;
    let i = 0;
    while (i < s.cue.length - 1 && s.cue[i + 1][0] <= u) i++;
    f.mouth = VISEMES[s.cue[i][1]] ?? VISEMES.closed;
    if (u > s.cue[s.cue.length - 1][0] + 0.25) { f.mouth = null; this.speech = null; }
  }

  private camera(dt: number) {
    const cam = this.g.camera, t = this.t;
    if (this.camEnd) {
      // one continuous move into the gameplay camera
      const k = smooth(smooth(clamp((t - T.glide) / (T.end - T.glide), 0, 1)));
      this.g.updateCamera(dt);
      const p = cam.position.clone(), q = cam.quaternion.clone();
      cam.position.lerpVectors(this.camEnd.p, p, k);
      cam.quaternion.slerpQuaternions(this.camEnd.q, q, k);
      this.setFov(lerp(this.camEnd.fov, this.baseFov, k));
      return;
    }
    let i = 0;
    while (i < this.cams.length - 1 && this.cams[i + 1].t <= t) i++;
    const s = this.cams[i], next = this.cams[i + 1]?.t ?? T.glide;
    const u = clamp((t - s.t) / (next - s.t), 0, 1), k = u * u * (3 - 2 * u) * 0.6 + u * 0.4;
    cam.position.lerpVectors(at(s.from), at(s.to), k);
    const look = at(s.look).clone().lerp(at(s.look2 ?? s.look), k);
    this.bub = Math.max(0, this.bub - dt * 0.6);
    const loud = s.shake && this.speech && t > T.shout + 1.4 ? 1 : 0;
    const a = 0.0035 + loud * 0.012 + this.bub * 0.05, w = 1 + (loud + this.bub * 3) * 9; // breathing hand-held camera; the shout rattles it
    look.x += Math.sin(t * 1.3 * w) * a; look.y += Math.sin(t * 1.7 * w + 1) * a;
    cam.lookAt(look);
    this.setFov(lerp(s.fov ?? 50, s.fov2 ?? s.fov ?? 50, k));
  }
  private setFov(f: number) { const c = this.g.camera; if (Math.abs(c.fov - f) > 1e-3) { c.fov = f; c.updateProjectionMatrix(); } }

  /** hand the real player body over at the place where the player now stands */
  private settle() {
    const g = this.g;
    g.placePlayer(STAND.x, STAND.z, 1.0);
    g.char.stopCine();
  }
  skip() { this.g.audio.stopClips(); this.settle(); this.finish(); }
  private finish() {
    if (this.done) return;
    this.done = true;
    const g = this.g;
    this.setFov(this.baseFov);
    this.black.remove();
    g.hud.caption(null);
    g.hud.titleCard(null);
    g.hud.root.classList.remove('shout');
    g.char.face.mouth = null;
    g.char.face.set('neutral', 0.1);
    g.scene.remove(this.papa.root);
    g.room.setMorning(0);
    g.room.setCeiling(true);
    g.room.showHall(false);
    g.room.frontDoor.rotation.y = 0;
  }
}
