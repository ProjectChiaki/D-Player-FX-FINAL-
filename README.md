
## D-Player FX (Electron + three.js) (FINAL)
By ChiakiMK. This is D-Player FX (player, Animator and Skin Maker)
Folder: `D-Player-FX-source`

1. Install Node.js 20 or newer (https://nodejs.org).
2. Open a terminal in `D-Player-FX-source` and run `npm install`.
3. Build the JavaScript bundles with `npm run build`.
   - `src/app.js` builds into `renderer/bundle.js` (the player, the Animator and Motion capture).
   - `src/skinmaker.js` builds into `renderer/skinmaker.bundle.js`.
4. Run it:
   - `npm start` opens the player.
   - `npx electron . --animator` opens the Animator.
   - `npx electron . --skinmaker` opens the Skin Maker.
5. Make the Windows program with `npx @electron/packager . "D-Player FX" --platform=win32 --arch=x64`.
   - Alternatively, pack only `app.asar` and put it in `D-Player FX\resources\`, which is what the installed copy uses.
   - Leave `renderer/ort`, `renderer/models` and `renderer/mediapipe` unpacked, using `--unpack-dir "{renderer/ort,renderer/models,renderer/mediapipe}"`.

Shortcuts (Windows):
- Every time D-Player FX starts, it writes shortcuts to the Animator and the Skin Maker in two places:
  - the Start menu, under "D-Player FX";
  - the D-Player folder.
- Its menu also has **Put shortcuts on the desktop**.
- Without any shortcut, run `"D-Player FX.exe" --animator` or `"D-Player FX.exe" --skinmaker`, or use the D-Player FX menu.

Set `DPLAYER_ROOT` to point at a D-Player folder other than `C:\D-Player`.

Main files in `src/`:
| File | What it does |
|---|---|
| app.js | The player: UI, library, playback, effects, motion capture screen |
| classic.js | Reads the original D-Player's .dsq / .dmp / .dcp |
| classicwrite.js | Writes .dsq / .dmp (MMEND / AI-EM trailers, hand shapes "MMFING") |
| dcz.js, dsz.js, bsp.js | Characters (.dcz), stages (.dsz), Quake/Source maps |
| retarget.js | Puts any dance on any skeleton |
| mocap.js | Body motion capture → BVH (cleaning, travel, smoothing) |
| mocaphands.js | Finger tracking, camera calibration, fusing several cameras |
| animator.js | The keyframe Animator |
| skinmaker.js, skin.js | The Skin Maker and the skin loader |
| mmd.js, FBXLoader.js | MMD (PMX/VMD) and FBX |

Third-party parts:
- three.js (MIT).
- MediaPipe Pose and Hands (Apache 2.0), in `renderer/mediapipe`.
- onnxruntime-web (MIT), in `renderer/ort`.
- lamejs (LGPL).
- gifenc (MIT).
- pako (MIT).

## Blender add-on
Folder: `dplayer_tools`. In Blender, go to Edit > Preferences > Add-ons > Install, and pick a zip of this folder.

| File | What it does |
|---|---|
| classic_format.py | Reads and writes .dcz / .dmp / .dsq |
| classic_ops.py | Import and export operators |
| \_\_init\_\_.py | The panel and menus |
