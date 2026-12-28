# Assets: what is included and what is not

The repository contains everything needed to install, build and play the game. A few files from the original version are left out on purpose.

## Left out of this repository

| Left out | Needed to run? | What happens without it |
|---|---|---|
| Original player character (3D model, face settings and textures) | A player model is **required** | A neutral stand-in, `public/models/player.glb`, is included and plays all the same animations |
| `tata_fa_curat.wav`, `tata_ce_i_asta.wav` (Dad's two lines) | No | Dad's lip movements and the subtitles still play, without sound |
| `player_aa.wav`, `player_ce.wav`, `player_unde.wav` (the player's three lines) | No | Same as above |
| Downloaded source textures and models (`assets_src/`, about 350 MB) | No, only to rebuild textures and models | The finished versions are in `public/`. `node tools/fetch_assets.mjs` downloads the sources again |
| Blender project files, scripts, renders and texture work files | No, only to edit or rebuild the models | The finished models are in `public/models/` |
| `PUBLIC_RELEASE/` and `node_modules/` | Created on your computer | `npm ci` and `npm run build` |

The original character and the five voice clips are held back until permission to publish them is confirmed.

## Adding your own voice clips

Put WAV files with the names above into `public/audio/` and start or build the game again. They are picked up automatically. The lip movements follow the timing in `public/audio/visemes.json`. These five names are listed in `.gitignore`, so they are not committed by accident.

## Using your own player character

Replace `public/models/player.glb`. The model needs the same skeleton, animation names and facial shape keys, which are listed in `public/models/player_clips.json`.

## Sources and licences

Every third-party asset is listed in [public/THIRD_PARTY_LICENSES.txt](public/THIRD_PARTY_LICENSES.txt). The download list is in [assets_src/manifest.json](assets_src/manifest.json).
