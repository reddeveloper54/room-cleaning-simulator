import { getBuffer } from './net';
import { rand, pick } from './util';

export type Sfx =
  | 'pickup' | 'drop' | 'throw' | 'bin' | 'laundry' | 'place' | 'squeak' | 'spray' | 'wipe'
  | 'slip' | 'thud' | 'bonk' | 'combo' | 'achievement' | 'celebrate' | 'boing' | 'step'
  | 'slurp' | 'cough' | 'door' | 'pop' | 'wahwah' | 'airhorn' | 'objective' | 'duck' | 'boss' | 'whoosh' | 'magic';

type MusicMode = 'off' | 'chill' | 'boss' | 'epic';

export class AudioSys {
  ctx: AudioContext | null = null;
  master!: GainNode;
  sfxGain!: GainNode;
  musicGain!: GainNode;
  private noise!: AudioBuffer;
  private vac: { src: AudioBufferSourceNode; osc: OscillatorNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private musicMode: MusicMode = 'off';
  private nextNote = 0;
  private step = 0;
  volume = 0.8;
  musicVolume = 0.45;
  useTTS = true;
  speaking = false;
  onSpeak?: (text: string, talking: boolean) => void;
  private voice: SpeechSynthesisVoice | null = null;

  // ---------- recorded clips (public/audio, produced locally by blender/scripts/60_father_voice.py)
  private bufs = new Map<string, AudioBuffer>();
  private live = new Set<AudioBufferSourceNode>();
  visemes: Record<string, [number, string][]> = {};
  ready: Promise<void> | null = null;
  loadClips(names: string[]) {
    return (this.ready ??= (async () => {
      const j = await getBuffer('audio/visemes.json').then((b) => JSON.parse(new TextDecoder().decode(b))).catch(() => ({}));
      this.visemes = j;
      await Promise.all(names.map(async (n) => {
        try { this.bufs.set(n, await this.ctx!.decodeAudioData(await getBuffer(`audio/${n}.wav`))); } catch (e) { console.warn('audio', n, e); }
      }));
    })());
  }
  /** lowpass > 0 muffles the sound (behind a closed door) */
  clip(name: string, vol = 1, lowpass = 0) {
    const b = this.bufs.get(name);
    if (!this.ctx || !b) return { stop: () => undefined };
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = b; g.gain.value = vol;
    if (lowpass) { const f = this.ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lowpass; s.connect(f).connect(g); } else s.connect(g);
    g.connect(this.sfxGain);
    s.start();
    this.live.add(s);
    s.onended = () => this.live.delete(s);
    return { stop: () => { g.gain.setTargetAtTime(0, this.ctx!.currentTime, 0.05); setTimeout(() => { try { s.stop(); } catch { /* already over */ } }, 250); } };
  }
  stopClips() { for (const s of this.live) try { s.stop(); } catch { /* already over */ } this.live.clear(); }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.volume;
    const comp = this.ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(this.ctx.destination);
    this.sfxGain = this.ctx.createGain();
    this.sfxGain.connect(this.master);
    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicVolume;
    this.musicGain.connect(this.master);
    const len = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    if ('speechSynthesis' in window) {
      const pickVoice = () => {
        const vs = speechSynthesis.getVoices();
        this.voice = vs.find((v) => /en[-_](US|GB)/i.test(v.lang) && /male|david|guy|daniel|mark/i.test(v.name)) || vs.find((v) => /^en/i.test(v.lang)) || null;
      };
      pickVoice();
      speechSynthesis.onvoiceschanged = pickVoice;
    }
  }

  setVolume(v: number) {
    this.volume = v;
    if (this.ctx) this.master.gain.value = v;
  }
  setMusicVolume(v: number) {
    this.musicVolume = v;
    if (this.ctx) this.musicGain.gain.value = v;
  }

