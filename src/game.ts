import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { has } from './net';
import { Physics, GROUP } from './physics';
import { Room, ROOM, Slot } from './room';
import { Item, Kind, createItem, createGhost, HINT, isTech, VALUABLE } from './items';
import { Character, AnimInput, Celebration } from './character';
import { gripFor, basketGrip, localBox } from './grips';
import { Effects } from './effects';
import { AudioSys, Sfx } from './audio';
import { Input } from './input';
import { HUD, Settings, Difficulty, AchievementDef, ObjectiveView } from './hud';
import { DustBoss } from './boss';
import { GrimeSurface } from './grime';
import { LINES } from './lines';
import { Father } from './father';
import { Intro, T as CUT } from './cinema';
import { PRESETS, type Preset } from './quality';
import { loadPBR } from './pbr';
import { gradePass } from './grade';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { clamp, damp, dampAngle, lerp, pick, rand, easeInOut, v3 } from './util';
import type { Expression } from './face';

type State = 'menu' | 'cutscene' | 'playing' | 'paused' | 'victory';

export const CLIPS = has(['snore', 'slipper_0', 'slipper_1', 'slipper_2', 'door_open', 'door_slam', 'tata_ce_i_asta', 'tata_fa_curat', 'player_aa', 'player_ce', 'player_unde', 'sting']);

interface Shot {
  dur: number;
  from: THREE.Vector3 | (() => THREE.Vector3);
  to: THREE.Vector3 | (() => THREE.Vector3);
  lookFrom: THREE.Vector3 | (() => THREE.Vector3);
  lookTo: THREE.Vector3 | (() => THREE.Vector3);
  caption?: string;
  title?: [string, string, string];
  onStart?: () => void;
  timeScale?: number;
}

interface Tween {
  t: number;
  dur: number;
  update: (k: number) => void;
  done?: () => void;
}

const DIFF = {
  easy: { slip: 0.15, bossHp: 60, bossSpeed: 0.65, socks: 1, rate: 1.5, combo: 8, bossAt: 0.35, label: 'EASY' },
  normal: { slip: 0.35, bossHp: 100, bossSpeed: 1, socks: 2, rate: 1, combo: 6, bossAt: 0.3, label: 'NORMAL' },
  hard: { slip: 0.6, bossHp: 160, bossSpeed: 1.4, socks: 3, rate: 0.75, combo: 4.5, bossAt: 0.25, label: 'HARD' },
};

export const ACHIEVEMENTS: AchievementDef[] = [
  { id: 'sock', name: 'Sock Destroyer', desc: 'Put 5 socks in the laundry basket', icon: '🧦' },
  { id: 'vacuum', name: 'Professional Vacuum Operator', desc: 'Vacuum for 30 seconds in total', icon: '🌀' },
  { id: 'floor', name: 'The Floor Exists?!', desc: 'Vacuum the entire floor', icon: '🪵' },
  { id: 'pizza', name: 'Pizza Box Archaeologist', desc: 'Dispose of every pizza box (even the one under the bed)', icon: '🍕' },
  { id: 'certified', name: 'Certified Room Cleaner', desc: 'Reach 100% cleanliness', icon: '🏅' },
  { id: 'impossible', name: 'Mission Impossible Completed', desc: 'Finish on HARD or in under 10 minutes', icon: '🕶️' },
  { id: 'trick', name: 'Nothing But Bin', desc: 'Throw garbage into the bin from 3+ meters', icon: '🏀' },
  { id: 'yeet', name: 'Olympic Yeeter', desc: 'Throw something at full power', icon: '💨' },
  { id: 'boss', name: 'Dust Bunny Slayer', desc: 'Defeat Sir Dustalot the Unwashed', icon: '⚔️' },
  { id: 'ragdoll', name: 'Professional Faller', desc: 'Ragdoll 5 times', icon: '🤸' },
  { id: 'slip', name: 'Sock Surfer', desc: 'Slip on a sock', icon: '🏄' },
  { id: 'combo', name: 'Clean Streak', desc: 'Reach a x3 combo', icon: '🔥' },
  { id: 'basket', name: 'Laundry Logistics', desc: 'Carry the laundry basket somewhere new', icon: '🧺' },
  { id: 'lights', name: 'Stealth Cleaner', desc: 'Turn off the ceiling light', icon: '💡' },
  { id: 'drama', name: 'Dramatic Gamer Cave', desc: 'Close the curtains on both windows', icon: '🎭' },
  { id: 'rgb', name: 'RGB Enjoyer', desc: 'Switch the PC lighting mode', icon: '🌈' },
  { id: 'inspect', name: 'Photo Mode Pro', desc: 'Admire yourself in inspect mode (I)', icon: '📸' },
  { id: 'technician', name: 'Senior IT Specialist', desc: 'Organize the whole tech workshop', icon: '🖥️' },
  { id: 'wizard', name: 'Cable Management Wizard', desc: 'Put every cable in the crate', icon: '🔌' },
  { id: 'electrician', name: 'Electrician (Self-Taught)', desc: 'Use the light switch, desk lamp and TV', icon: '🔌' },
];

/** strength of the captured room reflections / ambient bounce */
const ENV = 0.85;

const PAUSE_QUIPS = ['The mess is patiently waiting.', 'The socks are multiplying while you rest.', 'Sir Dustalot is plotting.', 'Even the pizza box needs a break.'];

export class Game {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  composer!: EffectComposer;
  gtao!: GTAOPass;
  renderPass!: RenderPass;
  bloom!: UnrealBloomPass;
  grade!: ReturnType<typeof gradePass>;
  private probe: THREE.WebGLRenderTarget | null = null;
  private pmrem!: THREE.PMREMGenerator;
  probeDirty = 2;
  audio = new AudioSys();
  input: Input;
  hud: HUD;
  envTex: THREE.Texture;

  // world (rebuilt on restart)
  scene!: THREE.Scene;
  physics!: Physics;
  room!: Room;
  items: Item[] = [];
  chair!: Item;
  char!: Character;
  body!: CANNON.Body;
  effects!: Effects;
  boss!: DustBoss;
  ghosts: { slot: Slot; kind: Kind; mesh: THREE.Object3D }[] = [];
  pingMarkers: THREE.Mesh[] = [];
  targetRing!: THREE.Mesh;

  state: State = 'menu';
  difficulty: Difficulty = 'normal';
  sandbox = false;
  get D() { return DIFF[this.difficulty]; }

  // player / camera
  yaw = Math.PI;
  pitch = 0.25;
  basketCarry = false;
  basketFrom: THREE.Vector3 | null = null;
  /** inspect / photo mode: free orbit around the player (or what he holds), movement paused */
  inspect = false;
  inspectDist = 1.6;
  camDist = 3.2;
  camDistTarget = 3.2;
  fps = false;
  facing = Math.PI;
  hvel = new THREE.Vector3();
  grounded = true;
  wasGrounded = true;
  prevVy = 0;
  crouch = false;
  held: Item | null = null;
  rmbT = 0;
  charge = 0;
  throwT = 0;
  pickupT = 0;
  celebrate: Celebration | null = null;
  celebrateT = 0;
  controlLock = 0;
  ragdollT = 0;
  pivot = new THREE.Vector3();
  timeScale = 1;
  timeScaleTarget = 1;
  slowmoT = 0;
  stepT = 0;
  using = false;
  scrubbing = false;
  scrubBed = false;
  doorT = 0;
  workFrac: number | null = null;

  // progression
  time = 0;
  score = 0;
  combo = 1;
  bestCombo = 1;
  lastClean = -99;
  achievements = new Set<string>();
  completedObjectives = new Set<string>();
  counters = { socks: 0, pizza: 0, slips: 0, ragdolls: 0, vacuumTime: 0, garbage: 0, clothes: 0 };
  totals = { garbage: 0, dirty: 0, folded: 0, pizza: 0 };
  sockRespawns = 0;
  sockTimer = 80;
  mysterySock: Item | null = null;
  idleLineT = 30;
  lastSlip = -10;
  bossTriggered = false;
  victoryDone = false;
  cleanliness = 0;
  objectives: ObjectiveView[] = [];
  suckedSocks: { item: Item; t: number }[] = [];
  dirtyCaseT = -10;
  saidOnce = new Set<string>();
  stinkT = 0;
  pingT = 0;
  lowGrav = false;
  noRender = false;
  /** QA: the main loop stands still (debugStep still works) */
  frozen = false;

  // cutscene
  shots: Shot[] = [];
  shotIdx = 0;
  shotT = 0;
  onCutsceneEnd: (() => void) | null = null;
  orbitT = 0;
  tweens: Tween[] = [];
  raycaster = new THREE.Raycaster();
  lastFrame = performance.now();
  fpsCounter = { frames: 0, t: 0, fps: 60 };

