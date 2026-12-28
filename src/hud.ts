import { PRESETS, savedPreset, type Preset } from './quality';
export interface ObjectiveView { group?: string;
  id: string;
  name: string;
  progress: number;
  label: string;
  hint: string;
}
export interface AchievementDef {
  id: string;
  name: string;
  desc: string;
  icon: string;
}

const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;

export interface Settings { sens: number; vol: number; music: number; tts: boolean; bloom: boolean; ao: boolean; guidance: boolean; preset: Preset }
export type Difficulty = 'easy' | 'normal' | 'hard';

export class HUD {
  root: HTMLElement;
  hud!: HTMLElement;
  private subTimer = 0;
  private ring!: SVGCircleElement;
  onStart?: (diff: Difficulty, sandbox: boolean) => void;
  onResume?: () => void;
  onRestart?: () => void;
  onMenu?: () => void;
  onIntro?: () => void;
  onSkip?: () => void;
  onSettings?: (s: Settings) => void;
  difficulty: Difficulty = 'normal';
  settings: Settings = { sens: 1, vol: 0.8, music: 0.45, tts: true, bloom: true, ao: true, guidance: false, preset: savedPreset() };
  private objEls = new Map<string, HTMLElement>();

  constructor(root: HTMLElement) {
    this.root = root;
    this.settings.bloom = PRESETS[this.settings.preset].bloom;
    this.settings.ao = PRESETS[this.settings.preset].ao;
    try {
      const s = JSON.parse(localStorage.getItem('rcs_settings') || 'null');
      if (s) Object.assign(this.settings, s);
    } catch { /* ignore */ }
    root.innerHTML = `
    <div id="hud" class="hidden">
      <div id="vignette"></div>
      <div id="stats" class="glass">
        <div id="ring">
          <svg width="92" height="92"><circle cx="46" cy="46" r="39" stroke="rgba(255,255,255,0.12)" stroke-width="8" fill="none"/>
          <circle id="ringc" cx="46" cy="46" r="39" stroke="url(#rg)" stroke-width="8" fill="none" stroke-linecap="round" stroke-dasharray="245" stroke-dashoffset="245"/>
          <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5e62"/><stop offset="0.5" stop-color="#ffd166"/><stop offset="1" stop-color="#3ddc84"/></linearGradient></defs></svg>
          <div class="pct"><span id="pct">0%</span><small>CLEAN</small></div>
        </div>
        <div class="statcol">
          <div class="stat">Score <b id="score">0</b></div>
          <div class="stat">Time <b id="time">0:00</b></div>
          <div id="combo"><div class="stat">Combo <span class="mult" id="mult">x1</span></div><div class="bar"><i id="combobar"></i></div></div>
          <div id="diffTag">NORMAL</div>
        </div>
      </div>
      <div id="objectives" class="glass"><h3><span>OBJECTIVES</span><span id="objcount">0/9</span></h3><div id="objlist"></div></div>
      <div id="bossbar" class="hidden"><div class="name">SIR DUSTALOT THE UNWASHED</div><div class="bar"><i id="bosshp"></i></div></div>
      <div id="sockwarn" class="glass hidden">🧦 A MYSTERIOUS SOCK HAS APPEARED…</div>
      <div id="crosshair"></div>
      <div id="work" class="hidden"><i></i></div>
      <div id="charge" class="hidden"><i></i></div>
      <div id="prompt" class="glass hidden"></div>
      <div id="held" class="glass hidden"></div>
      <div id="subtitle" class="hidden"></div>
      <div class="controls glass" id="controls">
        <div><kbd>WASD</kbd>Move <kbd>Shift</kbd>Sprint <kbd>Space</kbd>Jump <kbd>C</kbd>Crouch</div>
        <div><kbd>E</kbd>Pick up / interact / drop <kbd>LMB</kbd>Use tool · smooth bed</div>
        <div><kbd>RMB</kbd>Tap: drop · Hold: charge &amp; THROW</div>
        <div><kbd>V</kbd>Camera <kbd>I</kbd>Inspect <kbd>Wheel</kbd>Zoom <kbd>Q</kbd>Find mess <kbd>F</kbd>Flop <kbd>H</kbd>Hide help <kbd>Esc</kbd>Pause</div>
      </div>
      <div id="camtag">THIRD PERSON</div>
      <div id="toasts"></div>
      <div id="popups"></div>
      <div id="announce"><div class="big"></div><div class="small"></div></div>
    </div>
    <div class="letterbox top"></div><div class="letterbox bottom"></div>
    <div id="caption"></div>
    <div id="titlecard"><div class="sup"></div><div class="main"></div><div class="sub"></div></div>
    <button id="skip" class="hidden" type="button">SKIP <b>SPACE</b> ⏭</button>
    <div id="victoryTitle" class="hidden"><div id="victory"><div class="vt">MISSION ACCOMPLISHED</div><div class="vs">— HE FINALLY CLEANED HIS ROOM. —</div></div></div>
    <div id="flash"></div>

    <div id="mainmenu" class="screen dim hidden">
      <div class="menu glass">
        <div class="logo"><div class="l1">ROOM CLEANING<br/>SIMULATOR</div><div class="l2">THE FINAL BOSS</div></div>
        <div class="tagline">"Mom said clean your room. It has been 847 days."</div>
        <div class="label">DIFFICULTY</div>
        <div class="seg" id="diffseg">
          <button data-d="easy">EASY<small>Gentle socks</small></button>
          <button data-d="normal" class="on">NORMAL<small>Average mess</small></button>
          <button data-d="hard">HARD<small>Biohazard</small></button>
        </div>
        <button class="btn alt" id="btnStart">▶ START CLEANING</button>
        <div class="row"><button class="btn" id="btnSandbox">🧪 SANDBOX MODE</button><button class="btn ghost" id="btnAch">🏆 ACHIEVEMENTS</button></div>
        <div class="row"><button class="btn ghost" id="btnIntro">🎬 REPLAY INTRO</button><button class="btn ghost" id="btnHelp">❓ HOW TO PLAY</button><button class="btn ghost" id="btnSet">⚙ SETTINGS</button></div>
        <a class="credits" href="./THIRD_PARTY_LICENSES.txt" target="_blank" rel="noopener">Credits &amp; licences</a>
      </div>
    </div>

    <div id="pausemenu" class="screen dim hidden">
      <div class="menu glass">
        <div class="logo"><div class="l1" style="font-size:52px">PAUSED</div></div>
        <div class="tagline" id="pausequip">The mess is patiently waiting.</div>
        <button class="btn alt" id="btnResume">▶ RESUME</button>
        <button class="btn" id="btnRestart">↻ RESTART</button>
        <div class="row"><button class="btn ghost" id="btnSet2">⚙ SETTINGS</button><button class="btn ghost" id="btnHelp2">❓ CONTROLS</button></div>
        <button class="btn ghost" id="btnMenu">⌂ MAIN MENU</button>
      </div>
    </div>

    <div id="settings" class="screen dim hidden">
      <div class="menu glass">
        <div class="logo"><div class="l1" style="font-size:42px">SETTINGS</div></div>
        <div class="label">GRAPHICS</div>
        <div class="seg" id="gfxseg"><button data-g="low">LOW<small>Laptops</small></button><button data-g="medium">MEDIUM<small>Balanced</small></button><button data-g="high">HIGH<small>1080p / 1440p</small></button><button data-g="ultra">ULTRA<small>4K textures</small></button></div>
        <div class="setting">Mouse sensitivity <input type="range" id="sSens" min="0.2" max="3" step="0.05"></div>
        <div class="setting">Sound volume <input type="range" id="sVol" min="0" max="1" step="0.05"></div>
        <div class="setting">Music volume <input type="range" id="sMusic" min="0" max="1" step="0.05"></div>
        <div class="setting">Spoken voice lines (browser TTS) <input type="checkbox" id="sTTS"></div>
        <div class="setting">Bloom glow (turn off if slow) <input type="checkbox" id="sBloom"></div>
        <div class="setting">Guidance markers (rings &amp; highlights) <input type="checkbox" id="sGuide"></div>
        <div class="setting">Ambient occlusion / contact shadows (turn off if slow) <input type="checkbox" id="sAO"></div>
        <button class="btn alt" id="btnSetBack">✓ DONE</button>
      </div>
    </div>

    <div id="help" class="screen dim hidden">
      <div class="menu glass">
        <div class="logo"><div class="l1" style="font-size:42px">HOW TO CLEAN</div></div>
        <div class="helpgrid">
          <div><kbd>WASD</kbd> move · <kbd>Shift</kbd> sprint</div><div><kbd>Space</kbd> jump · <kbd>C</kbd>/<kbd>Ctrl</kbd> crouch</div>
          <div><kbd>E</kbd> pick up / open wardrobe / drop</div><div><kbd>LMB</kbd> use held tool</div>
          <div><kbd>RMB</kbd> tap = drop, hold = throw</div><div><kbd>V</kbd> first / third person</div>
          <div><kbd>Q</kbd> highlight remaining mess</div><div><kbd>F</kbd> dramatic flop (why not)</div>
          <div><kbd>Wheel</kbd> camera zoom</div><div><kbd>Esc</kbd> pause</div>
          <div><kbd>I</kbd> inspect / photo mode (orbit your character)</div><div><kbd>E</kbd> on lamp, light switch, TV, PC, curtains</div>
        </div>
        <div style="text-align:left;font-size:13px;opacity:.85;line-height:1.6">
          🗑 Garbage → <b>trash bin</b> by the desk (throw it in for trick shots!)<br/>
          🧦 Dirty clothes → <b>laundry basket</b> by the wardrobe (E to pick the basket up and carry it with both hands)<br/>
          👕 Clean folded clothes → open the <b>wardrobe</b> (E) and drop them inside<br/>
          🧹 Grab the <b>vacuum</b> (door corner) and hold LMB to vacuum the floor & fight the dust boss<br/>
          🧴 <b>Glass spray</b> + LMB on the monitors · 🪶 <b>Duster</b> + LMB on dusty furniture<br/>
          🛏 Put the pillows back, then hold LMB on the crumpled parts of the blanket (empty hands)<br/>
          ⌨ Desk gear, books, shoes and the chair go back to their places (an outline appears while you carry them)
        </div>
        <button class="btn alt" id="btnHelpBack">✓ GOT IT</button>
      </div>
    </div>

    <div id="achmenu" class="screen dim hidden">
      <div class="menu glass">
        <div class="logo"><div class="l1" style="font-size:42px">ACHIEVEMENTS</div></div>
        <div class="achgrid" id="achgrid"></div>
        <button class="btn alt" id="btnAchBack">✓ BACK</button>
      </div>
    </div>

    <div id="victoryPanel" class="screen hidden">
      <div class="menu glass" style="margin-top:28vh">
        <div class="rank" id="vrank">RANK S — CLEAN FREAK</div>
        <div class="vstats">
          <div><b id="vtime">0:00</b><span>TIME</span></div>
          <div><b id="vscore">0</b><span>SCORE</span></div>
          <div><b id="vcombo">x1</b><span>BEST COMBO</span></div>
          <div><b id="vach">0</b><span>ACHIEVEMENTS</span></div>
        </div>
        <div style="font-size:13px;opacity:.7;margin-bottom:8px" id="vflavor"></div>
        <div class="row"><button class="btn alt" id="vRestart">↻ CLEAN AGAIN</button><button class="btn" id="vSandbox">🧪 SANDBOX</button><button class="btn ghost" id="vMenu">⌂ MENU</button></div>
      </div>
    </div>`;
    this.hud = $(root, '#hud');
    this.ring = root.querySelector('#ringc') as SVGCircleElement;
    this.wire();
  }

