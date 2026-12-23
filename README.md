<div align="center">

# FROST BLOOM

*Where silence crystallizes into light, and winter remembers how to bloom.*

![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)
![OpenGL](https://img.shields.io/badge/OpenGL-4.3-5586A4?style=flat-square&logo=opengl&logoColor=white)
![WebGL2](https://img.shields.io/badge/WebGL2-GLSL%20ES%203.00-990000?style=flat-square&logo=webgl&logoColor=white)
![Performance](https://img.shields.io/badge/1080p-60%2B%20FPS-00C896?style=flat-square)
![Live](https://img.shields.io/badge/Live-Vercel-000000?style=flat-square&logo=vercel&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

**[Live Interactive Demo →](https://frost-bloom-tau.vercel.app)**

<br>

<img src="assets/preview.jpg" alt="FROST BLOOM 1080p preview" width="100%">

</div>

---

## Overview

**FROST BLOOM** is a real-time procedural winter scene rendered in **Python + GLSL (OpenGL 4.3)** and **interactive WebGL2** — with **no 3D engine** and **no external image textures**. Every mountain ridge, hairline ice crack, aurora curtain, pine tree, snowflake, cabin window, chimney plume, and petal grain is synthesized mathematically on the GPU.

## The Four-Act Sequence

| Act | Time | Story |
|---|---|---|
| **I. Impact & Bloom** | `0.0 – 4.0 s` | A ray-traced crystal falls onto the frozen lake, frost branches race across the ice, and its shards unfold into a glowing ice flower. |
| **II. The Awakening** | `4.0 – 11.5 s` | Heartbeat shockwaves awaken a field of **336 ice flowers**, ignite multi-hued northern lights, and light the warm window of a lakeside cabin. |
| **III. Enchanted Night** | `11.5 – 22.5 s` | A sweeping panoramic glide beneath the **crescent moon**, **shooting stars**, pulsing **magenta-edged aurora**, **cabin chimney smoke**, **shoreline mist**, and **140 rising golden/cyan fireflies**. |
| **IV. Dissolve & Return** | `22.5 – 29.1 s` | *(Desktop loop)* Flowers break into sparkling grains of light that swirl back upward and coalesce into the crystal again to close the seamless loop. |

<table>
  <tr>
    <td align="center" width="33%"><img src="assets/crystal.jpg" alt="Ray-traced crystal"><br><sub><b>Impact</b> — Ray-traced prism crystal & reflection</sub></td>
    <td align="center" width="33%"><img src="assets/bloom.jpg" alt="Blooming ice flower"><br><sub><b>Bloom</b> — Frosted petals & branching ice frost</sub></td>
    <td align="center" width="33%"><img src="assets/dissolve.jpg" alt="Dissolving stardust"><br><sub><b>Dissolve</b> — Flowers shattering into stardust</sub></td>
  </tr>
</table>

## Interactive WebGL2 Edition (`web/`)

A pure browser **WebGL2 / GLSL ES 3.00** experience with zero build step and zero runtime dependencies:
- **Plays the full intro once** (`0 – 16.5 s`), then **settles seamlessly into a living infinite night** without dissolving or resetting
- **Drag** — smooth damped 360° camera orbit around the frozen lake
- **Scroll / Pinch** — zoom right into the frosted petals or pull back across the entire valley
- **Click the ice** — spawn localized concentric frost ripples & spark blooms right where you click
- **Click the sky** — launch a shooting-star wish on demand
- **Cursor swirl & fireflies** — snowflakes and golden wisps gently curve around your mouse
- **Double-click / `Space` / `Pulse`** — send a heartbeat wave across all 336 flowers with creeping frost vignette
- **Controls Drawer** — **5 quality tiers** (*Smooth*, *Balanced*, *High*, *Ultra*, *Realistic*), 4 smooth mood palettes (*Emerald*, *Solstice*, *Crimson*, *Golden*), 5 camera presets (*Horizon*, *Macro*, *Cabin*, *Mandala*, *Auto Orbit*), 5 effect toggles (*Lanterns*, *Clouds*, *Shafts*, *Meteors*, *Fireflies*), and 4 tuning sliders (*Snow & Wind*, *Aurora Glow*, *Exposure*, *Bloom*)
- **Full 360° pond coverage** — inner halo ring + hundreds of glowing blooms encircling the giant centerpiece flower from every angle
- **Realistic Mode FX** — twinkling diamond ice sparkles, subsurface caustic shimmer, aurora mountain rim scatter, optical lens fringe & filmic clarity (zero-cost gated off in *Smooth* / *Balanced*)
- **Procedural Ambient Audio (`Audio`)** — zero-file Web Audio winter wind, warm pad harmonics, and crystalline chimes triggered on pulses, ripples, and wishes
- **Atmospheric layers** — floating sky lanterns with lake reflections, backlit drifting clouds, and breathing volumetric light shafts from the flower heart
- **Clean Wallpaper Capture (`Capture`)** — downloads a crisp PNG snapshot with zero UI overlay

### Deploy to Vercel or GitHub Pages
- **Vercel:** Import this repository — [`vercel.json`](vercel.json) is preconfigured with `outputDirectory: "web"` (zero build step!).
- **GitHub Pages:** Enable **Settings → Pages → Source: GitHub Actions** — [`.github/workflows/pages.yml`](.github/workflows/pages.yml) deploys `web/` automatically on every push to `main` *(free on public repos; GitHub Pro on private repos)*.

## Visual & Engineering Highlights

- **Ray-traced crystal (`GEM`)** — Convex plane intersection with internal bud marching, refraction, internal bounces, and prismatic edge dispersion inside a tight screen-space `glScissor` box.
- **Pre-baked GPU textures (`BAKE_HGT`, `BAKE_VOR`)** — Static 6-octave ridged mountain heightmap and periodic Voronoi hairline ice cracks baked once into `512×512` `r16f` textures at startup.
- **Translucent frosted petals & grain clouds** — 17 petals and 11 heart needles with Fresnel reflections, transmitted heart glow, veined heartbeat sparks, and dual-position particle clouds.
- **Atmospheric night sky (`WORLD`)** — 3-layer pulsing aurora borealis with magenta fringe, crescent moon & shimmering lake light path, choreographed & periodic shooting stars, Milky Way stars, pine silhouettes, drifting valley mist, and curling cabin chimney smoke.
- **Zero-copy OpenGL presentation** — Renders directly to the `pygame.OPENGL | pygame.DOUBLEBUF` swapchain uncapped by default (`--vsync` optional), with GPU-aware presets (`nvidia60` / `smooth60`).
- **Multi-tier LOD & frustum culling** — Distance-based petal/noise LOD, off-screen grain culling in `GRAIN_VS`, occluded-grain skipping during crystal return, and foreground-only reflections.

## Performance (Uncapped Benchmarks)

| Hardware & Preset | Resolution | Startup | Main Flower | Field + Aurora + Cabin | Crystal |
|---|---|---:|---:|---:|---:|
| **AMD Radeon iGPU** (original `balanced`) | `1536×864` | `23.5 s` | `25.5 FPS` | `8.4 – 9.5 FPS` | `5.8 FPS` |
| **AMD Radeon iGPU** (optimized `smooth60`) | `1536×864` display | **`7.3 s`** | **`97.3 FPS`** | **`61.6 – 65.6 FPS`** | **`78.6 FPS`** |
| **NVIDIA GTX 1650 Ti** (`nvidia60`, uncapped) | **`1920×1080` native** | **`9.7 s`** | **`94.0 FPS`** | **`60.9 – 63.1 FPS`** | **`77.1 – 79.4 FPS`** |

> **Hybrid GPU Tip (Windows):** Open **Settings → System → Display → Graphics**, add `.venv\Scripts\python.exe`, and choose **High Performance (NVIDIA GPU)**. `nvidia60` is selected automatically on NVIDIA hardware.

## Quick Start

### Desktop (Python / OpenGL 4.3)
Double-click [`run.bat`](run.bat), or run manually:

```powershell
python -m venv .venv
.venv\Scripts\pip.exe install -r requirements.txt
.venv\Scripts\python.exe ice_flower.py
```

| Key | Action |
|---|---|
| `Space` | Restart the 29.1 s loop |
| `Esc` | Quit |

```powershell
python ice_flower.py                         # auto preset, borderless native 16:9 (uncapped FPS)
python ice_flower.py --windowed              # show title bar & live FPS readout
python ice_flower.py --fullscreen            # exclusive fullscreen
python ice_flower.py --vsync                 # cap frame rate to monitor refresh rate
python ice_flower.py --res 1920x1080         # override display resolution
python ice_flower.py --scale 0.8             # internal render scale factor
python ice_flower.py --quality nvidia60      # 1080p 60+ FPS (auto on NVIDIA GPUs)
python ice_flower.py --quality smooth60      # fast 60+ FPS (auto on integrated GPUs)
python ice_flower.py --quality balanced      # full-res backdrop + 2× MSAA
python ice_flower.py --quality ultra         # max grain density + 8× MSAA
python ice_flower.py --snap 0.25,2.3,16.5    # save PNG frames to ./snaps
python ice_flower.py --video frost_bloom.mp4 # export 29.1 s 60 FPS MP4 (needs ffmpeg)
```

### Browser (WebGL2)
Serve `web/` locally (`python -m http.server` inside `web/`) or open `web/index.html` directly.

## Project Structure

```
frost-bloom/
├── ice_flower.py       # Desktop OpenGL 4.3 scene, procedural meshes, GLSL shaders & runner
├── run.bat             # One-click Windows launcher
├── requirements.txt    # moderngl, numpy, pygame-ce
├── web/                # Zero-dependency interactive WebGL2 edition
│   ├── index.html      # Full-viewport canvas, editorial title card & frosted-glass HUD
│   ├── app.js          # WebGL2 engine, RGBA32F data textures & orbit/zoom/pulse controls
│   ├── audio.js        # Procedural Web Audio ambient winter synth
│   ├── shaders.js      # GLSL ES 3.00 shaders
│   ├── geometry.js     # Fast procedural geometry, field & particle generators
│   └── crystal_data.js # Crystal hull planes & edge definitions
├── vercel.json         # Zero-config Vercel deployment (outputDirectory: web)
├── .github/workflows/pages.yml # Automated GitHub Pages deployment workflow
├── assets/             # 1080p showcase renders
├── .gitignore
└── LICENSE             # MIT License
```

## License

Released under the [MIT License](LICENSE). See `LICENSE` for full copyright notices and terms.