  // ---------- primitives ----------
  private tone(freq: number, dur: number, type: OscillatorType = 'sine', vol = 0.3, slideTo?: number, delay = 0, dest?: AudioNode) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest ?? this.sfxGain);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
  private noiseBurst(dur: number, vol = 0.3, freq = 1200, q = 1, type: BiquadFilterType = 'bandpass', delay = 0, slideTo?: number, dest?: AudioNode) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.playbackRate.value = rand(0.8, 1.2);
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (slideTo) f.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(dest ?? this.sfxGain);
    s.start(t, rand(0, 1));
    s.stop(t + dur + 0.05);
  }

  play(name: Sfx, intensity = 1) {
    if (!this.ctx) return;
    const v = Math.min(1, intensity);
    switch (name) {
      case 'pickup': this.tone(420, 0.12, 'sine', 0.25, 820); break;
      case 'drop': this.tone(300, 0.12, 'sine', 0.2, 160); break;
      case 'throw': this.noiseBurst(0.25, 0.25, 600, 2, 'bandpass', 0, 2400); break;
      case 'whoosh': this.noiseBurst(0.35, 0.3, 400, 1.5, 'bandpass', 0, 3000); break;
      case 'bin':
        this.tone(180, 0.25, 'square', 0.12, 90);
        this.noiseBurst(0.3, 0.35, 3000, 0.7, 'highpass');
        this.tone(660, 0.1, 'sine', 0.2, undefined, 0.12);
        this.tone(990, 0.15, 'sine', 0.2, undefined, 0.2);
        break;
      case 'laundry': this.noiseBurst(0.35, 0.3, 500, 0.8, 'lowpass'); this.tone(520, 0.12, 'triangle', 0.2, 780, 0.1); break;
      case 'place': this.tone(523, 0.1, 'triangle', 0.25); this.tone(784, 0.18, 'triangle', 0.25, undefined, 0.08); break;
      case 'magic': [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.25, 'sine', 0.15, undefined, i * 0.05)); break;
      case 'squeak': this.tone(rand(1200, 1700), 0.08, 'sine', 0.08 * v, rand(1800, 2400)); break;
      case 'wipe': this.noiseBurst(0.12, 0.08 * v, rand(2500, 4000), 3); break;
      case 'spray': this.noiseBurst(0.18, 0.18, 6000, 0.8, 'highpass'); break;
      case 'slip':
        this.tone(300, 0.7, 'sine', 0.3, 1600); // slide whistle up
        this.tone(1600, 0.5, 'sine', 0.25, 200, 0.7);
        break;
      case 'thud': this.tone(90, 0.3, 'sine', 0.5 * v, 40); this.noiseBurst(0.15, 0.3 * v, 300, 1, 'lowpass'); break;
      case 'bonk': this.tone(rand(500, 700), 0.15, 'square', 0.12 * v, 200); this.tone(120, 0.2, 'sine', 0.3 * v, 60); break;
      case 'boing': this.tone(150, 0.35, 'sine', 0.25, 520); this.tone(160, 0.35, 'triangle', 0.1, 600); break;
      case 'step': this.noiseBurst(0.06, 0.05 * v, 700, 1.2, 'lowpass'); break;
      case 'combo': {
        const base = 440 * Math.pow(2, Math.min(12, intensity * 2) / 12);
        this.tone(base, 0.12, 'square', 0.1);
        this.tone(base * 1.5, 0.16, 'square', 0.1, undefined, 0.06);
        break;
      }
      case 'achievement':
        [659, 784, 988, 1319].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.18, undefined, i * 0.09));
        this.tone(1319, 0.8, 'sine', 0.1, undefined, 0.4);
        break;
      case 'celebrate':
        [392, 494, 587, 784].forEach((f, i) => this.tone(f, 0.25, 'square', 0.08, undefined, i * 0.08));
        this.noiseBurst(0.6, 0.12, 5000, 0.5, 'highpass', 0.3);
        break;
      case 'objective':
        [523, 659, 784].forEach((f, i) => { this.tone(f, 0.6, 'sawtooth', 0.07, undefined, i * 0.12); this.tone(f / 2, 0.6, 'triangle', 0.1, undefined, i * 0.12); });
        this.tone(1047, 1.0, 'triangle', 0.15, undefined, 0.36);
        break;
      case 'slurp': this.tone(800, 0.25, 'sawtooth', 0.08, 120); this.noiseBurst(0.25, 0.2, 1500, 3, 'bandpass', 0, 300); break;
      case 'cough':
        for (let i = 0; i < 3; i++) this.noiseBurst(0.12, 0.35, 900, 1, 'bandpass', i * 0.15);
        this.tone(200, 0.15, 'square', 0.08, 120, 0.3);
        break;
      case 'door': this.tone(140, 0.4, 'sawtooth', 0.06, 90); this.noiseBurst(0.4, 0.06, 300, 4); break;
      case 'pop': this.tone(rand(600, 900), 0.08, 'sine', 0.2, 1400); break;
      case 'wahwah':
        [392, 370, 349, 330].forEach((f, i) => this.tone(f, i === 3 ? 0.8 : 0.35, 'sawtooth', 0.08, i === 3 ? 300 : undefined, i * 0.35));
        break;
      case 'airhorn':
        for (let i = 0; i < 3; i++) { this.tone(466, 0.22, 'sawtooth', 0.09, undefined, i * 0.25); this.tone(470, 0.22, 'square', 0.05, undefined, i * 0.25); }
        break;
      case 'duck': this.tone(900, 0.15, 'square', 0.1, 1400); this.tone(1100, 0.2, 'triangle', 0.08, 700, 0.1); break;
      case 'boss':
        this.tone(55, 2, 'sawtooth', 0.25, 40);
        this.tone(82, 2, 'sawtooth', 0.15, 60);
        this.noiseBurst(1.5, 0.3, 200, 1, 'lowpass');
        break;
    }
  }

  // ---------- vacuum loop ----------
  vacuum(on: boolean, load = 0) {
    if (!this.ctx) return;
    if (on && !this.vac) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 900;
      filter.Q.value = 0.6;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 110;
      const og = this.ctx.createGain();
      og.gain.value = 0.04;
      const gain = this.ctx.createGain();
      gain.gain.value = 0.0001;
      gain.gain.exponentialRampToValueAtTime(0.28, this.ctx.currentTime + 0.25);
      src.connect(filter).connect(gain);
      osc.connect(og).connect(gain);
      gain.connect(this.sfxGain);
      src.start();
      osc.start();
      this.vac = { src, osc, gain, filter };
    } else if (!on && this.vac) {
      const v = this.vac;
      v.gain.gain.cancelScheduledValues(this.ctx.currentTime);
      v.gain.gain.setValueAtTime(v.gain.gain.value, this.ctx.currentTime);
      v.gain.gain.exponentialRampToValueAtTime(0.0001, this.ctx.currentTime + 0.3);
      v.osc.frequency.exponentialRampToValueAtTime(40, this.ctx.currentTime + 0.3);
      v.src.stop(this.ctx.currentTime + 0.35);
      v.osc.stop(this.ctx.currentTime + 0.35);
      this.vac = null;
    }
    if (this.vac) {
      this.vac.osc.frequency.setTargetAtTime(110 + load * 60, this.ctx.currentTime, 0.1);
      this.vac.filter.frequency.setTargetAtTime(900 + load * 900, this.ctx.currentTime, 0.1);
    }
  }

  // ---------- music ----------
  setMusic(mode: MusicMode) {
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    this.step = 0;
    if (this.ctx) this.nextNote = this.ctx.currentTime + 0.1;
  }

  update() {
    if (!this.ctx || this.musicMode === 'off') return;
    const bpm = this.musicMode === 'chill' ? 84 : this.musicMode === 'boss' ? 150 : 72;
    const sixteenth = 60 / bpm / 4;
    while (this.nextNote < this.ctx.currentTime + 0.15) {
      this.schedule(this.step, this.nextNote, sixteenth);
      this.nextNote += sixteenth;
      this.step++;
    }
  }

  private schedule(step: number, t: number, s16: number) {
    const mg = this.musicGain;
    const delay = t - this.ctx!.currentTime;
    const bar = Math.floor(step / 16) % 4;
    const st = step % 16;
    if (this.musicMode === 'chill') {
      // lo-fi: Fmaj7 Em7 Dm7 Cmaj7
      const chords = [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [48, 52, 55, 59]];
      const ch = chords[bar];
      const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
      if (st === 0 || st === 10) ch.forEach((m) => this.tone(mtof(m), s16 * 7, 'triangle', 0.045, undefined, delay, mg));
      if (st % 8 === 0) this.tone(mtof(ch[0] - 12), s16 * 4, 'sine', 0.22, undefined, delay, mg);
      if (st === 0 || st === 7 || st === 10) this.tone(120, 0.18, 'sine', 0.35, 45, delay, mg);
      if (st === 4 || st === 12) this.noiseBurst(0.12, 0.09, 2000, 0.6, 'bandpass', delay, undefined, mg);
      if (st % 2 === 0) this.noiseBurst(0.04, 0.03, 8000, 0.8, 'highpass', delay, undefined, mg);
      if ([2, 6, 9, 14].includes(st) && Math.random() < 0.55) this.tone(mtof(pick(ch) + 12), s16 * 2, 'sine', 0.05, undefined, delay, mg);
    } else if (this.musicMode === 'boss') {
      const roots = [40, 40, 43, 38];
      const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
      const r = roots[bar];
      this.tone(mtof(r + (st % 4 === 2 ? 12 : 0)), s16 * 0.9, 'sawtooth', 0.08, undefined, delay, mg);
      if (st % 4 === 0) this.tone(110, 0.15, 'sine', 0.45, 40, delay, mg);
      if (st % 8 === 4) this.noiseBurst(0.14, 0.15, 1800, 0.7, 'bandpass', delay, undefined, mg);
      if (st === 0) [r + 24, r + 27, r + 31].forEach((m) => this.tone(mtof(m), s16 * 8, 'square', 0.03, undefined, delay, mg));
    } else if (this.musicMode === 'epic') {
      // big orchestral-ish fanfare: C - Ab - Bb - C
      const chords = [[48, 55, 60, 64, 67], [44, 51, 56, 60, 63], [46, 53, 58, 62, 65], [48, 55, 60, 64, 72]];
      const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
      const ch = chords[bar];
      if (st === 0) {
        ch.forEach((m) => {
          this.tone(mtof(m), s16 * 16, 'sawtooth', 0.035, undefined, delay, mg);
          this.tone(mtof(m) * 1.005, s16 * 16, 'sawtooth', 0.03, undefined, delay, mg);
        });
        this.tone(mtof(ch[0] - 12), s16 * 14, 'triangle', 0.25, undefined, delay, mg);
      }
      if (st % 4 === 0) this.tone(70, 0.5, 'sine', 0.5, 35, delay, mg); // timpani
      if (st === 12 || st === 14) this.tone(70, 0.3, 'sine', 0.35, 35, delay, mg);
      const mel = [[72, 0], [76, 4], [79, 8], [84, 12]];
      for (const [m, s] of mel) if (st === s) this.tone(mtof(m - (bar === 1 ? 4 : bar === 2 ? 2 : 0)), s16 * 3.5, 'square', 0.06, undefined, delay, mg);
      if (st === 0 && bar === 3) this.noiseBurst(2, 0.15, 6000, 0.4, 'highpass', delay, undefined, mg);
    }
  }

  // ---------- voice ----------
  say(text: string) {
    this.onSpeak?.(text, true);
    const done = () => {
      this.speaking = false;
      this.onSpeak?.(text, false);
    };
    if (this.useTTS && 'speechSynthesis' in window) {
      try {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(text);
        if (this.voice) u.voice = this.voice;
        u.rate = 1.08;
        u.pitch = rand(0.85, 1.1);
        u.volume = Math.min(1, this.volume * 1.1);
        u.onend = done;
        u.onerror = done;
        this.speaking = true;
        speechSynthesis.speak(u);
        setTimeout(() => { if (this.speaking) done(); }, 1200 + text.length * 80);
        return;
      } catch {
        /* fall through to gibberish */
      }
    }
    // gibberish blips (animal-crossing style)
    if (this.ctx) {
      const n = Math.min(24, Math.ceil(text.length / 2.5));
      for (let i = 0; i < n; i++) this.tone(rand(180, 320), 0.06, 'square', 0.06, undefined, i * 0.07);
    }
    this.speaking = true;
    setTimeout(done, 300 + text.length * 55);
  }
}