  private settingsReturn: string = 'mainmenu';
  private helpReturn: string = 'mainmenu';

  private wire() {
    const r = this.root;
    r.querySelectorAll<HTMLButtonElement>('#diffseg button').forEach((b) =>
      b.addEventListener('click', () => {
        r.querySelectorAll('#diffseg button').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.difficulty = b.dataset.d as Difficulty;
      }),
    );
    $(r, '#btnStart').onclick = () => this.onStart?.(this.difficulty, false);
    $(r, '#btnSandbox').onclick = () => this.onStart?.(this.difficulty, true);
    $(r, '#btnIntro').onclick = () => this.onIntro?.();
    $(r, '#skip').onclick = (e) => { (e.currentTarget as HTMLElement).blur(); this.onSkip?.(); };
    $(r, '#btnResume').onclick = () => this.onResume?.();
    $(r, '#btnRestart').onclick = () => this.onRestart?.();
    $(r, '#btnMenu').onclick = () => this.onMenu?.();
    $(r, '#vRestart').onclick = () => this.onRestart?.();
    $(r, '#vSandbox').onclick = () => this.onStart?.(this.difficulty, true);
    $(r, '#vMenu').onclick = () => this.onMenu?.();
    const openSet = (from: string) => () => { this.settingsReturn = from; this.show('settings'); };
    $(r, '#btnSet').onclick = openSet('mainmenu');
    $(r, '#btnSet2').onclick = openSet('pausemenu');
    const openHelp = (from: string) => () => { this.helpReturn = from; this.show('help'); };
    $(r, '#btnHelp').onclick = openHelp('mainmenu');
    $(r, '#btnHelp2').onclick = openHelp('pausemenu');
    $(r, '#btnHelpBack').onclick = () => this.show(this.helpReturn);
    $(r, '#btnAch').onclick = () => this.show('achmenu');
    $(r, '#btnAchBack').onclick = () => this.show('mainmenu');
    const sSens = $<HTMLInputElement>(r, '#sSens'), sVol = $<HTMLInputElement>(r, '#sVol'), sMusic = $<HTMLInputElement>(r, '#sMusic');
    const sTTS = $<HTMLInputElement>(r, '#sTTS'), sBloom = $<HTMLInputElement>(r, '#sBloom'), sAO = $<HTMLInputElement>(r, '#sAO'), sGuide = $<HTMLInputElement>(r, '#sGuide');
    sSens.value = String(this.settings.sens);
    sVol.value = String(this.settings.vol);
    sMusic.value = String(this.settings.music);
    sTTS.checked = this.settings.tts;
    sBloom.checked = this.settings.bloom;
    sAO.checked = this.settings.ao !== false;
    sGuide.checked = this.settings.guidance;
    const gfx = r.querySelectorAll<HTMLButtonElement>('#gfxseg button');
    const mark = () => gfx.forEach((b) => b.classList.toggle('on', b.dataset.g === this.settings.preset));
    mark();
    gfx.forEach((b) => (b.onclick = () => {
      const p = b.dataset.g as Preset;
      this.settings.preset = p;
      sBloom.checked = PRESETS[p].bloom;
      sAO.checked = PRESETS[p].ao;
      mark();
      apply();
    }));
    const apply = () => {
      this.settings = { ...this.settings, guidance: sGuide.checked, sens: +sSens.value, vol: +sVol.value, music: +sMusic.value, tts: sTTS.checked, bloom: sBloom.checked, ao: sAO.checked };
      try { localStorage.setItem('rcs_settings', JSON.stringify(this.settings)); } catch { /* storage blocked */ }
      this.onSettings?.(this.settings);
    };
    [sSens, sVol, sMusic, sTTS, sBloom, sAO, sGuide].forEach((el) => el.addEventListener('input', apply));
    $(r, '#btnSetBack').onclick = () => this.show(this.settingsReturn);
  }

