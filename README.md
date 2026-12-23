<div align="center">

# frost-bloom

*A real-time procedural winter scene rendered purely in Python & GLSL — where a falling crystal blooms into a field of ice flowers beneath the northern lights, moon, and shooting stars.*

![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)
![OpenGL](https://img.shields.io/badge/OpenGL-4.3-5586A4?style=flat-square&logo=opengl&logoColor=white)
![Resolution](https://img.shields.io/badge/1080p-60%20FPS-00C896?style=flat-square)
![Assets](https://img.shields.io/badge/3D%20Engine%20%2F%20Textures-None-7B61FF?style=flat-square)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

<br>

<img src="assets/preview.jpg" alt="frost-bloom 1080p preview" width="100%">

</div>

---

## Overview

**frost-bloom** is a **29.1-second (32 beats at 66 BPM)** seamless-loop shader animation built with Python, NumPy, and GLSL via `moderngl` — with **no 3D engine** and **no external image textures**. Every mountain ridge, hairline ice crack, aurora curtain, pine tree, snowflake, cabin window, and petal grain is generated procedurally on the GPU.

Originally inspired by and built on the MIT-licensed [`koinoxlovesentropy/ice-flower`](https://github.com/koinoxlovesentropy/ice-flower), this version re-architects the pipeline for **native 16:9 1080p 60 FPS** live playback and extends the narrative into a longer, richer enchanted-night sequence.

## The Four-Act Loop

| Act | Time | Story |
|---|---|---|
| **I. Impact & Bloom** | `0.0 – 4.0 s` | A ray-traced crystal falls onto the frozen lake, frost branches race across the ice, and its shards unfold into a glowing ice flower. |
| **II. The Awakening** | `4.0 – 11.5 s` | Heartbeat shockwaves awaken a field of **336 ice flowers**, ignite multi-hued northern lights, and light the warm window of a lakeside cabin. |
| **III. Enchanted Night** | `11.5 – 22.5 s` | A sweeping panoramic glide beneath the **moon**, **shooting stars**, pulsing **magenta-edged aurora**, **cabin chimney smoke**, **shoreline mist**, and **140 rising golden/cyan fireflies** — punctuated by two gentle lake pulses (`12.8 s`, `17.8 s`). |
| **IV. Dissolve & Return** | `22.5 – 29.1 s` | Every flower breaks apart into sparkling grains of light. The hero flower's grains swirl back upward and coalesce layer by layer into the crystal, closing the seamless loop. |

<table>
  <tr>
    <td align="center" width="33%"><img src="assets/crystal.jpg" alt="Ray-traced crystal"><br><sub><b>Impact</b> — Ray-traced prism crystal & reflection</sub></td>
    <td align="center" width="33%"><img src="assets/bloom.jpg" alt="Blooming ice flower"><br><sub><b>Bloom</b> — Frosted petals & branching ice frost</sub></td>
    <td align="center" width="33%"><img src="assets/dissolve.jpg" alt="Dissolving stardust"><br><sub><b>Dissolve</b> — Flowers shattering into stardust</sub></td>
  </tr>
</table>

## Visual & Technical Highlights

- **Ray-traced crystal (`GEM`)** — Convex plane intersection with internal bud marching, refraction, up to 6 internal bounces, and prismatic edge dispersion, bounded by a tight screen-space `glScissor` box.
- **Pre-baked GPU textures (`BAKE_HGT`, `BAKE_VOR`)** — Static 6-octave ridged mountain heightmap and periodic Voronoi hairline ice cracks are baked once at startup into `512×512` `r16f` textures instead of recomputed per pixel every frame.
- **Translucent ice petals & grain clouds** — 17 frosted petals and 11 heart needles with Fresnel reflections, heart glow transmission, veined heartbeat sparks, and dual-position particle clouds (flower ↔ crystal).
- **Atmospheric night sky (`WORLD`)** — 3-layer aurora borealis with vertical rays and magenta fringe, moon & rippling lake light path, 3 choreographed shooting stars with lake reflections, Milky Way stars, pine silhouettes, drifting valley mist, and curling cabin chimney smoke.
- **Zero-copy OpenGL presentation** — Live mode renders straight to a `pygame.OPENGL | pygame.DOUBLEBUF` swapchain uncapped by default (with optional `--vsync`), eliminating the per-frame GPU→CPU `read()` stall and CPU scaling.
- **Multi-tier LOD & frustum culling** — Distance-based petal/noise LOD, off-screen grain culling in `GRAIN_VS`, occluded-grain skipping during crystal re-assembly, and foreground-only reflection passes.

## Performance

Measured across the animation pipeline during optimization:

| Hardware & Preset | Resolution | Startup | Main Flower | Field + Aurora + Cabin | Crystal |
|---|---|---:|---:|---:|---:|
| **AMD Radeon iGPU** (original `balanced`) | `1536×864` | `23.5 s` | `25.5 FPS` | `8.4 – 9.5 FPS` | `5.8 FPS` |
| **AMD Radeon iGPU** (optimized `smooth60`) | `1536×864` display | **`7.3 s`** | **`97.3 FPS`** | **`61.6 – 65.6 FPS`** | **`78.6 FPS`** |
| **NVIDIA GTX 1650 Ti** (`nvidia60`, uncapped) | **`1920×1080` native** | **`9.7 s`** | **`94.0 FPS`** | **`60.9 – 63.1 FPS`** | **`77.1 – 79.4 FPS`** |

> **Tip (Windows laptops with hybrid GPUs):** Open **Settings → System → Display → Graphics**, add `.venv\Scripts\python.exe`, and select **High Performance (NVIDIA GPU)**. `frost-bloom` automatically detects NVIDIA GPUs and selects `nvidia60`.

## Interactive WebGL2 Edition (`web/`)

A pure browser **WebGL2 / GLSL ES 3.00** port lives in [`web/`](web/) with zero build step and zero external dependencies:
- **Plays the full intro once** (crystal impact → frost → bloom → 336 flowers → aurora → cabin smoke → enchanted night)
- **Does not dissolve or reset** — settles seamlessly into a living infinite night scene
- **Full interactive controls** once the intro finishes:
  - **Drag** — smooth damped 360° camera orbit
  - **Scroll / Pinch** — zoom right into the frosted petals or out across the frozen valley
  - **Double-click / `Space` / `Pulse`** — fire a new golden-cyan heartbeat wave across all 336 flowers
  - **HUD** — `Pulse`, `Replay`, `High / Smooth` quality toggle, `Fullscreen`, `H` to hide UI, live FPS badge

Open `web/index.html` locally (or serve with `python -m http.server` inside `web/`). To publish on **GitHub Pages**, set **Settings → Pages → Source** to your branch and `/web` (or move `web/` files to root; note GitHub Pages is free for public repos and requires GitHub Pro for private repos).

## Quick Start (Desktop Python)

### Windows (One-Click)
Double-click [`run.bat`](run.bat) after installing dependencies.

### Manual Setup
Requires **Python 3.12+** and a GPU with **OpenGL 4.3** support.

```powershell
python -m venv .venv
.venv\Scripts\pip.exe install -r requirements.txt
.venv\Scripts\python.exe ice_flower.py
```

### Controls
| Key | Action |
|---|---|
| `Space` | Restart the 29.1 s loop |
| `Esc` | Quit |

### CLI Options
```powershell
python ice_flower.py                         # auto preset, borderless native 16:9
python ice_flower.py --windowed              # show title bar & live FPS readout
python ice_flower.py --fullscreen            # exclusive fullscreen
python ice_flower.py --vsync                 # cap frame rate to monitor refresh rate
python ice_flower.py --res 1920x1080         # override display resolution
python ice_flower.py --scale 0.8             # internal render scale factor
python ice_flower.py --quality nvidia60      # 1080p 60 FPS (auto on NVIDIA GPUs)
python ice_flower.py --quality smooth60      # fast 60 FPS (auto on integrated GPUs)
python ice_flower.py --quality balanced      # full-res backdrop + 2× MSAA
python ice_flower.py --quality ultra         # original max grain density + 8× MSAA
python ice_flower.py --snap 0.25,2.3,16.5    # save PNG frames to ./snaps
python ice_flower.py --video frost_bloom.mp4 # export 29.1 s 60 FPS MP4 (needs ffmpeg)
```

## Project Structure

```
frost-bloom/
├── ice_flower.py      # Complete scene, procedural geometry, GLSL shaders & live runner
├── web/               # Zero-dependency interactive WebGL2 port (GitHub Pages ready)
│   ├── index.html     # Full-viewport canvas & minimal frosted-glass HUD
│   ├── app.js         # WebGL2 engine, RGBA32F data textures & orbit/zoom/pulse controls
│   ├── shaders.js     # GLSL ES 3.00 shaders matching the desktop pipeline
│   ├── geometry.js    # Fast procedural mesh, grain, field & particle generators
│   └── crystal_data.js# Exact exported crystal hull planes & edges
├── run.bat            # One-click Windows launcher
├── requirements.txt   # moderngl, numpy, pygame-ce
├── assets/            # 1080p showcase renders for this README
├── cover.jpg          # Original upstream cover image
└── LICENSE            # MIT License
```

## Credits & License

- Original scene, crystal ray-tracer, petal mesh & shader design by [`koinoxlovesentropy/ice-flower`](https://github.com/koinoxlovesentropy/ice-flower) (**MIT License**).
- Extended 29.1 s enchanted-night sequence, widescreen 1080p pipeline, GPU pre-baking, culling/LOD optimizations, moon, meteors, chimney smoke, shoreline mist, fireflies, and hybrid-GPU presets by **Zephyrex21**.

Licensed under the [MIT License](LICENSE).
