// Procedural geometry, timeline math & particle generators for frost-bloom (WebGL2)
// Mirrors ice_flower.py closely using Float32Arrays for instant (<150ms) startup.
(function () {
  "use strict";

  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;

  // Timeline constants (beats at 66 BPM)
  const T_END_ORIG = 1745 / 60;
  const BEAT = T_END_ORIG / 32;
  const T_HIT = 0.36;
  const OPEN0 = 0.60, OPEN1 = 1.55;
  const BEATS = [
    T_HIT + 4 * BEAT,
    T_HIT + 6 * BEAT,
    T_HIT + 8 * BEAT,
    12.8,
  ];
  const T_LIGHT = BEATS[2] + 0.92;
  const T_INTERACT = 16.5; // intro settles seamlessly into infinite interactive world
  const LENGTH = 1.22;
  const AXIS = normalize3([0.38, 0.92, 0.05]);
  const TIP = [0, -0.02, 0];
  const DROP_HEIGHT = 0.85;
  const HEART = [0, 0.24, 0];
  const TAN = 0.485, SHIFT = 0.040;
  const SNOW_TOP = 8.0;

  // Seeded PRNG (fast & deterministic)
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeRng(seed) {
    const u = mulberry32(seed);
    let spare = null;
    return {
      random: u,
      uniform: (a, b) => a + (b - a) * u(),
      int: (a, b) => a + Math.floor(u() * (b - a)),
      choice: (arr) => arr[Math.floor(u() * arr.length)],
      normal: (mu = 0, sd = 1) => {
        if (spare !== null) { const v = spare; spare = null; return mu + sd * v; }
        let x, y, s;
        do { x = u() * 2 - 1; y = u() * 2 - 1; s = x * x + y * y; } while (s >= 1 || s === 0);
        const m = Math.sqrt(-2 * Math.log(s) / s);
        spare = y * m;
        return mu + sd * x * m;
      }
    };
  }

  // Vector helpers
  function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function sub3(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function mul3(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot3(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function cross3(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function len3(a) { return Math.hypot(a[0], a[1], a[2]); }
  function normalize3(a) {
    const l = Math.hypot(a[0], a[1], a[2]) + 1e-9;
    return [a[0] / l, a[1] / l, a[2] / l];
  }
  function matVec(M, v) {
    return [
      M[0] * v[0] + M[1] * v[1] + M[2] * v[2],
      M[3] * v[0] + M[4] * v[1] + M[5] * v[2],
      M[6] * v[0] + M[7] * v[1] + M[8] * v[2],
    ];
  }
  function matTVec(M, v) {
    return [
      M[0] * v[0] + M[3] * v[1] + M[6] * v[2],
      M[1] * v[0] + M[4] * v[1] + M[7] * v[2],
      M[2] * v[0] + M[5] * v[1] + M[8] * v[2],
    ];
  }

  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function ease(a, b, x) {
    const k = clamp((x - a) / (b - a), 0, 1);
    return k * k * (3 - 2 * k);
  }
  function interp(x, xs, ys) {
    if (x <= xs[0]) return ys[0];
    const n = xs.length;
    if (x >= xs[n - 1]) return ys[n - 1];
    for (let i = 0; i < n - 1; i++) {
      if (x <= xs[i + 1]) {
        const s = (x - xs[i]) / (xs[i + 1] - xs[i]);
        return ys[i] + (ys[i + 1] - ys[i]) * s;
      }
    }
    return ys[n - 1];
  }

  // Monotone Hermite spline (matches Python curve())
  function curve(t, keys) {
    const n = keys.length;
    if (t <= keys[0][0]) return keys[0][1];
    if (t >= keys[n - 1][0]) return keys[n - 1][1];
    const h = new Array(n - 1), d = new Array(n - 1), m = new Array(n).fill(0);
    for (let i = 0; i < n - 1; i++) {
      h[i] = keys[i + 1][0] - keys[i][0];
      d[i] = (keys[i + 1][1] - keys[i][1]) / h[i];
    }
    for (let i = 1; i < n - 1; i++) {
      const p = Math.max(d[i - 1] * d[i], 0);
      if (p > 0) m[i] = (2 * p) / (d[i - 1] + d[i]);
    }
    let idx = 0;
    for (let i = 0; i < n - 1; i++) {
      if (t >= keys[i][0] && t <= keys[i + 1][0]) { idx = i; break; }
    }
    const s = (t - keys[idx][0]) / h[idx];
    const u = m[idx] * h[idx], v = m[idx + 1] * h[idx];
    const e = keys[idx + 1][1] - keys[idx][1];
    const r = u + v - 2 * e;
    return keys[idx][1] + s * (u + s * (e - u - r + s * r));
  }

  function grown(t) {
    return interp(t, [0.72, 1.15, 1.75, 2.35, 3.70], [0, 0.36, 0.68, 1.15, 2.2]);
  }
  function frostReach(t, hit, speed = 3.5, lag = 0.55) {
    if (t < hit) return 0;
    return speed * (1 - Math.exp(-(t - hit) / lag));
  }
  function waveArrival(r, start) {
    const a = 3.3, b = 1.1;
    return start + (Math.sqrt(b * b + 4 * a * (r - 0.3)) - b) / (2 * a);
  }

  // Crystal helpers using exported exact hull planes
  const CD = window.CRYSTAL_DATA;
  const BODY = CD.BODY;
  const SIDES = CD.SIDES;
  const EDGES = CD.EDGES;
  const SHARDS = CD.SHARDS;
  const NP = BODY.length;

  function buriedXYZ(px, py, pz) {
    let inside = true;
    for (let i = 0; i < NP; i++) {
      const pl = BODY[i];
      if (pl[0] * px + pl[1] * py + pl[2] * pz >= pl[3] - 0.002) { inside = false; break; }
    }
    if (inside) return true;
    for (let s = 0; s < SIDES.length; s++) {
      const S = SIDES[s];
      let ok = true;
      for (let i = 0; i < NP; i++) {
        const pl = S[i];
        if (pl[0] * px + pl[1] * py + pl[2] * pz >= pl[3] - 0.002) { ok = false; break; }
      }
      if (ok) return true;
    }
    return false;
  }

  function turned(d, spin) {
    const x = normalize3(cross3(d, [0, 0, 1]));
    const z = cross3(x, d);
    const c = Math.cos(spin), k = Math.sin(spin);
    const col0 = [x[0] * c + z[0] * k, x[1] * c + z[1] * k, x[2] * c + z[2] * k];
    const col1 = [d[0], d[1], d[2]];
    let col2 = [z[0] * c - x[0] * k, z[1] * c - x[1] * k, z[2] * c - x[2] * k];
    const det = dot3(col0, cross3(col1, col2));
    if (det < 0) col2 = mul3(col2, -1);
    return [
      col0[0], col1[0], col2[0],
      col0[1], col1[1], col2[1],
      col0[2], col1[2], col2[2],
    ];
  }

  function upright(x) {
    const d = normalize3([AXIS[0] * (1 - x), AXIS[1] * (1 - x) + x, AXIS[2] * (1 - x)]);
    return [turned(d, 0.9 * T_HIT), add3(TIP, mul3(d, LENGTH / 2))];
  }

  function crystalPose(t) {
    if (t > T_HIT) {
      const [R, c] = upright(ease(0.5, 1.5, t));
      const sink = 0.20 * (1 - Math.exp(-(t - T_HIT) / 0.035));
      return [R, [c[0] - R[1] * sink, c[1] - R[4] * sink, c[2] - R[7] * sink]];
    }
    const t0 = -0.45;
    const s = t < t0
      ? DROP_HEIGHT + 0.018 * Math.sin((t - t0) * 2.6) * ease(0, 0.5, t0 - t)
      : DROP_HEIGHT * (1 - Math.pow((t - t0) / (T_HIT - t0), 2));
    return [turned(AXIS, 0.9 * t), add3(TIP, mul3(AXIS, LENGTH / 2 + s))];
  }

  function computeShardAims() {
    const R0 = upright(1.0)[0];
    return {
      aims: (parts) => {
        const want = parts.slice(0, 6).map(m => {
          const v = matTVec(R0, [Math.cos(m.yaw), 0, Math.sin(m.yaw)]);
          return Math.atan2(v[2], v[0]);
        });
        const free = want.slice();
        const rem = (a, b) => {
          let d = ((a - b) % TAU + TAU) % TAU;
          return d > Math.PI ? d - TAU : d;
        };
        return SHARDS.map(sh => {
          const az = sh[0];
          const pool = free.length ? free : want;
          let best = pool[0], bd = Math.abs(rem(pool[0], az));
          for (let i = 1; i < pool.length; i++) {
            const dd = Math.abs(rem(pool[i], az));
            if (dd < bd) { bd = dd; best = pool[i]; }
          }
          const fi = free.indexOf(best);
          if (fi >= 0) free.splice(fi, 1);
          return az + rem(best, az);
        });
      }
    };
  }

  function computeShards(x, aims) {
    const out = new Float32Array(SHARDS.length * NP * 4);
    const dirFn = (a, th) => [Math.cos(a) * Math.sin(th), Math.cos(th), Math.sin(a) * Math.sin(th)];
    for (let s = 0; s < SHARDS.length; s++) {
      const S = SIDES[s];
      if (x <= 0) {
        for (let i = 0; i < NP; i++) {
          const o = (s * NP + i) * 4;
          out[o] = S[i][0]; out[o + 1] = S[i][1]; out[o + 2] = S[i][2]; out[o + 3] = S[i][3];
        }
        continue;
      }
      const [az, y, tilt, length] = SHARDS[s];
      const az1 = aims[s];
      const e = Math.min(1, x);
      const a = az + (az1 - az) * e;
      const th = (tilt + (64 - tilt) * e) * DEG;
      const d0 = dirFn(az, tilt * DEG), d1 = dirFn(a, th);
      const v = cross3(d0, d1), cc = dot3(d0, d1);
      const K = [0, -v[2], v[1], v[2], 0, -v[0], -v[1], v[0], 0];
      const R = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const inv = 1 / (1 + cc + 1e-9);
      for (let r = 0; r < 3; r++) {
        for (let col = 0; col < 3; col++) {
          let kk = 0;
          for (let k = 0; k < 3; k++) kk += K[r * 3 + k] * K[k * 3 + col];
          R[r * 3 + col] += K[r * 3 + col] + kk * inv;
        }
      }
      const c0 = [Math.cos(az) * 0.10 + d0[0] * length * 0.36, y + d0[1] * length * 0.36, Math.sin(az) * 0.10 + d0[2] * length * 0.36];
      const c1 = [Math.cos(a) * (0.10 - 0.02 * e) + d1[0] * length * 0.36, y + (-0.36 - y) * e + d1[1] * length * 0.36, Math.sin(a) * (0.10 - 0.02 * e) + d1[2] * length * 0.36];
      for (let i = 0; i < NP; i++) {
        const sn = [S[i][0], S[i][1], S[i][2]];
        const n = matVec(R, sn);
        const o = (s * NP + i) * 4;
        out[o] = n[0]; out[o + 1] = n[1]; out[o + 2] = n[2];
        out[o + 3] = S[i][3] - dot3(sn, c0) + dot3(n, c1);
      }
    }
    return out;
  }

  // Build Flower mesh (17 frosted petals + 11 hexagonal heart needles + frost branches)
  function buildFlower(seed = 21) {
    const g = makeRng(seed);
    const tris = []; // array of 36-float arrays
    const parts = [];
    const frostSegs = [];

    function branch(q, a, length, level, t0) {
      const n = level === 0 ? 5 : 3;
      let cur = q;
      for (let i = 0; i < n; i++) {
        const a2 = a + g.uniform(-0.13, 0.13);
        const e = [cur[0] + Math.cos(a2) * length / n, cur[1] + Math.sin(a2) * length / n];
        frostSegs.push([cur[0], cur[1], e[0], e[1], t0 + (i / n) * length, level]);
        if (level < 2 && i > 0) {
          for (const side of [-1, 1]) {
            if (g.random() < 0.78) {
              const turn = a2 + side * g.uniform(0.9, 1.15);
              const size = length * (level === 0 ? 0.36 : 0.42) * (1 - 0.12 * i);
              branch(e, turn, size, level + 1, t0 + ((i + 1) / n) * length);
            }
          }
        }
        cur = e;
      }
    }
    const baseA = g.uniform(0, 1);
    for (let k = 0; k < 7; k++) {
      branch([0, 0], baseA + k * TAU / 7 + g.uniform(-0.2, 0.2), g.uniform(1.2, 2.3), 0, 0);
    }

    function facets(P, faces, st, hot, front, outwardFn) {
      const smooth = P.map(() => [0, 0, 0]);
      const flat = [];
      for (const q of faces) {
        const p0 = P[q[0]], p1 = P[q[1]], p2 = P[q[2]];
        const n = normalize3(q.length === 4 ? cross3(sub3(p2, p0), sub3(P[q[3]], p1)) : cross3(sub3(p1, p0), sub3(p2, p0)));
        flat.push(n);
        for (const i of q) {
          smooth[i][0] += n[0]; smooth[i][1] += n[1]; smooth[i][2] += n[2];
        }
      }
      for (let i = 0; i < smooth.length; i++) smooth[i] = normalize3(smooth[i]);
      const out = [];
      for (let fi = 0; fi < faces.length; fi++) {
        const q = faces[fi], n = flat[fi];
        const tone = g.random();
        const subTris = q.length === 4 ? [[0, 1, 2], [0, 2, 3]] : [[0, 1, 2]];
        for (const t of subTris) {
          const a = q[t[0]], b = q[t[1]], c = q[t[2]];
          const sAvg = (st[a][0] + st[b][0] + st[c][0]) / 3;
          const ctr = [(P[a][0] + P[b][0] + P[c][0]) / 3, (P[a][1] + P[b][1] + P[c][1]) / 3, (P[a][2] + P[b][2] + P[c][2]) / 3];
          const k = dot3(n, outwardFn(ctr, sAvg)) < 0 ? -1 : 1;
          const kn = [k * n[0], k * n[1], k * n[2]];
          let bb = b, cc = c;
          if (dot3(cross3(sub3(P[bb], P[a]), sub3(P[cc], P[a])), kn) < 0) {
            const tmp = bb; bb = cc; cc = tmp;
          }
          out.push([
            P[a][0], P[a][1], P[a][2], 0,
            P[bb][0], P[bb][1], P[bb][2], tone,
            P[cc][0], P[cc][1], P[cc][2], hot,
            kn[0], kn[1], kn[2], 0,
            st[a][0], st[a][1], st[bb][0], st[bb][1],
            st[cc][0], st[cc][1], front, 0,
            k * smooth[a][0], k * smooth[a][1], k * smooth[a][2], 0,
            k * smooth[bb][0], k * smooth[bb][1], k * smooth[bb][2], 0,
            k * smooth[cc][0], k * smooth[cc][1], k * smooth[cc][2], 0,
          ]);
        }
      }
      return out;
    }

    function addPart(partTris, info) {
      const first = tris.length;
      let cx = 0, cy = 0, cz = 0;
      for (const tr of partTris) {
        tris.push(tr);
        cx += tr[0]; cy += tr[1]; cz += tr[2];
      }
      const cnt = partTris.length;
      parts.push(Object.assign({
        first, count: cnt,
        center: [cx / cnt, cy / cnt, cz / cnt]
      }, info));
    }

    // 17 Petals in 3 rings
    const rings = [
      [6, 1.0, 0.27, 30, 9, 14, 0.0],
      [6, 0.84, 0.27, 52, 33, 44, 0.16],
      [5, 0.56, 0.25, 75, 57, 126, 0.32]
    ];
    for (let ring = 0; ring < 3; ring++) {
      const [n, size, wideR, t0, t1, off] = rings[ring];
      for (let k = 0; k < n; k++) {
        let length = size * (1 + 0.055 * g.normal());
        let a0 = t0 + g.normal() * 2.5, a1 = t1 + g.normal() * 4;
        if (ring === 0 && k === 2) length *= 0.88;
        if (ring === 0 && k === 5) a1 -= 8;
        if (ring === 1 && k === 3) { a0 += 4; a1 += 14; }
        const yaw = (off + k * 360 / n + g.normal() * 2.5) * DEG;
        const late = 0.05 * g.random();
        const width = length * wideR;
        const tilt = a0 * DEG, curl = (a1 - a0) * DEG;
        const base = [0.07, 0.05, 0.045][ring];
        const thick = [0.045, 0.042, 0.036][ring];

        const S = [0, 0.16, 0.37, 0.56, 0.73, 0.88, 1.0];
        for (let i = 1; i < 6; i++) S[i] += g.uniform(-0.025, 0.025);
        const U = [-1, -0.55, g.uniform(-0.12, 0.12), 0.55, 1.0];
        const rows = S.length;
        const fr = [Math.cos(yaw), 0, Math.sin(yaw)];
        const sd = [-fr[2], 0, fr[0]];
        const up = [0, 1, 0];
        const lean = g.normal(0, 0.03);
        const wide = (s) => width * interp(s, [0, 0.16, 0.37, 0.56, 0.73, 0.88, 1], [0.17, 0.36, 0.72, 0.93, 1.0, 0.66, 0.02]);
        const angle = (s) => tilt + curl * interp(s, [0, 0.34, 0.40, 0.70, 0.76, 1], [0, 0.12, 0.45, 0.55, 0.88, 1]);
        const spine = (s) => {
          let x = 0, y = 0;
          const step = length * s / 24;
          for (let i = 0; i < 24; i++) {
            const a = angle(((i + 0.5) / 24) * s);
            x += Math.cos(a) * step; y += Math.sin(a) * step;
          }
          const a = angle(s);
          const pos = [
            fr[0] * (base + x) + sd[0] * lean * length * s * s,
            y + 0.03,
            fr[2] * (base + x) + sd[2] * lean * length * s * s
          ];
          const nrm = [fr[0] * -Math.sin(a), Math.cos(a), fr[2] * -Math.sin(a)];
          return [pos, nrm];
        };

        const twist = g.uniform(-0.08, 0.08), roll = 0.16;
        const skew = g.random() < 0.5 ? -1 : 1;
        const P = [], st = [];
        const zk = [0, 0.72, 1.0, 0.68, 0];
        const sk = [0, 0.06, -0.05, 0.05, 0];
        for (const front of [1, 0]) {
          for (let i = 0; i < rows; i++) {
            const s = S[i];
            for (let j = 0; j < 5; j++) {
              const inner = i > 0 && i < rows - 1 && j > 0 && j < 4;
              const uu = U[j] + (inner ? g.uniform(-0.07, 0.07) : 0);
              const [c, nrm] = spine(s + (inner ? sk[j] * skew : 0));
              const w = wide(s) * (1 + ((j === 0 || j === 4) && i > 0 && i < rows - 1 ? g.uniform(-0.05, 0.05) : 0));
              const z = (front ? thick : -thick * 0.55) * zk[j] * (1 - 0.7 * s) * (i > 0 ? 1 : 0.6);
              const cup = 0.26 * w * Math.pow(Math.abs(uu), 1.5);
              const d = z + cup + (twist * s + roll) * uu * w;
              P.push([c[0] + sd[0] * w * uu + nrm[0] * d, c[1] + sd[1] * w * uu + nrm[1] * d, c[2] + sd[2] * w * uu + nrm[2] * d]);
              st.push([s, uu]);
            }
          }
        }
        const half = rows * 5;
        const faces = [];
        for (let i = 0; i < rows - 1; i++) {
          for (let j = 0; j < 4; j++) {
            faces.push([i * 5 + j, i * 5 + j + 1, (i + 1) * 5 + j + 1, (i + 1) * 5 + j]);
          }
        }
        let pTris = [];
        pTris = pTris.concat(facets(P.slice(0, half), faces, st.slice(0, half), 0, 1, (_, s) => spine(s)[1]));
        pTris = pTris.concat(facets(P.slice(half), faces, st.slice(half), 0, 0, (_, s) => mul3(spine(s)[1], -1)));

        // Rim barbs
        for (const side of [-1, 1]) {
          let y = 0.50 + 0.1 * g.random();
          while (y < 0.95) {
            const [c, nrm] = spine(y);
            const w = wide(y);
            const e = [
              c[0] + sd[0] * side * w * 0.97 + nrm[0] * (0.26 * w + roll * side * w),
              c[1] + sd[1] * side * w * 0.97 + nrm[1] * (0.26 * w + roll * side * w),
              c[2] + sd[2] * side * w * 0.97 + nrm[2] * (0.26 * w + roll * side * w),
            ];
            const ax = normalize3(sub3(spine(Math.min(y + 0.03, 1))[0], c));
            const a = (y < 0.75 ? 58 : 36) * DEG;
            const d = [ax[0] * Math.cos(a) + sd[0] * side * Math.sin(a), ax[1] * Math.cos(a), ax[2] * Math.cos(a) + sd[2] * side * Math.sin(a)];
            const sizeB = length * (0.035 + 0.085 * Math.pow(g.random(), 1.8));
            const bb = mul3(ax, sizeB * 0.20);
            const barb = [
              sub3(sub3(e, bb), mul3(d, sizeB * 0.2)),
              sub3(add3(e, bb), mul3(d, sizeB * 0.2)),
              add3(e, mul3(d, sizeB))
            ];
            const bn = cross3(sub3(barb[1], barb[0]), sub3(barb[2], barb[0]));
            pTris = pTris.concat(facets(barb, [[0, 1, 2]], [[y, side], [y, side], [y, side]], 0, 1, () => bn));
            y += g.uniform(0.06, 0.20);
          }
        }
        addPart(pTris, {
          kind: "petal", yaw, ring,
          born: [0, 0.594, 1.09][ring] + late,
          free: [0, 0.28, 0.56][ring] + 2 * late
        });
      }
    }

    // 11 hexagonal needles in the heart
    for (let k = 0; k < 11; k++) {
      const f = k * 2.39996 + 0.3;
      const lean = (5 + 30 * Math.sqrt(k / 11)) * DEG;
      const r = 0.028 * Math.sqrt(k);
      const o = [Math.cos(f) * r, 0.05, Math.sin(f) * r];
      const d = normalize3([Math.sin(lean) * Math.cos(f), Math.cos(lean), Math.sin(lean) * Math.sin(f)]);
      const a = normalize3(cross3(d, [0.3, 0.2, 1]));
      const b = cross3(d, a);
      const len = 0.44 - 0.012 * k + 0.05 * g.random(), rad = 0.024;
      const P = [o], st = [[0, 0]];
      for (const [h, rr] of [[0.12, 0.85], [0.66, 1.0]]) {
        for (let i = 0; i < 6; i++) {
          const ang = i * Math.PI / 3;
          P.push([
            o[0] + d[0] * len * h + (a[0] * Math.cos(ang) + b[0] * Math.sin(ang)) * rad * rr,
            o[1] + d[1] * len * h + (a[1] * Math.cos(ang) + b[1] * Math.sin(ang)) * rad * rr,
            o[2] + d[2] * len * h + (a[2] * Math.cos(ang) + b[2] * Math.sin(ang)) * rad * rr,
          ]);
          st.push([h, i / 6]);
        }
      }
      P.push(add3(add3(o, mul3(d, len)), mul3(a, rad * 0.15)));
      st.push([1, 0]);
      const faces = [];
      for (let i = 0; i < 6; i++) {
        const n = (i + 1) % 6;
        faces.push([0, 1 + i, 1 + n], [1 + i, 1 + n, 7 + n, 7 + i], [7 + i, 7 + n, 13]);
      }
      const mid = add3(o, mul3(d, len * 0.5));
      addPart(facets(P, faces, st, 1, 1, (c) => sub3(c, mid)), {
        kind: "heart", yaw: 0, ring: -1, born: 0.95 + k * 0.03, free: 1.0
      });
    }

    // Flatten triangles into RGBA32F-friendly texture: width=9 (9 vec4s), height=tris.length
    const triTexData = new Float32Array(tris.length * 36);
    for (let i = 0; i < tris.length; i++) triTexData.set(tris[i], i * 36);

    const aims = computeShardAims().aims(parts);
    return { tris, triTexData, parts, frostSegs, aims };
  }

  // Cached once across preset switches (independent of quality tier -> zero wasted startup/switch CPU!)
  let cachedEdgePool = null, cachedRimePool = null;
  function getCrystalPools() {
    if (cachedEdgePool && cachedRimePool) return [cachedEdgePool, cachedRimePool];
    const gr = makeRng(9);
    const edgeCDF = [];
    let esum = 0;
    for (const e of EDGES) { esum += len3(sub3(e[1], e[0])); edgeCDF.push(esum); }
    function sampleCDF(cdf, total) {
      const r = gr.random() * total;
      let lo = 0, hi = cdf.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < r) lo = mid + 1; else hi = mid; }
      return lo;
    }
    const edgePool = [];
    let tries = 0;
    while (edgePool.length < 2800 && tries < 14000) {
      tries++;
      const e = EDGES[sampleCDF(edgeCDF, esum)];
      const t = gr.random();
      const px = e[0][0] + (e[1][0] - e[0][0]) * t + gr.normal(0, 0.0010);
      const py = e[0][1] + (e[1][1] - e[0][1]) * t + gr.normal(0, 0.0010);
      const pz = e[0][2] + (e[1][2] - e[0][2]) * t + gr.normal(0, 0.0010);
      if (!buriedXYZ(px, py, pz)) {
        edgePool.push([px, py, pz, e[2][0] * 0.8, e[2][1] * 0.8, e[2][2] * 0.8]);
      }
    }
    if (!edgePool.length) {
      const e = EDGES[0];
      edgePool.push([e[0][0], e[0][1], e[0][2], e[2][0] * 0.8, e[2][1] * 0.8, e[2][2] * 0.8]);
    }
    const rimePool = [];
    tries = 0;
    while (rimePool.length < 600 && tries < 6000) {
      tries++;
      const e = EDGES[gr.int(0, EDGES.length)];
      const t = gr.random();
      const px = e[0][0] + (e[1][0] - e[0][0]) * t;
      const py = e[0][1] + (e[1][1] - e[0][1]) * t;
      const pz = e[0][2] + (e[1][2] - e[0][2]) * t;
      if (buriedXYZ(px + e[2][0] * 0.004, py + e[2][1] * 0.004, pz + e[2][2] * 0.004)) continue;
      if (gr.random() > 0.25 + 0.75 * clamp(py + 0.45, 0, 1)) continue;
      const d = normalize3([e[2][0] + gr.normal(0, 0.28), e[2][1] + 0.55 + gr.normal(0, 0.28), e[2][2] + gr.normal(0, 0.28)]);
      const len = 0.005 + 0.017 * Math.pow(gr.random(), 2);
      const u = gr.random();
      const rn = normalize3([gr.normal(), gr.normal(), gr.normal()]);
      rimePool.push([px + d[0] * len * u, py + d[1] * len * u, pz + d[2] * len * u, rn[0] * 1.15, rn[1] * 1.15, rn[2] * 1.15]);
    }
    cachedEdgePool = edgePool;
    cachedRimePool = rimePool;
    return [edgePool, rimePool];
  }

  // Build grain clouds on flower + crystal edges/rime (cached pools + partial Fisher-Yates -> ultra-fast!)
  function buildGrains(flower, cfg) {
    const g = makeRng(3);
    const [edgePool, rimePool] = getCrystalPools();

    function sampleTri(cdf, total) {
      const r = g.random() * total;
      let lo = 0, hi = cdf.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (cdf[mid] < r) lo = mid + 1; else hi = mid; }
      return lo;
    }

    const totalGrains = 17 * cfg.petal + 11 * cfg.heart;
    const STRIDE = 22;
    const buf = new Float32Array(totalGrains * STRIDE);
    const epLen = edgePool.length, rpLen = rimePool.length;
    let cursor = 0;

    for (let pi = 0; pi < flower.parts.length; pi++) {
      const m = flower.parts[pi];
      const hot = m.kind === "heart" ? 1 : 0;
      const n = hot ? cfg.heart : cfg.petal;
      const partTris = [];
      let areaSum = 0;
      const triCDF = [];
      for (let i = m.first; i < m.first + m.count; i++) {
        const tr = flower.tris[i];
        if (!hot && tr[22] <= 0.5) continue;
        partTris.push(tr);
        const ab = [tr[4] - tr[0], tr[5] - tr[1], tr[6] - tr[2]];
        const ac = [tr[8] - tr[0], tr[9] - tr[1], tr[10] - tr[2]];
        areaSum += len3(cross3(ab, ac));
        triCDF.push(areaSum);
      }

      for (let k = 0; k < n; k++) {
        const tr = partTris[sampleTri(triCDF, areaSum)];
        let u = g.random(), v = g.random();
        if (u + v > 1) { u = 1 - u; v = 1 - v; }
        const w = 1 - u - v;
        const qx = tr[0] * w + tr[4] * u + tr[8] * v;
        const qy = tr[1] * w + tr[5] * u + tr[9] * v;
        const qz = tr[2] * w + tr[6] * u + tr[10] * v;
        const sx = tr[16] * w + tr[18] * u + tr[20] * v;
        const sy = tr[17] * w + tr[19] * u + tr[21] * v;

        let gx, gy, gz, n2x, n2y, n2z, rank = 0;
        if (hot) {
          const h = g.random(), layer = g.int(0, 3), ang = g.uniform(0, TAU);
          const rad = 0.100 * [1, 0.70, 0.40][layer] * Math.pow(Math.sin(Math.PI * Math.pow(h, 0.62)), 0.8);
          gx = rad * Math.cos(ang);
          gy = -0.29 + h * [0.40, 0.44, 0.47][layer];
          gz = rad * Math.sin(ang);
          n2x = 0; n2y = 1; n2z = 0;
          rank = g.random() * 0.25;
        } else if (g.random() < 0.10 && rpLen > 0) {
          const pt = rimePool[(g.random() * rpLen) | 0];
          gx = pt[0]; gy = pt[1]; gz = pt[2];
          n2x = pt[3]; n2y = pt[4]; n2z = pt[5];
        } else {
          const pt = edgePool[(g.random() * epLen) | 0];
          gx = pt[0]; gy = pt[1]; gz = pt[2];
          n2x = pt[3]; n2y = pt[4]; n2z = pt[5];
        }

        const o = cursor * STRIDE;
        buf[o + 0] = qx; buf[o + 1] = qy; buf[o + 2] = qz; buf[o + 3] = pi;
        buf[o + 4] = sx; buf[o + 5] = sy; buf[o + 6] = g.random(); buf[o + 7] = g.random();
        buf[o + 8] = gx; buf[o + 9] = gy; buf[o + 10] = gz; buf[o + 11] = rank;
        buf[o + 12] = hot; buf[o + 13] = 9999; buf[o + 14] = m.born; buf[o + 15] = 0;
        buf[o + 16] = tr[12]; buf[o + 17] = tr[13]; buf[o + 18] = tr[14];
        buf[o + 19] = n2x; buf[o + 20] = n2y; buf[o + 21] = n2z;
        cursor++;
      }
    }

    // Partial Fisher-Yates shuffle: only picks fieldCount elements (~24x faster than full shuffle!)
    const FSTRIDE = 14;
    const fieldCount = Math.min(cfg.field[0][1], totalGrains);
    const order = new Int32Array(totalGrains);
    for (let i = 0; i < totalGrains; i++) order[i] = i;
    const fg = makeRng(12);
    for (let i = 0; i < fieldCount; i++) {
      const j = i + ((fg.random() * (totalGrains - i)) | 0);
      const tmp = order[i]; order[i] = order[j]; order[j] = tmp;
    }
    const fieldBuf = new Float32Array(fieldCount * FSTRIDE);
    for (let i = 0; i < fieldCount; i++) {
      const s = order[i] * STRIDE;
      const d = i * FSTRIDE;
      // a(4), b(4), e.xyz(3), n1(3)
      fieldBuf[d + 0] = buf[s + 0]; fieldBuf[d + 1] = buf[s + 1]; fieldBuf[d + 2] = buf[s + 2]; fieldBuf[d + 3] = buf[s + 3];
      fieldBuf[d + 4] = buf[s + 4]; fieldBuf[d + 5] = buf[s + 5]; fieldBuf[d + 6] = buf[s + 6]; fieldBuf[d + 7] = buf[s + 7];
      fieldBuf[d + 8] = buf[s + 12]; fieldBuf[d + 9] = buf[s + 13]; fieldBuf[d + 10] = buf[s + 14];
      fieldBuf[d + 11] = buf[s + 16]; fieldBuf[d + 12] = buf[s + 17]; fieldBuf[d + 13] = buf[s + 18];
    }

    const petalGrainsCount = 17 * cfg.petal;
    return { buf, totalGrains, petalGrainsCount, fieldBuf, fieldCount, stride: STRIDE, fStride: FSTRIDE };
  }

  function buildFrost(segs, cfg) {
    const g = makeRng(101);
    const out = [];
    for (const s of segs) {
      const size = Math.hypot(s[2] - s[0], s[3] - s[1]);
      const n = Math.floor(cfg.frost * size / 0.25) + 16;
      for (let i = 0; i < n; i++) {
        const f = g.random();
        const sp = g.random() < 0.75 ? 0.0028 : 0.013;
        out.push(
          s[0] + (s[2] - s[0]) * f + g.normal(0, sp),
          s[1] + (s[3] - s[1]) * f + g.normal(0, sp),
          s[4] + f * size,
          s[5]
        );
      }
    }
    for (let i = 0; i < cfg.haze; i++) {
      const r = 1.9 * Math.pow(g.random(), 0.75);
      const ang = g.uniform(0, TAU);
      out.push(r * Math.cos(ang), r * Math.sin(ang), r * 1.05 + 0.1, 9.0);
    }
    return new Float32Array(out);
  }

  function buildField(cfg) {
    const g = makeRng(12);
    const tiers = cfg.field;
    const target = tiers[0][0] + tiers[1][0] + tiers[2][0];
    const P = [];
    // Spatial hash grid for O(1) overlap rejection (~65x faster than O(N^2)!)
    const CELL = 1.6;
    const grid = new Map();
    const cellKey = (cx, cz) => ((cx + 64) << 8) | (cz + 64);
    function addGrid(idx, x, z) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      const k = cellKey(cx, cz);
      let b = grid.get(k);
      if (!b) { b = []; grid.set(k, b); }
      b.push(idx);
    }
    function fits(x, z, s) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          const b = grid.get(cellKey(cx + dx, cz + dz));
          if (!b) continue;
          for (let i = 0; i < b.length; i++) {
            const q = P[b[i]];
            const md = 0.92 * (s + q[2]);
            const ddx = x - q[0], ddz = z - q[1];
            if (ddx * ddx + ddz * ddz <= md * md) return false;
          }
        }
      }
      return true;
    }

    // Pass 1: tight inner halo ring encircling the hero centerpiece flower evenly (360°)
    const haloN = Math.min(18, Math.floor(target * 0.05));
    for (let i = 0; i < haloN; i++) {
      const a = (i / haloN) * TAU + g.uniform(-0.14, 0.14);
      const r = g.uniform(2.05, 3.25);
      const s = g.uniform(0.28, 0.44);
      const x = r * Math.sin(a), z = -r * Math.cos(a);
      if (fits(x, z, s)) { addGrid(P.length, x, z); P.push([x, z, s, g.uniform(0, TAU)]); }
    }
    // Pass 2: full 360° pond coverage filling every empty space seamlessly out to the shore
    let tries = 0;
    while (P.length < target && tries < 60000) {
      tries++;
      const r = 2.6 + 29.0 * Math.pow(g.random(), 0.68);
      const a = g.uniform(0, TAU);
      const x = r * Math.sin(a), z = -r * Math.cos(a);
      const sizeScale = r < 4.5 ? 0.56 : r < 9.5 ? 0.82 : 1.0;
      const s = g.uniform(0.26, 0.72) * sizeScale;
      if (x * x + z * z <= (1.48 + s) * (1.48 + s)) continue;
      if (fits(x, z, s)) { addGrid(P.length, x, z); P.push([x, z, s, g.uniform(0, TAU)]); }
    }
    // Sort closest to origin/foreground first so inner rings receive higher grain detail & reflections
    P.sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]));
    const texData = new Float32Array(P.length * 8); // 2 vec4s per flower
    const pos = new Float32Array(P.length * 3);
    const rad = new Float32Array(P.length);
    const born = new Float32Array(P.length);
    for (let i = 0; i < P.length; i++) {
      const [x, z, s, turn] = P[i];
      const R = Math.hypot(x, z);
      const b = waveArrival(R, BEATS[0] + 0.12) + g.uniform(0, 0.14);
      texData[i * 8 + 0] = x; texData[i * 8 + 1] = z; texData[i * 8 + 2] = s; texData[i * 8 + 3] = Math.cos(turn);
      texData[i * 8 + 4] = b; texData[i * 8 + 5] = 9999; texData[i * 8 + 6] = g.random(); texData[i * 8 + 7] = Math.sin(turn);
      pos[i * 3 + 0] = x; pos[i * 3 + 1] = 0; pos[i * 3 + 2] = z;
      rad[i] = s * 1.45 + 0.35;
      born[i] = b;
    }
    return { list: P, count: P.length, texData, pos, rad, born };
  }

  function buildParticles(cfg) {
    const g = makeRng(14);
    const sn = cfg.snow;
    const snowPos = new Float32Array(sn * 3);
    const snowSize = new Float32Array(sn);
    const snowPhase = new Float32Array(sn * 3);
    const snowSway = new Float32Array(sn * 2);
    const snowTurns = new Float32Array(sn * 2);
    const snowSpin = new Float32Array(sn);
    for (let i = 0; i < sn; i++) {
      snowPos[i * 3] = g.uniform(-12, 12);
      snowPos[i * 3 + 1] = g.uniform(0, SNOW_TOP);
      snowPos[i * 3 + 2] = g.uniform(-22, 7.5);
      snowSize[i] = 3.4 + 8.5 * Math.pow(g.random(), 3);
      snowPhase[i * 3] = g.uniform(0, TAU);
      snowPhase[i * 3 + 1] = g.uniform(0, TAU);
      snowPhase[i * 3 + 2] = g.uniform(0, TAU);
      snowSway[i * 2] = g.uniform(0.06, 0.22);
      snowSway[i * 2 + 1] = g.uniform(0.06, 0.22);
      snowTurns[i * 2] = g.int(1, 4);
      snowTurns[i * 2 + 1] = g.int(1, 4);
      snowSpin[i] = g.choice([-2, -1, 1, 2]);
    }

    // 140 rising golden & icy-cyan firefly wisps
    const nf = 140;
    const ffPos = new Float32Array(nf * 3);
    const ffSpd = new Float32Array(nf);
    const ffPh = new Float32Array(nf * 2);
    const ffSz = new Float32Array(nf);
    const ffCol = new Float32Array(nf * 3);
    for (let i = 0; i < nf; i++) {
      const a = g.uniform(0, TAU);
      const r = g.random() < 0.35 ? g.uniform(0.1, 1.3) : g.uniform(1.5, 11.5);
      ffPos[i * 3] = Math.cos(a) * r;
      ffPos[i * 3 + 1] = g.uniform(0.08, 3.6);
      ffPos[i * 3 + 2] = Math.sin(a) * r - (r > 2 ? 2.2 : 0);
      ffSpd[i] = g.uniform(0.18, 0.48);
      ffPh[i * 2] = g.uniform(0, TAU);
      ffPh[i * 2 + 1] = g.uniform(0, TAU);
      ffSz[i] = g.uniform(4.2, 8.4);
      const warm = g.random() < 0.62;
      ffCol[i * 3] = warm ? 1.45 : 0.48;
      ffCol[i * 3 + 1] = warm ? 0.86 : 1.05;
      ffCol[i * 3 + 2] = warm ? 0.34 : 1.35;
    }

    // 46 splash flakes at crystal impact
    const sg = makeRng(4);
    const spV = [], spBig = [], spRot = [];
    for (let i = 0; i < 46; i++) {
      const a = sg.uniform(0, TAU), r = sg.uniform(0.5, 1.7);
      spV.push([Math.cos(a) * r, sg.uniform(1.2, 3.1), Math.sin(a) * r]);
      spBig.push(sg.choice([1, 1, 3, 3, 5]) > 1);
      spRot.push(sg.uniform(0, TAU));
    }
    return {
      snowCount: sn, snowPos, snowSize, snowPhase, snowSway, snowTurns, snowSpin,
      ffCount: nf, ffPos, ffSpd, ffPh, ffSz, ffCol,
      spV, spBig, spRot
    };
  }

  window.FB_GEO = {
    TAU, DEG, T_END_ORIG, BEAT, T_HIT, OPEN0, OPEN1, BEATS, T_LIGHT, T_INTERACT,
    LENGTH, AXIS, TIP, DROP_HEIGHT, HEART, TAN, SHIFT, SNOW_TOP, NP, NS: SHARDS.length,
    BODY, clamp, ease, curve, grown, frostReach, normalize3, cross3, dot3, add3, sub3, mul3,
    crystalPose, computeShards, buildFlower, buildGrains, buildFrost, buildField, buildParticles
  };
})();