  screens = ['mainmenu', 'pausemenu', 'settings', 'help', 'achmenu', 'victoryPanel'];
  show(name: string | null) {
    for (const s of this.screens) $(this.root, '#' + s).classList.toggle('hidden', s !== name);
  }

  setHudVisible(v: boolean) {
    this.hud.classList.toggle('hidden', !v);
  }

  setCleanliness(p: number) {
    $(this.root, '#pct').textContent = Math.floor(p) + '%';
    this.ring.style.strokeDashoffset = String(245 * (1 - p / 100));
  }
  setScore(s: number) {
    $(this.root, '#score').textContent = Math.round(s).toLocaleString();
  }
  setTime(t: number) {
    $(this.root, '#time').textContent = fmtTime(t);
  }
  setDiff(text: string) {
    $(this.root, '#diffTag').textContent = text;
  }
  private lastMult = 1;
  setCombo(mult: number, frac: number) {
    const m = $(this.root, '#mult');
    m.textContent = 'x' + mult.toFixed(1).replace('.0', '');
    if (mult !== this.lastMult) {
      m.style.transform = 'scale(1.6)';
      setTimeout(() => (m.style.transform = ''), 150);
      this.lastMult = mult;
    }
    $(this.root, '#combobar').style.width = frac * 100 + '%';
  }

