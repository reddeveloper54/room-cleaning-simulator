import './style.css';
import { Game, CLIPS } from './game';
import { Character } from './character';
import { Father } from './father';
import { loadProps } from './props';
import { loadPBR, pbrFiles } from './pbr';
import { PRESETS, savedPreset } from './quality';
import { expect, onProgress, prefetch } from './net';

const $ = (id: string) => document.getElementById(id)!;
const screen = $('loading');
let shown = 0;
function progress(p: number, text?: string) {
  shown = Math.max(shown, Math.min(100, p));
  $('ld-fill').style.transform = `scaleX(${shown / 100})`;
  $('ld-pct').textContent = `${Math.floor(shown)}%`;
  screen.setAttribute('aria-valuenow', String(Math.floor(shown)));
  if (text) $('ld-text').textContent = text;
}
const STEPS: [number, string][] = [[0, 'Unpacking the mess…'], [0.2, 'Scattering 46 computer parts…'], [0.42, 'Hiding socks in illegal places…'], [0.62, 'Growing the dust boss…'], [0.82, 'Waking up Dad…']];
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
function fail(title: string, detail: string) {
  $('ld-text').textContent = title;
  $('ld-detail').textContent = detail;
  $('ld-retry').hidden = false;
}

async function boot() {
  await (window as unknown as { rcsGate?: Promise<void> }).rcsGate; // browser check (public/compat.js); may wait for "Continue anyway"
  const q = PRESETS[savedPreset()];
  const models = ['player', 'tata', 'props', 'electronics', 'clutter'].map((n) => `models/${n}.glb`);
  const audio = ['audio/visemes.json', ...CLIPS.map((n) => `audio/${n}.wav`)];
  expect([...models, ...pbrFiles(), ...audio]);
  onProgress((f, a, b) => {
    progress(f * 88, STEPS.filter(([at]) => f >= at).pop()![1]);
    $('ld-detail').textContent = `${(a / 1e6).toFixed(1)} / ${(b / 1e6).toFixed(1)} MB`;
  });
  await Promise.all([
    Character.preload(models[0]), Father.preload(models[1]), loadProps(models[2]), loadProps(models[3]), loadProps(models[4]),
    loadPBR(q.tex, q.aniso), prefetch(audio),
  ]);
  progress(92, 'Building the room…');
  $('ld-detail').textContent = '';
  await pause(40); // plain timers: animation frames never fire while the page sits in a background tab
  const game = new Game($('app'));
  if (import.meta.env.DEV) {
    (window as unknown as { __game: Game }).__game = game;
    void import('./devtools').then((m) => m.installDevtools(game));
  }
  game.renderer.domElement.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    screen.style.display = ''; screen.style.opacity = '1';
    fail('The graphics driver was reset.', 'Your achievements are saved. Reload the page to continue.');
  });
  $('ld-detail').textContent = 'Preparing the graphics for your computer. The first visit takes the longest.';
  await game.start((f) => progress(92 + f * 7, 'Turning on the lights…'));
  await Promise.race([new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), pause(2500)]);
  progress(100, 'Ready.');
  await pause(250);
  screen.style.opacity = '0';
  setTimeout(() => (screen.style.display = 'none'), 700);
}
$('ld-retry').addEventListener('click', () => location.reload());
boot().catch((e) => {
  console.error(e);
  fail('The game could not be loaded.', /HTTP|fetch|network/i.test(String(e)) ? 'Please check your internet connection and try again.' : 'Please update your browser and graphics driver, then try again.');
});
