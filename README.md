# Room Cleaning Simulator: The Final Boss

A gloriously over-the-top 3D cleaning game that runs in your browser. Clean the messiest tech bedroom in the world, defeat the dust boss and survive Dad.

![The messy bedroom](public/cover.webp)

## Features

- **21 cleaning objectives**, from laundry and vacuuming to sorting graphics cards, motherboards and cables
- **46 loose computer parts** with their own weight, collision shape and grip
- **Physics-based carrying and throwing**, with one or two hands depending on the object
- **A boss fight** against Sir Dustalot, Lord of the Lint
- **An opening cutscene** with an angry father, lip sync, and Romanian and English subtitles (the spoken lines are not included, see below)
- **Three difficulty levels, a sandbox mode and 20 achievements**
- **First-person and third-person cameras**, plus an inspect mode
- **Four graphics presets**, with ambient occlusion, bloom, live shadows and reflections
- **No installation for players**, no account and no tracking

## Requirements

- A desktop or laptop computer with a keyboard and a mouse
- A current version of Chrome, Edge or Firefox with WebGL 2 (Safari has not been tested)
- A dedicated graphics card is recommended. Choose the Low preset on laptops.

To build it yourself you also need [Node.js](https://nodejs.org) 20.19 or newer, or 22.12 or newer.

## Getting started

```bash
git clone <repository-url>
cd room-cleaning-simulator
npm ci
npm run dev
```

Then open http://localhost:5173. On Windows you can double-click `START_GAME.bat` instead.

## Controls

| Key | Action |
|---|---|
| W A S D | Move |
| Shift / Space / C | Sprint / jump / crouch |
| E | Pick up, drop, open or switch on |
| Left mouse button | Use the held tool, smooth the bed |
| Right mouse button | Tap to drop, hold to throw |
| V / I / mouse wheel | Switch camera / inspect / zoom |
| Q | Highlight the remaining mess |
| F | Dramatic flop |
| Esc | Pause |

## What is not included

The game runs completely from this repository. Two things differ from the original version:

- **Player character:** the original model is left out. A neutral stand-in with the same animations takes its place.
- **Five spoken lines in the opening cutscene:** they are left out, so those lines appear as subtitles only.

[ASSETS.md](ASSETS.md) lists every excluded file, says whether it is needed, and explains how to add your own.

## Building for the web

```bash
npm run build
```

This type-checks the code and writes a static website to `PUBLIC_RELEASE/`. You can upload that folder to any static host, such as Cloudflare Pages. To try it locally first:

```bash
node tools/pages_server.mjs 4180
```

Then open http://127.0.0.1:4180.

## Technologies

- [Three.js](https://threejs.org) for rendering
- [cannon-es](https://github.com/pmndrs/cannon-es) for physics
- [TypeScript](https://www.typescriptlang.org) and [Vite](https://vite.dev)
- [Blender](https://www.blender.org) with [MPFB](https://static.makehumancommunity.org/mpfb.html) for the characters and props

## Project structure

| Path | Contents |
|---|---|
| `src/` | Game code |
| `public/` | Models, textures, audio and static files used by the game |
| `tools/` | Asset downloader and local test server |
| `assets_src/manifest.json` | Sources and licences of the third-party assets |
| `ASSETS.md` | Included and excluded assets |

The finished models are in `public/models/`, so the game builds without Blender. The Blender scripts that generated them are not part of this repository.

## Credits and licences

Third-party models and textures come from Poly Haven, ambientCG and MakeHuman under CC0. The full list is in [THIRD_PARTY_LICENSES.txt](public/THIRD_PARTY_LICENSES.txt).

No licence has been chosen for the game's own code and assets yet. Until one is added, all rights are reserved.