  setObjectives(list: ObjectiveView[]) {
    const host = $(this.root, '#objlist');
    let done = 0;
    let grp = '', open = 0;
    for (const o of list) {
      if ((o.group ?? '') !== grp) {
        grp = o.group ?? '';
        open = 0;
        if (!this.objEls.has('#' + grp)) {
          const t = document.createElement('div');
          t.className = 'objgrp';
          t.textContent = grp;
          host.appendChild(t);
          this.objEls.set('#' + grp, t);
        }
      }
      let el = this.objEls.get(o.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'obj';
        el.innerHTML = `<div class="chk"></div><div><span class="name"></span><span class="hint"></span><div class="pb"><i></i></div></div><div class="val"></div>`;
        host.appendChild(el);
        this.objEls.set(o.id, el);
      }
      const isDone = o.progress >= 0.999;
      if (isDone) done++;
      el.classList.toggle('done', isDone);
      $(el, '.chk').textContent = isDone ? '✓' : '';
      $(el, '.name').textContent = o.name;
      $(el, '.hint').textContent = isDone || open++ > 1 ? '' : o.hint; // hints for the next two tasks of each group
      ($(el, '.pb i') as HTMLElement).style.width = o.progress * 100 + '%';
      $(el, '.val').textContent = o.label;
    }
    $(this.root, '#objcount').textContent = `${done}/${list.length}`;
  }
  clearObjectives() {
    $(this.root, '#objlist').innerHTML = '';
    this.objEls.clear();
  }

