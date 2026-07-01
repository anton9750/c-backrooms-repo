# Poolrooms — Flooded Pool Facility (C++ / OpenGL)

A real-time "poolrooms" liminal-space renderer that's grown from a single
corridor into a **maze of interconnected pool rooms** — a massive indoor
natatorium-like facility with tiled decks, sunken pools of dark water,
flickering fluorescent light panels, footsteps, an electrical static hiss
that builds as you near a light, and melancholic little slides that dump
into pools too shallow to actually slide into.

**Objective:** find your way from the start room, through the flooded maze,
to the warm glowing light at the far end of the facility.

This repo ships as a generator: `setup.js` writes out the full C++ project
(CMakeLists.txt, `src/`, `shaders/`) into the folder you run it from. CMake
then fetches the only two C++ dependencies (GLFW and GLM) automatically —
there is no manual library installation step, and the procedural audio uses
WinMM (bundled with Windows), so no audio middleware or sound assets either.

## Requirements

- Node.js >= 16
- CMake >= 3.15
- A C++17 compiler (MSVC / Visual Studio 2019+, g++, or clang)
- Git (CMake's FetchContent uses it to pull GLFW + GLM)
- Internet access for the first `npm run build` (to fetch GLFW/GLM sources)

On Linux you'll also need the usual X11/OpenGL dev packages that GLFW itself
needs to compile, e.g. on Ubuntu/Debian:

```
sudo apt install build-essential cmake git libgl1-mesa-dev \
  libx11-dev libxrandr-dev libxinerama-dev libxcursor-dev libxi-dev
```

## Quick start (Visual Studio Code / any terminal)

```bash
npm install        # no external npm packages are required, but this also
                    # triggers `node setup.js` via postinstall, generating
                    # the project structure
node setup.js       # (re)generates CMakeLists.txt, src/, shaders/ — safe to
                    # re-run any time, e.g. after editing setup.js itself
npm run build       # cmake configure + build (fetches GLFW + GLM, compiles)
npm run start        # launches the built executable
```

## What `node setup.js` creates

```
CMakeLists.txt
src/
  main.cpp        # window/camera, maze build-out, render loop, audio hookup
  maze.h          # randomized-DFS room layout, geometry, lights, collision
  geom.h          # shared Vertex/Mesh/addQuad helpers
  audio.h         # tiny procedural audio engine (WinMM) - no sound assets
  gl_core.h/.cpp  # tiny self-contained OpenGL 3.3 core function loader
  shader.h        # shader compile/link helper
shaders/
  tile.vert/.frag  # procedural ceramic tile + grout, with per-panel point lighting
  water.vert/.frag # Gerstner-wave water with reflection/refraction/Fresnel
  unlit.vert/.frag # light panel glow + procedurally drawn NOTICE sign
```

If you hand-edit anything in `src/` or `shaders/`, run `node regen-setup.js`
afterward to fold those changes back into `setup.js` (its own source of
truth) — otherwise a future `node setup.js` will overwrite your edits.

## Controls

| Key            | Action            |
|----------------|-------------------|
| W / A / S / D  | Move (collides with maze walls) |
| Mouse          | Look around       |
| Space / Ctrl   | Move up / down    |
| Shift          | Move faster       |
| Esc            | Quit              |

## The facility

`buildMaze()` in `src/maze.h` lays out an `n x n` grid of rooms (5x5 by
default — 25 rooms, a genuinely large facility) using a randomized-DFS
"recursive backtracker" so every room is reachable but the layout still
winds and branches like a real maze. A BFS from the start room finds the
single farthest room and makes that the exit — so there's always a real,
non-trivial route to the objective.

Each room gets:
- A tiled deck framing a sunken pool at a randomized depth (roughly knee-deep
  to chest-deep); about a quarter of rooms are deliberately **too shallow**
  (a bare ~18cm) and get a little ramp/slide down into them — a small
  melancholic detail rather than a real slide.
- Perimeter walls, with a gap left wherever the maze connects to a neighbor.
- One or two ceiling light panels, offset off-center so they don't feel
  mechanical, each with its own flicker phase.
- The exit room gets a larger, warmer-toned panel that pulses gently instead
  of flickering, so it reads as "the way out" from a distance.

Wall segments generated alongside the geometry double as collision data —
`resolveCollision()` in `main.cpp` does simple circle-vs-segment push-out so
you can't walk through walls, but you can still fly up/down through the open
water shafts with Space/Ctrl.

## Lighting & atmosphere

`shaders/tile.frag` now does real forward point-lighting: each frame,
`main.cpp` finds the nearest handful of light panels to the camera and
uploads them as `uLightPos[]`/`uLightColor[]`. Base ambient light is kept low
(`uAmbient`), so rooms sit mostly dark with pools of flickering light around
each panel — the "big empty facility, alone at night" read — and the fog/
water colors were pulled darker to match.

## Audio (no assets, all synthesized)

`src/audio.h` is a small procedural audio engine (WinMM `waveOut*` on
Windows; a no-op stub elsewhere — see below) that generates everything
sample-by-sample at runtime:
- **Footsteps** — a short filtered-noise transient, triggered by
  `main.cpp` based on distance traveled while moving (with a little timing
  jitter so it doesn't feel metronomic).
- **Static hiss** — gets louder the closer you are to a light panel,
  driven straight off `min(distance to nearest LightPanel)`.
- **Ambient hum** — a constant low drone under everything.

This keeps the "no manual library installation" philosophy of the original
repo — no OpenAL/FMOD/miniaudio to fetch, no `.wav` files to ship. The
tradeoff is it's currently Windows-only (matches the `build/` VS project
already checked into this repo); on Linux/macOS `AudioEngine::init()` is a
no-op and the game runs silently. Swapping in an ALSA or CoreAudio backend
behind the same `fillBuffer()` callback would be a fairly small addition if
you want sound cross-platform — the mixing/synthesis code is already
platform-agnostic.

## How the water works

(unchanged from the original corridor version) The water surface is a dense
subdivided grid — now one merged mesh spanning every room's pool. Each
vertex is displaced in the vertex shader by **five summed Gerstner waves**,
with reflection/refraction FBOs and Fresnel blending exactly as before; see
the shader source for details.

## Notes / limitations

- The reflection/refraction render targets render the whole facility rather
  than being plane-clipped, which is a common, cheap approximation.
- No font/text rendering system exists, so the objective and win-state are
  communicated via the window title bar and console output rather than an
  in-scene HUD — a text overlay would be a natural next addition.
- Audio is Windows-only for now (see above).
- Tested architecture targets desktop OpenGL 3.3 core profile.
