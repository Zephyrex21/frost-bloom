// Real-time interactive WebGL2 engine for frost-bloom
// Plays the full intro once (0 -> 16.5s), then smoothly unlocks infinite interactive orbit/zoom/pulse.
(function () {
  "use strict";

  const G = window.FB_GEO;
  const S = window.FB_SHADERS;

  // 5 super-optimized quality tiers (shifted up one full step + enhanced Realistic):
  // Smooth (≈ old Medium+) -> Medium (≈ old High+) -> High (≈ old Ultra+) -> Ultra (enhanced) -> Realistic (cinema max)
  const PRESETS = {
    smooth: {
      label: "Smooth",
      petal: 4800, heart: 700, frost: 115,
      field: [[18, 3800], [82, 1100], [225, 300]],
      snow: 1500, haze: 9500, mirrorNear: 16,
      ps: 2.85, gain: 2.18, rScale: 0.88, bgScale: 0.56, maxDpr: 1.25,
      fastBloom: true, realism: 0.12,
      fx: { lanterns: true, clouds: true, shafts: false, meteors: true, fireflies: true },
    },
    balanced: {
      label: "Medium",
      petal: 7200, heart: 1000, frost: 150,
      field: [[20, 5600], [94, 1550], [265, 420]],
      snow: 2100, haze: 14500, mirrorNear: 26,
      ps: 3.12, gain: 1.78, rScale: 1.0, bgScale: 0.64, maxDpr: 1.40,
      fastBloom: true, realism: 0.35,
      fx: { lanterns: true, clouds: true, shafts: true, meteors: true, fireflies: true },
    },
    high: {
      label: "High",
      petal: 9600, heart: 1300, frost: 185,
      field: [[22, 7400], [104, 2150], [305, 560]],
      snow: 2750, haze: 19000, mirrorNear: 38,
      ps: 3.30, gain: 1.56, rScale: 1.0, bgScale: 0.72, maxDpr: 1.55,
      fastBloom: true, realism: 0.65,
      fx: { lanterns: true, clouds: true, shafts: true, meteors: true, fireflies: true },
    },
    ultra: {
      label: "Ultra",
      petal: 11600, heart: 1550, frost: 210,
      field: [[24, 9000], [112, 2650], [335, 680]],
      snow: 3250, haze: 22500, mirrorNear: 50,
      ps: 3.42, gain: 1.46, rScale: 1.0, bgScale: 0.78, maxDpr: 1.75,
      fastBloom: false, realism: 1.00,
      fx: { lanterns: true, clouds: true, shafts: true, meteors: true, fireflies: true },
    },
    realistic: {
      label: "Realistic",
      petal: 14400, heart: 1900, frost: 250,
      field: [[28, 11200], [124, 3300], [370, 840]],
      snow: 4000, haze: 28000, mirrorNear: 64,
      ps: 3.52, gain: 1.38, rScale: 1.0, bgScale: 0.84, maxDpr: 2.00,
      fastBloom: false, realism: 1.35,
      fx: { lanterns: true, clouds: true, shafts: true, meteors: true, fireflies: true },
    },
  };

  const canvas = document.getElementById("gl");
  const loader = document.getElementById("loader");
  const loaderFx = document.getElementById("loaderFx");
  const loaderBarFill = document.getElementById("loaderBarFill");
  const loaderStep = document.getElementById("loaderStep");
  const loaderTip = document.getElementById("loaderTip");
  const btnEnter = document.getElementById("btnEnter");
  let experienceStarted = false;
  let experienceReady = false;
  let enterExperience = () => {};
  const hint = document.getElementById("hint");
  const hud = document.getElementById("hud");
  const titleEl = document.getElementById("title");
  const badge = document.getElementById("badge");
  const drawer = document.getElementById("drawer");
  const btnPulse = document.getElementById("btnPulse");
  const btnMoodDrawer = document.getElementById("btnMoodDrawer");
  const btnAudio = document.getElementById("btnAudio");
  const btnSnap = document.getElementById("btnSnap");
  const btnReplay = document.getElementById("btnReplay");
  const btnRepo = document.getElementById("btnRepo");
  const soundPrompt = document.getElementById("soundPrompt");
  const btnAutoScale = document.getElementById("btnAutoScale");
  const btnReset = document.getElementById("btnReset");
  const gpuInfoEl = document.getElementById("gpuInfo");
  const btnFs = document.getElementById("btnFs");
  const windSlider = document.getElementById("windSlider");
  const windVal = document.getElementById("windVal");
  const auSlider = document.getElementById("auSlider");
  const auVal = document.getElementById("auVal");
  const expSlider = document.getElementById("expSlider");
  const expVal = document.getElementById("expVal");
  const bloomSlider = document.getElementById("bloomSlider");
  const bloomVal = document.getElementById("bloomVal");
  const errEl = document.getElementById("err");
  const audio = window.FrostAudio;

  // User adjustable effect toggles & multipliers
  let fxState = { lanterns: true, clouds: true, shafts: true, meteors: true, fireflies: true };
  let auPower = 1.0, exposure = 1.0, bloomK = 1.0;
  let autoOrbit = false;
  // Pre-allocated zero-GC uniform typed arrays
  const ripFlat = new Float32Array(16);
  const wishFlat = new Float32Array(12);
  const wdirFlat = new Float32Array(6);

  // 4 smooth mood palettes
  const MOODS = {
    emerald:  { au1: [0.08, 1.05, 0.74], au2: [0.12, 0.52, 1.05], au3: [0.72, 0.22, 1.08], sky: [1.0, 1.0, 1.0] },
    solstice: { au1: [0.58, 0.34, 1.15], au2: [0.32, 0.54, 1.25], au3: [1.08, 0.28, 0.85], sky: [1.1, 0.85, 1.35] },
    crimson:  { au1: [1.08, 0.30, 0.48], au2: [0.72, 0.24, 0.92], au3: [1.22, 0.62, 0.28], sky: [1.35, 0.78, 0.92] },
    golden:   { au1: [1.18, 0.78, 0.26], au2: [0.36, 0.82, 0.95], au3: [1.15, 0.46, 0.32], sky: [1.18, 1.02, 0.82] },
  };
  let curAu1 = MOODS.emerald.au1.slice(), curAu2 = MOODS.emerald.au2.slice();
  let curAu3 = MOODS.emerald.au3.slice(), curSky = MOODS.emerald.sky.slice();
  let targetMood = MOODS.emerald;

  // 5 smooth cinematic camera presets
  const CAM_PRESETS = {
    horizon: { yaw: -0.10, el: 0.16, dist: 7.1, up: 0.88 },
    macro:   { yaw: 0.32, el: 0.44, dist: 2.35, up: 0.26 },
    cabin:   { yaw: 0.08, el: 0.11, dist: 6.4, up: 0.92 },
    mandala: { yaw: 0.0, el: 1.28, dist: 4.5, up: 0.12 },
    free:    null,
  };
  let windFactor = 1.0;

  // Interactive ice ripples (max 4) & sky shooting-star wishes (max 3)
  const ripples = [
    { x: 0, z: 0, age: 99, active: 0 },
    { x: 0, z: 0, age: 99, active: 0 },
    { x: 0, z: 0, age: 99, active: 0 },
    { x: 0, z: 0, age: 99, active: 0 },
  ];
  let ripIdx = 0;
  const wishes = [
    { az: 0, y: 0, u: 2, active: 0, dax: 0.3, day: -0.14 },
    { az: 0, y: 0, u: 2, active: 0, dax: -0.3, day: -0.14 },
    { az: 0, y: 0, u: 2, active: 0, dax: 0.28, day: -0.12 },
  ];
  let wishIdx = 0;
  let frostV = 0;
  let lastCam = null;

  // Gentle floating sky lanterns rising from the cabin shore
  const LANTERNS = Array.from({ length: 20 }, (_, i) => ({
    x: -5.5 + (i * 1.97 % 14.5) - 1.5,
    y0: 0.5 + (i * 3.13 % 7.5),
    z: -38 + (i * 2.71 % 18),
    spd: 0.22 + (i % 5) * 0.055,
    ph: i * 1.37,
    sz: 5.5 + (i % 4) * 1.35,
  }));

  // Interactive 2D frost-sparkle loader overlay (runs smoothly at 60 FPS while WebGL2 warms up)
  let loaderAlive = true;
  const loaderSparks = [];
  if (loaderFx) {
    const lctx = loaderFx.getContext("2d");
    const resizeFx = () => {
      loaderFx.width = window.innerWidth;
      loaderFx.height = window.innerHeight;
    };
    resizeFx();
    window.addEventListener("resize", resizeFx);
    const ambient = Array.from({ length: 42 }, () => ({
      x: Math.random() * window.innerWidth,
      y: Math.random() * window.innerHeight,
      r: 1.0 + Math.random() * 2.2,
      vy: 0.25 + Math.random() * 0.55,
      vx: (Math.random() - 0.5) * 0.3,
      a: 0.25 + Math.random() * 0.55,
    }));
    const addBurst = (x, y, count) => {
      for (let i = 0; i < count; i++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.6 + Math.random() * 2.4;
        loaderSparks.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, life: 1.0, r: 1.4 + Math.random() * 2.2 });
      }
      if (loaderSparks.length > 140) loaderSparks.splice(0, loaderSparks.length - 140);
    };
    loader.addEventListener("pointermove", (e) => addBurst(e.clientX, e.clientY, 2));
    loader.addEventListener("pointerdown", (e) => addBurst(e.clientX, e.clientY, 14));
    (function drawLoaderFx() {
      if (!loaderAlive) return;
      const w = loaderFx.width, h = loaderFx.height;
      lctx.clearRect(0, 0, w, h);
      for (let i = 0; i < ambient.length; i++) {
        const m = ambient[i];
        m.y += m.vy; m.x += m.vx;
        if (m.y > h + 6) { m.y = -6; m.x = Math.random() * w; }
        lctx.fillStyle = `rgba(170, 225, 255, ${m.a * 0.65})`;
        lctx.beginPath(); lctx.arc(m.x, m.y, m.r, 0, Math.PI * 2); lctx.fill();
      }
      for (let i = loaderSparks.length - 1; i >= 0; i--) {
        const sp = loaderSparks[i];
        sp.x += sp.vx; sp.y += sp.vy; sp.vx *= 0.96; sp.vy *= 0.96; sp.life -= 0.025;
        if (sp.life <= 0) { loaderSparks.splice(i, 1); continue; }
        lctx.fillStyle = `rgba(195, 238, 255, ${sp.life * 0.85})`;
        lctx.beginPath(); lctx.arc(sp.x, sp.y, sp.r * sp.life, 0, Math.PI * 2); lctx.fill();
      }
      requestAnimationFrame(drawLoaderFx);
    })();
  }
  function setLoadProgress(pct, msg) {
    if (loaderBarFill) loaderBarFill.style.width = pct + "%";
    if (loaderStep) loaderStep.textContent = msg;
  }

  function showErr(msg) {
    loaderAlive = false;
    loader.classList.add("hidden");
    errEl.style.display = "flex";
    errEl.innerHTML = `<div><h2 style="margin-bottom:10px;font-weight:500;">WebGL2 Required</h2><p style="color:#a9c2e0;font-size:14px;">${msg}</p></div>`;
  }

  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, depth: false, stencil: false, powerPreference: "high-performance" });
  if (!gl) {
    showErr("Your browser or GPU does not support WebGL2. Try a recent version of Chrome, Edge, or Firefox.");
    return;
  }

  const extHalf = gl.getExtension("EXT_color_buffer_half_float") || gl.getExtension("EXT_color_buffer_float");
  const extLin = gl.getExtension("OES_texture_half_float_linear");
  const hdrFormat = extHalf ? { internal: gl.RGBA16F, type: gl.HALF_FLOAT, filter: (extLin || extHalf) ? gl.LINEAR : gl.NEAREST }
                            : { internal: gl.RGBA8, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR };

  // Detect rough GPU tier for smart auto preset (safe fallback when browser masks GPU name!)
  const dbg = gl.getExtension("WEBGL_debug_renderer_info");
  const gpuName = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || "WebGL2") : "WebGL2";
  const isMobileOrWeak = /android|iphone|ipad|swiftshader|llvmpipe|software/i.test(gpuName);
  const isDiscrete = /nvidia|geforce|rtx|gtx|quadro|radeon rx|apple m[1-9]|metal/i.test(gpuName);
  let qualityKey = isMobileOrWeak ? "smooth" : isDiscrete ? "high" : "balanced";
  if (gpuInfoEl) {
    const clean = gpuName.replace(/^ANGLE \((?:[^,]+,\s*)?([^,(]+).*$/, "$1").trim();
    gpuInfoEl.textContent = clean.length > 42 ? clean.slice(0, 42) + "…" : clean;
    gpuInfoEl.title = gpuName;
  }
  let autoScale = true;
  let dynScale = 1.0;
  let lowFpsStreak = 0, highFpsStreak = 0;
  function syncQualityUI() {
    document.querySelectorAll("#qualityChips .chip").forEach(c => {
      c.classList.toggle("active", c.dataset.q === qualityKey);
    });
    const pFx = PRESETS[qualityKey].fx;
    fxState = { lanterns: pFx.lanterns, clouds: pFx.clouds, shafts: pFx.shafts, meteors: pFx.meteors, fireflies: pFx.fireflies };
    document.querySelectorAll("#fxChips .chip").forEach(c => {
      c.classList.toggle("active", !!fxState[c.dataset.fx]);
    });
  }
  syncQualityUI();

  // Deferred-check program builder: lets KHR_parallel_shader_compile run across threads!
  const extParallel = gl.getExtension("KHR_parallel_shader_compile");
  function queueProgram(vsSrc, fsSrc, attribs) {
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc); gl.compileShader(vs);
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    gl.shaderSource(fs, fsSrc); gl.compileShader(fs);
    const p = gl.createProgram();
    gl.attachShader(p, vs); gl.attachShader(p, fs);
    if (attribs) attribs.forEach(([name, loc]) => gl.bindAttribLocation(p, loc, name));
    gl.linkProgram(p);
    return { prog: p, vs, fs, u: {} };
  }
  function finishProgram(rec) {
    const p = rec.prog;
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const vsLog = gl.getShaderInfoLog(rec.vs) || "";
      const fsLog = gl.getShaderInfoLog(rec.fs) || "";
      const pgLog = gl.getProgramInfoLog(p) || "";
      throw new Error(`${pgLog}\n${vsLog}\n${fsLog}`);
    }
    gl.deleteShader(rec.vs); gl.deleteShader(rec.fs);
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) {
      const info = gl.getActiveUniform(p, i);
      rec.u[info.name] = gl.getUniformLocation(p, info.name);
      if (info.name.endsWith("[0]")) rec.u[info.name.slice(0, -3)] = rec.u[info.name];
    }
    return rec;
  }

  function makeDataTex(w, h, data) {
    gl.activeTexture(gl.TEXTURE0);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    return t;
  }

  // RGBA16F static geometry texture: 2x less VRAM bandwidth & 2x better cache hit rate (core WebGL2!)
  function makeDataTexHalf(w, h, data) {
    gl.activeTexture(gl.TEXTURE0);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.FLOAT, data);
    return t;
  }

  function makeRT(w, h, repeat = false) {
    gl.activeTexture(gl.TEXTURE0);
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, hdrFormat.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, hdrFormat.filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, hdrFormat.internal, Math.max(1, w), Math.max(1, h), 0, gl.RGBA, hdrFormat.type, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    return { tex: t, fb, w: Math.max(1, w), h: Math.max(1, h) };
  }

  function destroyRT(rt) {
    if (!rt) return;
    gl.deleteFramebuffer(rt.fb);
    gl.deleteTexture(rt.tex);
  }

  function bindTex(unit, tex) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
  }

  // Program handles + shared GPU assets (populated asynchronously in boot() so loader never freezes!)
  let pQuad, pBakeHgt, pBakeHgtMax, pBakeVor, pWorld, pGem, pGrain, pField, pFrost, pSprite, pIce, pDown, pUp, pFinal;
  const crFlat = new Float32Array(9);
  const emptyVao = gl.createVertexArray();
  function drawQuad() {
    gl.bindVertexArray(emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  let hgtRT = null, vorRT = null, noiseTex = null;
  let flower = null, maxTriCount = 0, iceVerts = 0, trisTex = null, partsTex = null, poseData = null;

  // Dynamic preset scene data
  let cfg, grains, frostCount, field, partsObj;
  let fieldTex = null, vaoGrain = null, vaoField = null, vaoFrost = null, vaoIceMir = null, vaoIceMain = null, vaoSprite = null;
  let bufGrain = null, bufField = null, fIdxBuf = null, bufFrost = null;
  let ordBufMir = null, ordBufMain = null, spriteBuf = null, spriteArr = null;
  let fIdxPool = null;
  let whereArr = null, rootArr = null, idsArr = null;
  let visPool = null, idxPool = null, keyPool = null;
  let cachedMirLen = 0, cachedMainLen = 0, cachedMirOrd = null, cachedMainOrd = null;
  let lastSortCamX = 999, lastSortCamZ = 999, lastSortCamW0 = 999, lastSortCamW2 = 999, lastSortAlive = -1;
  const fTierOffsets = new Int32Array(4), fTierCounts = new Int32Array(4), fTierVerts = new Int32Array(4);
  let petalParts = 17, outerPetals = 12;

  function disposeSceneAssets() {
    if (fieldTex) { gl.deleteTexture(fieldTex); fieldTex = null; }
    [vaoGrain, vaoField, vaoFrost, vaoIceMir, vaoIceMain, vaoSprite].forEach(v => { if (v) gl.deleteVertexArray(v); });
    [bufGrain, bufField, fIdxBuf, bufFrost, ordBufMir, ordBufMain, spriteBuf].forEach(b => { if (b) gl.deleteBuffer(b); });
    vaoGrain = vaoField = vaoFrost = vaoIceMir = vaoIceMain = vaoSprite = null;
    bufGrain = bufField = fIdxBuf = bufFrost = ordBufMir = ordBufMain = spriteBuf = null;
  }

  const nextFrame = () => new Promise(res => requestAnimationFrame(() => setTimeout(res, 0)));
  let buildSeq = 0;
  async function buildSceneAssetsAsync(key, onProgress) {
    const seq = ++buildSeq;
    const nextCfg = PRESETS[key];
    if (onProgress) onProgress(72, "Sculpting hero crystal & grain clouds\u2026");
    await nextFrame();
    if (seq !== buildSeq) return;
    const nextGrains = G.buildGrains(flower, nextCfg);

    if (onProgress) onProgress(78, "Growing frosted branches & ice pond\u2026");
    await nextFrame();
    if (seq !== buildSeq) return;
    const frostArr = G.buildFrost(flower.frostSegs, nextCfg);
    const nextField = G.buildField(nextCfg);
    const nextParts = G.buildParticles(nextCfg);

    if (onProgress) onProgress(85, "Uploading geometry to GPU\u2026");
    await nextFrame();
    if (seq !== buildSeq) return;
    // Swap & dispose old GPU assets only after CPU generation finishes (prevents live flicker/errors!)
    disposeSceneAssets();
    cfg = nextCfg;
    grains = nextGrains;
    frostCount = frostArr.length / 4;
    field = nextField;
    partsObj = nextParts;
    fieldTex = makeDataTex(2, field.count, field.texData);

    // Full hero/crystal grain VAO (88B stride)
    vaoGrain = gl.createVertexArray();
    gl.bindVertexArray(vaoGrain);
    bufGrain = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bufGrain);
    gl.bufferData(gl.ARRAY_BUFFER, grains.buf, gl.STATIC_DRAW);
    const B = 22 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, B, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, B, 16);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.FLOAT, false, B, 32);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 4, gl.FLOAT, false, B, 48);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 3, gl.FLOAT, false, B, 64);
    gl.enableVertexAttribArray(5); gl.vertexAttribPointer(5, 3, gl.FLOAT, false, B, 76);

    await nextFrame();
    if (seq !== buildSeq) return;
    // Compact field grain VAO (56B stride = -36% BW!) + CPU-culled instanced fIdx buffer
    fIdxPool = new Float32Array(field.count);
    vaoField = gl.createVertexArray();
    gl.bindVertexArray(vaoField);
    bufField = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bufField);
    gl.bufferData(gl.ARRAY_BUFFER, grains.fieldBuf, gl.STATIC_DRAW);
    const FB = 14 * 4;
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, FB, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, FB, 16);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, FB, 32);
    gl.enableVertexAttribArray(3); gl.vertexAttribPointer(3, 3, gl.FLOAT, false, FB, 44);
    fIdxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fIdxBuf);
    gl.bufferData(gl.ARRAY_BUFFER, fIdxPool.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(4); gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 4, 0);
    gl.vertexAttribDivisor(4, 1);

    vaoFrost = gl.createVertexArray();
    gl.bindVertexArray(vaoFrost);
    bufFrost = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, bufFrost);
    gl.bufferData(gl.ARRAY_BUFFER, frostArr, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);

    // Separate Mirror & Main instanced Ice VAOs (prevents ANGLE D3D11 copy-on-write stalls!)
    const totalInst = (field.count + 1) * flower.parts.length;
    ordBufMir = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ordBufMir);
    gl.bufferData(gl.ARRAY_BUFFER, totalInst * 8, gl.DYNAMIC_DRAW);
    vaoIceMir = gl.createVertexArray();
    gl.bindVertexArray(vaoIceMir);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 1);

    ordBufMain = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, ordBufMain);
    gl.bufferData(gl.ARRAY_BUFFER, totalInst * 8, gl.DYNAMIC_DRAW);
    vaoIceMain = gl.createVertexArray();
    gl.bindVertexArray(vaoIceMain);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(0, 1);

    // Sort table for translucent ice petals
    whereArr = new Float32Array(totalInst * 3);
    rootArr = new Float32Array(totalInst * 3);
    idsArr = new Float32Array(totalInst * 2);
    visPool = new Int32Array(totalInst);
    idxPool = new Int32Array(totalInst);
    keyPool = new Float32Array(totalInst);
    cachedMirOrd = new Float32Array(totalInst * 2);
    cachedMainOrd = new Float32Array(totalInst * 2);
    cachedMirLen = 0; cachedMainLen = 0;
    lastSortCamX = 999; lastSortAlive = -1;
    const np = flower.parts.length;
    for (let f = -1; f < field.count; f++) {
      const fx = f < 0 ? 0 : field.list[f][0];
      const fz = f < 0 ? 0 : field.list[f][1];
      const fs = f < 0 ? 1 : field.list[f][2];
      const fa = f < 0 ? 0 : field.list[f][3];
      const cy = Math.cos(fa), sy = Math.sin(fa);
      for (let p = 0; p < np; p++) {
        const idx = (f + 1) * np + p;
        const c = flower.parts[p].center;
        whereArr[idx * 3 + 0] = (cy * c[0] + sy * c[2]) * fs + fx;
        whereArr[idx * 3 + 1] = c[1] * fs;
        whereArr[idx * 3 + 2] = (-sy * c[0] + cy * c[2]) * fs + fz;
        rootArr[idx * 3 + 0] = fx;
        rootArr[idx * 3 + 1] = 0;
        rootArr[idx * 3 + 2] = fz;
        idsArr[idx * 2 + 0] = f;
        idsArr[idx * 2 + 1] = p;
      }
    }
    petalParts = flower.parts.filter(m => m.kind === "petal").length;
    outerPetals = flower.parts.filter(m => m.kind === "petal" && m.ring < 2).length;

    // Sprites buffer
    const MAX_SP = 4500;
    spriteArr = new Float32Array(MAX_SP * 8);
    spriteBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
    gl.bufferData(gl.ARRAY_BUFFER, spriteArr.byteLength, gl.DYNAMIC_DRAW);
    vaoSprite = gl.createVertexArray();
    gl.bindVertexArray(vaoSprite);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 32, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 16);

    resize();
  }

  // Render targets (recreated on resize / quality change)
  let dispW = 1280, dispH = 720, rw = 1280, rh = 720;
  let hdrRT = null, bgRT = null, mipRT = [], blurRT = [];

  function rebuildRTs() {
    destroyRT(hdrRT); destroyRT(bgRT);
    mipRT.forEach(destroyRT); blurRT.forEach(destroyRT);
    hdrRT = makeRT(rw, rh, false);
    const bw = Math.max(320, Math.round(rw * cfg.bgScale));
    const bh = Math.max(180, Math.round(rh * cfg.bgScale));
    bgRT = makeRT(bw, bh, false);
    mipRT = []; blurRT = [];
    for (let i = 1; i <= 7; i++) mipRT.push(makeRT(rw >> i, rh >> i, false));
    for (let i = 1; i <= 6; i++) blurRT.push(makeRT(rw >> i, rh >> i, false));
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, cfg.maxDpr || 1.5);
    dispW = Math.max(320, Math.floor(window.innerWidth * dpr));
    dispH = Math.max(180, Math.floor(window.innerHeight * dpr));
    canvas.width = dispW;
    canvas.height = dispH;
    const maxPx = cfg.realism >= 1.2 ? 4200000 : cfg.realism >= 0.9 ? 3100000 : 2300000;
    const pxCapScale = dispW * dispH > maxPx ? Math.sqrt(maxPx / (dispW * dispH)) : 1.0;
    const effScale = G.clamp(cfg.rScale * dynScale * pxCapScale, 0.48, 1.0);
    rw = Math.max(320, Math.round(dispW * effScale / 2) * 2);
    rh = Math.max(180, Math.round(dispH * effScale / 2) * 2);
    rebuildRTs();
  }
  window.addEventListener("resize", () => { if (cfg) resize(); });

  // Interactive camera & pulse state
  let interactive = false;
  let introDoneHintShown = false;
  let yaw = -0.10, el = 0.16, dist = 7.1, targetUp = 0.88;
  let tYaw = yaw, tEl = el, tDist = dist, tUp = targetUp;
  let mouseNX = 0, mouseNY = 0;
  let dragging = false, movedDist = 0, lastX = 0, lastY = 0, pinchDist = 0;
  let mouseVX = 0, mouseVY = 0;
  let extraPulses = []; // user-triggered & automatic 15s heartbeat pulse start times
  const AUTO_PULSE_INTERVAL = 15.0;
  let lastAutoPulseTime = 16.5;
  let pulseBreath = 0;
  // Pre-allocated radial 3D spark burst pool for immersive pulses
  const pulseSparks = [];

  function spawnPulseSparks() {
    const count = 36;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * G.TAU + (Math.random() - 0.5) * 0.22;
      const spd = 1.6 + Math.random() * 2.8;
      const warm = Math.random() < 0.38;
      pulseSparks.push({
        x: Math.cos(ang) * 0.14,
        y: 0.22 + Math.random() * 0.12,
        z: Math.sin(ang) * 0.14,
        vx: Math.cos(ang) * spd,
        vy: 0.45 + Math.random() * 0.85,
        vz: Math.sin(ang) * spd,
        age: 0,
        life: 1.8 + Math.random() * 1.1,
        sz: 5.5 + Math.random() * 7.0,
        cr: warm ? 1.55 : 0.62,
        cg: warm ? 0.96 : 1.18,
        cb: warm ? 0.46 : 1.55,
      });
    }
    if (pulseSparks.length > 144) pulseSparks.splice(0, pulseSparks.length - 144);
  }

  function triggerPulse() {
    extraPulses.push(worldTime);
    if (extraPulses.length > 4) extraPulses.shift();
    lastAutoPulseTime = worldTime;
    frostV = Math.min(1.0, frostV + 0.95);
    pulseBreath = 1.0;
    spawnPulseSparks();
    if (audio) audio.pulse();
  }

  function spawnAtClick(clientX, clientY) {
    if (!lastCam) return;
    const ndcX = (clientX / window.innerWidth) * 2 - 1;
    const ndcY = 1 - (clientY / window.innerHeight) * 2;
    const asp = rw / rh;
    const dx = lastCam.w[0] + lastCam.u[0] * ndcX * asp * G.TAN + lastCam.v[0] * (ndcY - G.SHIFT) * G.TAN;
    const dy = lastCam.w[1] + lastCam.u[1] * ndcX * asp * G.TAN + lastCam.v[1] * (ndcY - G.SHIFT) * G.TAN;
    const dz = lastCam.w[2] + lastCam.u[2] * ndcX * asp * G.TAN + lastCam.v[2] * (ndcY - G.SHIFT) * G.TAN;
    const l = Math.hypot(dx, dy, dz) + 1e-9;
    const rx = dx / l, ry = dy / l, rz = dz / l;

    if (ry < -0.015) {
      // Clicked on the frozen lake ice -> spawn localized frost ripple!
      const tHit = (lastCam.eye[1] + 0.02) / -ry;
      if (tHit > 0.3 && tHit < 45) {
        const r = ripples[ripIdx++ % ripples.length];
        r.x = lastCam.eye[0] + rx * tHit;
        r.z = lastCam.eye[2] + rz * tHit;
        r.age = 0;
        r.active = 1;
        frostV = Math.min(0.6, frostV + 0.25);
        if (audio) audio.ripple();
      }
    } else if (ry > 0.03) {
      // Clicked in the night sky -> launch a shooting-star wish!
      const w = wishes[wishIdx++ % wishes.length];
      w.az = Math.atan2(rx, -rz);
      w.y = ry;
      w.u = 0;
      w.active = 1;
      const dir = Math.random() < 0.5 ? 1 : -1;
      w.dax = dir * (0.34 + Math.random() * 0.16);
      w.day = -(0.12 + Math.random() * 0.08);
      if (audio) audio.wish();
    }
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (!interactive) return;
    dragging = true; movedDist = 0; lastX = e.clientX; lastY = e.clientY;
    canvas.classList.add("dragging");
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener("pointermove", (e) => {
    const nx = (e.clientX / window.innerWidth) * 2 - 1;
    const ny = (e.clientY / window.innerHeight) * 2 - 1;
    mouseVX = (nx - mouseNX) * 14 + mouseVX * 0.7;
    mouseVY = (ny - mouseNY) * 14 + mouseVY * 0.7;
    mouseNX = nx; mouseNY = ny;
    if (!dragging || !interactive) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    movedDist += Math.hypot(dx, dy);
    if (movedDist > 4) autoOrbit = false;
    lastX = e.clientX; lastY = e.clientY;
    tYaw -= dx * 0.0055;
    tEl = G.clamp(tEl + dy * 0.0045, 0.045, 1.38);
    tUp = 0.22 + 0.68 * G.clamp(1 - (tEl - 0.14) / 0.85, 0, 1);
  });
  function stopDrag(e) {
    if (dragging && movedDist < 6 && interactive) {
      spawnAtClick(e.clientX, e.clientY);
    }
    dragging = false; canvas.classList.remove("dragging");
    try { canvas.releasePointerCapture(e.pointerId); } catch (_) {}
  }
  canvas.addEventListener("pointerup", stopDrag);
  canvas.addEventListener("pointercancel", stopDrag);
  canvas.addEventListener("wheel", (e) => {
    if (!interactive) return;
    e.preventDefault();
    tDist = G.clamp(tDist * Math.exp(e.deltaY * 0.0011), 1.65, 18.0);
  }, { passive: false });
  canvas.addEventListener("touchstart", (e) => {
    if (!interactive || e.touches.length !== 2) return;
    pinchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
  }, { passive: true });
  canvas.addEventListener("touchmove", (e) => {
    if (!interactive || e.touches.length !== 2) return;
    e.preventDefault();
    const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    if (pinchDist > 0) tDist = G.clamp(tDist * (pinchDist / d), 1.65, 18.0);
    pinchDist = d;
  }, { passive: false });
  canvas.addEventListener("dblclick", () => { if (interactive) triggerPulse(); });

  window.addEventListener("keydown", (e) => {
    if (!experienceStarted) {
      if (experienceReady && (e.code === "Enter" || e.code === "Space")) {
        e.preventDefault();
        enterExperience();
      }
      return;
    }
    if (e.code === "Space") { e.preventDefault(); triggerPulse(); }
    if (e.key === "h" || e.key === "H") {
      hud.classList.toggle("hidden"); titleEl.classList.toggle("hidden");
      btnPulse.classList.toggle("hidden"); btnReplay.classList.toggle("hidden");
      if (btnRepo) btnRepo.classList.toggle("hidden");
      drawer.classList.remove("open");
      if (audio) syncAudioUI(audio.getState());
    }
    if (e.key === "r" || e.key === "R") replayIntro();
  });

  function syncAudioUI(state) {
    // state: "playing" | "blocked" | "muted"
    if (state === "playing") {
      btnAudio.classList.add("active");
      btnAudio.textContent = "Sound On";
      if (soundPrompt) soundPrompt.classList.remove("show");
    } else if (state === "blocked") {
      btnAudio.classList.remove("active");
      btnAudio.textContent = "Play Audio";
      const canShowPrompt = loader.classList.contains("hidden")
        && !hud.classList.contains("hidden")
        && !drawer.classList.contains("open");
      if (soundPrompt) soundPrompt.classList.toggle("show", canShowPrompt);
    } else {
      btnAudio.classList.remove("active");
      btnAudio.textContent = "Audio Off";
      if (soundPrompt) soundPrompt.classList.remove("show");
    }
  }
  if (soundPrompt) {
    soundPrompt.addEventListener("click", (e) => {
      e.stopPropagation();
      if (audio) audio.startWithFade(1.8);
    });
  }
  if (audio) {
    audio.onStateChange = syncAudioUI;
    syncAudioUI(audio.getState ? audio.getState() : "blocked");
  }
  // Unlock immediately on the strongest user gestures once entered, until playing!
  function unlockAudioGesture(e) {
    if (!experienceStarted || !audio || audio.userMuted) return;
    if (e && e.target === btnAudio) return;
    if (audio.music && !audio.music.paused) return;
    audio.unlockIfBlocked();
  }
  window.addEventListener("pointerdown", unlockAudioGesture, { passive: true });
  window.addEventListener("click", unlockAudioGesture, { passive: true });
  window.addEventListener("keydown", unlockAudioGesture, { passive: true });
  window.addEventListener("touchstart", unlockAudioGesture, { passive: true });

  function replayIntro() {
    worldTime = 0;
    interactive = false;
    introDoneHintShown = false;
    extraPulses = [];
    pulseSparks.length = 0;
    lastAutoPulseTime = 16.5;
    pulseBreath = 0;
    hint.classList.remove("show");
    if (audio && audio.enabled) audio.restartWithFade();
  }
  btnPulse.addEventListener("click", triggerPulse);
  btnMoodDrawer.addEventListener("click", () => {
    const open = drawer.classList.toggle("open");
    btnMoodDrawer.classList.toggle("active", open);
    if (audio) syncAudioUI(audio.getState());
  });
  btnAudio.addEventListener("click", () => {
    if (audio) audio.toggle();
  });
  btnSnap.addEventListener("click", () => {
    // Render crisp clean frame & save PNG wallpaper
    renderFrame(worldTime);
    const a = document.createElement("a");
    a.download = `frost-bloom-${Date.now()}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  });
  btnReplay.addEventListener("click", replayIntro);
  if (btnAutoScale) {
    btnAutoScale.addEventListener("click", () => {
      autoScale = !autoScale;
      btnAutoScale.classList.toggle("active", autoScale);
      if (!autoScale && dynScale !== 1.0) {
        dynScale = 1.0;
        if (cfg) resize();
      }
    });
  }
  btnReset.addEventListener("click", () => {
    windFactor = 1.0; auPower = 1.0; exposure = 1.0; bloomK = 1.0; autoOrbit = false;
    autoScale = true; dynScale = 1.0; lowFpsStreak = 0; highFpsStreak = 0;
    if (btnAutoScale) btnAutoScale.classList.add("active");
    if (cfg) resize();
    windSlider.value = 1.0; windVal.textContent = "1.0×";
    auSlider.value = 1.0; auVal.textContent = "1.0×";
    expSlider.value = 1.0; expVal.textContent = "1.0×";
    bloomSlider.value = 1.0; bloomVal.textContent = "1.0×";
    targetMood = MOODS.emerald;
    document.querySelectorAll("#moodChips .chip").forEach(c => c.classList.toggle("active", c.dataset.mood === "emerald"));
    document.querySelectorAll("#camChips .chip").forEach(c => c.classList.toggle("active", c.dataset.cam === "horizon"));
    const hp = CAM_PRESETS.horizon;
    tYaw = hp.yaw; tEl = hp.el; tDist = hp.dist; tUp = hp.up;
    syncQualityUI();
    if (audio) audio.setWind(1.0);
  });
  document.querySelectorAll("#qualityChips .chip").forEach((el) => {
    el.addEventListener("click", () => {
      if (qualityKey === el.dataset.q) return;
      qualityKey = el.dataset.q;
      dynScale = 1.0; lowFpsStreak = 0; highFpsStreak = 0;
      syncQualityUI();
      // Yield 1 tick so the clicked pill highlights immediately before rebuilding buffers async
      setTimeout(() => { buildSceneAssetsAsync(qualityKey); }, 16);
    });
  });
  document.querySelectorAll("#fxChips .chip").forEach((el) => {
    el.addEventListener("click", () => {
      const k = el.dataset.fx;
      fxState[k] = !fxState[k];
      el.classList.toggle("active", fxState[k]);
    });
  });
  btnFs.addEventListener("click", () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  });
  document.querySelectorAll("#moodChips .chip").forEach((el) => {
    el.addEventListener("click", () => {
      document.querySelectorAll("#moodChips .chip").forEach(c => c.classList.remove("active"));
      el.classList.add("active");
      targetMood = MOODS[el.dataset.mood] || MOODS.emerald;
    });
  });
  document.querySelectorAll("#camChips .chip").forEach((el) => {
    el.addEventListener("click", () => {
      document.querySelectorAll("#camChips .chip").forEach(c => c.classList.remove("active"));
      el.classList.add("active");
      if (el.dataset.cam === "auto") {
        interactive = true; autoOrbit = true;
        tEl = 0.22; tDist = 7.4; tUp = 0.72;
        return;
      }
      autoOrbit = false;
      const p = CAM_PRESETS[el.dataset.cam];
      if (p) {
        interactive = true;
        tYaw = p.yaw; tEl = p.el; tDist = p.dist; tUp = p.up;
      }
    });
  });
  windSlider.addEventListener("input", () => {
    windFactor = parseFloat(windSlider.value);
    windVal.textContent = windFactor.toFixed(1) + "×";
    if (audio) audio.setWind(windFactor);
  });
  auSlider.addEventListener("input", () => {
    auPower = parseFloat(auSlider.value);
    auVal.textContent = auPower.toFixed(1) + "×";
  });
  expSlider.addEventListener("input", () => {
    exposure = parseFloat(expSlider.value);
    expVal.textContent = exposure.toFixed(1) + "×";
  });
  bloomSlider.addEventListener("input", () => {
    bloomK = parseFloat(bloomSlider.value);
    bloomVal.textContent = bloomK.toFixed(1) + "×";
  });

  // Camera math (smoothly blends intro cinematography -> interactive mouse orbit)
  function getIntroCam(t) {
    const elDeg = G.curve(t, [[0, 45.6], [2.5, 45.6], [6.3, 11.0], [10.5, 7.6], [16.5, 9.2]]);
    const d = G.curve(t, [[0.6, 4.65], [2.6, 4.60], [3.7, 4.45], [6.6, 6.2], [11.0, 6.8], [16.5, 7.1]]);
    const up = G.curve(t, [[2.7, 0.20], [6.4, 0.78], [11.0, 0.86], [16.5, 0.88]]);
    const y = 0.14 * Math.sin(G.TAU * (t / 29.0 - 0.10)) + G.curve(t, [[2.9, 0.0], [6.4, -0.22], [11.2, 0.14], [16.5, -0.10]]);
    return [y, elDeg * G.DEG, d, up];
  }

  function computeCamera(t) {
    const [iy, ie, id, iu] = getIntroCam(Math.min(t, G.T_INTERACT));
    let cy, ce, cd, cu;
    if (!interactive) {
      cy = iy; ce = ie; cd = id; cu = iu;
      if (t >= G.T_INTERACT) {
        interactive = true;
        yaw = tYaw = iy; el = tEl = ie; dist = tDist = id; targetUp = tUp = iu;
        if (!introDoneHintShown) {
          introDoneHintShown = true;
          hint.classList.add("show");
          setTimeout(() => hint.classList.remove("show"), 6500);
        }
      }
    } else {
      if (autoOrbit && !dragging) tYaw += 0.0022;
      yaw += (tYaw - yaw) * 0.08;
      el += (tEl - el) * 0.08;
      dist += (tDist - dist) * 0.09;
      targetUp += (tUp - targetUp) * 0.08;
      // gentle breathing parallax when not dragging
      cy = yaw + mouseNX * 0.035;
      ce = G.clamp(el - mouseNY * 0.022, 0.04, 1.40);
      cd = dist;
      cu = targetUp;
    }
    const q = t - G.T_HIT;
    const jolt = q > 0 && q < 1.2 ? 0.022 * Math.exp(-q / 0.09) * Math.cos(q * 40) : 0;
    const breath = pulseBreath * 0.16;
    const at = [0, cu + jolt, 0];
    const eye = [
      at[0] + (cd - breath) * Math.sin(cy) * Math.cos(ce),
      at[1] + (cd - breath) * Math.sin(ce) + pulseBreath * 0.03,
      at[2] + (cd - breath) * Math.cos(cy) * Math.cos(ce)
    ];
    const w = G.normalize3(G.sub3(at, eye));
    const u = G.normalize3(G.cross3(w, [0, 1, 0]));
    const v = G.cross3(u, w);
    return { eye, w, u, v };
  }

  function project(p, cam) {
    const qx = p[0] - cam.eye[0], qy = p[1] - cam.eye[1], qz = p[2] - cam.eye[2];
    const z = qx * cam.w[0] + qy * cam.w[1] + qz * cam.w[2];
    const asp = rw / rh;
    const x = ((qx * cam.u[0] + qy * cam.u[1] + qz * cam.u[2]) / z / (G.TAN * asp) + 1) * rw * 0.5;
    const y = (1 - (qx * cam.v[0] + qy * cam.v[1] + qz * cam.v[2]) / z / G.TAN - G.SHIFT) * rh * 0.5;
    return [x, y, z];
  }

  function updatePoses(t, beat) {
    const live = G.ease(3.5, 5.0, t);
    for (let p = 0; p < flower.parts.length; p++) {
      const m = flower.parts[p];
      let R = [1, 0, 0, 0, 1, 0, 0, 0, 1], c = [0, 0, 0];
      if (m.kind === "petal") {
        const opened = G.ease(0.8 + 0.909 * m.ring, 3.9 + 0.5 * m.ring, t);
        const a = ((1 - opened) * 7 + live * 0.65 * Math.sin(t * 2.0 + p * 1.7) - 1.5 * beat) * G.DEG;
        const kx = -Math.sin(m.yaw), kz = Math.cos(m.yaw);
        const s = Math.sin(a), co = Math.cos(a), om = 1 - co;
        // Rodrigues rotation about horizontal axis (kx, 0, kz)
        const r00 = co + kx * kx * om, r01 = -kz * s, r02 = kx * kz * om;
        const r10 = kz * s, r11 = co, r12 = -kx * s;
        const r20 = kx * kz * om, r21 = kx * s, r22 = co + kz * kz * om;
        R = [r00, r01, r02, r10, r11, r12, r20, r21, r22];
        // Hinge at (0, 0.03, 0)
        c = [-r01 * 0.03, 0.03 - r11 * 0.03, -r21 * 0.03];
      }
      // Store transposed R & -R^T * c in 3 vec4s -> uniform constant cache!
      const base = p * 12;
      poseData[base + 0] = R[0]; poseData[base + 1] = R[3]; poseData[base + 2] = R[6]; poseData[base + 3] = -(R[0] * c[0] + R[3] * c[1] + R[6] * c[2]);
      poseData[base + 4] = R[1]; poseData[base + 5] = R[4]; poseData[base + 6] = R[7]; poseData[base + 7] = -(R[1] * c[0] + R[4] * c[1] + R[7] * c[2]);
      poseData[base + 8] = R[2]; poseData[base + 9] = R[5]; poseData[base + 10] = R[8]; poseData[base + 11] = -(R[2] * c[0] + R[5] * c[1] + R[8] * c[2]);
    }
  }

  function gemScissor(pose, cam, opened) {
    const cc = pose[1];
    const r = opened > 0.05 ? 1.05 : 0.78;
    let x0 = rw, x1 = 0, yTop = rh, yBot = 0, any = false;
    for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) {
      const p = [cc[0] + sx * r, cc[1] + sy * r, cc[2] + sz * r];
      const pts = p[1] > 0 ? [p, [p[0], -0.04 - p[1], p[2]]] : [p];
      for (const q of pts) {
        const [px, py, pz] = project(q, cam);
        if (pz <= 0.2) continue;
        any = true;
        if (px < x0) x0 = px; if (px > x1) x1 = px;
        if (py < yTop) yTop = py; if (py > yBot) yBot = py;
      }
    }
    if (!any) return null;
    const pad = 26;
    const sx = Math.max(0, Math.floor(x0) - pad);
    const ex = Math.min(rw, Math.ceil(x1) + pad);
    const sy = Math.max(0, rh - (Math.ceil(yBot) + pad));
    const ey = Math.min(rh, rh - (Math.floor(yTop) - pad));
    if (ex <= sx || ey <= sy) return null;
    return [sx, sy, ex - sx, ey - sy];
  }

  function updateSprites(t, cam) {
    let n = 0;
    const MAX = spriteArr.length / 8;
    const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
    const wx = cam.w[0], wy = cam.w[1], wz = cam.w[2];
    const ux = cam.u[0], uy = cam.u[1], uz = cam.u[2];
    const vx = cam.v[0], vy = cam.v[1], vz = cam.v[2];
    const asp = rw / rh;
    const invX = 1 / (G.TAN * asp), invY = 1 / G.TAN;
    const hw = rw * 0.5, hh = rh * 0.5;
    function push(x, y, sz, rot, cr, cg, cb, al) {
      if (n >= MAX) return;
      const o = n * 8;
      spriteArr[o] = x; spriteArr[o + 1] = y; spriteArr[o + 2] = sz; spriteArr[o + 3] = rot;
      spriteArr[o + 4] = cr; spriteArr[o + 5] = cg; spriteArr[o + 6] = cb; spriteArr[o + 7] = al;
      n++;
    }
    // Splash flakes at crystal impact
    const q = t - G.T_HIT;
    if (q >= 0 && q < 1.1) {
      const drag = (1 - Math.exp(-2.2 * q)) / 2.2;
      for (let i = 0; i < partsObj.spV.length; i++) {
        const v = partsObj.spV[i];
        const py = v[1] * drag - 2.6 * q * q;
        if (py <= 0) continue;
        const dx = v[0] * drag - ex, dy = py - ey, dz = v[2] * drag - ez;
        const z = dx * wx + dy * wy + dz * wz;
        if (z > 0.3) {
          const x = ((dx * ux + dy * uy + dz * uz) / z * invX + 1) * hw;
          const y = (1 - (dx * vx + dy * vy + dz * vz) / z * invY - G.SHIFT) * hh;
          push(x, y, (partsObj.spBig[i] ? 20 : 9) * 5 / z, partsObj.spRot[i] + 4 * q, 0.5, 0.85, 1.1, 1.1 * (1 - q / 1.1));
        }
      }
    }
    // Snowfall (wind-reactive + gentle cursor swirl, zero temporary allocations!)
    const a = G.TAU * t / 29.0;
    const activeSnow = Math.min(partsObj.snowCount, Math.round(partsObj.snowCount * G.clamp(0.35 + windFactor * 0.45, 0.28, 1.0)));
    const mxPx = (mouseNX * 0.5 + 0.5) * rw;
    const myPx = (mouseNY * 0.5 + 0.5) * rh;
    const fallSpd = 0.55 + windFactor * 0.55;
    const fallOff = G.SNOW_TOP * t * fallSpd / 29.0;
    const windDrift = ((t * (windFactor - 0.65) * 0.95) % 24 + 24) % 24 - 12;
    const swayScale = 0.6 + windFactor * 0.7;
    const spPos = partsObj.snowPos, spSway = partsObj.snowSway, spTurn = partsObj.snowTurns;
    const spPh = partsObj.snowPhase, spSz = partsObj.snowSize, spSpin = partsObj.snowSpin;
    for (let i = 0; i < activeSnow; i++) {
      const i3 = i * 3, i2 = i * 2;
      const py = ((spPos[i3 + 1] - fallOff) % G.SNOW_TOP + G.SNOW_TOP) % G.SNOW_TOP;
      const px = ((spPos[i3] + windDrift + spSway[i2] * swayScale * Math.sin(spTurn[i2] * a + spPh[i3]) + 12) % 24 + 24) % 24 - 12;
      const pz = spPos[i3 + 2] + spSway[i2 + 1] * Math.sin(spTurn[i2 + 1] * a + spPh[i3 + 1]);
      const dx = px - ex, dy = py - ey, dz = pz - ez;
      const z = dx * wx + dy * wy + dz * wz;
      if (z < 0.7) continue;
      let x = ((dx * ux + dy * uy + dz * uz) / z * invX + 1) * hw;
      let y = (1 - (dx * vx + dy * vy + dz * vz) / z * invY - G.SHIFT) * hh;
      const cdx = x - mxPx, cdy = y - myPx, cd2 = cdx * cdx + cdy * cdy;
      if (cd2 < 32000) {
        const pull = Math.exp(-cd2 / 14000);
        x += (-cdy * 0.14 + mouseVX * 14) * pull;
        y += (cdx * 0.14 + mouseVY * 14) * pull;
      }
      if (x < -40 || x > rw + 40 || y < -40 || y > rh + 40) continue;
      const size = spSz[i] * 5 / z;
      let al = 0.50 * G.clamp((z - 0.7) / 0.9, 0, 1) * Math.pow(G.clamp(size / 5, 0.1, 1), 1.3);
      al *= G.clamp(py / 0.25, 0, 1) * G.clamp((G.SNOW_TOP - py) / 0.8, 0, 1);
      if (size > 16) al *= G.clamp(1.5 - size / 60, 0.35, 1);
      push(x, y, size < 30 ? size : 30, spPh[i3 + 2] + spSpin[i] * a, 0.45, 0.75, 1.0, al);
    }
    // 140 rising golden & icy-cyan fireflies (zero temporary allocations!)
    const ffEnv = fxState.fireflies ? G.ease(4.5, 7.2, t) : 0;
    if (ffEnv > 0.01) {
      const fPos = partsObj.ffPos, fSpd = partsObj.ffSpd, fPh = partsObj.ffPh, fSz = partsObj.ffSz, fCol = partsObj.ffCol;
      for (let i = 0; i < partsObj.ffCount; i++) {
        const i3 = i * 3, i2 = i * 2;
        const py = (fPos[i3 + 1] + fSpd[i] * t) % 3.8;
        const px = fPos[i3] + 0.28 * Math.sin(t * 0.65 + fPh[i2]);
        const pz = fPos[i3 + 2] + 0.22 * Math.cos(t * 0.52 + fPh[i2 + 1]);
        const dx = px - ex, dy = py - ey, dz = pz - ez;
        const z = dx * wx + dy * wy + dz * wz;
        if (z < 0.9) continue;
        let x = ((dx * ux + dy * uy + dz * uz) / z * invX + 1) * hw;
        let y = (1 - (dx * vx + dy * vy + dz * vz) / z * invY - G.SHIFT) * hh;
        const cdx = mxPx - x, cdy = myPx - y, cd2 = cdx * cdx + cdy * cdy;
        if (cd2 < 85000) {
          const pull = Math.exp(-cd2 / 34000) * 0.18;
          x += cdx * pull; y += cdy * pull;
        }
        if (x < -30 || x > rw + 30 || y < -30 || y > rh + 30) continue;
        const s0 = 0.5 + 0.5 * Math.sin(t * 2.4 + fPh[i2] * 3);
        const tw = 0.35 + 0.65 * s0 * s0;
        const hf = G.clamp(py / 0.45, 0, 1) * G.clamp((3.8 - py) / 0.7, 0, 1);
        const sz = fSz[i] * 5 / z;
        push(x, y, sz < 8.8 ? sz : 8.8, 0, fCol[i3], fCol[i3 + 1], fCol[i3 + 2], ffEnv * tw * hf * 0.85);
      }
    }
    // Gentle floating warm sky lanterns rising from the cabin shore + lake reflections
    const lanEnv = fxState.lanterns ? G.ease(7.6, 11.2, t) : 0;
    if (lanEnv > 0.01) {
      for (let i = 0; i < LANTERNS.length; i++) {
        const L = LANTERNS[i];
        const ly = 0.35 + ((L.y0 + t * L.spd) % 9.2);
        const lx = L.x + Math.sin(t * 0.35 + L.ph) * 1.1;
        const lz = L.z + Math.cos(t * 0.27 + L.ph) * 0.6;
        const fade = G.clamp((ly - 0.35) / 1.0, 0, 1) * G.clamp((9.5 - ly) / 2.2, 0, 1);
        const dx = lx - ex, dz = lz - ez;
        const dy1 = ly - ey, z = dx * wx + dy1 * wy + dz * wz;
        if (z > 2) {
          const x = ((dx * ux + dy1 * uy + dz * uz) / z * invX + 1) * hw;
          const y = (1 - (dx * vx + dy1 * vy + dz * vz) / z * invY - G.SHIFT) * hh;
          if (x > -40 && x < rw + 40 && y > -40 && y < rh + 40) {
            const sz = Math.min(L.sz * 22 / z, 11.0);
            push(x, y, -sz, 0, 1.35, 0.72, 0.26, lanEnv * fade * 0.92);
            const dy2 = -ly - 0.04 - ey, rz = dx * wx + dy2 * wy + dz * wz;
            if (rz > 2) {
              const rx = ((dx * ux + dy2 * uy + dz * uz) / rz * invX + 1) * hw;
              const ry = (1 - (dx * vx + dy2 * vy + dz * vz) / rz * invY - G.SHIFT) * hh;
              if (ry > -40 && ry < rh + 40) {
                push(rx, ry, -sz * 0.85, 0, 1.15, 0.56, 0.22, lanEnv * fade * 0.32 * Math.exp(-ly * 0.22));
              }
            }
          }
        }
      }
    }
    // Radial frost-diamond spark bursts triggered by each pulse
    if (pulseSparks.length > 0) {
      for (let i = 0; i < pulseSparks.length; i++) {
        const sp = pulseSparks[i];
        const dx = sp.x - ex, dy = sp.y - ey, dz = sp.z - ez;
        const z = dx * wx + dy * wy + dz * wz;
        if (z < 0.45) continue;
        const x = ((dx * ux + dy * uy + dz * uz) / z * invX + 1) * hw;
        const y = (1 - (dx * vx + dy * vy + dz * vz) / z * invY - G.SHIFT) * hh;
        if (x < -30 || x > rw + 30 || y < -30 || y > rh + 30) continue;
        const k = sp.age / sp.life;
        const al = Math.sin(Math.min(1, k * 4.5) * Math.PI * 0.5) * (1 - k) * (1 - k) * 1.15;
        const sz = Math.min(sp.sz * 5.2 / z * (1 - k * 0.35), 16);
        push(x, y, sz, sp.age * 2.1, sp.cr, sp.cg, sp.cb, al);
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, spriteBuf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, spriteArr.subarray(0, n * 8));
    return n;
  }

  // Zero-GC typed sort (in-place quicksort over Int32Array indices)
  function qsortIdx(order, keys, lo, hi) {
    if (lo >= hi) return;
    const pivot = keys[order[(lo + hi) >> 1]];
    let i = lo, j = hi;
    while (i <= j) {
      while (keys[order[i]] < pivot) i++;
      while (keys[order[j]] > pivot) j--;
      if (i <= j) {
        const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
        i++; j--;
      }
    }
    if (lo < j) qsortIdx(order, keys, lo, j);
    if (i < hi) qsortIdx(order, keys, i, hi);
  }

  function drawIce(t, cam, mirror) {
    const np = flower.parts.length;
    const asp = rw / rh;
    const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
    const wx = cam.w[0], wy = cam.w[1], wz = cam.w[2];
    const ux = cam.u[0], uy = cam.u[1], uz = cam.u[2];
    const vx = cam.v[0], vy = cam.v[1], vz = cam.v[2];
    const hTan = asp * G.TAN * 1.18, vTan = G.TAN * 1.22;
    let visLen = 0;
    for (let p = 0; p < np; p++) visPool[visLen++] = p;
    let aliveCount = 0;
    if (t > G.BEATS[0]) {
      for (let f = 0; f < field.count; f++) {
        if (field.born[f] > t) continue;
        aliveCount++;
        const qx = field.pos[f * 3] - ex;
        const qy = -ey;
        const qz = field.pos[f * 3 + 2] - ez;
        const zf = qx * wx + qy * wy + qz * wz;
        const rad = field.rad[f];
        if (zf <= -rad) continue;
        const zPos = zf > 0.5 ? zf : 0.5;
        const xf = Math.abs(qx * ux + qy * uy + qz * uz);
        if (xf > zPos * hTan + rad) continue;
        const yf = Math.abs(qx * vx + qy * vy + qz * vz);
        if (yf > zPos * vTan + rad * 1.25) continue;
        const cnt = zf > 20 ? 6 : f < 24 ? np : f < 85 ? petalParts : f < 175 ? outerPetals : 6;
        const base = (f + 1) * np;
        for (let p = 0; p < cnt; p++) visPool[visLen++] = base + p;
      }
    }
    const mirLimit = (cfg.mirrorNear + 1) * np;
    gl.useProgram(pIce.prog);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    // Re-sort only when camera moves/turns meaningfully or a new flower blooms (0.00ms when idle!)
    const camMoved = Math.abs(cam.eye[0] - lastSortCamX) + Math.abs(cam.eye[2] - lastSortCamZ)
      + (Math.abs(cam.w[0] - lastSortCamW0) + Math.abs(cam.w[2] - lastSortCamW2)) * 8.0 > 0.14;
    const needSort = camMoved || aliveCount !== lastSortAlive || cachedMainLen === 0;
    const mirPasses = mirror > 0.01 && cfg.mirrorNear > 0 ? [mirror * 1.15, 0] : [0];

    if (needSort) {
      lastSortCamX = cam.eye[0]; lastSortCamZ = cam.eye[2];
      lastSortCamW0 = cam.w[0]; lastSortCamW2 = cam.w[2];
      lastSortAlive = aliveCount;
      for (const mir of mirPasses) {
        let n = 0;
        for (let i = 0; i < visLen; i++) {
          const idx = visPool[i];
          if (mir > 0 && idx >= mirLimit) continue;
          const rx = rootArr[idx * 3] - cam.eye[0];
          const ry = rootArr[idx * 3 + 1] - cam.eye[1];
          const rz = rootArr[idx * 3 + 2] - cam.eye[2];
          const dRoot = rx * cam.w[0] + ry * cam.w[1] + rz * cam.w[2];
          const px = whereArr[idx * 3] - cam.eye[0];
          const py = (mir > 0 ? -whereArr[idx * 3 + 1] : whereArr[idx * 3 + 1]) - cam.eye[1];
          const pz = whereArr[idx * 3 + 2] - cam.eye[2];
          const dPart = px * cam.w[0] + py * cam.w[1] + pz * cam.w[2];
          idxPool[n] = idx;
          keyPool[n] = -(Math.round(dRoot * 100) + G.clamp(dPart - dRoot, -2, 2));
          n++;
        }
        if (n > 0) {
          if (!drawIce._perm || drawIce._perm.length < n) drawIce._perm = new Int32Array(n + 512);
          const perm = drawIce._perm;
          for (let i = 0; i < n; i++) perm[i] = i;
          qsortIdx(perm, keyPool, 0, n - 1);
          const dst = mir > 0 ? cachedMirOrd : cachedMainOrd;
          for (let i = 0; i < n; i++) {
            const idx = idxPool[perm[i]];
            dst[i * 2] = idsArr[idx * 2];
            dst[i * 2 + 1] = idsArr[idx * 2 + 1];
          }
        }
        if (mir > 0) cachedMirLen = n; else cachedMainLen = n;
      }
      if (mirror > 0.01 && cfg.mirrorNear > 0 && cachedMirLen > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ordBufMir);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, cachedMirOrd.subarray(0, cachedMirLen * 2));
      }
      if (cachedMainLen > 0) {
        gl.bindBuffer(gl.ARRAY_BUFFER, ordBufMain);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, cachedMainOrd.subarray(0, cachedMainLen * 2));
      }
    }

    // Hardware backface culling kills ~50% of petal triangles before fragment shading!
    gl.enable(gl.CULL_FACE);
    if (mirror > 0.01 && cfg.mirrorNear > 0 && cachedMirLen > 0) {
      gl.frontFace(gl.CW);
      gl.bindVertexArray(vaoIceMir);
      gl.uniform1f(pIce.u.MIR, mirror * 1.15);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, iceVerts, cachedMirLen);
    }
    if (cachedMainLen > 0) {
      gl.frontFace(gl.CCW);
      gl.bindVertexArray(vaoIceMain);
      gl.uniform1f(pIce.u.MIR, 0);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, iceVerts, cachedMainLen);
    }
    gl.disable(gl.CULL_FACE);
    gl.frontFace(gl.CCW);
    gl.blendFunc(gl.ONE, gl.ONE);
  }

  function renderFrame(t) {
    if (!cfg || !vaoGrain || !vaoField || !vaoIceMain || !vaoSprite || !hdrRT || !bgRT) return;
    const cam = computeCamera(t);
    lastCam = cam;
    const pose = G.crystalPose(t);
    const early = t < 6;

    // Smooth mood palette transition & decay cursor velocity / frost vignette
    for (let i = 0; i < 3; i++) {
      curAu1[i] += (targetMood.au1[i] - curAu1[i]) * 0.04;
      curAu2[i] += (targetMood.au2[i] - curAu2[i]) * 0.04;
      curAu3[i] += (targetMood.au3[i] - curAu3[i]) * 0.04;
      curSky[i] += (targetMood.sky[i] - curSky[i]) * 0.04;
    }
    mouseVX *= 0.88; mouseVY *= 0.88;
    frostV *= 0.955;

    // Heartbeat pulse (zero temporary array allocations!)
    let beat = 0, phase = 0;
    let ring = 0, ringLight = 0;
    for (let i = 0; i < G.BEATS.length; i++) {
      const b = G.BEATS[i];
      const accel = i === 0 ? 1 : i === 2 ? 52 : i === 1 ? 6 : 9;
      const amp = i === 0 ? 1 : i < 3 ? 0.75 : 0.62;
      if (t >= b && t < b + 0.95) {
        const ph = (t - b) / 0.95;
        const bt = amp * Math.min(1, (t - b) / 0.06) * (1 - G.ease(0.75, 1, ph));
        if (bt > beat) { beat = bt; phase = ph; }
      }
      const s = t - b - 0.12;
      if (s >= 0 && s < 2.8) {
        const rVal = 0.3 + 1.1 * s + accel * s * s;
        const lVal = amp * Math.exp(-s / 1.2) * G.ease(0, 0.25, s);
        if (lVal > ringLight) { ring = rVal; ringLight = lVal; }
      }
    }
    for (let i = 0; i < extraPulses.length; i++) {
      const b = extraPulses[i];
      if (t >= b && t < b + 0.95) {
        const ph = (t - b) / 0.95;
        const bt = 0.92 * Math.min(1, (t - b) / 0.06) * (1 - G.ease(0.75, 1, ph));
        if (bt > beat) { beat = bt; phase = ph; }
      }
      const s = t - b - 0.12;
      if (s >= 0 && s < 2.8) {
        const rVal = 0.3 + 1.1 * s + 14 * s * s;
        const lVal = 0.92 * Math.exp(-s / 1.2) * G.ease(0, 0.25, s);
        if (lVal > ringLight) { ring = rVal; ringLight = lVal; }
      }
    }
    updatePoses(t, beat * Math.sin(Math.PI * Math.min(phase * 1.6, 1)));

    const q = t - G.T_HIT;
    const first = G.BEATS[0] + 0.1;
    const glow = 0.5 * beat + G.curve(t, [[0, 1.0], [1.6, 0.95], [3.6, 0.85], [first, 1.15], [6.2, 0.85], [16.5, 0.88]]);
    let frostLight = G.curve(t, [[G.T_HIT - 0.1, 0.0], [G.T_HIT, 1.0], [1.6, 0.7], [3.6, 0.8], [first, 1.1], [6.0, 0.7], [16.5, 0.72]]);
    if (q > 0) frostLight += 1.6 * Math.exp(-q / 0.16);
    const frostTip = G.curve(t, [[1.0, 1.0], [2.6, 0.0]]);

    const x = early ? G.ease(0.6, 1.6, t) : 1.0;
    const heart = [
      pose[1][0] * (1 - x) + G.HEART[0] * x,
      pose[1][1] * (1 - x) + G.HEART[1] * x,
      pose[1][2] * (1 - x) + G.HEART[2] * x,
    ];
    const opened = early ? 1 - Math.pow(1 - G.clamp((t - G.OPEN0) / (G.OPEN1 - G.OPEN0), 0, 1), 2.2) : 0;
    const shardIce = early ? 1 - G.ease(1.15, 1.75, t) : -1;
    const solid = early ? 0.75 - 1.5 * G.ease(G.OPEN0 - 0.06, 1.0, t) : -0.75;

    const aurora = G.curve(t, [[G.BEATS[1] + 0.1, 0.0], [G.BEATS[1] + 1.5, 1.0]]);
    const night = 0.35 + 0.65 * G.curve(t, [[3.4, 0.0], [5.4, 0.55], [G.BEATS[1] + 1.3, 1.0]]);
    const ws = t - G.T_LIGHT;
    const win = ws < 0 ? 0 : (1 - Math.exp(-ws / 0.07)) * (1 + 0.9 * Math.exp(-ws / 0.28));
    const spill = early ? (1 - 0.45 * G.ease(0.7, 2.6, t)) * (1 - G.ease(3.0, 5.0, t)) : 0;
    const mirror = G.curve(t, [[3.2, 0.17], [6.2, 0.42]]);
    const grow = G.grown(t);
    const asp = rw / rh;
    const cr = pose[0];
    crFlat[0] = cr[0]; crFlat[1] = cr[3]; crFlat[2] = cr[6];
    crFlat[3] = cr[1]; crFlat[4] = cr[4]; crFlat[5] = cr[7];
    crFlat[6] = cr[2]; crFlat[7] = cr[5]; crFlat[8] = cr[8];

    // 1. World backdrop (scaled buffer -> HDR)
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, bgRT.fb);
    gl.viewport(0, 0, bgRT.w, bgRT.h);
    gl.useProgram(pWorld.prog);
    bindTex(2, hgtRT.tex);
    bindTex(3, vorRT.tex);
    bindTex(4, noiseTex);
    gl.uniform3fv(pWorld.u.EYE, cam.eye);
    gl.uniform3fv(pWorld.u.CW_, cam.w);
    gl.uniform3fv(pWorld.u.CU, cam.u);
    gl.uniform3fv(pWorld.u.CV, cam.v);
    gl.uniform3fv(pWorld.u.CC, pose[1]);
    gl.uniform2f(pWorld.u.RES, bgRT.w, bgRT.h);
    const lp = G.TAU * t / 29.0;
    let metActive = 0;
    for (let i = 0; i < 3; i++) if (wishes[i].active) { metActive = 1; break; }
    if (!metActive && t >= 10.6) {
      const p0 = (t - 10.6) % 7.6;
      const p1 = t >= 15.8 ? (t - 15.8) % 11.4 : 99;
      if (p0 <= 1.5 || p1 <= 1.5) metActive = 1;
    }
    gl.uniform1f(pWorld.u.ASP, asp); gl.uniform1f(pWorld.u.TF, G.TAN); gl.uniform1f(pWorld.u.SHY, G.SHIFT);
    gl.uniform1f(pWorld.u.A, aurora); gl.uniform1f(pWorld.u.LOW, night);
    gl.uniform2f(pWorld.u.AU_Q, Math.cos(lp), Math.sin(lp));
    gl.uniform1f(pWorld.u.RING, ring); gl.uniform1f(pWorld.u.RA, ringLight);
    gl.uniform1f(pWorld.u.T, t); gl.uniform1f(pWorld.u.WARM, win); gl.uniform1f(pWorld.u.GLOW, spill);
    gl.uniform1f(pWorld.u.BA, beat); gl.uniform1f(pWorld.u.WIND, windFactor);
    gl.uniform1f(pWorld.u.uAuPower, auPower);
    gl.uniform1f(pWorld.u.uCloudsOn, fxState.clouds ? 1 : 0);
    gl.uniform1f(pWorld.u.uShaftsOn, fxState.shafts ? 1 : 0);
    gl.uniform1f(pWorld.u.uMeteorsOn, fxState.meteors ? 1 : 0);
    gl.uniform1f(pWorld.u.uMetActive, metActive);
    gl.uniform1f(pWorld.u.uRealism, cfg.realism);
    gl.uniform3fv(pWorld.u.AU1, curAu1); gl.uniform3fv(pWorld.u.AU2, curAu2);
    gl.uniform3fv(pWorld.u.AU3, curAu3); gl.uniform3fv(pWorld.u.SKYTINT, curSky);
    for (let i = 0; i < 4; i++) {
      ripFlat[i * 4] = ripples[i].x; ripFlat[i * 4 + 1] = ripples[i].z;
      ripFlat[i * 4 + 2] = ripples[i].age; ripFlat[i * 4 + 3] = ripples[i].active;
    }
    gl.uniform4fv(pWorld.u.RIP, ripFlat);
    for (let i = 0; i < 3; i++) {
      wishFlat[i * 4] = wishes[i].az; wishFlat[i * 4 + 1] = wishes[i].y;
      wishFlat[i * 4 + 2] = wishes[i].u; wishFlat[i * 4 + 3] = wishes[i].active;
      wdirFlat[i * 2] = wishes[i].dax; wdirFlat[i * 2 + 1] = wishes[i].day;
    }
    gl.uniform4fv(pWorld.u.WISH, wishFlat);
    gl.uniform2fv(pWorld.u.WDIR, wdirFlat);
    drawQuad();

    gl.bindFramebuffer(gl.FRAMEBUFFER, hdrRT.fb);
    gl.viewport(0, 0, rw, rh);
    gl.useProgram(pQuad.prog);
    bindTex(0, bgRT.tex);
    drawQuad();

    // 2. Ray-traced crystal (tight scissor box, only during crystal intro!)
    if (t < 1.85) {
      const box = gemScissor(pose, cam, opened);
      if (box) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.enable(gl.SCISSOR_TEST);
        gl.scissor(box[0], box[1], box[2], box[3]);
        gl.useProgram(pGem.prog);
        gl.uniform4fv(pGem.u.SH, G.computeShards(opened, flower.aims));
        gl.uniform3fv(pGem.u.EYE, cam.eye);
        gl.uniform3fv(pGem.u.CW_, cam.w);
        gl.uniform3fv(pGem.u.CU, cam.u);
        gl.uniform3fv(pGem.u.CV, cam.v);
        gl.uniform3fv(pGem.u.CC, pose[1]);
        gl.uniformMatrix3fv(pGem.u.CR, false, crFlat);
        gl.uniform1f(pGem.u.ASP, asp); gl.uniform1f(pGem.u.TF, G.TAN); gl.uniform1f(pGem.u.SHY, G.SHIFT);
        gl.uniform1f(pGem.u.HI, 1.0); gl.uniform1f(pGem.u.SOL, solid);
        gl.uniform1f(pGem.u.MK, 0.30); gl.uniform1f(pGem.u.SA, shardIce);
        drawQuad();
        gl.disable(gl.SCISSOR_TEST);
      }
    }

    // 3. Branching frost
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    gl.useProgram(pFrost.prog);
    gl.uniform3fv(pFrost.u.EYE, cam.eye); gl.uniform3fv(pFrost.u.CW_, cam.w);
    gl.uniform3fv(pFrost.u.CU, cam.u); gl.uniform3fv(pFrost.u.CV, cam.v);
    gl.uniform1f(pFrost.u.ASP, asp); gl.uniform1f(pFrost.u.TF, G.TAN); gl.uniform1f(pFrost.u.SHY, G.SHIFT);
    gl.uniform1f(pFrost.u.GT, G.frostReach(t, G.T_HIT)); gl.uniform1f(pFrost.u.GI, frostLight);
    gl.uniform1f(pFrost.u.FG, frostTip); gl.uniform1f(pFrost.u.BA, beat); gl.uniform1f(pFrost.u.PH, phase);
    gl.bindVertexArray(vaoFrost);
    gl.drawArrays(gl.POINTS, 0, frostCount);

    // 4. Translucent frosted ice petals (hero + full 360° field flowers)
    if (t > 0.7) {
      gl.useProgram(pIce.prog);
      bindTex(0, trisTex); bindTex(2, fieldTex); bindTex(3, partsTex);
      gl.uniform4fv(pIce.u.uPose, poseData);
      gl.uniform3fv(pIce.u.EYE, cam.eye); gl.uniform3fv(pIce.u.CW_, cam.w);
      gl.uniform3fv(pIce.u.CU, cam.u); gl.uniform3fv(pIce.u.CV, cam.v); gl.uniform3fv(pIce.u.HP, heart);
      gl.uniform1f(pIce.u.ASP, asp); gl.uniform1f(pIce.u.TF, G.TAN); gl.uniform1f(pIce.u.SHY, G.SHIFT);
      gl.uniform1f(pIce.u.T, t); gl.uniform1f(pIce.u.GROW, grow);
      gl.uniform1f(pIce.u.BA, beat); gl.uniform1f(pIce.u.PH, phase); gl.uniform1f(pIce.u.HI, glow);
      gl.uniform1f(pIce.u.RING, ring); gl.uniform1f(pIce.u.A, aurora); gl.uniform1f(pIce.u.LOW, night);
      drawIce(t, cam, mirror);
    }

    // 5a. Shimmering hero/crystal grains (pGrain: MODE 0/1)
    gl.useProgram(pGrain.prog);
    gl.uniform4fv(pGrain.u.uPose, poseData);
    gl.uniform3fv(pGrain.u.EYE, cam.eye); gl.uniform3fv(pGrain.u.CW_, cam.w);
    gl.uniform3fv(pGrain.u.CU, cam.u); gl.uniform3fv(pGrain.u.CV, cam.v);
    gl.uniform3fv(pGrain.u.HP, heart); gl.uniform3fv(pGrain.u.CC, pose[1]);
    gl.uniformMatrix3fv(pGrain.u.CR, false, crFlat);
    gl.uniform1f(pGrain.u.ASP, asp); gl.uniform1f(pGrain.u.TF, G.TAN); gl.uniform1f(pGrain.u.SHY, G.SHIFT);
    gl.uniform1f(pGrain.u.T, t); gl.uniform1f(pGrain.u.GROW, grow);
    gl.uniform1f(pGrain.u.BA, beat); gl.uniform1f(pGrain.u.PH, phase); gl.uniform1f(pGrain.u.HI, glow);
    gl.uniform1f(pGrain.u.SOL, solid); gl.uniform1f(pGrain.u.OPN, opened);
    gl.uniform1f(pGrain.u.GAIN, cfg.gain); gl.uniform1f(pGrain.u.PSIZE, cfg.ps);

    const dim = G.curve(t, [[3.9, 1.0], [6.2, 0.66]]);
    gl.bindVertexArray(vaoGrain);
    if (t < 1.7) {
      gl.uniform1i(pGrain.u.MODE, 0); gl.uniform1f(pGrain.u.WGT, dim);
      gl.uniform1f(pGrain.u.MIR, 0); gl.drawArrays(gl.POINTS, 0, grains.totalGrains);
      if (mirror > 0.01) { gl.uniform1f(pGrain.u.MIR, mirror); gl.drawArrays(gl.POINTS, 0, grains.totalGrains); }
    }
    if (t > 0.62) {
      const heroVerts = t > 3.1 ? grains.petalGrainsCount : grains.totalGrains;
      gl.uniform1i(pGrain.u.MODE, 1); gl.uniform1f(pGrain.u.WGT, dim);
      gl.uniform1f(pGrain.u.MIR, 0); gl.drawArrays(gl.POINTS, 0, heroVerts);
      if (mirror > 0.01) { gl.uniform1f(pGrain.u.MIR, mirror); gl.drawArrays(gl.POINTS, 0, heroVerts); }
    }

    // 5b. Ultra-slim field flower grains (pField: 56B stride + CPU 360° frustum cull = -60% verts!)
    if (t > G.BEATS[0]) {
      gl.useProgram(pField.prog);
      bindTex(2, fieldTex);
      gl.uniform4fv(pField.u.uPose, poseData);
      gl.uniform3fv(pField.u.EYE, cam.eye); gl.uniform3fv(pField.u.CW_, cam.w);
      gl.uniform3fv(pField.u.CU, cam.u); gl.uniform3fv(pField.u.CV, cam.v);
      gl.uniform1f(pField.u.ASP, asp); gl.uniform1f(pField.u.TF, G.TAN); gl.uniform1f(pField.u.SHY, G.SHIFT);
      gl.uniform1f(pField.u.T, t); gl.uniform1f(pField.u.RING, ringLight > 0.015 ? ring : -50);
      gl.uniform1f(pField.u.PSIZE, cfg.ps);
      gl.bindVertexArray(vaoField);
      gl.bindBuffer(gl.ARRAY_BUFFER, fIdxBuf);
      const ex = cam.eye[0], ey = cam.eye[1], ez = cam.eye[2];
      const wx = cam.w[0], wy = cam.w[1], wz = cam.w[2];
      const ux = cam.u[0], uy = cam.u[1], uz = cam.u[2];
      const vx = cam.v[0], vy = cam.v[1], vz = cam.v[2];
      const fTan = asp * G.TAN * 1.18;
      const vTan = G.TAN * 1.24;
      // Single non-overlapping frustum-cull upload (horizontal + vertical, zero GC allocations!)
      let totalVis = 0;
      let firstIdx = 0;
      const nTiers = cfg.field.length;
      for (let tier = 0; tier < nTiers; tier++) {
        const [num, nVerts] = cfg.field[tier];
        const endIdx = Math.min(firstIdx + num, field.count);
        const startOff = totalVis;
        for (let k = firstIdx; k < endIdx; k++) {
          if (field.born[k] > t) continue;
          const qx = field.pos[k * 3] - ex;
          const qy = 0.2 - ey;
          const qz = field.pos[k * 3 + 2] - ez;
          const fz = qx * wx + qy * wy + qz * wz;
          if (fz < -0.8) continue;
          const zPos = fz > 0.5 ? fz : 0.5;
          const rad = field.rad[k] * 1.15;
          const fx = Math.abs(qx * ux + qy * uy + qz * uz);
          if (fx > zPos * fTan + rad) continue;
          const fy = Math.abs(qx * vx + qy * vy + qz * vz);
          if (fy > zPos * vTan + rad) continue;
          fIdxPool[totalVis++] = k;
        }
        fTierOffsets[tier] = startOff;
        fTierCounts[tier] = totalVis - startOff;
        fTierVerts[tier] = nVerts;
        firstIdx = endIdx;
      }
      if (totalVis > 0) {
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, fIdxPool.subarray(0, totalVis));
        for (let tier = 0; tier < nTiers; tier++) {
          const visN = fTierCounts[tier];
          if (!visN) continue;
          const nVerts = fTierVerts[tier];
          gl.vertexAttribPointer(4, 1, gl.FLOAT, false, 4, fTierOffsets[tier] * 4);
          gl.uniform1f(pField.u.WGT, grains.totalGrains / nVerts);
          gl.uniform1f(pField.u.MIR, 0);
          gl.drawArraysInstanced(gl.POINTS, 0, nVerts, visN);
          if (tier === 0 && cfg.mirrorNear > 0 && mirror > 0.01) {
            gl.uniform1f(pField.u.MIR, mirror);
            gl.drawArraysInstanced(gl.POINTS, 0, nVerts, visN);
          }
        }
      }
    }

    // 6. Snowflakes, impact splash & rising golden/cyan fireflies
    const spN = updateSprites(t, cam);
    if (spN > 0) {
      gl.useProgram(pSprite.prog);
      gl.uniform2f(pSprite.u.RES, rw, rh);
      gl.bindVertexArray(vaoSprite);
      gl.drawArrays(gl.POINTS, 0, spN);
    }

    // 7. HDR Bloom (4-tap dual filter + fast skip on Smooth..Ultra) + filmic tone mapping
    gl.disable(gl.BLEND);
    let src = hdrRT;
    const bloomStart = cfg.fastBloom ? 1 : 0;
    gl.useProgram(pDown.prog);
    for (let i = bloomStart; i < mipRT.length; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, mipRT[i].fb);
      gl.viewport(0, 0, mipRT[i].w, mipRT[i].h);
      bindTex(0, src.tex);
      drawQuad();
      src = mipRT[i];
    }
    gl.useProgram(pUp.prog);
    gl.uniform1f(pUp.u.K, cfg.fastBloom ? 0.68 : 0.62);
    for (let i = 5; i >= bloomStart; i--) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, blurRT[i].fb);
      gl.viewport(0, 0, blurRT[i].w, blurRT[i].h);
      bindTex(0, src.tex);
      bindTex(1, mipRT[i].tex);
      drawQuad();
      src = blurRT[i];
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, dispW, dispH);
    gl.useProgram(pFinal.prog);
    bindTex(0, hdrRT.tex);
    bindTex(1, src.tex);
    gl.uniform1f(pFinal.u.uFrostV, frostV);
    gl.uniform1f(pFinal.u.uExposure, exposure);
    gl.uniform1f(pFinal.u.uBloomK, bloomK);
    gl.uniform1f(pFinal.u.uRealism, cfg.realism);
    drawQuad();
  }

  // Non-blocking staged boot: interactive loader animates at 60 FPS while shaders & geometry prepare!
  let worldTime = 0;
  let lastNow = 0, fpsTimer = 0, fpsCount = 0;

  (async function boot() {
    try {
      setLoadProgress(12, "Compiling shaders in parallel\u2026");
      await nextFrame();
      pQuad = queueProgram(S.QUAD_VS, S.COPY_FS);
      pBakeHgt = queueProgram(S.QUAD_VS, S.BAKE_HGT_FS);
      pBakeHgtMax = queueProgram(S.QUAD_VS, S.BAKE_HGT_MAX_FS);
      pBakeVor = queueProgram(S.QUAD_VS, S.BAKE_VOR_FS);
      pWorld = queueProgram(S.QUAD_VS, S.WORLD_FS);
      pGem = queueProgram(S.QUAD_VS, S.makeGemFS(G.NP, G.NS));
      pGrain = queueProgram(S.makeGrainVS(G.NP), S.GRAIN_FS, [["a", 0], ["b", 1], ["c", 2], ["e", 3], ["n1", 4], ["n2", 5]]);
      pField = queueProgram(S.FIELD_GRAIN_VS, S.GRAIN_FS, [["a", 0], ["b", 1], ["e", 2], ["n1", 3], ["fIdx", 4]]);
      pFrost = queueProgram(S.FROST_VS, S.GRAIN_FS, [["a", 0]]);
      pSprite = queueProgram(S.SPRITE_VS, S.SPRITE_FS, [["a", 0], ["b", 1]]);
      pIce = queueProgram(S.ICE_VS, S.ICE_FS, [["ord", 0]]);
      pDown = queueProgram(S.QUAD_VS, S.DOWN_FS);
      pUp = queueProgram(S.QUAD_VS, S.UP_FS);
      pFinal = queueProgram(S.QUAD_VS, S.FINAL_FS);

      const allProgs = [pQuad, pBakeHgt, pBakeHgtMax, pBakeVor, pWorld, pGem, pGrain, pField, pFrost, pSprite, pIce, pDown, pUp, pFinal];
      if (extParallel) {
        let waits = 0;
        while (waits < 45 && allProgs.some(r => !gl.getProgramParameter(r.prog, extParallel.COMPLETION_STATUS_KHR))) {
          waits++;
          await nextFrame();
        }
      } else {
        await nextFrame();
      }
      // Stagger linking/reflection across tiny non-blocking slices so the loader never freezes!
      setLoadProgress(30, "Linking GPU pipelines\u2026");
      for (let i = 0; i < allProgs.length; i += 3) {
        await nextFrame();
        for (let j = i; j < Math.min(i + 3, allProgs.length); j++) finishProgram(allProgs[j]);
        setLoadProgress(30 + Math.round((Math.min(i + 3, allProgs.length) / allProgs.length) * 16), "Linking GPU pipelines\u2026");
      }

      // Pre-bake 64KB L1-cached tileable R8 value-noise LUT (exact C1 Hermite parity, ~8x faster vn()!)
      await nextFrame();
      const nSize = 256, nData = new Uint8Array(nSize * nSize);
      const frac = (x) => x - Math.floor(x);
      for (let iy = 0; iy < nSize; iy++) {
        for (let ix = 0; ix < nSize; ix++) {
          let qx = frac(ix * 0.1031), qy = frac(iy * 0.1031), qz = frac(ix * 0.1031);
          const d = qx * (qy + 33.33) + qy * (qz + 33.33) + qz * (qx + 33.33);
          qx += d; qy += d; qz += d;
          nData[iy * nSize + ix] = Math.min(255, Math.max(0, Math.round(frac((qx + qy) * qz) * 255)));
        }
      }
      noiseTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, noiseTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, nSize, nSize, 0, gl.RED, gl.UNSIGNED_BYTE, nData);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      bindTex(4, noiseTex);
      gl.activeTexture(gl.TEXTURE0);

      gl.useProgram(pQuad.prog); gl.uniform1i(pQuad.u.S, 0);
      gl.useProgram(pBakeHgtMax.prog); gl.uniform1i(pBakeHgtMax.u.S, 0);
      gl.useProgram(pWorld.prog); gl.uniform1i(pWorld.u.HGT_TEX, 2); gl.uniform1i(pWorld.u.VOR_TEX, 3); gl.uniform1i(pWorld.u.NOISE_TEX, 4);
      gl.useProgram(pIce.prog);
      gl.uniform1i(pIce.u.T_TRIS, 0); gl.uniform1i(pIce.u.T_FIELD, 2); gl.uniform1i(pIce.u.T_PARTS, 3); gl.uniform1i(pIce.u.NOISE_TEX, 4);
      gl.useProgram(pField.prog); gl.uniform1i(pField.u.T_FIELD, 2);
      gl.useProgram(pDown.prog); gl.uniform1i(pDown.u.S, 0);
      gl.useProgram(pUp.prog); gl.uniform1i(pUp.u.S, 0); gl.uniform1i(pUp.u.B, 1);
      gl.useProgram(pFinal.prog); gl.uniform1i(pFinal.u.S, 0); gl.uniform1i(pFinal.u.B, 1); gl.uniform1i(pFinal.u.NOISE_TEX, 4);

      const bodyFlat = new Float32Array(G.NP * 4);
      for (let i = 0; i < G.NP; i++) bodyFlat.set(G.BODY[i], i * 4);
      gl.useProgram(pGem.prog); gl.uniform4fv(pGem.u.PL, bodyFlat);
      gl.useProgram(pGrain.prog); gl.uniform4fv(pGrain.u.PL, bodyFlat);

      setLoadProgress(52, "Baking mountain horizon\u2026");
      await nextFrame();
      const hgtRawRT = makeRT(512, 512, false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hgtRawRT.fb);
      gl.viewport(0, 0, 512, 512);
      gl.disable(gl.BLEND);
      gl.useProgram(pBakeHgt.prog); drawQuad();

      await nextFrame();
      hgtRT = makeRT(512, 512, false);
      gl.bindFramebuffer(gl.FRAMEBUFFER, hgtRT.fb);
      gl.viewport(0, 0, 512, 512);
      gl.useProgram(pBakeHgtMax.prog); bindTex(0, hgtRawRT.tex); drawQuad();
      destroyRT(hgtRawRT);

      setLoadProgress(60, "Carving frozen lake fractures\u2026");
      await nextFrame();
      vorRT = makeRT(512, 512, true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, vorRT.fb);
      gl.viewport(0, 0, 512, 512);
      gl.useProgram(pBakeVor.prog); drawQuad();

      setLoadProgress(66, "Sculpting frosted petals & crystal heart\u2026");
      await nextFrame();
      flower = G.buildFlower(21);
      maxTriCount = Math.max(...flower.parts.map(m => m.count));
      iceVerts = maxTriCount * 3;
      trisTex = makeDataTexHalf(9, flower.tris.length, flower.triTexData);
      const partsData = new Float32Array(flower.parts.length * 4);
      flower.parts.forEach((m, i) => {
        partsData[i * 4] = m.first; partsData[i * 4 + 1] = m.count; partsData[i * 4 + 2] = m.born; partsData[i * 4 + 3] = m.free;
      });
      partsTex = makeDataTex(flower.parts.length, 1, partsData);
      poseData = new Float32Array(flower.parts.length * 3 * 4);

      await buildSceneAssetsAsync(qualityKey, setLoadProgress);

      setLoadProgress(93, "Warming up shaders & reflections\u2026");
      await nextFrame();
      // Pre-warm ALL runtime D3D11 shaders (pIce, pField, pGrain, pFrost, pWorld, bloom) so Enter opens with ZERO stall!
      renderFrame(5.5);
      await nextFrame();
      renderFrame(0);
      setLoadProgress(100, "Ready \u2014 sound & petals synchronized");
      experienceReady = true;
      loader.classList.add("ready");
      if (loaderTip) loaderTip.textContent = "Click anywhere or press Enter to awaken with sound";

      function tick(now) {
        if (document.hidden) {
          lastNow = now;
          requestAnimationFrame(tick);
          return;
        }
        const dt = Math.min(0.05, (now - lastNow) / 1000);
        lastNow = now;
        worldTime += dt;
        // Automatic immersive pulse every 15 seconds once the intro completes
        if (interactive && worldTime - lastAutoPulseTime >= AUTO_PULSE_INTERVAL) {
          triggerPulse();
        }
        pulseBreath *= Math.pow(0.28, dt);
        for (let i = pulseSparks.length - 1; i >= 0; i--) {
          const sp = pulseSparks[i];
          sp.age += dt;
          if (sp.age >= sp.life) { pulseSparks.splice(i, 1); continue; }
          sp.x += sp.vx * dt; sp.y += sp.vy * dt; sp.z += sp.vz * dt;
          sp.vx *= 0.965; sp.vz *= 0.965; sp.vy = sp.vy * 0.97 - 0.18 * dt;
        }
        for (const r of ripples) if (r.active) { r.age += dt; if (r.age > 4.2) r.active = 0; }
        for (const w of wishes) if (w.active) { w.u += dt / 1.35; if (w.u > 1.0) w.active = 0; }
        renderFrame(worldTime);
        fpsCount++;
        if (now - fpsTimer >= 1000) {
          const fps = fpsCount * 1000 / (now - fpsTimer);
          badge.textContent = `${Math.round(fps)} FPS`;
          fpsTimer = now; fpsCount = 0;
          // Auto 60 FPS dynamic internal resolution scaling (preserves all visual effects!)
          if (autoScale && worldTime > 1.5) {
            if (fps < 48 && dynScale > 0.56) {
              lowFpsStreak++;
              highFpsStreak = 0;
              if (lowFpsStreak >= 2) {
                dynScale = Math.max(0.56, Math.round((dynScale - (fps < 32 ? 0.14 : 0.08)) * 100) / 100);
                lowFpsStreak = 0;
                resize();
              }
            } else if (fps >= 58 && dynScale < 1.0) {
              highFpsStreak++;
              lowFpsStreak = 0;
              if (highFpsStreak >= 5) {
                dynScale = Math.min(1.0, Math.round((dynScale + 0.06) * 100) / 100);
                highFpsStreak = 0;
                resize();
              }
            } else {
              lowFpsStreak = 0;
              highFpsStreak = 0;
            }
          }
        }
        requestAnimationFrame(tick);
      }

      enterExperience = function (e) {
        if (!experienceReady || experienceStarted) return;
        if (e && e.stopPropagation) e.stopPropagation();
        experienceStarted = true;
        // Start music IMMEDIATELY from 4.0s (skipping intro 4s — NO silent delay!)
        if (audio) {
          audio.userMuted = false;
          audio.enabled = true;
          audio.startWithFade(1.8);
          setTimeout(() => { syncAudioUI(audio.getState()); }, 350);
        }
        worldTime = 0;
        lastNow = performance.now();
        fpsTimer = lastNow;
        fpsCount = 0;
        loader.classList.add("hidden");
        setTimeout(() => { loaderAlive = false; }, 900);
        requestAnimationFrame(tick);
      };
      if (btnEnter) btnEnter.addEventListener("click", enterExperience);
      loader.addEventListener("click", (e) => {
        if (experienceReady && !experienceStarted) enterExperience(e);
      });
    } catch (err) {
      console.error(err);
      showErr(err.message || String(err));
    }
  })();
})();