  setPrompt(html: string | null) {
    const p = $(this.root, '#prompt');
    p.classList.toggle('hidden', !html);
    if (html && p.innerHTML !== html) p.innerHTML = html;
    $(this.root, '#crosshair').classList.toggle('active', !!html);
  }
  setHeld(text: string | null) {
    const p = $(this.root, '#held');
    p.classList.toggle('hidden', !text);
    if (text) p.innerHTML = text;
  }
  setCharge(f: number) {
    const c = $(this.root, '#charge');
    c.classList.toggle('hidden', f <= 0);
    ($(c, 'i') as HTMLElement).style.width = f * 100 + '%';
  }
  setWork(f: number | null) {
    const c = $(this.root, '#work');
    c.classList.toggle('hidden', f === null);
    if (f !== null) ($(c, 'i') as HTMLElement).style.width = f * 100 + '%';
  }
  setCamTag(t: string) {
    $(this.root, '#camtag').textContent = t;
  }
  toggleControls() {
    $(this.root, '#controls').classList.toggle('hidden');
  }

  subtitle(text: string, who = 'YOU') {
    const s = $(this.root, '#subtitle');
    s.innerHTML = `<span class="who">${who}:</span>${text}`;
    s.classList.remove('hidden');
    this.subTimer = 1.6 + text.length * 0.06;
  }
  toast(name: string, desc: string, icon: string) {
    const host = $(this.root, '#toasts');
    const el = document.createElement('div');
    el.className = 'toast glass';
    el.innerHTML = `<div class="ic">${icon}</div><div><div class="t">ACHIEVEMENT UNLOCKED</div><div class="n">${name}</div><div class="d">${desc}</div></div>`;
    host.appendChild(el);
    setTimeout(() => el.classList.add('out'), 4200);
    setTimeout(() => el.remove(), 4700);
  }
  popup(text: string, x: number, y: number, color = '#ffe66d', size = 22) {
    const el = document.createElement('div');
    el.className = 'popup';
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.color = color;
    el.style.fontSize = size + 'px';
    el.textContent = text;
    $(this.root, '#popups').appendChild(el);
    setTimeout(() => el.remove(), 1300);
  }
  announce(big: string, small = '') {
    const a = $(this.root, '#announce');
    $(a, '.big').textContent = big;
    $(a, '.small').textContent = small;
    a.classList.remove('show');
    void a.offsetWidth;
    a.classList.add('show');
  }
  bossBar(visible: boolean, frac = 1) {
    $(this.root, '#bossbar').classList.toggle('hidden', !visible);
    ($(this.root, '#bosshp') as HTMLElement).style.width = frac * 100 + '%';
  }
  sockWarning(on: boolean) {
    $(this.root, '#sockwarn').classList.toggle('hidden', !on);
  }
  flash(strength = 0.8) {
    const f = $(this.root, '#flash');
    f.style.transition = 'none';
    f.style.opacity = String(strength);
    void f.offsetWidth;
    f.style.transition = 'opacity 0.6s';
    f.style.opacity = '0';
  }