  constructor(container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    RectAreaLightUniformsLib.init();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.AgXToneMapping;
    this.renderer.toneMappingExposure = 1.25;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.03, 60);
    const pmrem = (this.pmrem = new THREE.PMREMGenerator(this.renderer));
    this.envTex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.input = new Input(this.renderer.domElement);
    this.hud = new HUD(document.getElementById('ui')!);
    try {
      const a = JSON.parse(localStorage.getItem('rcs_ach') || '[]');
      for (const x of a) this.achievements.add(x);
    } catch { /* ignore */ }
    this.hud.renderAchievements(ACHIEVEMENTS, this.achievements);
    this.wireHud();
    this.preset = this.hud.settings.preset in PRESETS ? this.hud.settings.preset : 'high';
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.Q.pixelRatio));
    this.buildWorld();
    window.addEventListener('resize', () => this.onResize());
    this.audio.onSpeak = (text, talking) => {
      this.char.face.talking = talking;
      if (talking) this.hud.subtitle(text);
    };
    this.applySettings(this.hud.settings);
    this.toMenu();
  }

  /**
   * First visit: the graphics driver has to compile every shader, which can take many seconds. Do it on its background threads,
   * so the page stays responsive and the loading bar keeps moving, then start the main loop.
   */
  async start(progress: (fraction: number) => void) {
    const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      const r = this.renderer, gl = r.getContext();
      gl.getExtension('KHR_parallel_shader_compile');
      this.scene.environment = this.envTex;
      type Program = { isReady(): boolean; usedTimes: number };
      const pass = async (from: number, to: number) => {
        r.setRenderTarget(this.composer.renderTarget1); // same output settings as the real frame
        r.compile(this.scene, this.camera);
        r.setRenderTarget(null);
        for (let i = 0; i < 3000; i++) {
          const all = (r.info.programs ?? []) as unknown as Program[], ready = all.filter((p) => p.isReady()).length;
          progress(from + (to - from) * (ready / Math.max(1, all.length)));
          if (ready === all.length) break;
          await nap(30);
        }
      };
      await pass(0, 0.75);
      // everything that first appears in the opening scene: Dad, his textures, the hallway
      if (Father.gltf) {
        this.father ??= new Father();
        const root = this.father.root;
        root.visible = true;
        this.room.showHall(true);
        this.scene.add(root);
        await pass(0.75, 0.95);
        root.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
          for (const t of [m?.map, m?.normalMap, m?.roughnessMap]) if (t) r.initTexture(t);
        });
        this.composer.render(0);
        await nap(0);
        this.scene.remove(root);
        this.room.showHall(false);
      }
      // starting a game rebuilds the room and drops its materials; keep the compiled programs for the new ones
      for (const p of (r.info.programs ?? []) as unknown as Program[]) p.usedTimes++;
      this.composer.render(0);
      progress(1);
    } catch (e) { console.warn('shader warm-up skipped', e); }
    this.loop();
  }

  // ------------------------------------------------------------------ setup
  private wireHud() {
    const h = this.hud;
    h.onStart = (d, sandbox) => {
      this.audio.init();
      this.buildWorld();
      this.startGame(d, sandbox, false);
    };
    h.onIntro = () => {
      this.audio.init();
      this.buildWorld();
      void this.playIntro(() => { this.buildWorld(); this.toMenu(); });
    };
    h.onSkip = () => { this.skipAsked = true; };
    h.onResume = () => this.resume();
    h.onRestart = () => {
      this.audio.init();
      this.buildWorld();
      this.startGame(this.difficulty, this.sandbox, true);
    };
    h.onMenu = () => {
      this.buildWorld();
      this.toMenu();
    };
    h.onSettings = (s) => this.applySettings(s);
    this.input.onLockChange = (locked) => {
      if (!locked && this.state === 'playing') this.pause();
    };
    this.input.onEscape = () => {
      if (this.state === 'playing') this.pause();
      else if (this.state === 'paused') this.resume();
    };
  }

  private applySettings(s: Settings) {
    if (this.room) this.room.guidance = s.guidance;
    if (s.preset !== this.preset) this.applyPreset(s.preset);
    this.audio.setVolume(s.vol);
    this.audio.setMusicVolume(s.music);
    this.audio.useTTS = s.tts;
    if (this.bloom) this.bloom.enabled = s.bloom;
    if (this.gtao) this.gtao.enabled = s.ao !== false;
  }

  merged: [number, number] = [0, 0];
  private shadowFull = 4;
  /** The sun's and the lamp's shadow maps take turns: every frame redraws one of them (once, not once per pass). */
  private scheduleShadows() {
    const n = ++this.room.frameNo, full = this.shadowFull > 0;
    if (full) this.shadowFull--;
    [this.room.sun, this.room.ceilingParts?.spot].forEach((l, i) => {
      if (!l?.shadow) return;
      l.shadow.autoUpdate = false;
      if (full || n % 2 === i) l.shadow.needsUpdate = true;
    });
    const h = this.room.hallLamp;
    if (h) { h.shadow.autoUpdate = false; if (full || this.room.hall.visible) h.shadow.needsUpdate = true; }
  }

  preset: Preset = 'high';
  get Q() { return PRESETS[this.preset]; }
  private applyPreset(p: Preset) {
    this.preset = p;
    const q = this.Q;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, q.pixelRatio));
    this.makeComposer();
    this.applyShadows();
    void loadPBR(q.tex, q.aniso);
  }
  private applyShadows() {
    this.shadowFull = 4;
    const q = this.Q;
    this.scene.traverse((o) => {
      const l = o as THREE.DirectionalLight & THREE.SpotLight;
      if (!l.isLight || !l.shadow || (!l.isDirectionalLight && !l.isSpotLight)) return;
      const size = l.isDirectionalLight ? q.sunShadow : q.lampShadow;
      l.castShadow = size > 0;
      if (size && l.shadow.mapSize.x !== size) {
        l.shadow.mapSize.set(size, size);
        l.shadow.map?.dispose();
        l.shadow.map = null as never;
      }
    });
  }

  /** Reflections of the real room: a cube render from the middle of the room, prefiltered for every roughness. */
  updateProbe() {
    const vis: THREE.Object3D[] = [this.char.root, this.char.stars, this.effects.normal.points, this.effects.glow.points, this.room.dustMotes];
    if (this.room.mirror) vis.push(this.room.mirror);
    const was = vis.map((o) => o.visible);
    vis.forEach((o) => (o.visible = false));
    const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: false });
    const cam = new THREE.CubeCamera(0.05, 60, rt);
    cam.position.set(0.4, 1.45, 0.9);
    this.scene.environment = this.probe ? this.probe.texture : this.envTex;
    this.scene.environmentIntensity = this.probe ? ENV : 0.3;
    const tm = this.renderer.toneMapping;
    this.renderer.toneMapping = THREE.NoToneMapping;
    cam.update(this.renderer, this.scene);
    this.renderer.toneMapping = tm;
    const next = this.pmrem.fromCubemap(rt.texture);
    this.probe?.dispose();
    this.probe = next;
    rt.dispose();
    this.scene.environment = next.texture;
    this.scene.environmentIntensity = ENV;
    vis.forEach((o, i) => (o.visible = was[i]));
  }

  private onResize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  private disposeWorld() {
    if (!this.scene) return;
    this.audio.vacuum(false);
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.geometry && !m.geometry.userData.shared) m.geometry.dispose();
    });
  }

  buildWorld() {
    this.disposeWorld();
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#9cc7f0');
    this.scene.environment = this.envTex;
    this.scene.environmentIntensity = 0.3;
    this.probe?.dispose();
    this.intro = null;
    this.probe = null;
    this.probeDirty = 2;
    this.physics = new Physics();
    this.room = new Room(this.scene, this.physics, { mirror: this.Q.mirror, debris: this.Q.debris });
    this.room.guidance = this.hud.settings.guidance;
    this.merged = this.room.mergeStatics();
    this.applyShadows();
    this.effects = new Effects(this.scene);
    this.char = new Character(this.physics);
    this.scene.add(this.char.root);
    this.scene.add(this.char.stars);
    this.char.face.talking = false;
    // player physics body
    this.body = new CANNON.Body({
      mass: 70,
      material: this.physics.playerMat,
      fixedRotation: true,
      linearDamping: 0,
      allowSleep: false,
      collisionFilterGroup: GROUP.PLAYER,
      collisionFilterMask: GROUP.STATIC | GROUP.ITEM | GROUP.BOSS,
    });
    this.body.addShape(new CANNON.Sphere(0.28), new CANNON.Vec3(0, 0, 0));
    this.body.addShape(new CANNON.Sphere(0.26), new CANNON.Vec3(0, 0.55, 0));
    this.body.addShape(new CANNON.Sphere(0.24), new CANNON.Vec3(0, 1.1, 0));
    this.body.position.set(-1.0, 0.3, 1.6);
    this.physics.world.addBody(this.body);
    this.yaw = Math.PI;
    this.facing = Math.PI;
    this.pitch = 0.25;
    this.char.root.position.set(-1.0, 0, 1.6);
    this.char.root.rotation.y = this.facing;
    this.held = null;
    this.basketCarry = false;
    this.inspect = false;
    this.furnitureUsed.clear();
    this.items = [];
    this.tweens = [];
    this.ghosts = [];
    this.suckedSocks = [];
    this.mysterySock = null;
    this.spawnItems();
    this.boss = new DustBoss(this.scene, this.physics, 100, 1);
    // aim ring shown under the target item
    this.targetRing = new THREE.Mesh(new THREE.RingGeometry(0.16, 0.2, 32), new THREE.MeshBasicMaterial({ color: '#7dffb0', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    this.targetRing.rotation.x = -Math.PI / 2;
    this.targetRing.visible = false;
    this.scene.add(this.targetRing);
    // ping markers
    this.pingMarkers = [];
    const cone = new THREE.ConeGeometry(0.07, 0.18, 12);
    for (let i = 0; i < 110; i++) {
      const m = new THREE.Mesh(cone, new THREE.MeshBasicMaterial({ color: '#ffe066', depthTest: false, transparent: true }));
      m.rotation.x = Math.PI;
      m.visible = false;
      m.renderOrder = 10;
      this.scene.add(m);
      this.pingMarkers.push(m);
    }
    if (!this.composer) this.makeComposer();
    else {
      this.renderPass.scene = this.scene;
      this.gtao.scene = this.scene;
    }
  }

  private makeComposer() {
    const q = this.Q, w = window.innerWidth, h = window.innerHeight, pr = this.renderer.getPixelRatio();
    this.composer?.dispose();
    this.gtao?.dispose();
    this.bloom?.dispose();
    this.composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: q.msaa }));
    this.composer.setPixelRatio(pr);
    this.composer.setSize(w, h);
    this.renderPass = new RenderPass(this.scene, this.camera);
    this.composer.addPass(this.renderPass);
    // ambient occlusion: contact shadows under furniture, in corners and between the player's fingers and held items
    this.gtao = new GTAOPass(this.scene, this.camera, w, h);
    this.gtao.updateGtaoMaterial({ radius: 0.32, distanceExponent: 1.4, thickness: 1.0, scale: 1.15, samples: q.aoSamples });
    this.gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 5, rings: 2, samples: q.aoSamples });
    this.gtao.blendIntensity = 0.9;
    this.composer.addPass(this.gtao);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.1, 0.45, 1.35);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = gradePass();
    this.composer.addPass(this.grade);
    this.bloom.enabled = this.hud.settings.bloom;
    this.gtao.enabled = this.hud.settings.ao !== false;
  }

  private add(kind: Kind, x: number, y: number, z: number, rot = new THREE.Euler(), variant = 0) {
    const it = createItem(kind, this.physics, v3(x, y, z), rot, variant);
    this.scene.add(it.mesh);
    this.items.push(it);
    if (isTech(kind)) this.addTechDirt(it);
    if (it.category === 'garbage') this.totals.garbage++;
    if (it.category === 'dirty' && !it.mysterious) this.totals.dirty++;
    if (it.category === 'clean') this.totals.folded++;
    if (kind === 'pizza') this.totals.pizza++;
    return it;
  }

  /** dust on PC cases and fans, fingerprints on loose screens */
  private addTechDirt(it: Item) {
    const R = this.room, E = (x: number, y: number) => new THREE.Euler(x, y, 0);
    const b = localBox(it.mesh), s = b.getSize(new THREE.Vector3()), v = it.variant % 3;
    const put = (n: string, g: 'case' | 'fan' | 'screen', w: number, h: number, p: THREE.Vector3, r: THREE.Euler) => it.grimes.push(R.addItemGrime(it.mesh, n, g, w, h, p, r));
    if (it.kind === 'pccase') {
      put(it.name + ' (top)', 'case', s.x - 0.03, 0.4, v3(0, b.max.y - (v === 2 ? -0.001 : 0.002), 0), E(-Math.PI / 2, 0));
      put(it.name + ' (side)', 'case', 0.4, s.y - 0.06, v3(v === 1 ? b.min.x + 0.0055 : v === 0 ? b.max.x + 0.001 : b.min.x - 0.001, 0, 0), E(0, v === 0 ? Math.PI / 2 : -Math.PI / 2));
      put(it.name + ' (fans)', 'fan', 0.15, v === 2 ? 0.13 : v === 1 ? 0.38 : 0.26, v3(0, v === 2 ? -0.13 : v === 1 ? 0.005 : 0.07, b.max.z + 0.002), E(0, 0));
    } else if (it.kind === 'fan') put(it.name, 'fan', 0.116, 0.116, v3(0, b.max.y + 0.0015, 0), E(-Math.PI / 2, 0));
    else if (it.kind === 'monitor') put('Spare monitor', 'screen', 0.52, 0.285, v3(0, b.max.y - 0.152, b.max.z + 0.001), E(0, 0));
    else if (it.kind === 'tv') put('Big television', 'screen', 0.94, 0.53, v3(0, b.max.y - 0.275, 0.0085), E(0, 0));
    else if (it.kind === 'crt') put('Prehistoric television', 'screen', 0.29, 0.22, v3(0, 0.055, b.max.z + 0.002), E(0, 0));
  }

  private spawnItems() {
    this.totals = { garbage: 0, dirty: 0, folded: 0, pizza: 0 };
    const E = (x = 0, y = 0, z = 0) => new THREE.Euler(x, y, z);
    const lie = (ry: number) => E(0, ry, Math.PI / 2);
    // garbage
    this.add('pizza', -2.35, 0.05, -1.0, E(0, 0.3, 0), 0).underBed = true;
    this.add('pizza', 0.35, 0.8, 0.15, E(0, -0.4, 0), 1);
    this.add('pizza', 1.55, 0.8, 0.55, E(0, 0.9, 0), 2);
    this.add('pizza', -0.98, 0.05, -0.62, E(0, 2.1, 0), 3);
    this.add('bottle', 1.0, 0.88, 0.1);
    this.add('bottle', -0.5, 0.06, 1.2, lie(0.4));
    this.add('bottle', 2.5, 0.06, -1.0, lie(1.9));
    this.add('bottle', -3.4, 0.66, 0.85);
    this.add('can', 0.9, 0.81, 0.62, E(), 0);
    this.add('can', 1.45, 0.83, -1.95, E(), 1);
    this.add('can', -1.2, 0.05, -1.6, lie(1), 2);
    this.add('can', 2.6, 0.05, 0.9, lie(2), 3);
    this.add('paper', -1.2, 0.06, -1.9, E(), 0);
    this.add('paper', -1.85, 0.06, -1.9, E(), 1);
    this.add('paper', -1.0, 0.06, -2.35, E(), 2);
    this.add('paper', 0.0, 0.06, -1.0, E(), 3);
    this.add('chips', 1.9, 0.8, 0.0, E(0, 0.5, 0), 0);
    this.add('chips', -2.1, 0.05, 1.3, E(0, 1.2, 0), 1);
    // dirty clothes
    this.add('sock', -1.95, 0.04, 0.3, E(0, 0.5, 0), 0);
    this.add('sock', 0.9, 0.04, 1.4, E(0, 2, 0), 1);
    this.add('sock', 2.6, 0.04, -0.2, E(0, 1, 0), 2);
    this.add('sock', -0.3, 0.04, -1.5, E(0, 3, 0), 3);
    this.add('sock', 1.8, 0.04, -1.3, E(0, 0.2, 0), 4);
    this.add('sock', -2.8, 0.04, 1.45, E(0, 1.7, 0), 0);
    this.add('tshirt', -1.9, 0.04, -0.1, E(0, 0.6, 0));
    this.add('tshirt', 2.4, 0.04, 1.4, E(0, -0.8, 0));
    this.add('pants', -1.75, 0.05, -1.95, E(0, 1.2, 0));
    this.add('boxers', 1.5, 0.04, 1.6, E(0, 0.3, 0));
    // clean folded clothes
    this.add('folded', 2.7, 0.08, 0.3, E(0, 0.3, 0), 0);
    this.add('folded', 0.6, 0.83, -0.05, E(0, -0.2, 0), 1);
    this.add('folded', -0.6, 0.08, 0.6, E(0, 0.9, 0), 2);
    this.add('folded', 2.0, 0.08, 1.2, E(0, 1.4, 0), 3);
    // desk stuff
    this.add('keyboard', 0.9, 0.06, -0.85, E(Math.PI, 0.4, 0));
    this.add('mouse', -1.3, 0.04, 1.0, E(0, 1.0, 0));
    this.add('headset', -1.98, 0.66, 0.85, E(0, 0.5, Math.PI / 2));
    this.add('controller', 2.45, 0.05, -1.6, E(0, 2.2, 0));
    // books, shoes, pillows
    this.add('book', -0.6, 0.04, -0.2, E(Math.PI / 2, 0, 0.3));
    this.add('book', 1.2, 0.04, 1.5, E(Math.PI / 2, 0, 1.2));
    this.add('book', 2.7, 0.04, -0.6, E(Math.PI / 2, 0, -0.5));
    this.add('book', -1.6, 0.04, -1.3, E(Math.PI / 2, 0, 2));
    this.add('shoe', 1.1, 0.08, -0.9, E(0, 1.0, 0));
    this.add('shoe', -2.2, 0.08, 1.5, E(0, 2.6, 0.4));
    this.add('pillow', 2.3, 0.12, -0.5, E(0, 0.7, 0), 0);
    this.add('pillow', 0.2, 0.12, 1.75, E(0, 0.2, 0.15), 1);
    // tools
    this.add('vacuum', -3.4, 0.01, 1.75, E(0, Math.PI / 2, 0));
    this.add('spray', -3.5, 0.15, 2.3);
    this.add('duster', -2.75, 0.06, 1.72, lie(0.3));
    // fun
    this.add('ball', -1.8, 0.15, -1.6);
    this.add('duck', 1.4, 0.92, 2.3, E(0, Math.PI, 0));
    this.chair = this.add('chair', -0.6, 0.02, -1.0, E(0, 2.4, 0));
    // ---- the player's "workshop": electronics everywhere, with a walkable path door -> bed -> desk -> rack
    const up = E(-Math.PI / 2, 0, 0);
    this.add('pccase', -0.62, 0.235, -0.12, E(0, -1.2, 0), 0);
    this.add('pccase', -3.42, 0.235, -0.04, E(0, Math.PI / 2, 0), 1);
    this.add('pccase', -0.6, 0.215, 0.72, E(0, -2.0, 0), 2);
    this.add('tv', -0.64, 0.31, 2.2, E(0, Math.PI, 0));
    this.add('crt', 0.35, 1.06, 2.25, E(0, Math.PI + 0.15, 0));
    this.add('monitor', -3.4, 0.72, -1.35, E(-Math.PI / 2, 0, 0.35));
    this.add('laptop', -1.95, 0.03, -0.62, E(0, 0.9, 0), 0);
    this.add('laptop', -3.3, 0.68, -0.6, E(0, 0.5, 0), 1);
    this.add('laptop', 1.25, 0.88, 2.23, E(0, Math.PI - 0.2, 0), 2);
    this.add('gpu', 0.45, 0.78, 0.6, E(0, 0.4, 0), 0);
    this.add('gpu', -1.12, 0.05, 1.4, E(0, -0.7, 0), 1);
    this.add('gpu', -0.45, 0.8, -1.85, E(0, 0.9, 0), 2);
    this.add('mobo', 1.35, 0.78, 0.2, E(0, 0.25, 0), 0);
    this.add('mobo', 0.55, 0.04, 1.4, E(0, 1.0, 0), 1);
    this.add('mobo', 2.45, 0.04, -0.15, E(0, -0.5, 0), 2);
    this.add('ram', 0.9, 0.76, 0.4, E(0, 0.8, 0), 0);
    this.add('ram', 1.02, 0.76, 0.34, E(0, -0.3, 0), 1);
    this.add('ram', 0.95, 0.78, -1.85, E(0, 0.5, 0), 2);
    this.add('cpu', 0.72, 0.76, 0.3, E(0, 0.3, 0), 0);
    this.add('cpu', 1.1, 0.78, -1.8, E(0, 1.1, 0), 1);
    this.add('cooler', 1.98, 0.83, 0.3, E(0, 0.8, 0), 0);
    this.add('cooler', 0.0, 0.03, -1.55, E(0, 0.2, 0), 1);
    this.add('psu', 2.55, 0.05, -1.35, E(0, 0.7, 0));
    this.add('fan', 1.75, 0.76, 0.72, E(0, 0.3, 0), 0);
    this.add('fan', -1.25, 0.02, 0.35, E(0, 0.9, 0), 1);
    this.add('ssd', 0.15, 0.76, -0.1, E(0, 0.7, 0));
    this.add('hdd', 1.7, 0.03, 1.35, E(0, 0.5, 0));
    this.add('partsbox', 2.62, 0.14, 0.62, E(0, -0.35, 0));
    this.add('cable', -1.0, 0.02, -1.45, E(0, 0.4, 0), 0);
    this.add('cable', 0.25, 0.02, 1.15, E(0, 2, 0), 1);
    this.add('cable', 1.35, 0.02, -1.2, E(0, 1.1, 0), 2);
    this.add('cable', -2.0, 0.54, 0.75, E(0, 0.2, 0), 3);
    this.add('cable', -2.1, 0.02, 0.35, E(0, 1.4, 0), 4);
    this.add('cable', 2.35, 0.02, 1.0, E(0, 0.1, 0), 5);
    this.add('charger', -2.0, 0.03, -1.35, E(0, 0.8, 0));
    this.add('screwdriver', 1.1, 0.77, 0.75, lie(0.6), 0);
    this.add('screwdriver', -0.9, 0.03, 1.5, lie(2.2), 1);
    this.add('screwdriver', 0.2, 0.79, -1.8, lie(1.1), 2);
    this.add('pliers', 0.75, 0.77, 0.85, up);
    this.add('wrench', 1.95, 0.03, -0.75, up);
    this.add('multimeter', 1.68, 0.86, 0.05, E(0, -0.3, 0));
    this.add('ewaste', -1.12, 0.02, 0.7, E(0, 0.5, 0), 0);
    this.add('ewaste', 2.2, 0.06, 1.6, E(0, 2.6, 0), 1);
    this.add('ewaste', 0.2, 0.03, -0.75, E(0, 0.9, 0), 2);
    this.add('ewaste', -1.1, 0.02, 1.85, E(0, 0.2, 0), 3);
    this.add('ewaste', -3.42, 0.8, -1.95, E(-Math.PI / 2, 0, -0.5), 4);
    this.add('keyboard', -3.12, 0.68, -0.95, E(0, 0.8, 0), 1).category = 'fun';
    this.add('mouse', 2.0, 0.78, -0.1, E(0, 2.0, 0), 1).category = 'fun';
    this.add('controller', -2.2, 0.55, 0.95, E(0, 0.5, 0), 1).category = 'fun';
    // ghosts
    const allSlots = [...this.room.techSlots, ...this.room.deskSlots, ...this.room.bookSlots, ...this.room.shoeSlots, ...this.room.bed.pillowSlots];
    for (const s of allSlots) {
      const kind = s.accepts as Kind;
      const g = createGhost(kind, s.variant ?? 0);
      g.rotation.copy(this.slotRot(s));
      g.position.copy(this.slotPos(s, g));
      g.visible = false;
      this.scene.add(g);
      this.ghosts.push({ slot: s, kind, mesh: g });
    }
  }

  // ------------------------------------------------------------------ flow
  toMenu() {
    this.state = 'menu';
    this.input.unlock();
    this.hud.setHudVisible(false);
    this.hud.cinema(false);
    this.hud.victoryTitle(false);
    this.hud.renderAchievements(ACHIEVEMENTS, this.achievements);
    this.hud.show('mainmenu');
    this.audio.setMusic('chill');
  }

  startGame(diff: Difficulty, sandbox: boolean, skipIntro: boolean) {
    this.difficulty = diff;
    this.sandbox = sandbox;
    const D = this.D;
    this.boss.maxHp = this.boss.hp = D.bossHp;
    this.boss.speedMult = D.bossSpeed;
    this.time = 0;
    this.score = 0;
    this.combo = 1;
    this.bestCombo = 1;
    this.lastClean = -99;
    this.completedObjectives.clear();
    this.counters = { socks: 0, pizza: 0, slips: 0, ragdolls: 0, vacuumTime: 0, garbage: 0, clothes: 0 };
    this.sockRespawns = sandbox ? 0 : D.socks;
    this.sockTimer = rand(75, 100);
    this.idleLineT = 25;
    this.bossTriggered = false;
    this.victoryDone = false;
    this.saidOnce.clear();
    this.timeScale = this.timeScaleTarget = 1;
    this.fps = false;
    this.char.setFirstPerson(false);
    this.hud.clearObjectives();
    this.hud.setDiff(sandbox ? 'SANDBOX · ' + D.label : D.label);
    this.hud.show(null);
    this.hud.victoryTitle(false);
    this.hud.bossBar(false);
    this.hud.sockWarning(false);
    this.hud.setCamTag('THIRD PERSON  ·  V to switch');
    if (skipIntro) {
      this.beginPlay();
    } else {
      void this.playIntro(() => this.beginPlay());
    }
  }

  private beginPlay() {
    this.state = 'playing';
    this.hud.setHudVisible(true);
    this.hud.cinema(false);
    this.hud.caption(null);
    this.hud.titleCard(null);
    this.audio.setMusic('chill');
    this.input.lock().then(() => {
      if (!this.input.locked) this.input.freeMouse = true;
    });
    setTimeout(() => this.say(LINES.idle[2], 'determined'), 600);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.audio.vacuum(false);
    this.hud.pauseQuip(pick(PAUSE_QUIPS));
    this.hud.show('pausemenu');
    this.input.unlock();
  }
  resume() {
    if (this.state !== 'paused') return;
    this.hud.show(null);
    this.state = 'playing';
    this.input.lock().then(() => {
      if (!this.input.locked) this.input.freeMouse = true;
    });
  }

  // ------------------------------------------------------------------ cutscenes
  private playCutscene(shots: Shot[], onEnd: () => void) {
    this.state = 'cutscene';
    this.shots = shots;
    this.shotIdx = 0;
    this.shotT = 0;
    this.onCutsceneEnd = onEnd;
    this.hud.setHudVisible(false);
    this.hud.cinema(true);
    this.input.unlock();
    shots[0].onStart?.();
    this.hud.caption(shots[0].caption ?? null);
    if (shots[0].title) this.hud.titleCard(...shots[0].title);
  }

  private endCutscene() {
    this.hud.caption(null);
    this.hud.titleCard(null);
    this.hud.cinema(false);
    this.timeScale = this.timeScaleTarget = 1;
    const cb = this.onCutsceneEnd;
    this.onCutsceneEnd = null;
    cb?.();
  }

  private skipAsked = false;
  private updateCutscene(dt: number) {
    if (this.intro) {
      if (this.skipAsked || this.input.hit('Space') || this.input.hit('Enter')) this.intro.skip();
      else this.intro.update(dt);
      this.skipAsked = false;
      if (this.intro.done) this.endIntro();
      return;
    }
    if (!this.shots.length) return; // still loading the opening scene
    const s = this.shots[this.shotIdx];
    this.shotT += dt;
    if (s.timeScale) this.timeScaleTarget = s.timeScale;
    const k = easeInOut(clamp(this.shotT / s.dur, 0, 1));
    const V = (x: THREE.Vector3 | (() => THREE.Vector3)) => (typeof x === 'function' ? x() : x);
    const pos = V(s.from).clone().lerp(V(s.to), k);
    const look = V(s.lookFrom).clone().lerp(V(s.lookTo), k);
    this.camera.position.lerp(pos, this.shotT < 0.05 ? 1 : 1 - Math.exp(-10 * dt));
    this.camera.lookAt(look);
    const skip = this.skipAsked || this.input.hit('Space') || this.input.hit('Enter');
    this.skipAsked = false;
    if (this.shotT >= s.dur || skip) {
      if (skip && this.state === 'cutscene' && this.shots !== this.victoryShots) {
        this.shotIdx = this.shots.length;
      } else this.shotIdx++;
      this.shotT = 0;
      if (this.shotIdx >= this.shots.length) {
        this.endCutscene();
        return;
      }
      const n = this.shots[this.shotIdx];
      n.onStart?.();
      this.hud.caption(n.caption ?? null);
      this.hud.titleCard(n.title ? n.title[0] : null, n.title?.[1], n.title?.[2]);
      this.camera.position.copy(V(n.from));
    }
  }

  headPos() {
    return this.char.j.head.getWorldPosition(new THREE.Vector3()).add(v3(0, 0.13, 0));
  }

  /** the opening scene (src/cinema.ts). afterwards: play on, or back to the menu when it was only replayed */
  intro: Intro | null = null;
  private onIntroEnd: () => void = () => undefined;
  private async playIntro(onEnd: () => void) {
    if (!Father.gltf) return onEnd();
    this.state = 'cutscene';
    this.shots = [];
    this.hud.show(null);
    this.hud.setHudVisible(false);
    this.hud.cinema(true);
    this.input.unlock();
    this.audio.setMusic('off');
    await Promise.race([this.audio.loadClips(CLIPS), new Promise((r) => setTimeout(r, 4000))]);
    this.onIntroEnd = onEnd;
    this.father ??= new Father();
    this.father.play('idle', 0, 0.01);
    this.intro = new Intro(this, this.father);
  }
  private father: Father | null = null;
  private endIntro() {
    this.intro = null;
    this.hud.cinema(false);
    this.probeDirty = 1;
    this.onIntroEnd();
  }
  /** put the player (body, camera, character) somewhere, facing `yaw` */
  placePlayer(x: number, z: number, yaw: number) {
    this.body.position.set(x, 0.3, z);
    this.body.velocity.set(0, 0, 0);
    this.yaw = this.facing = yaw;
    this.char.root.position.set(x, 0.02, z);
    this.char.root.rotation.y = yaw;
    this.pivot.set(x, 1.5, z);
  }

  private playBossIntro() {
    const spawnAt = v3(-2.0, 0.6, -0.7);
    const shots: Shot[] = [
      {
        dur: 2.4, from: v3(-0.6, 0.9, 0.6), to: v3(-0.9, 0.7, 0.2), lookFrom: v3(-2.4, 0.2, -1.2), lookTo: v3(-2.3, 0.25, -1.0), caption: 'Something stirs beneath the bed...',
        onStart: () => { this.audio.play('boss'); this.audio.setMusic('boss'); this.audio.vacuum(false); },
      },
      {
        dur: 3.0, from: v3(-0.9, 0.7, 0.2), to: v3(-0.6, 1.0, 0.6), lookFrom: () => this.boss.position, lookTo: () => this.boss.position, title: ['FINAL BOSS', 'SIR DUSTALOT', 'The Unwashed · Lord of the Lint'],
        onStart: () => { this.boss.spawn(spawnAt); this.effects.puff(spawnAt, '#bdb6a5', 60); },
      },
      {
        dur: 1.8,
        from: () => this.headPos().add(v3(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(0.9)),
        to: () => this.headPos().add(v3(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(0.7)),
        lookFrom: () => this.headPos(), lookTo: () => this.headPos(),
        onStart: () => { this.char.face.set('scream', 2); this.say(LINES.boss, 'scream', true); },
      },
    ];
    this.playCutscene(shots, () => {
      // if the player skipped the cutscene before the boss appeared, spawn him now
      if (!this.boss.alive && !this.boss.defeated) {
        this.boss.spawn(spawnAt);
        this.effects.puff(spawnAt, '#bdb6a5', 60);
        this.audio.setMusic('boss');
      }
      this.state = 'playing';
      this.hud.setHudVisible(true);
      this.hud.bossBar(true, 1);
      this.hud.announce('BOSS FIGHT!', 'Grab the vacuum and SUCC him up');
      this.input.lock().then(() => { if (!this.input.locked) this.input.freeMouse = true; });
    });
  }

  victoryShots: Shot[] = [];
  private playVictory() {
    this.victoryDone = true;
    this.state = 'cutscene';
    this.audio.vacuum(false);
    if (this.held) this.release(this.held, v3(0, 1, 0));
    this.unlock('certified');
    if (this.difficulty === 'hard' || this.time < 600) this.unlock('impossible');
    const timeBonus = Math.max(0, Math.round((900 - this.time) * 5 * (this.difficulty === 'hard' ? 1.5 : this.difficulty === 'easy' ? 0.7 : 1)));
    this.score += timeBonus;
    this.audio.setMusic('epic');
    const center = () => this.char.root.position.clone().add(v3(0, 1.1, 0));
    const orbit = (a: number, r: number, h: number) => () => center().add(v3(Math.sin(a + this.orbitT * 0.6) * r, h, Math.cos(a + this.orbitT * 0.6) * r));
    const confettiCannons = () => {
      for (const [x, z] of [[-3.3, -2.1], [3.0, -2.1], [-3.3, 2.1], [2.6, 2.1]]) this.effects.confetti.burst(v3(x, 0.3, z), 120, v3(-x * 0.2, 1, -z * 0.2), 7);
    };
    this.victoryShots = [
      {
        dur: 4.2, from: orbit(this.facing, 2.6, 0.2), to: orbit(this.facing + 1.2, 2.2, 0.5), lookFrom: center, lookTo: center, timeScale: 0.45,
        onStart: () => {
          this.hud.flash(0.9);
          this.audio.play('airhorn');
          this.doCelebrate('cheer', 99);
          this.char.face.set('happy', 99);
          confettiCannons();
          setTimeout(() => this.hud.victoryTitle(true), 500);
        },
      },
      {
        // the reveal: a low dolly across the now spotless, reflective floor while every surface sparkles
        dur: 4.0, from: v3(2.5, 1.05, 1.95), to: v3(-0.5, 0.95, 1.95), lookFrom: v3(0.9, 0.35, -1.6), lookTo: v3(-2.6, 0.4, -1.4), timeScale: 1,
        caption: 'The floor... it EXISTS.',
        onStart: () => {
          this.audio.play('magic');
          const spots = [v3(-2.97, 0.7, -1.4), v3(0.43, 0.8, -2.1), v3(0.89, 0.78, 0.36), v3(-2.77, 0.6, 0.85), v3(0.95, 0.9, 2.25), v3(3.4, 1.2, -0.4), v3(-1.45, 0.55, -2.15), v3(3.32, 0.6, 1.2)];
          spots.forEach((p, i) => setTimeout(() => this.effects.sparkle(p, 40), i * 260));
        },
      },
      {
        dur: 3.6, from: v3(3.2, 2.5, 2.2), to: v3(-3.2, 2.5, 2.2), lookFrom: v3(1.5, 0.3, -1), lookTo: v3(-1.5, 0.3, -1), timeScale: 1,
        caption: 'TATA: — ...am greșit casa? (“...wrong house?”)',
        onStart: () => { confettiCannons(); this.doCelebrate('spin', 99); },
      },
      {
        dur: 3.0, from: orbit(this.facing + 2.4, 2.0, -0.3), to: orbit(this.facing + 3.4, 1.7, 0.1), lookFrom: center, lookTo: center, timeScale: 0.8,
        onStart: () => { this.doCelebrate('dab', 99); this.char.face.set('smug', 99); this.effects.hearts(center()); },
      },
      {
        dur: 3.4,
        from: () => this.headPos().add(v3(Math.sin(this.facing), 0.05, Math.cos(this.facing)).multiplyScalar(1.3)),
        to: () => this.headPos().add(v3(Math.sin(this.facing), 0.02, Math.cos(this.facing)).multiplyScalar(0.75)),
        lookFrom: () => this.headPos(), lookTo: () => this.headPos(),
        onStart: () => { this.doCelebrate('flex', 99); this.say(LINES.victory, 'happy', true); confettiCannons(); },
      },
    ];
    this.hud.setHudVisible(false);
    this.hud.cinema(true);
    this.input.unlock();
    this.shots = this.victoryShots;
    this.shotIdx = 0;
    this.shotT = 0;
    this.shots[0].onStart?.();
    this.onCutsceneEnd = () => {
      this.state = 'victory';
      this.hud.cinema(false);
      this.hud.victoryTitle(true);
      const t = this.time;
      const rank = t < 480 ? 'RANK S — CERTIFIED CLEAN FREAK' : t < 720 ? 'RANK A — MOM-APPROVED' : t < 1080 ? 'RANK B — ACCEPTABLE HUMAN BEING' : 'RANK C — AT LEAST YOU TRIED';
      this.hud.victoryPanel({
        time: t,
        score: this.score,
        combo: this.bestCombo,
        ach: this.achievements.size,
        rank,
        flavor: `Time bonus +${timeBonus.toLocaleString()} · Slipped ${this.counters.slips}× · Ragdolled ${this.counters.ragdolls}× · ${this.counters.socks} socks destroyed`,
      });
    };
  }

  // ------------------------------------------------------------------ helpers
  say(text: string, expr?: Expression, force = false) {
    if (this.audio.speaking && !force) return;
    this.audio.say(text);
    if (expr) this.char.face.set(expr, 2.2);
  }
  sayOnce(key: string, text: string, expr?: Expression) {
    if (this.saidOnce.has(key)) return;
    this.saidOnce.add(key);
    this.say(text, expr, true);
  }

  private toScreen(p: THREE.Vector3) {
    const v = p.clone().project(this.camera);
    return { x: (v.x * 0.5 + 0.5) * window.innerWidth, y: (-v.y * 0.5 + 0.5) * window.innerHeight, ok: v.z < 1 };
  }

  private tween(dur: number, update: (k: number) => void, done?: () => void) {
    this.tweens.push({ t: 0, dur, update, done });
  }

  sfx(name: Sfx, i = 1) {
    this.audio.play(name, i);
  }

  unlock(id: string) {
    if (this.achievements.has(id)) return;
    const def = ACHIEVEMENTS.find((a) => a.id === id);
    if (!def) return;
    this.achievements.add(id);
    try { localStorage.setItem('rcs_ach', JSON.stringify([...this.achievements])); } catch { /* storage blocked */ }
    this.hud.toast(def.name, def.desc, def.icon);
    this.sfx('achievement');
    this.score += 250;
  }

  /** Award points for any successful cleaning action, with combo multiplier */
  registerClean(base: number, at: THREE.Vector3, label: string, color = '#ffe66d') {
    if (this.time - this.lastClean < this.D.combo) this.combo = Math.min(5, this.combo + 0.5);
    else this.combo = 1;
    this.lastClean = this.time;
    this.bestCombo = Math.max(this.bestCombo, this.combo);
    const pts = Math.round(base * this.combo);
    this.score += pts;
    const s = this.toScreen(at);
    if (s.ok) this.hud.popup(`+${pts} ${label}${this.combo > 1 ? `  x${this.combo}` : ''}`, s.x, s.y, color, this.combo >= 3 ? 28 : 22);
    this.sfx('combo', this.combo);
    if (this.combo >= 3) {
      this.unlock('combo');
      if (this.combo === 3) {
        this.sfx('airhorn');
        this.hud.announce('COMBO x3!', pick(LINES.combo));
      }
    }
  }

  private doCelebrate(type: Celebration, dur: number) {
    this.celebrate = type;
    this.celebrateT = 0;
    this.controlLock = Math.max(this.controlLock, Math.min(dur, 1.6));
    this.char.squash = 1.15;
    if (dur < 50) setTimeout(() => { if (this.celebrate === type) this.celebrate = null; }, dur * 1000);
  }

  // ------------------------------------------------------------------ main loop
  private loop = () => {
    requestAnimationFrame(this.loop);
    const now = performance.now();
    let rdt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    if (rdt <= 0) rdt = 1 / 60;
    this.fpsCounter.frames++;
    this.fpsCounter.t += rdt;
    if (this.fpsCounter.t > 1) { this.fpsCounter.fps = this.fpsCounter.frames / this.fpsCounter.t; this.fpsCounter.frames = 0; this.fpsCounter.t = 0; }
    try {
      if (!this.frozen) this.frame(rdt);
    } catch (e) {
      console.error(e);
    }
    this.input.endFrame();
  };

  /** Test helper: advance the game deterministically (used for automated playtesting) */
  debugStep(n = 1, dt = 1 / 60) {
    this.noRender = true;
    for (let i = 0; i < n; i++) {
      this.frame(dt);
      this.input.endFrame();
    }
    this.noRender = false;
    while (this.probeDirty > 0) { this.probeDirty--; this.updateProbe(); }
    this.composer.render(dt);
  }

  private frame(rdt: number) {
    this.audio.update();
    this.hud.update(rdt);
    this.timeScale = damp(this.timeScale, this.timeScaleTarget, 6, rdt);
    if (this.slowmoT > 0) {
      this.slowmoT -= rdt;
      if (this.slowmoT <= 0) this.timeScaleTarget = 1;
    }
    const dt = rdt * this.timeScale;
    this.orbitT += rdt;

    if (this.state === 'menu') {
      const a = this.orbitT * 0.12;
      this.camera.position.set(0.2 + Math.sin(a) * 2.6, 2.2, 0.3 + Math.cos(a) * 1.8);
      this.camera.lookAt(-0.2, 0.6, -0.5);
      this.simulate(dt, false);
    } else if (this.state === 'cutscene') {
      this.simulate(dt, false);
      this.updateCutscene(rdt);
      if (this.shots === this.victoryShots) {
        if (Math.random() < 0.08) this.effects.confetti.burst(v3(rand(-3, 3), 2.7, rand(-2, 2)), 15, v3(0, -1, 0), 1);
      }
    } else if (this.state === 'playing') {
      this.time += dt;
      this.simulate(dt, true);
      this.updateCamera(rdt);
    } else if (this.state === 'paused') {
      this.updateCamera(0);
    } else if (this.state === 'victory') {
      this.simulate(dt, false);
      const c = this.char.root.position.clone().add(v3(0, 1.1, 0));
      const a = this.facing + this.orbitT * 0.25;
      this.camera.position.lerp(c.clone().add(v3(Math.sin(a) * 2.8, 0.5, Math.cos(a) * 2.8)), 0.05);
      this.camera.position.x = clamp(this.camera.position.x, ROOM.minX + 0.2, ROOM.maxX - 0.2);
      this.camera.position.z = clamp(this.camera.position.z, ROOM.minZ + 0.2, ROOM.maxZ - 0.2);
      this.camera.lookAt(c);
      if (Math.random() < 0.05) this.effects.confetti.burst(v3(rand(-3, 3), 2.7, rand(-2, 2)), 12, v3(0, -1, 0), 1);
    }
    if (this.debugCam) {
      // QA helper: fixed camera relative to the player (yaw offset, distance, height, look height)
      const d = this.debugCam;
      const c = this.char.root.position;
      const a = this.facing + d.yaw;
      this.camera.position.set(c.x + Math.sin(a) * d.dist, c.y + d.h, c.z + Math.cos(a) * d.dist);
      this.camera.lookAt(c.x, c.y + d.look, c.z);
    }
    if (this.probeDirty > 0) { this.probeDirty--; this.updateProbe(); }
    this.scheduleShadows();
    this.grade.uniforms.uTime.value = this.orbitT;
    if (!this.noRender) this.composer.render(rdt);
  }

  /** QA: { yaw, dist, h, look } — null returns control to the game camera */
  debugCam: { yaw: number; dist: number; h: number; look: number } | null = null;

  // ------------------------------------------------------------------ simulation
  private simulate(dt: number, interactive: boolean) {
    const playing = interactive && this.state === 'playing';
    if (playing) this.updatePlayerInput(dt);
    else {
      this.body.velocity.x = damp(this.body.velocity.x, 0, 10, dt);
      this.body.velocity.z = damp(this.body.velocity.z, 0, 10, dt);
    }
    this.physics.step(dt);
    for (const it of this.items) {
      if (!it.tweening) it.sync();
      it.updateLid(dt);
    }
    this.updateCharacter(dt);
    if (playing) {
      this.updateHeld(dt);
      this.updateInteraction(dt);
      this.updateTools(dt);
      this.updateZones();
      this.updateSlip();
      this.updateBoss(dt);
      this.updateTimers(dt);
      this.updateObjectives();
      this.updateHudStats();
    } else if (this.held) {
      this.updateHeld(dt);
    }
    // tweens
    for (let i = this.tweens.length - 1; i >= 0; i--) {
      const tw = this.tweens[i];
      tw.t += dt;
      const k = clamp(tw.t / tw.dur, 0, 1);
      tw.update(k);
      if (k >= 1) {
        this.tweens.splice(i, 1);
        tw.done?.();
      }
    }
    // grime surfaces
    for (const g of this.room.grimes) {
      if (g.update(dt) && playing) this.onSurfaceClean(g);
    }
    this.room.update(dt, this.orbitT, `cleanliness: ${Math.floor(this.cleanliness)}%`);
    this.effects.update(dt);
    // ambient stink
    this.stinkT -= dt;
    if (this.stinkT <= 0) {
      this.stinkT = 0.12;
      for (const it of this.items) {
        if (it.done || it.held || !it.inWorld) continue;
        if (this.hud.settings.guidance && (it.category === 'dirty' || it.kind === 'pizza') && Math.random() < 0.25) this.effects.stink(it.mesh.position.clone().add(v3(0, 0.08, 0)));
        if (this.hud.settings.guidance && it.category === 'clean' && Math.random() < 0.06) this.effects.glow.emit(it.mesh.position.clone().add(v3(0, 0.1, 0)), { count: 1, color: '#bff', speed: 0.2, life: [0.4, 0.8], size: [0.02, 0.04], jitter: 0.12 });
        if (it.mysterious && Math.random() < 0.8) this.effects.glow.emit(it.mesh.position.clone().add(v3(0, 0.08, 0)), { count: 2, color: ['#c77dff', '#7b2cbf'], speed: 0.5, life: [0.4, 0.9], size: [0.03, 0.06], jitter: 0.1 });
      }
    }
    // keep stuff inside the room
    for (const it of this.items) {
      if (!it.inWorld || it.done || it.held) continue;
      const p = it.body.position;
      if (p.y < -1 || p.x < ROOM.minX - 0.5 || p.x > ROOM.maxX + 0.5 || p.z < ROOM.minZ - 0.5 || p.z > ROOM.maxZ + 0.5 || p.y > 4) {
        const sp = pick(this.room.spawnPoints);
        p.set(sp.x, 1, sp.z);
        it.body.velocity.setZero();
      } else if (p.y > 1.8 && it.body.velocity.length() < 0.15) {
        // came to rest on top of the wardrobe / stove: slide off, back into reach
        const l = Math.hypot(p.x, p.z) || 1;
        it.body.wakeUp();
        it.body.velocity.set((-p.x / l) * 2.4, 1.6, (-p.z / l) * 2.4);
      }
    }
  }

  // ------------------------------------------------------------------ player
  private updatePlayerInput(dt: number) {
    const inp = this.input;
    const sens = this.hud.settings.sens;
    if (this.ragdollT <= 0) {
      this.yaw -= inp.mouse.dx * 0.0024 * sens;
      this.pitch = clamp(this.pitch + inp.mouse.dy * 0.0024 * sens, this.fps ? -1.45 : -0.9, this.fps ? 1.45 : 1.25);
    } else {
      this.yaw -= inp.mouse.dx * 0.0024 * sens;
      this.pitch = clamp(this.pitch + inp.mouse.dy * 0.0024 * sens, -0.9, 1.25);
    }
    if (inp.mouse.wheel) {
      if (this.inspect) this.inspectDist = clamp(this.inspectDist + inp.mouse.wheel * 0.2, 0.55, 3.2);
      else this.camDistTarget = clamp(this.camDistTarget + inp.mouse.wheel * 0.35, 1.6, 5);
    }
    if (inp.hit('KeyI') && !this.char.ragdoll) {
      this.inspect = !this.inspect;
      if (this.fps) this.char.setFirstPerson(!this.inspect); // show the head while inspecting
      if (this.inspect) {
        // start in front of the player so his face is visible
        this.yaw = this.facing + Math.PI;
        this.pitch = 0.08;
        this.inspectDist = 1.6;
        this.hud.announce('INSPECT MODE', 'Mouse: orbit · Wheel: zoom · I: back to cleaning');
        this.unlock('inspect');
        this.say(pick(LINES.inspect), 'smug');
      }
      this.hud.setCamTag(this.inspect ? 'INSPECT  ·  I to exit' : this.fps ? 'FIRST PERSON  ·  V to switch' : 'THIRD PERSON  ·  V to switch');
      this.sfx('pop');
    }
    if (inp.hit('KeyV')) {
      this.fps = !this.fps;
      this.char.setFirstPerson(this.fps);
      this.hud.setCamTag(this.fps ? 'FIRST PERSON  ·  V to switch' : 'THIRD PERSON  ·  V to switch');
      this.sfx('pop');
    }
    if (inp.hit('KeyH')) this.hud.toggleControls();
    if (inp.hit('KeyQ')) this.pingT = 4;
    if (this.sandbox) this.sandboxKeys();

    if (this.char.ragdoll) return;
    if (inp.hit('KeyF') && this.controlLock <= 0) {
      this.say(pick(LINES.flop), 'dizzy');
      this.goRagdoll(v3(Math.sin(this.facing), 0.5, Math.cos(this.facing)).multiplyScalar(2), false);
      return;
    }

    const locked = this.controlLock > 0 || this.inspect;
    const fwd = v3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    const right = v3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const move = new THREE.Vector3();
    if (!locked) {
      if (inp.down('KeyW') || inp.down('ArrowUp')) move.add(fwd);
      if (inp.down('KeyS') || inp.down('ArrowDown')) move.sub(fwd);
      if (inp.down('KeyD') || inp.down('ArrowRight')) move.add(right);
      if (inp.down('KeyA') || inp.down('ArrowLeft')) move.sub(right);
    }
    if (move.lengthSq() > 0) move.normalize();
    this.unstick(dt, move.lengthSq() > 0);
    this.crouch = !locked && (inp.down('KeyC') || inp.down('ControlLeft'));
    const sprint = inp.down('ShiftLeft') || inp.down('ShiftRight');
    let speed = this.crouch ? 1.4 : sprint ? 5.0 : 2.6;
    if (this.held?.kind === 'vacuum' && this.using) speed *= 0.75;
    else if (this.held && this.held.body.mass > 4) speed *= clamp(1.12 - this.held.body.mass * 0.035, 0.6, 1);
    const target = move.multiplyScalar(speed);
    const accel = this.grounded ? 18 : 5;
    const k = 1 - Math.exp(-accel * dt);
    this.hvel.x += (target.x - this.hvel.x) * k;
    this.hvel.z += (target.z - this.hvel.z) * k;
    this.body.velocity.x = this.hvel.x;
    this.body.velocity.z = this.hvel.z;
    // ground check
    const from = this.body.position;
    const res = new CANNON.RaycastResult();
    this.physics.world.raycastClosest(new CANNON.Vec3(from.x, from.y, from.z), new CANNON.Vec3(from.x, from.y - 0.36, from.z), { collisionFilterMask: GROUP.STATIC | GROUP.ITEM, skipBackfaces: true }, res);
    this.wasGrounded = this.grounded;
    this.grounded = res.hasHit || Math.abs(this.body.velocity.y) < 0.02 && from.y < 0.32;
    if (this.grounded && !this.wasGrounded && this.prevVy < -3) {
      this.char.squash = 0.78;
      this.sfx('thud', Math.min(1, -this.prevVy / 8));
      this.effects.dust(this.char.root.position.clone().add(v3(0, 0.05, 0)), 10);
    }
    this.prevVy = this.body.velocity.y;
    if (!locked && inp.hit('Space') && this.grounded && !this.crouch) {
      this.body.velocity.y = 5.0;
      this.grounded = false;
      this.char.squash = 1.25;
      this.sfx('boing');
    }
    // facing
    const hs = Math.hypot(this.hvel.x, this.hvel.z);
    const aiming = this.using || this.charge > 0 || this.scrubbing;
    if ((this.fps && !this.inspect) || aiming) this.facing = dampAngle(this.facing, this.yaw, 16, dt);
    else if (hs > 0.3) this.facing = dampAngle(this.facing, Math.atan2(this.hvel.x, this.hvel.z), 12, dt);
    if (this.celebrate === 'spin') this.facing += dt * 14;
    // footsteps
    if (this.grounded && hs > 0.5) {
      this.stepT -= dt * hs;
      if (this.stepT <= 0) { this.stepT = 1.05; this.sfx('step', sprint ? 1 : 0.6); }
    }
    // bump sounds when running into furniture
  }

  private updateCharacter(dt: number) {
    if (this.char.ragdoll) {
      this.char.update(dt, this.animInput());
      this.ragdollT -= dt;
      const hips = this.char.ragdollHips;
      if (this.ragdollT <= 0 && (this.char.ragdollSpeed < 0.6 || this.ragdollT < -2.5)) this.getUp();
      this.pivot.lerp(hips.clone().add(v3(0, 0.6, 0)), 1 - Math.exp(-6 * dt));
      return;
    }
    if (this.intro && this.intro.t < CUT.glide) { this.char.update(dt, this.animInput()); return; } // placed by the cutscene
    const p = this.body.position;
    this.char.root.position.set(p.x, p.y - 0.28, p.z);
    this.char.root.rotation.y = this.facing;
    if (this.controlLock > 0) this.controlLock -= dt;
    if (this.celebrate) this.celebrateT += dt;
    this.throwT -= dt;
    this.pickupT -= dt;
    if (this.doorT > 0) this.doorT = Math.max(0, this.doorT - dt / 1.1);
    this.char.update(dt, this.animInput());
    const pv = this.char.root.position.clone().add(v3(0, 1.5 - (this.crouch ? 0.35 : 0), 0));
    this.pivot.lerp(pv, 1 - Math.exp(-14 * dt));
    // dizzy stars
    if (this.char.stars.visible) {
      this.char.stars.position.copy(this.headPos()).add(v3(0, 0.12, 0));
      this.char.stars.rotation.y += dt * 5;
    }
  }

  private animInput(): AnimInput {
    const hk = this.held?.kind;
    return {
      speed: Math.hypot(this.body.velocity.x, this.body.velocity.z),
      sprint: this.input.down('ShiftLeft'),
      grounded: this.grounded,
      vy: this.body.velocity.y,
      crouch: this.crouch,
      holding: !this.held ? (this.basketCarry ? 'item' : 'none') : hk === 'vacuum' ? 'vacuum' : hk === 'spray' ? 'spray' : hk === 'duster' ? 'duster' : 'item',
      using: this.using,
      scrubbing: this.scrubbing,
      charge: this.charge,
      throwT: Math.max(0, this.throwT),
      pickupT: Math.max(0, this.pickupT),
      celebrate: this.celebrate,
      celebrateT: this.celebrateT,
      pitch: this.pitch,
      aim: this.camera.getWorldDirection(new THREE.Vector3()),
      fp: this.fps,
      scrubBed: this.scrubbing && this.scrubBed,
      door: this.doorT,
    };
  }

  private camRes = new CANNON.RaycastResult();
  updateCamera(dt: number) {
    const L = v3(Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    if (this.inspect && !this.char.ragdoll) {
      // orbit the face (or the held item) with wall/furniture collision
      const focus = this.held ? this.held.mesh.getWorldPosition(new THREE.Vector3()).lerp(this.headPos(), 0.35) : this.headPos().add(v3(0, -0.12, 0));
      if (this.inspectDist > 2.0) focus.y -= (this.inspectDist - 2.0) * 0.35; // zoomed out: frame the whole body
      const want = focus.clone().addScaledVector(L, -this.inspectDist);
      this.camRes.reset();
      this.physics.world.raycastClosest(new CANNON.Vec3(focus.x, focus.y, focus.z), new CANNON.Vec3(want.x, want.y, want.z), { collisionFilterMask: GROUP.STATIC, skipBackfaces: true }, this.camRes);
      if (this.camRes.hasHit) {
        const hp = this.camRes.hitPointWorld;
        const d = Math.max(0.25, focus.distanceTo(v3(hp.x, hp.y, hp.z)) - 0.1);
        want.copy(focus).addScaledVector(L, -d);
      }
      want.x = clamp(want.x, ROOM.minX + 0.1, ROOM.maxX - 0.1);
      want.z = clamp(want.z, ROOM.minZ + 0.1, ROOM.maxZ - 0.1);
      want.y = clamp(want.y, 0.15, ROOM.H - 0.1);
      this.camera.position.lerp(want, 1 - Math.exp(-12 * (dt || 0.016)));
      this.camera.lookAt(focus);
      return;
    }
    if (this.fps && !this.char.ragdoll) {
      const head = this.headPos().add(v3(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(0.1));
      this.camera.position.copy(head);
      this.camera.lookAt(head.clone().add(L));
      return;
    }
    this.camDist = damp(this.camDist, this.camDistTarget, 6, dt || 0.016);
    const right = v3(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    const want = this.pivot.clone().addScaledVector(L, -this.camDist).addScaledVector(right, 0.42);
    // collide with walls & furniture
    const from = this.pivot.clone().addScaledVector(right, 0.2);
    this.camRes.reset();
    this.physics.world.raycastClosest(new CANNON.Vec3(from.x, from.y, from.z), new CANNON.Vec3(want.x, want.y, want.z), { collisionFilterMask: GROUP.STATIC, skipBackfaces: true }, this.camRes);
    if (this.camRes.hasHit) {
      const hp = this.camRes.hitPointWorld;
      const d = Math.max(0.3, from.distanceTo(v3(hp.x, hp.y, hp.z)) - 0.15);
      const dir = want.clone().sub(from).normalize();
      want.copy(from).addScaledVector(dir, d);
    }
    want.x = clamp(want.x, ROOM.minX + 0.12, ROOM.maxX - 0.12);
    want.z = clamp(want.z, ROOM.minZ + 0.12, ROOM.maxZ - 0.12);
    want.y = clamp(want.y, 0.25, ROOM.H - 0.12);
    this.camera.position.copy(want);
    this.camera.lookAt(want.clone().add(L));
  }

  // ------------------------------------------------------------------ ragdoll
  goRagdoll(kick: THREE.Vector3, slip: boolean) {
    if (this.char.ragdoll) return;
    if (this.held) this.release(this.held, kick.clone().multiplyScalar(1.5).add(v3(0, 3, 0)));
    if (this.basketCarry) this.putDownBasket(true);
    this.audio.vacuum(false);
    this.using = false;
    this.celebrate = null;
    const vel = v3(this.body.velocity.x, this.body.velocity.y, this.body.velocity.z);
    this.physics.world.removeBody(this.body);
    this.char.startRagdoll(vel, kick, slip);
    this.ragdollT = 2.0;
    this.counters.ragdolls++;
    if (this.counters.ragdolls >= 5) this.unlock('ragdoll');
    this.sfx('whoosh');
  }

  /**
   * Nearest place on the floor where the player fits and from which he can walk to the door.
   * Used after a tumble (he may land on or between furniture) and as an unstuck fallback.
   */
  private nearestFree(x: number, z: number) {
    const S = 0.1, nx = Math.round((ROOM.maxX - ROOM.minX) / S), nz = Math.round((ROOM.maxZ - ROOM.minZ) / S), R = 0.29;
    const busy = new Uint8Array(nx * nz);
    const cx = (i: number) => ROOM.minX + (i + 0.5) * S, cz = (j: number) => ROOM.minZ + (j + 0.5) * S;
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) if (cx(i) < ROOM.minX + R || cx(i) > ROOM.maxX - R || cz(j) < ROOM.minZ + R || cz(j) > ROOM.maxZ - R) busy[j * nx + i] = 1;
    for (const b of this.physics.world.bodies) {
      if (b.type !== CANNON.Body.STATIC || b === this.body) continue;
      b.updateAABB();
      const lo = b.aabb.lowerBound, hi = b.aabb.upperBound;
      if (hi.x - lo.x > 6 || hi.y < 0.1 || lo.y > 1.5) continue;
      for (let j = Math.max(0, Math.floor((lo.z - R - ROOM.minZ) / S)); j < nz && cz(j) < hi.z + R; j++)
        for (let i = Math.max(0, Math.floor((lo.x - R - ROOM.minX) / S)); i < nx && cx(i) < hi.x + R; i++) {
          const dx = Math.max(lo.x - cx(i), 0, cx(i) - hi.x), dz = Math.max(lo.z - cz(j), 0, cz(j) - hi.z);
          if (dx * dx + dz * dz < R * R) busy[j * nx + i] = 1;
        }
    }
    const start = Math.floor((1.85 - ROOM.minZ) / S) * nx + Math.floor((-1.65 - ROOM.minX) / S); // in front of the door
    const queue = [start], seen = new Uint8Array(nx * nz);
    seen[start] = 1;
    let best = { x: cx(start % nx), z: cz(Math.floor(start / nx)), d: 1e9 };
    for (let h = 0; h < queue.length; h++) {
      const i = queue[h] % nx, j = Math.floor(queue[h] / nx), d = Math.hypot(cx(i) - x, cz(j) - z);
      if (d < best.d) best = { x: cx(i), z: cz(j), d };
      for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = i + a, v = j + b, k = v * nx + u;
        if (u < 0 || v < 0 || u >= nx || v >= nz || seen[k] || busy[k]) continue;
        seen[k] = 1;
        queue.push(k);
      }
    }
    return best;
  }
  private stuckT = 0;
  private stuckAt = new THREE.Vector3();
  /** pushing against something without moving for a while, in a place he cannot leave: step out of it */
  private unstick(dt: number, moving: boolean) {
    const p = this.body.position;
    if (!moving || Math.hypot(p.x - this.stuckAt.x, p.z - this.stuckAt.z) > 0.15) { this.stuckT = 0; this.stuckAt.set(p.x, 0, p.z); return; }
    this.stuckT += dt;
    if (this.stuckT < 1.8) return;
    this.stuckT = 0;
    const q = this.nearestFree(p.x, p.z);
    if (q.d > 0.12) { p.set(q.x, 0.32, q.z); this.body.velocity.setZero(); this.sfx('pop'); }
  }

  private getUp() {
    const yaw = this.char.endRagdoll() ?? this.facing;
    const p = this.char.root.position;
    p.x = clamp(p.x, ROOM.minX + 0.35, ROOM.maxX - 0.35);
    p.z = clamp(p.z, ROOM.minZ + 0.35, ROOM.maxZ - 0.35);
    const spot = this.nearestFree(p.x, p.z);
    if (spot.d > 0.1) { p.x = spot.x; p.z = spot.z; }
    this.body.position.set(p.x, 0.32, p.z);
    this.body.velocity.setZero();
    this.hvel.set(0, 0, 0);
    this.physics.world.addBody(this.body);
    this.facing = yaw;
    this.controlLock = this.char.getUpTime * 0.85;
    this.char.face.set('dizzy', 2.2);
    this.char.stars.visible = true;
    setTimeout(() => (this.char.stars.visible = false), 2200);
    this.sfx('thud', 0.5);
  }

  private updateSlip() {
    if (this.char.ragdoll || !this.grounded || this.time - this.lastSlip < 6) return;
    const speed = Math.hypot(this.hvel.x, this.hvel.z);
    if (speed < 1.8) return;
    const feet = this.char.root.position;
    for (const it of this.items) {
      if (it.kind !== 'sock' || it.held || it.done || !it.inWorld) continue;
      const p = it.body.position;
      if (p.y > 0.2) continue;
      const d = Math.hypot(p.x - feet.x, p.z - feet.z);
      if (d < 0.5) {
        const chance = this.D.slip * (speed > 3.5 ? 1 : 0.35) * (it.mysterious ? 2 : 1);
        this.lastSlip = this.time - 4; // check again shortly
        if (Math.random() < chance) {
          this.lastSlip = this.time;
          this.counters.slips++;
          this.unlock('slip');
          this.sfx('slip');
          this.say(pick(LINES.slip), 'scream', true);
          const fwd = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
          it.body.velocity.set(-fwd.x * 4, 2, -fwd.z * 4);
          this.goRagdoll(fwd.multiplyScalar(2.6), true);
        }
        return;
      }
    }
  }

  // ------------------------------------------------------------------ holding / throwing
  private pickUp(it: Item) {
    if (it.category === 'chair') {
      it.body.wakeUp();
      it.body.angularVelocity.y = (Math.random() < 0.5 ? -1 : 1) * 14;
      // a spin also rolls it a little towards its place, so it can always be freed from a corner
      const cs = this.room.chairSlot.pos, dx = cs.x - it.body.position.x, dz = cs.z - it.body.position.z, l = Math.hypot(dx, dz);
      if (l > 0.4) {
        it.body.velocity.x = (dx / l) * 1.8; it.body.velocity.z = (dz / l) * 1.8;
        const x0 = it.body.position.x, z0 = it.body.position.z;
        this.tweens.push({ t: 0, dur: 0.5, update: () => {}, done: () => {
          // wedged under the table edge or behind something: yank it free
          if (Math.hypot(it.body.position.x - x0, it.body.position.z - z0) < 0.15) this.rollChair(x0 + dx * 0.55, z0 + dz * 0.55);
        } });
      }
      this.sfx('whoosh');
      if (Math.random() < 0.5) this.say(LINES.chair, 'happy');
      return;
    }
    this.physics.world.removeBody(it.body);
    it.inWorld = false;
    it.held = true;
    this.held = it;
    it.touched = true;
    it.lidOpen = false;
    this.pickupT = 0.3;
    this.sfx('pickup');
    // the item stays in world space; the player's arms reach for it (IK) and carry it with a per-item grip
    this.scene.attach(it.mesh);
    this.char.grab(it.mesh, gripFor(it.kind, it.mesh));
    if (it.underBed) this.sayOnce('pizzaBed', LINES.pizzaBed, 'shock');
    else if (it.kind === 'boxers') this.sayOnce('boxers', LINES.boxers, 'shock');
    else if (it.kind === 'vacuum') this.sayOnce('vacuum', 'Time to SUCC.', 'determined');
    else if (it.category === 'dirty' && Math.random() < 0.35) this.char.face.set('disgust', 1.5);
    else if (it.mysterious) this.char.face.set('shock', 1.5);
    else if (it.kind === 'gpu') this.sayOnce('gpu', LINES.gpu, 'happy');
    else if (it.kind === 'cable') this.sayOnce('cable', LINES.cable, 'smug');
    else if (it.kind === 'crt') this.sayOnce('crt', LINES.crt, 'determined');
    else if (it.body.mass > 7) this.sayOnce('heavy', pick(LINES.heavyLift), 'determined');
  }

  release(it: Item, vel: THREE.Vector3, spin = false) {
    if (this.char.holding === it.mesh) this.char.letGo();
    this.scene.attach(it.mesh);
    if (it.kind === 'vacuum') {
      const up = it.mesh.userData.upright as THREE.Object3D;
      up.rotation.x = 0;
      it.mesh.position.y = Math.max(it.mesh.position.y, 0.02);
      it.mesh.rotation.set(0, it.mesh.rotation.y, 0);
    }
    const wp = it.mesh.getWorldPosition(new THREE.Vector3());
    const wq = it.mesh.getWorldQuaternion(new THREE.Quaternion());
    // never release inside walls
    wp.x = clamp(wp.x, ROOM.minX + 0.12, ROOM.maxX - 0.12);
    wp.z = clamp(wp.z, ROOM.minZ + 0.12, ROOM.maxZ - 0.12);
    it.body.position.set(wp.x, wp.y, wp.z);
    it.body.quaternion.set(wq.x, wq.y, wq.z, wq.w);
    it.body.velocity.set(vel.x, vel.y, vel.z);
    it.body.angularVelocity.set(spin ? rand(-10, 10) : 0, spin ? rand(-10, 10) : 0, spin ? rand(-10, 10) : 0);
    this.physics.world.addBody(it.body);
    it.body.wakeUp();
    it.inWorld = true;
    it.held = false;
    if (this.held === it) this.held = null;
    this.using = false;
    this.audio.vacuum(false);
  }

  private drop() {
    if (!this.held) return;
    const f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const it = this.held;
    this.release(it, f.multiplyScalar(1.2).add(v3(this.hvel.x * 0.5, 0.8, this.hvel.z * 0.5)));
    this.sfx('drop');
    if (this.dropInto(it)) return;
    // generous snapping when gently dropped near the right spot
    this.trySnap(it, 0.65);
  }

  /** letting go right above (or just in front of) the correct container counts as putting it in */
  private dropInto(it: Item) {
    const r = this.room, p = it.body.position, f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const near = (c: { x: number; z: number }, reach: number) => {
      const me = this.char.root.position, dx = c.x - me.x, dz = c.z - me.z, d = Math.hypot(dx, dz);
      return Math.hypot(c.x - p.x, c.z - p.z) < reach && (d < 0.3 || (dx * f.x + dz * f.z) / d > 0.6);
    };
    if (it.category === 'garbage' && near(r.bin.center, r.bin.radius + 0.32)) { this.dispose(it, 'bin'); return true; }
    if (it.category === 'dirty' && near(r.basket.center, r.basket.radius + 0.32)) { this.dispose(it, 'basket'); return true; }
    if ((it.category === 'cable' || it.category === 'ewaste') && near(r.crates[it.category].center, 0.55)) { this.storeInCrate(it, it.category); return true; }
    return false;
  }

  private throwHeld(power: number) {
    if (!this.held) return;
    const it = this.held;
    const L = v3(Math.sin(this.yaw) * Math.cos(this.pitch), -Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const dir = L.clone().add(v3(0, 0.18, 0)).normalize();
    let speed = (3.5 + power * 9.5) * clamp(1.15 - it.body.mass * 0.055, 0.35, 1);
    let oops = false;
    if (Math.random() < 0.1 && power > 0.3 && it.kind !== 'vacuum') {
      oops = true;
      dir.set(rand(-1, 1), rand(0.4, 1), rand(-1, 1)).normalize();
      speed *= 1.6;
    }
    // release from where the hands are, nudged just outside the body capsule
    it.mesh.updateMatrixWorld();
    const fwdT = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const start = it.mesh.getWorldPosition(new THREE.Vector3());
    const rel = start.clone().sub(this.char.root.position);
    const ahead = rel.dot(fwdT);
    if (ahead < 0.42) start.addScaledVector(fwdT, 0.42 - ahead);
    start.y = Math.max(start.y, this.char.root.position.y + 0.9);
    this.scene.attach(it.mesh);
    it.mesh.position.copy(start);
    this.release(it, dir.multiplyScalar(speed).add(v3(this.hvel.x * 0.5, 0, this.hvel.z * 0.5)), true);
    it.thrownFrom = this.char.root.position.clone();
    it.thrownAt = this.time;
    this.throwT = 0.3;
    this.sfx('throw');
    if (power > 0.97) this.unlock('yeet');
    if (oops) {
      this.say(pick(LINES.oops), 'shock', true);
      this.sfx('whoosh');
    } else if (power > 0.8) this.char.face.set('determined', 0.8);
  }

  /** Held items are placed by the character (IK grip system) during updateCharacter. */
  private updateHeld(dt: number) {
    void dt;
    if (this.held && this.char.holding !== this.held.mesh) this.char.grab(this.held.mesh, gripFor(this.held.kind, this.held.mesh));
  }

  // ------------------------------------------------------------------ laundry basket (both hands on the handles)
  private pickUpBasket() {
    const b = this.room.basket;
    if (!b.group || this.basketCarry) return;
    if (b.body) this.physics.world.removeBody(b.body);
    b.body = null;
    this.scene.attach(b.group);
    this.char.grab(b.group, basketGrip());
    this.basketCarry = true;
    this.pickupT = 0.5;
    this.sfx('pickup');
    this.say(pick(b.count > 6 ? LINES.heavyLift : LINES.basketUp), 'determined');
    this.basketFrom = b.center.clone();
  }

  private putDownBasket(silent = false) {
    const b = this.room.basket;
    if (!b.group || !this.basketCarry) return;
    const f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const p = this.char.root.position.clone().addScaledVector(f, 0.62);
    const m = b.radius + 0.05;
    p.x = clamp(p.x, ROOM.minX + m, ROOM.maxX - m);
    p.z = clamp(p.z, ROOM.minZ + m, ROOM.maxZ - m);
    // don't park it inside furniture: probe straight down for static tops
    this.camRes.reset();
    this.physics.world.raycastClosest(new CANNON.Vec3(p.x, 1.5, p.z), new CANNON.Vec3(p.x, 0.02, p.z), { collisionFilterMask: GROUP.STATIC, skipBackfaces: true }, this.camRes);
    if (this.camRes.hasHit && this.camRes.hitPointWorld.y > 0.08) {
      p.copy(this.char.root.position).addScaledVector(f, -0.05);
      p.x = clamp(p.x, ROOM.minX + m, ROOM.maxX - m);
      p.z = clamp(p.z, ROOM.minZ + m, ROOM.maxZ - m);
      // step back so the player isn't standing in it
      this.body.position.x -= f.x * 0.6;
      this.body.position.z -= f.z * 0.6;
    }
    this.char.letGo();
    this.room.group.attach(b.group);
    b.group.position.set(p.x, 0, p.z);
    b.group.rotation.set(0, this.facing, 0);
    b.center.set(p.x, 0, p.z);
    b.body = this.physics.hollowCylinder(p.x, p.z, b.radius, b.top, 12);
    this.basketCarry = false;
    if (silent) return;
    this.sfx('place');
    if (this.basketFrom && this.basketFrom.distanceTo(b.center) > 1.0) this.unlock('basket');
    this.say(pick(LINES.basketDown), 'smug');
  }

  private furnitureUsed = new Set<string>();
  private useFurniture(id: string) {
    this.probeDirty = 1; // lights or curtains changed: refresh reflections
    const ia = this.room.interactable(id);
    if (!ia) return;
    const on = ia.act();
    this.doorT = 0.6; // small reach gesture
    this.furnitureUsed.add(id);
    if (['switch', 'lamp', 'tv'].every((k) => this.furnitureUsed.has(k))) this.unlock('electrician');
    switch (id) {
      case 'switch':
        this.sfx('pop');
        if (!on) this.unlock('lights');
        this.say(pick(on ? LINES.lightsOn : LINES.lightsOff), on ? 'disgust' : 'smug');
        break;
      case 'lamp':
        this.sfx('pop');
        if (Math.random() < 0.5) this.say(pick(LINES.lamp), 'smug');
        break;
      case 'tv':
        this.sfx('pop');
        this.say(pick(on ? LINES.tvOn : LINES.tvOff), on ? 'happy' : 'determined');
        break;
      case 'pc':
        this.sfx(on ? 'airhorn' : 'magic');
        this.unlock('rgb');
        this.say(pick(on ? LINES.rgbParty : LINES.rgbCalm), on ? 'happy' : 'smug');
        break;
      default:
        if (id.startsWith('curtains')) {
          this.sfx('whoosh');
          const both = this.room.interactables.filter((i) => i.id.startsWith('curtains')).every((i) => i.label().startsWith('Open'));
          if (both) this.unlock('drama');
          this.say(pick(on ? LINES.curtainsClose : LINES.curtainsOpen), on ? 'smug' : 'shock');
        }
    }
  }

  // ------------------------------------------------------------------ interaction
  private updateInteraction(dt: number) {
    if (this.char.ragdoll) {
      this.hud.setPrompt(null);
      this.targetRing.visible = false;
      return;
    }
    const inp = this.input;
    // RMB: tap = drop, hold = charge & throw
    if (this.held) {
      if (inp.mouse.right) {
        this.rmbT += dt;
        if (this.rmbT > 0.18) this.charge = clamp((this.rmbT - 0.18) / 0.8, 0, 1);
      }
      if (inp.mouse.rightReleased) {
        if (this.rmbT <= 0.18) this.drop();
        else this.throwHeld(this.charge);
        this.rmbT = 0;
        this.charge = 0;
      }
    } else {
      this.rmbT = 0;
      this.charge = 0;
    }
    this.hud.setCharge(this.charge);

    // find target
    let target: Item | null = null;
    let wardrobe = false;
    let inter: string | null = null;
    const chest = this.char.root.position.clone().add(v3(0, 1.0, 0));
    if (!this.held && !this.basketCarry) {
      this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
      this.raycaster.far = 8;
      const meshes: THREE.Object3D[] = [];
      for (const it of this.items) if (!it.done && !it.held && it.inWorld) meshes.push(it.mesh);
      meshes.push(...this.room.interactMeshes);
      const hits = this.raycaster.intersectObjects(meshes, true);
      for (const h of hits) {
        if (h.point.distanceTo(chest) > 1.9) continue;
        const item = h.object.userData.item as Item | undefined;
        if (item) { target = item; break; }
        if (h.object.userData.wardrobe || h.object.parent?.userData.wardrobe) { wardrobe = true; break; }
        if (h.object.userData.interact) { inter = h.object.userData.interact as string; break; }
      }
      if (!target) {
        // aim assist: something small right under the crosshair wins over the furniture around it
        const ray = this.raycaster.ray, q = new THREE.Vector3();
        let near = 0.1;
        for (const it of this.items) {
          if (it.done || it.held || !it.inWorld) continue;
          q.set(it.body.position.x, it.body.position.y, it.body.position.z);
          if (q.distanceTo(chest) > 1.9) continue;
          // furniture never hides it (open wardrobe doors swing into the view), other items and closed doors do
          const wz = this.room.wardrobe, inside = q.x > wz.zoneMin.x - 0.05 && q.z > wz.zoneMin.z && q.z < wz.zoneMax.z;
          if (inside && !wz.doors[0].open) continue;
          const off = ray.distanceToPoint(q);
          if (off < near) { near = off; target = it; }
        }
        if (target) { wardrobe = false; inter = null; }
      }
      if (!target && !wardrobe && !inter) {
        // proximity fallback: closest thing in front of the player
        const f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
        const probe = this.char.root.position.clone().addScaledVector(f, 0.55);
        let best = 1.0;
        for (const it of this.items) {
          if (it.done || it.held || !it.inWorld) continue;
          const p = it.mesh.position;
          if (p.y > 1.7) continue;
          const d = Math.hypot(p.x - probe.x, p.z - probe.z);
          if (d < best) { best = d; target = it; }
        }
        if (!target && this.char.root.position.distanceTo(this.room.wardrobe.interactPos.clone().setY(0)) < 1.3) wardrobe = true;
        if (!target && !wardrobe) {
          const bc = this.room.basket.center;
          if (Math.hypot(bc.x - probe.x, bc.z - probe.z) < 0.6) inter = 'basket';
        }
      }
    }

    // prompt
    if (this.basketCarry) {
      this.hud.setPrompt(`<kbd>E</kbd>Put down <b>Laundry Basket</b>`);
      this.hud.setHeld(`Carrying: <b>Laundry Basket</b> (${this.room.basket.count} items inside)`);
      this.targetRing.visible = false;
    } else if (this.held) {
      const it = this.held;
      const dest = HINT[it.category];
      const tool = it.category === 'tool';
      const html = tool
        ? `<kbd>LMB</kbd>${it.kind === 'vacuum' ? 'Vacuum' : it.kind === 'spray' ? 'Spray & wipe screens' : 'Dust surfaces'} &nbsp; <kbd>E</kbd>Drop &nbsp; <kbd>RMB</kbd>Throw`
        : `<kbd>E</kbd>Drop &nbsp; <kbd>RMB</kbd>Hold to throw${dest ? ` &nbsp;·&nbsp; goes to: <b>${dest}</b>` : ''}`;
      this.hud.setPrompt(html);
      this.hud.setHeld(`Holding: <b>${it.name}</b>`);
      this.targetRing.visible = false;
    } else if (target) {
      const verb = target.category === 'chair' ? 'Spin' : 'Pick up';
      this.hud.setPrompt(`<kbd>E</kbd>${verb} <b>${target.name}</b>`);
      this.hud.setHeld(null);
      this.targetRing.visible = this.hud.settings.guidance;
      const tp = target.mesh.position;
      this.targetRing.position.set(tp.x, Math.max(0.015, tp.y - target.size * 0.5), tp.z);
      this.targetRing.scale.setScalar(0.8 + target.size * 2 + Math.sin(this.orbitT * 6) * 0.08);
    } else if (wardrobe) {
      this.hud.setPrompt(`<kbd>E</kbd>${this.room.wardrobe.doors[0].open ? 'Close' : 'Open'} <b>Wardrobe</b>`);
      this.hud.setHeld(null);
      this.targetRing.visible = false;
    } else if (inter) {
      this.hud.setPrompt(`<kbd>E</kbd>${this.room.interactable(inter)?.label() ?? 'Use'}`);
      this.hud.setHeld(null);
      this.targetRing.visible = false;
    } else {
      this.hud.setPrompt(null);
      this.hud.setHeld(null);
      this.targetRing.visible = false;
    }

    if (inp.hit('KeyE') && this.controlLock <= 0) {
      if (this.basketCarry) this.putDownBasket();
      else if (this.held) this.drop();
      else if (inter === 'basket' && !target && !wardrobe) this.pickUpBasket();
      else if (inter && !target && !wardrobe) this.useFurniture(inter);
      else if (target) this.pickUp(target);
      else if (wardrobe) {
        const open = this.room.toggleWardrobe();
        this.doorT = 1;
        this.sfx('door');
        if (open) this.sayOnce('wardrobe', LINES.wardrobe, 'smug');
      }
    }

    // ghosts for held item
    const hk = this.held?.kind;
    for (const g of this.ghosts) {
      g.mesh.visible = !g.slot.filled && g.kind === hk;
      if (g.mesh.visible) {
        const m = g.mesh.userData.ghostMat as THREE.MeshBasicMaterial;
        m.opacity = 0.25 + Math.sin(this.orbitT * 5) * 0.12;
      }
    }
    // ping markers (Q)
    this.pingT -= dt;
    let mi = 0;
    if (this.pingT > 0) {
      for (const it of this.items) {
        if (mi >= this.pingMarkers.length) break;
        if (it.done || it.held || ['tool', 'fun', 'chair'].includes(it.category)) continue;
        const tech = isTech(it.kind);
        const m = this.pingMarkers[mi++];
        m.visible = true;
        m.position.copy(it.mesh.position).add(v3(0, 0.35 + Math.sin(this.orbitT * 6 + mi) * 0.05, 0));
        (m.material as THREE.MeshBasicMaterial).color.set(it.category === 'garbage' ? '#ffd166' : it.category === 'dirty' ? '#8bc34a' : it.category === 'clean' ? '#7dd3ff' : it.category === 'ewaste' ? '#66e07a' : tech ? '#6aa8ff' : '#ff8fab');
      }
    }
    for (; mi < this.pingMarkers.length; mi++) this.pingMarkers[mi].visible = false;
  }

  // ------------------------------------------------------------------ tools
  private grimeHit(maxDist = 2.6) {
    this.raycaster.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    this.raycaster.far = 10;
    const meshes: THREE.Object3D[] = this.room.grimes.map((g) => g.mesh);
    meshes.push(this.room.bed.blanket);
    const hits = this.raycaster.intersectObjects(meshes, false);
    const head = this.char.root.position.clone().add(v3(0, 1.3, 0));
    let second: { grime: GrimeSurface; point: THREE.Vector3 } | null = null;
    for (const h of hits) {
      if (h.point.distanceTo(head) > maxDist) continue;
      if (h.object === this.room.bed.blanket) return { blanket: true as const, point: h.point };
      const g = h.object.userData.grime as GrimeSurface;
      if (g.kind === 'floor' || g.done) continue; // a finished surface never shields a dirty one behind it
      const wants = this.held?.kind === 'duster' ? 'dust' : this.held?.kind === 'spray' ? 'smudge' : null;
      if (!wants || g.kind === wants) return { grime: g, point: h.point };
      second ??= { grime: g, point: h.point };
    }
    return second;
  }

  private updateTools(dt: number) {
    const inp = this.input;
    const it = this.held;
    const wantUse = inp.mouse.left && this.controlLock <= 0 && !this.char.ragdoll;
    this.scrubbing = false;
    this.scrubBed = false;
    this.workFrac = null;
    const rate = this.D.rate;
    if (it && it.category === 'tool' && wantUse) {
      this.using = true;
      if (it.kind === 'vacuum') this.useVacuum(dt, rate);
      else {
        const tipLocal = it.kind === 'spray' ? v3(0, 0.09, 0.05) : v3(0, 0.25, 0);
        const tip = it.mesh.localToWorld(tipLocal);
        const L = this.camera.getWorldDirection(new THREE.Vector3());
        if (it.kind === 'spray') {
          this.effects.mist(tip, L);
          if (Math.random() < dt * 6) this.sfx('spray');
        } else if (Math.random() < 0.3) this.effects.dust(tip, 1);
        const hit = this.grimeHit();
        if (hit && 'grime' in hit && hit.grime) {
          const g = hit.grime;
          let eff = 0, radius = 0.1;
          if (it.kind === 'spray') { eff = g.kind === 'smudge' ? 5 : 2; radius = g.kind === 'smudge' ? 0.09 : 0.12; }
          else { eff = g.kind === 'dust' ? 7 : 1.2; radius = g.kind === 'dust' ? 0.2 : 0.08; }
          if (it.kind === 'duster' && g.kind === 'smudge') this.sayOnce('wrongtool1', LINES.wrongTool, 'disgust');
          g.cleanAt(hit.point, radius, eff * rate * dt);
          this.workFrac = g.clean;
          if (Math.random() < dt * 8) this.sfx(it.kind === 'spray' ? 'squeak' : 'wipe');
          if (g.kind === 'dust' && Math.random() < 0.5) this.effects.dust(hit.point, 2);
          if (g.kind === 'smudge' && Math.random() < 0.2) this.effects.sparkle(hit.point, 2);
        }
      }
    } else if (!it && wantUse) {
      // bare hands: smooth the blanket or (ew) wipe things
      const hit = this.grimeHit(2.4);
      if (hit && 'blanket' in hit) {
        const bed = this.room.bed;
        let best: (typeof bed.wrinkles)[number] | null = null;
        let bd = 0.55;
        for (const w of bed.wrinkles) {
          if (w.done) continue;
          const d = Math.hypot(w.pos.x - hit.point.x, w.pos.z - hit.point.z);
          if (d < bd) { bd = d; best = w; }
        }
        if (best) {
          this.scrubbing = true;
          this.scrubBed = true;
          best.progress = Math.min(1, best.progress + (dt / 1.5) * rate);
          bed.applyShape();
          this.workFrac = best.progress;
          if (Math.random() < dt * 10) this.sfx('wipe', 1.5);
          if (best.progress >= 1) {
            best.done = true;
            this.effects.sparkle(best.pos.clone().add(v3(0, 0.1, 0)), 30);
            this.registerClean(150, best.pos, 'Smooth!');
            this.sfx('magic');
          }
        }
      } else if (hit && 'grime' in hit && hit.grime) {
        this.scrubbing = true;
        hit.grime.cleanAt(hit.point, 0.08, 1.2 * rate * dt);
        this.workFrac = hit.grime.clean;
        this.sayOnce('hand', LINES.handWipe, 'disgust');
        if (Math.random() < dt * 8) this.sfx('wipe');
      }
      this.using = false;
    } else {
      if (this.using && it?.kind === 'vacuum') this.audio.vacuum(false);
      this.using = false;
    }
    this.hud.setWork(this.workFrac);
    // sucked socks get coughed back out
    for (let i = this.suckedSocks.length - 1; i >= 0; i--) {
      const s = this.suckedSocks[i];
      s.t -= dt;
      if (s.t <= 0) {
        this.suckedSocks.splice(i, 1);
        const vac = this.items.find((x) => x.kind === 'vacuum')!;
        const p = vac.mesh.position.clone().add(v3(0, 0.6, 0));
        s.item.mesh.visible = true;
        s.item.body.position.set(p.x, p.y, p.z);
        const f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
        s.item.body.velocity.set(-f.x * 5 + rand(-1, 1), 5.5, -f.z * 5 + rand(-1, 1));
        s.item.body.angularVelocity.set(rand(-15, 15), rand(-15, 15), rand(-15, 15));
        this.physics.world.addBody(s.item.body);
        s.item.inWorld = true;
        s.item.suckT = this.time;
        this.sfx('cough');
        this.effects.puff(p, '#999', 14);
        if (s.item.kind === 'sock') this.sayOnce('cough', LINES.sockCough, 'shock');
        else this.sayOnce('coughRam', LINES.ramCough, 'shock');
      }
    }
  }

  private useVacuum(dt: number, rate: number) {
    const vac = this.held!;
    const f = v3(Math.sin(this.facing), 0, Math.cos(this.facing));
    const nozzle = vac.mesh.position.clone().addScaledVector(f, 0.06).setY(0.03);
    const before = this.room.floorGrime.clean;
    this.room.floorGrime.cleanAt(nozzle, 0.42, 8 * rate * dt);
    this.workFrac = this.room.floorGrime.clean;
    // satisfying feedback: a faint shine where dirt was just lifted, and the canister fills up
    if (this.workFrac - before > 1e-5 && Math.random() < dt * 10) this.effects.sparkle(nozzle.clone().add(v3(rand(-0.2, 0.2), 0.03, rand(-0.2, 0.2))), 3, ['#ffffff', '#e8f6ff']);
    const fill = vac.mesh.userData.dustFill as THREE.Object3D | undefined;
    if (fill) fill.scale.y = clamp(0.05 + this.workFrac * 1.05, 0.05, 1);
    this.counters.vacuumTime += dt;
    if (this.counters.vacuumTime >= 30) this.unlock('vacuum');
    let load = 0;
    if (Math.random() < 0.5) this.effects.suck(nozzle.clone().add(v3(rand(-0.4, 0.4), 0.02, rand(-0.4, 0.4))), nozzle);
    // pull light objects
    for (const it of this.items) {
      if (it.done || it.held || !it.inWorld || it.body.mass > 1.2 || it.category === 'chair') continue;
      if (it.kind === 'sock' && this.time - it.suckT < 2) continue;
      const p = it.body.position;
      const d = Math.hypot(p.x - nozzle.x, p.y - nozzle.y, p.z - nozzle.z);
      if (d > 2.0) continue;
      const pull = v3(nozzle.x - p.x, nozzle.y + 0.05 - p.y, nozzle.z - p.z).normalize().multiplyScalar(26 * (1 - d / 2.0) * it.body.mass);
      it.body.applyForce(new CANNON.Vec3(pull.x, pull.y + 2 * it.body.mass, pull.z), it.body.position);
      it.body.wakeUp();
      load += 1 - d / 2;
      if (d < 0.32) {
        if (['paper', 'chips', 'can'].includes(it.kind)) {
          this.sfx('slurp');
          this.dispose(it, 'vacuum');
          if (Math.random() < 0.3) this.say(pick(LINES.vacuumEat), 'happy');
        } else if (it.kind === 'sock' || ((it.category === 'chips' || it.kind === 'ssd') && this.time - it.suckT > 2)) {
          this.sfx('slurp');
          this.physics.world.removeBody(it.body);
          it.inWorld = false;
          it.mesh.visible = false;
          this.suckedSocks.push({ item: it, t: 1.0 });
        }
      }
    }
    // the boss
    if (this.boss.alive) {
      const bp = this.boss.position;
      const d = Math.hypot(bp.x - nozzle.x, bp.z - nozzle.z);
      if (d < this.boss.radius + 1.0) {
        const pull = v3(nozzle.x - bp.x, 0, nozzle.z - bp.z).normalize().multiplyScalar(30);
        this.boss.body.applyForce(new CANNON.Vec3(pull.x, 0, pull.z), this.boss.body.position);
        for (let i = 0; i < 3; i++) this.effects.suck(bp.clone().add(v3(rand(-0.3, 0.3), rand(-0.2, 0.3), rand(-0.3, 0.3))), nozzle);
        load += 1.5;
        const died = this.boss.damage(16 * rate * dt);
        if (Math.random() < dt * 6) this.sfx('bonk', 0.3);
        if (died) this.bossDefeated();
      }
    }
    this.audio.vacuum(true, Math.min(1, load));
  }

  // ------------------------------------------------------------------ zones
  private dispose(it: Item, where: 'bin' | 'basket' | 'vacuum') {
    it.done = true;
    if (it.inWorld) this.physics.world.removeBody(it.body);
    it.inWorld = false;
    it.tweening = true;
    const start = it.mesh.position.clone();
    const startScale = it.mesh.scale.clone();
    const target = where === 'bin' ? this.room.bin.center.clone().setY(0.3) : where === 'basket' ? (this.basketCarry && this.room.basket.group ? this.room.basket.group.position.clone().add(v3(0, 0.3, 0)) : this.room.basket.center.clone().setY(0.3)) : this.held?.mesh.position.clone().setY(0.2) ?? start;
    this.tween(0.35, (k) => {
      it.mesh.position.lerpVectors(start, target, k);
      it.mesh.scale.copy(startScale).multiplyScalar(1 - k * 0.9);
      it.mesh.rotation.y += 0.3;
    }, () => {
      this.scene.remove(it.mesh);
      it.removed = true;
    });
    const at = target.clone().add(v3(0, 0.35, 0));
    if (it.category === 'garbage') {
      this.counters.garbage++;
      if (where !== 'vacuum') { this.sfx('bin'); this.effects.puff(at, '#cfc8b8', 16); }
      if (this.room.bin.lid) {
        const lid = this.room.bin.lid;
        lid.scale.set(1.15, 0.85, 1.15);
        this.tween(0.3, (k) => lid.scale.set(1.15 - 0.15 * k, 0.85 + 0.15 * k, 1.15 - 0.15 * k));
      }
      if (it.kind === 'pizza') {
        this.counters.pizza++;
        if (this.counters.pizza >= this.totals.pizza) this.unlock('pizza');
      }
      let base = it.kind === 'pizza' ? 150 : 100;
      if (where === 'bin' && it.thrownFrom && this.time - it.thrownAt < 4 && it.thrownFrom.distanceTo(this.room.bin.center) > 3) {
        base += 300;
        this.unlock('trick');
        this.hud.announce('TRICK SHOT!', pick(LINES.trick));
        this.say(pick(LINES.trick), 'happy', true);
        this.sfx('airhorn');
      }
      this.registerClean(base, at, where === 'vacuum' ? 'Slurp!' : 'Trash!');
    } else if (it.category === 'dirty') {
      this.sfx('laundry');
      this.effects.puff(at, '#a7c4a0', 14);
      this.room.basket.count++;
      if (it.kind === 'sock') {
        this.counters.socks++;
        if (this.counters.socks >= 5) this.unlock('sock');
        if (this.counters.socks === 1 || Math.random() < 0.3) this.say(LINES.sock[this.counters.socks === 1 ? 0 : Math.floor(rand(0, LINES.sock.length))], 'smug');
      }
      if (it.mysterious) {
        this.mysterySock = null;
        this.hud.sockWarning(false);
        this.effects.sparkle(at, 40, ['#c77dff', '#ffffff']);
        this.registerClean(500, at, 'MYSTERY SOCK BANISHED!', '#e0b3ff');
        this.sfx('magic');
      } else {
        this.counters.clothes++;
        this.registerClean(100, at, 'Laundry!', '#b6ffb0');
      }
    }
    if (Math.random() < 0.3 && !this.held && Math.hypot(this.hvel.x, this.hvel.z) < 0.5) this.doCelebrate(pick(['flex', 'cheer'] as Celebration[]), 0.8);
    else this.char.face.set('happy', 1.2);
  }

  /** cables and e-waste pile up visibly in their crate */
  private storeInCrate(it: Item, k: 'cable' | 'ewaste') {
    const c = this.room.crates[k], n = c.count++;
    this.physics.world.removeBody(it.body);
    it.inWorld = false;
    it.done = true;
    it.tweening = true;
    const big = it.size > 0.2 && k === 'ewaste' && it.variant === 4;
    const b = localBox(it.mesh), h = b.max.y - b.min.y;
    const to = big ? v3(c.center.x, 0.23, c.center.z + 0.02) : v3(c.center.x + rand(-0.06, 0.06), 0.03 + n * (k === 'cable' ? 0.028 : 0.045) + h / 2, c.center.z + rand(-0.02, 0.02));
    const q = new THREE.Quaternion().setFromEuler(big ? new THREE.Euler(0.25, Math.PI, 0) : new THREE.Euler(rand(-0.12, 0.12), rand(-0.25, 0.25) + (n % 2) * Math.PI, rand(-0.12, 0.12)));
    const sp = it.mesh.position.clone(), sq = it.mesh.quaternion.clone();
    this.tween(0.35, (t) => {
      it.mesh.position.lerpVectors(sp, to, t);
      it.mesh.position.y += Math.sin(t * Math.PI) * 0.2;
      it.mesh.quaternion.slerpQuaternions(sq, q, t);
    });
    this.sfx(k === 'cable' ? 'laundry' : 'bin');
    const at = c.center.clone().setY(0.6);
    this.registerClean(100, at, k === 'cable' ? 'Untangled!' : 'Recycled!', k === 'cable' ? '#7dd3ff' : '#8dff9a');
    if (k === 'ewaste') this.sayOnce('ewaste', LINES.ewaste, 'smug');
    this.char.face.set('happy', 1.2);
  }

  private snap(it: Item, pos: THREE.Vector3, rot: THREE.Euler, label: string) {
    it.done = true;
    it.tweening = true;
    const b = it.body;
    b.type = CANNON.Body.STATIC;
    b.mass = 0;
    b.updateMassProperties();
    b.velocity.setZero();
    b.angularVelocity.setZero();
    b.position.set(pos.x, pos.y, pos.z);
    const q = new THREE.Quaternion().setFromEuler(rot);
    b.quaternion.set(q.x, q.y, q.z, q.w);
    if (!it.inWorld) { this.physics.world.addBody(b); it.inWorld = true; }
    const sp = it.mesh.position.clone(), sq = it.mesh.quaternion.clone();
    this.tween(0.3, (k) => {
      it.mesh.position.lerpVectors(sp, pos, k);
      it.mesh.position.y += Math.sin(k * Math.PI) * 0.15;
      it.mesh.quaternion.slerpQuaternions(sq, q, k);
    }, () => {
      it.tweening = false;
      this.effects.sparkle(pos, 26);
    });
    this.sfx('place');
    this.registerClean(150, pos, label, '#7dd3ff');
    this.char.face.set('happy', 1.2);
  }

  private slotRot = (s: Slot) => new THREE.Euler(s.rotX ?? 0, s.rotY, 0, s.rotX && s.rotY ? 'YXZ' : 'XYZ');
  /** exact resting position: items of any size stand on the slot's surface */
  private slotPos(s: Slot, mesh: THREE.Object3D) {
    if (s.floor === undefined) return s.pos.clone();
    const b = localBox(mesh), m = new THREE.Matrix4().makeRotationFromEuler(this.slotRot(s));
    return s.pos.clone().setY(s.floor - b.applyMatrix4(m).min.y);
  }

  private trySnap(it: Item, radius: number) {
    if (it.done || !it.touched) return false;
    const p = it.held ? it.mesh.getWorldPosition(new THREE.Vector3()) : v3(it.body.position.x, it.body.position.y, it.body.position.z);
    const slots = it.kind === 'pillow' ? this.room.bed.pillowSlots : it.category === 'desk' ? this.room.deskSlots : it.kind === 'book' ? this.room.bookSlots : it.kind === 'shoe' ? this.room.shoeSlots : isTech(it.kind) ? this.room.techSlots : [];
    let best: Slot | null = null;
    let bd = it.kind === 'pillow' && radius > 0.5 ? 1.15 : radius, score = 1e9; // a pillow put down on the bed goes to the headboard
    for (const s of slots) {
      if (s.filled || s.accepts !== it.kind) continue;
      const d = Math.hypot(p.x - s.pos.x, p.z - s.pos.z);
      if (s.reach) {
        // storage furniture: anywhere in front of it counts; prefer the place reserved for this variant
        const sc = d + ((s.variant ?? 0) === it.variant ? 0 : 5);
        if (d < s.reach * (radius > 0.5 ? 1 : 0.6) && sc < score) { score = sc; best = s; }
      } else if (d < bd && Math.abs(p.y - s.pos.y) < (it.kind === 'pillow' ? 1 : 0.55)) { bd = d; best = s; }
    }
    if (best && it.kind === 'pccase' && it.grimes.some((g) => g.clean < 0.93)) {
      if (this.time - this.dirtyCaseT > 5) {
        this.dirtyCaseT = this.time;
        this.hud.announce('STILL DUSTY!', 'Dust its top, side and fans with the feather duster first');
        this.say(LINES.dustyPc, 'disgust', true);
      }
      return false;
    }
    if (best) {
      best.filled = true;
      it.lidOpen = true;
      this.snap(it, this.slotPos(best, it.mesh), this.slotRot(best), isTech(it.kind) ? pick(['Organized!', 'Filed!', 'Shelved!']) : it.category === 'desk' ? 'Desk +1' : it.kind === 'pillow' ? 'Fluffy!' : 'Organized!');
      return true;
    }
    return false;
  }

  private chairUpT = 0;
  /** glide the chair to the free floor spot nearest to (x, z) */
  private rollChair(x: number, z: number) {
    const b = this.chair.body, q = this.nearestFree(x, z), from = v3(b.position.x, b.position.y, b.position.z);
    this.sfx('whoosh');
    this.tweens.push({ t: 0, dur: 0.45, update: (k) => {
      b.position.set(lerp(from.x, q.x, k), from.y * (1 - k) + 0.02, lerp(from.z, q.z, k));
      b.velocity.setZero();
      b.wakeUp();
    } });
  }
  private updateZones() {
    const bin = this.room.bin, bas = this.room.basket, wr = this.room.wardrobe;
    for (const it of this.items) {
      if (it.done || it.held || !it.inWorld) continue;
      const p = it.body.position;
      // "rim magnet": near-miss throws get nudged into the bin / basket
      if (it.thrownAt && this.time - it.thrownAt < 3 && it.body.velocity.y < 0) {
        const tgt = it.category === 'garbage' ? bin : it.category === 'dirty' ? bas : null;
        if (tgt) {
          const dx = tgt.center.x - p.x, dz = tgt.center.z - p.z, hd = Math.hypot(dx, dz);
          if (hd < 0.65 && p.y > tgt.top - 0.05 && p.y < tgt.top + 0.9) {
            const k = 9 / Math.max(hd, 0.05);
            it.body.velocity.x += dx * k * (1 / 60);
            it.body.velocity.z += dz * k * (1 / 60);
            it.body.velocity.x *= 0.96;
            it.body.velocity.z *= 0.96;
          }
        }
      }
      const inBin =Math.hypot(p.x - bin.center.x, p.z - bin.center.z) < bin.radius * 0.95 && p.y < bin.top + 0.2 && p.y > 0.01;
      // while the player carries the basket its zone travels with it (things can still fall in)
      const bp = this.basketCarry && bas.group ? bas.group.position : bas.center;
      const by = this.basketCarry && bas.group ? bas.group.position.y : 0;
      const inBasket = Math.hypot(p.x - bp.x, p.z - bp.z) < bas.radius * 0.95 && p.y - by < bas.top + 0.2 && p.y - by > 0.01;
      if (inBin) {
        if (it.category === 'garbage') { this.dispose(it, 'bin'); continue; }
        if (it.category === 'dirty' || it.category === 'clean') {
          it.body.velocity.set(rand(-1, 1), 5, rand(-1, 1));
          this.sayOnce('clothesTrash', LINES.clothesInTrash, 'shock');
          this.sfx('boing');
          continue;
        }
      }
      if (inBin && (VALUABLE.has(it.category) || it.category === 'ewaste')) {
        it.body.velocity.set(rand(-1, 1), 5, rand(0.6, 1.6));
        this.sfx('boing');
        if (it.category === 'ewaste') this.sayOnce('ewasteBin', LINES.ewasteBin, 'smug');
        else this.sayOnce('valuable', LINES.valuable, 'shock');
        continue;
      }
      // crates: cables on the right of the dresser, broken electronics by the door
      let stored = false;
      for (const k of ['cable', 'ewaste'] as const) {
        const c = this.room.crates[k];
        const big = it.size > 0.2 ? 0.16 : 0.05;
        if (!it.touched || Math.abs(p.x - c.center.x) > c.hx + big || Math.abs(p.z - c.center.z) > c.hz + big + 0.05 || p.y > c.top + 0.5) continue;
        if (it.category === k) { this.storeInCrate(it, k); stored = true; } else if (it.category === 'garbage' || it.category === 'dirty' || VALUABLE.has(it.category)) {
          it.body.velocity.set(rand(-0.6, 0.6), 4.2, -2);
          this.sfx('boing');
          this.sayOnce('wrongCrate', LINES.wrongCrate, 'disgust');
        }
      }
      if (stored) continue;
      if (inBasket) {
        if (it.category === 'dirty') { this.dispose(it, 'basket'); continue; }
        if (it.category === 'garbage') {
          it.body.velocity.set(rand(-1, 1), 5, rand(-1, 1));
          this.sayOnce('trashBasket', LINES.trashInBasket, 'disgust');
          this.sfx('boing');
          continue;
        }
      }
      if (it.category === 'clean' && p.x > wr.zoneMin.x && p.x < wr.zoneMax.x && p.y > wr.zoneMin.y && p.y < wr.zoneMax.y && p.z > wr.zoneMin.z && p.z < wr.zoneMax.z) {
        const spot = wr.stack[Math.min(wr.filled, wr.stack.length - 1)];
        wr.filled++;
        this.snap(it, spot, new THREE.Euler(0, Math.PI / 2, 0), 'Folded & stored!');
        continue;
      }
      if (['desk', 'book', 'shoe', 'pillow'].includes(it.category) || isTech(it.kind)) {
        const speed = it.body.velocity.length();
        if (speed < 2.5) this.trySnap(it, 0.4);
      }
    }
    // chair
    const cp = this.chair.body.position;
    const cs = this.room.chairSlot;
    // a rolling chair belongs on the floor: if it got shoved up onto the table edge or a pile, let it roll down to a free spot
    this.chairUpT = cp.y > 0.14 ? this.chairUpT + 1 / 60 : 0;
    if (this.chairUpT > 1.5) {
      this.chairUpT = 0;
      this.rollChair(cp.x, cp.z);
    }
    const near = Math.hypot(cp.x - cs.pos.x, cp.z - cs.pos.z) < 0.6;
    if (near && !cs.done) {
      cs.done = true;
      this.registerClean(150, v3(cp.x, 1, cp.z), 'Chair tucked in!', '#7dd3ff');
      this.sfx('place');
    } else if (!near) cs.done = false;
  }

  // ------------------------------------------------------------------ boss
  private updateBoss(dt: number) {
    const b = this.boss;
    if (!this.bossTriggered && !this.sandbox) {
      const dustDone = this.room.dustGrimes.every((g) => g.done);
      if (this.cleanliness >= this.D.bossAt * 100 || this.time > 150 || dustDone) {
        this.bossTriggered = true;
        if (this.held?.kind === 'vacuum') this.audio.vacuum(false);
        this.playBossIntro();
        return;
      }
    }
    if (!b.alive) return;
    const res = b.update(dt, this.char.root.position, this.char.ragdoll, (p, r) => this.room.floorGrime.dirtyAt(p, r, this.difficulty === 'hard' ? 0.16 : 0.1));
    if (Math.random() < 0.3) this.effects.dust(b.position.clone().setY(0.05), 1);
    if (res === 'hit') {
      const dir = this.char.root.position.clone().sub(b.position).setY(0).normalize();
      this.sfx('bonk');
      this.say(pick(LINES.bossHit), 'pain', true);
      this.goRagdoll(dir.multiplyScalar(5).add(v3(0, 3, 0)), false);
    }
    this.hud.bossBar(true, b.healthFrac);
  }

  private bossDefeated() {
    const p = this.boss.position;
    this.effects.puff(p, '#bdb6a5', 120);
    this.effects.sparkle(p, 80, ['#ffd700', '#fff']);
    this.effects.confetti.burst(p, 150, v3(0, 1, 0), 6);
    this.sfx('objective');
    this.sfx('airhorn');
    this.hud.bossBar(false);
    this.hud.announce('BOSS DEFEATED!', 'Sir Dustalot has been vacuumed into oblivion');
    this.hud.flash(0.6);
    this.say(LINES.bossDefeated, 'happy', true);
    this.unlock('boss');
    this.registerClean(2500, p, 'BOSS SLAIN!', '#ff6b6b');
    this.audio.setMusic('chill');
    this.slowmoT = 1.4;
    this.timeScaleTarget = 0.3;
    this.doCelebrate('dab', 1.6);
  }

  // ------------------------------------------------------------------ timers & events
  private updateTimers(dt: number) {
    this.idleLineT -= dt;
    if (this.idleLineT <= 0) {
      this.idleLineT = rand(35, 60);
      this.say(pick(LINES.idle), pick(['smug', 'disgust', 'determined'] as Expression[]));
    }
    // mysterious sock
    if (this.sockRespawns > 0 && !this.mysterySock) {
      this.sockTimer -= dt;
      const allDone = this.objectives.length > 0 && this.objectives.every((o) => o.progress >= 0.999);
      if (this.sockTimer <= 0 || allDone) {
        this.sockRespawns = allDone ? 0 : this.sockRespawns - 1;
        this.sockTimer = rand(70, 110);
        this.spawnMysterySock(allDone);
      }
    }
    if (this.pickupT > 0) this.pickupT -= 0;
  }

  spawnMysterySock(final = false) {
    const sp = pick(this.room.spawnPoints);
    const it = createItem('sock', this.physics, v3(sp.x, 2.5, sp.z), new THREE.Euler(rand(0, 3), rand(0, 3), 0), Math.floor(rand(0, 5)));
    it.mysterious = true;
    it.name = 'Mysterious Sock (?!)';
    it.mesh.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.material = (m.material as THREE.MeshStandardMaterial).clone();
        (m.material as THREE.MeshStandardMaterial).emissive = new THREE.Color('#7b2cbf');
        (m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6;
      }
    });
    it.body.angularVelocity.set(5, 8, 3);
    this.scene.add(it.mesh);
    this.items.push(it);
    this.mysterySock = it;
    this.effects.sparkle(v3(sp.x, 2.4, sp.z), 50, ['#c77dff', '#ffffff']);
    this.effects.puff(v3(sp.x, 2.5, sp.z), '#c77dff', 20);
    this.sfx('magic');
    this.hud.sockWarning(true);
    this.say(final ? 'No... NOT AGAIN!' : pick(LINES.mysterious), 'shock', true);
    if (final) this.hud.announce('THE SOCK RETURNS', 'one. last. sock.');
  }

  private onSurfaceClean(g: GrimeSurface) {
    const p = g.mesh.getWorldPosition(new THREE.Vector3());
    this.effects.sparkle(p, 50);
    this.sfx('magic');
    this.registerClean(g.kind === 'floor' ? 800 : 300, p, g.kind === 'floor' ? 'FLOOR FOUND!' : `${g.name} spotless!`, '#9bf6ff');
    if (g.kind === 'floor') {
      this.unlock('floor');
      this.hud.announce('THE FLOOR EXISTS?!', 'Scientists are baffled');
    }
  }

  // ------------------------------------------------------------------ objectives
  private updateObjectives() {
    const r = this.room;
    const nonMyst = (c: string) => this.items.filter((i) => i.category === c && !i.mysterious);
    const garbage = nonMyst('garbage');
    const gDone = garbage.filter((i) => i.done).length;
    const dirty = nonMyst('dirty');
    const dDone = dirty.filter((i) => i.done).length;
    const avg = (a: GrimeSurface[]) => a.reduce((s, g) => s + g.clean, 0) / Math.max(1, a.length);
    const floor = clamp(r.floorGrime.clean / 0.93, 0, 1);
    const monitors = clamp(avg(r.monitorGrimes) / 0.93, 0, 1);
    const dustS = clamp(avg(r.dustGrimes) / 0.93, 0, 1);
    const bossPart = this.boss.defeated ? 1 : 0;
    const dust = this.sandbox ? dustS : dustS * 0.65 + bossPart * 0.35;
    const desk = r.deskSlots.filter((s) => s.filled).length;
    const places = r.bookSlots.filter((s) => s.filled).length + r.shoeSlots.filter((s) => s.filled).length + (r.chairSlot.done ? 1 : 0);
    const placesTotal = r.bookSlots.length + r.shoeSlots.length + 1;
    const bedN = r.bed.wrinkles.filter((w) => w.done).length + r.bed.pillowSlots.filter((s) => s.filled).length;
    const folded = nonMyst('clean');
    const fDone = folded.filter((i) => i.done).length;
    const pct = (x: number) => Math.floor(x * 100) + '%';
    const count = (id: string, name: string, cats: string[], hint: string, kinds?: string[]): ObjectiveView => {
      const l = this.items.filter((i) => cats.includes(i.category) && (!kinds || kinds.includes(i.kind)));
      const d = l.filter((i) => i.done).length;
      return { id, name, progress: l.length ? d / l.length : 1, label: `${d}/${l.length}`, hint, group: 'TECH WORKSHOP' };
    };
    const cases = clamp(avg(r.caseGrimes) / 0.93, 0, 1), fans = clamp(avg(r.fanGrimes) / 0.93, 0, 1);
    this.objectives = [
      { id: 'garbage', name: 'Throw garbage in the trash bin', progress: gDone / garbage.length, label: `${gDone}/${garbage.length}`, hint: 'Bin is next to the desk' },
      { id: 'laundry', name: 'Dirty clothes → laundry basket', progress: dDone / dirty.length, label: `${dDone}/${dirty.length}`, hint: 'Basket by the wardrobe' },
      { id: 'vacuum', name: 'Vacuum the floor', progress: floor, label: pct(floor), hint: 'Vacuum is in the corner by the door' },
      { id: 'bed', name: 'Make the bed', progress: bedN / 5, label: `${bedN}/5`, hint: 'Pillows + hold LMB on the crumpled blanket' },
      { id: 'desk', name: 'Organize the gaming desk', progress: desk / r.deskSlots.length, label: `${desk}/${r.deskSlots.length}`, hint: 'Keyboard, mouse, headset, controller' },
      { id: 'monitors', name: 'Clean the monitors and TVs', progress: monitors, label: pct(monitors), hint: 'Glass spray (LMB) on every screen' },
      { id: 'dust', name: this.sandbox ? 'Remove the dust' : 'Remove the dust (and its BOSS)', progress: dust, label: pct(dust), hint: 'Feather duster on dusty surfaces' },
      { id: 'wardrobe', name: 'Organize the wardrobe', progress: fDone / folded.length, label: `${fDone}/${folded.length}`, hint: 'Open it (E), drop clean clothes in' },
      { id: 'places', name: 'Put things where they belong', progress: places / placesTotal, label: `${places}/${placesTotal}`, hint: 'Books → shelf, shoes → mat, chair → desk' },
      count('gpus', 'Organize the graphics cards', ['gpu'], 'Component rack, upper shelf'),
      count('mobos', 'Shelve the motherboards', ['mobo'], 'Component rack, middle shelf'),
      count('chips', 'Sort the RAM and processors', ['chips'], 'Blue parts tray on the rack'),
      count('parts', 'Store the other PC parts', ['part'], 'Coolers, PSU, fans, drives, parts box → rack'),
      { id: 'cases', name: 'Clean the dusty PC cases', progress: cases, label: pct(cases), hint: 'Feather duster: top and side panels', group: 'TECH WORKSHOP' },
      { id: 'fans', name: 'Clean the computer fans', progress: fans, label: pct(fans), hint: 'Feather duster on case fronts and loose fans', group: 'TECH WORKSHOP' },
      count('pcs', 'Put the PCs on the rack', ['pc'], 'Bottom shelf, once they are dust-free'),
      count('laptops', 'Line up the laptops', ['laptop'], 'Front row of the big table'),
      count('screens', 'Line up the loose screens', ['screen'], 'Back row of the big table'),
      count('cables', 'Organize the cables', ['cable'], 'Blue CABLURI crate, right of the dresser'),
      count('tools', 'Hang up the tools', ['handtool'], 'Pegboard above the cable crate'),
      count('ewaste', 'Recycle the broken electronics', ['ewaste'], 'Green E-WASTE crate by the door'),
    ];
    for (const o of this.objectives) {
      if (o.progress >= 0.999 && !this.completedObjectives.has(o.id)) {
        this.completedObjectives.add(o.id);
        this.objectiveComplete(o.name);
      }
    }
    if (this.completedObjectives.has('cables')) this.unlock('wizard');
    if (this.objectives.filter((o) => o.group).every((o) => o.progress >= 0.999)) this.unlock('technician');
    let c = (this.objectives.reduce((s, o) => s + o.progress, 0) / this.objectives.length) * 100;
    if (this.mysterySock) c = Math.min(c, 99);
    this.cleanliness = c;
    const allDone = this.objectives.every((o) => o.progress >= 0.999);
    if (allDone && !this.mysterySock && (this.sockRespawns === 0) && !this.victoryDone && (this.boss.defeated || this.sandbox) && this.suckedSocks.length === 0) {
      this.cleanliness = 100;
      this.playVictory();
    }
  }

  private objectiveComplete(name: string) {
    this.sfx('objective');
    this.hud.announce('OBJECTIVE COMPLETE!', name);
    this.score += 1000;
    this.effects.confetti.burst(this.char.root.position.clone().add(v3(0, 2, 0)), 90, v3(0, 1, 0), 4);
    this.slowmoT = 1.2;
    this.timeScaleTarget = 0.4;
    if (!this.held || this.held.category === 'tool') this.doCelebrate(pick(['flex', 'cheer', 'dab', 'spin'] as Celebration[]), 1.6);
    this.say(pick(LINES.objective), 'happy', true);
  }

  private updateHudStats() {
    this.hud.setCleanliness(this.cleanliness);
    this.hud.setScore(this.score);
    this.hud.setTime(this.time);
    const left = clamp(1 - (this.time - this.lastClean) / this.D.combo, 0, 1);
    if (left <= 0 && this.combo > 1) this.combo = 1;
    this.hud.setCombo(this.combo, left);
    this.hud.setObjectives(this.objectives);
  }

  // ------------------------------------------------------------------ sandbox
  private sandboxKeys() {
    const inp = this.input;
    const rain = (kinds: Kind[], n: number) => {
      for (let i = 0; i < n; i++) {
        const it = this.add(pick(kinds), rand(-2, 2.5), rand(2.2, 2.6), rand(-1.5, 1.8), new THREE.Euler(rand(0, 3), rand(0, 3), rand(0, 3)), Math.floor(rand(0, 5)));
        it.body.angularVelocity.set(rand(-5, 5), rand(-5, 5), rand(-5, 5));
      }
      this.sfx('magic');
    };
    if (inp.hit('Digit1')) rain(['sock'], 12);
    if (inp.hit('Digit2')) rain(['pizza'], 5);
    if (inp.hit('Digit3')) rain(['bottle', 'can', 'paper', 'chips'], 10);
    if (inp.hit('Digit4')) {
      if (!this.boss.alive) {
        this.boss.hp = this.boss.maxHp;
        this.boss.setRadius(this.boss.maxR);
        this.boss.defeated = false;
        this.playBossIntro();
      }
    }
    if (inp.hit('Digit5')) rain(['ball', 'duck'], 6);
    if (inp.hit('KeyG')) {
      this.lowGrav = !this.lowGrav;
      this.physics.world.gravity.set(0, this.lowGrav ? -2.5 : -9.82, 0);
      this.hud.announce(this.lowGrav ? 'MOON GRAVITY' : 'NORMAL GRAVITY', 'G to toggle');
    }
  }
}

void lerp;
