# ice-flower-1080p

An extended **29.1 s (32 beats at 66 BPM)** native **16:9 1080p 60 FPS** seamless-loop procedural animation built in Python, NumPy, and GLSL (`moderngl` / OpenGL 4.3) — no 3D engine and no image textures.

Based on the MIT-licensed [koinoxlovesentropy/ice-flower](https://github.com/koinoxlovesentropy/ice-flower), upgraded for smooth widescreen desktop playback on dedicated NVIDIA GPUs (tested on **GTX 1650 Ti** at locked 60 FPS) as well as integrated graphics.

## What's Inside

1. **Impact & Bloom (`0.0 – 4.0 s`)** — A ray-traced ice crystal falls onto a frozen cracked lake, frost branches race across the ice, and its shards open into a translucent glowing flower.
2. **The Awakening (`4.0 – 11.5 s`)** — Heartbeat shockwaves awaken a field of 336 ice flowers, ignite multi-hued northern lights, and turn on the warm window of a distant lakeside cabin.
3. **The Enchanted Night (`11.5 – 22.5 s`)** — An extended panoramic act featuring:
   - Crisp **crescent moon** with faint earthshine, soft halo, and shimmering moonlight path across the cracked ice
   - **3 choreographed shooting stars** streaking silently across the Milky Way and reflecting in the lake
   - Enhanced **heartbeat-pulsing aurora borealis** with a delicate magenta lower fringe
   - Cozy **cabin chimney smoke** lit softly by the warm window
   - Ethereal **drifting shoreline mist** hugging the pine trees and mountain valleys
   - **140 rising golden & icy-cyan firefly wisps** floating upward from the blooms
   - **Sweeping panoramic camera arc** with 2 extra gentle valley pulses (`12.8 s`, `17.8 s`)
4. **Dissolve & Return (`22.5 – 29.1 s`)** — Every flower dissolves into sparkling grains of light, which swirl back up and coalesce layer by layer into the crystal again to close the seamless loop.

## Performance & Rendering Upgrades

- **Native 16:9 widescreen** with Windows per-monitor DPI awareness (true `1920×1080` render)
- **Zero-copy OpenGL live playback** directly to the `pygame.OPENGL | pygame.DOUBLEBUF` swapchain with VSync (eliminates per-frame `glReadPixels` CPU readback)
- **Pre-baked GPU textures** (`512×512` `r16f` mountain heightmap & tileable Voronoi ice cracks) computed once at startup
- **Tight `glScissor` ray-trace box** around the crystal and its lake reflection
- **Direct-to-HDR translucent petals** with camera frustum culling and multi-tier distance LOD
- **GPU-aware presets** (`nvidia60` auto-selected on NVIDIA GPUs, `smooth60` on integrated GPUs)

## Quick Start

Double-click `run.bat` on Windows, or run:

```powershell
python -m venv .venv
.venv\Scripts\pip.exe install -r requirements.txt
.venv\Scripts\python.exe ice_flower.py
```

### Controls
- `Space` — restart the 29.1 s loop
- `Esc` — quit

### CLI Options
```powershell
python ice_flower.py                        # auto preset, borderless native 16:9
python ice_flower.py --windowed             # show title bar & live FPS readout
python ice_flower.py --fullscreen           # exclusive fullscreen
python ice_flower.py --res 1920x1080        # explicit resolution
python ice_flower.py --quality nvidia60     # 1080p 60 FPS preset (default on NVIDIA)
python ice_flower.py --quality smooth60     # lighter 60 FPS preset for iGPUs
python ice_flower.py --quality balanced     # full-res backdrop + 2x MSAA
python ice_flower.py --quality ultra        # original max grain density + 8x MSAA
python ice_flower.py --snap 0.25,2.3,16.5   # save PNG frames to ./snaps
python ice_flower.py --video ice_flower.mp4 # render 29.1 s 60 FPS MP4 (needs ffmpeg)
```

## License

MIT — original work © `koinoxlovesentropy`, extended and optimized in this repository.