  // cinematics
  cinema(on: boolean) {
    this.root.classList.toggle('cine', on);
    $(this.root, '#skip').classList.toggle('hidden', !on);
  }
  caption(text: string | null, small = '') {
    const c = $(this.root, '#caption');
    if (text) {
      c.textContent = text;
      if (small) c.appendChild(Object.assign(document.createElement('small'), { textContent: small }));
    }
    c.classList.toggle('show', !!text);
  }
  titleCard(sup: string | null, main = '', sub = '', logo = false) {
    const t = $(this.root, '#titlecard');
    t.classList.toggle('logo2', logo);
    if (sup !== null) {
      $(t, '.sup').textContent = sup;
      $(t, '.main').textContent = main;
      $(t, '.sub').textContent = sub;
    }
    t.classList.toggle('show', sup !== null);
  }
  victoryTitle(on: boolean) {
    $(this.root, '#victoryTitle').classList.toggle('hidden', !on);
  }
  victoryPanel(stats: { time: number; score: number; combo: number; ach: number; rank: string; flavor: string }) {
    $(this.root, '#vtime').textContent = fmtTime(stats.time);
    $(this.root, '#vscore').textContent = Math.round(stats.score).toLocaleString();
    $(this.root, '#vcombo').textContent = 'x' + stats.combo.toFixed(1).replace('.0', '');
    $(this.root, '#vach').textContent = String(stats.ach);
    $(this.root, '#vrank').textContent = stats.rank;
    $(this.root, '#vflavor').textContent = stats.flavor;
    this.show('victoryPanel');
    const p = $(this.root, '#victoryPanel');
    p.classList.remove('show');
    requestAnimationFrame(() => p.classList.add('show'));
  }
  renderAchievements(defs: AchievementDef[], got: Set<string>) {
    $(this.root, '#achgrid').innerHTML = defs
      .map((d) => `<div class="ach ${got.has(d.id) ? 'got' : ''}"><div class="ic">${got.has(d.id) ? d.icon : '🔒'}</div><div><b>${d.name}</b>${d.desc}</div></div>`)
      .join('');
  }
  pauseQuip(t: string) {
    $(this.root, '#pausequip').textContent = t;
  }

  update(dt: number) {
    if (this.subTimer > 0) {
      this.subTimer -= dt;
      if (this.subTimer <= 0) $(this.root, '#subtitle').classList.add('hidden');
    }
  }
}

export function fmtTime(t: number) {
  const m = Math.floor(t / 60), s = Math.floor(t % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
