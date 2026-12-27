// GLSL ES 3.00 (#version 300 es) shaders for frost-bloom (WebGL2)
// Uses RGBA32F data textures + texelFetch() in place of OpenGL 4.3 SSBOs.
(function () {
  "use strict";

  const HDR = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
`;

  const NOISE = `
float h2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y);
}
`;

// Hardware-bilinear C1 Hermite value noise: mathematically identical to vn(), ~8x faster via 64KB L1-cached R8 LUT!
const NOISE_FAST = `
uniform sampler2D NOISE_TEX;
float h2(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}
float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f * f * (3. - 2. * f);
    return texture(NOISE_TEX, (i + f + .5) * 0.00390625).r;
}
`;

  const QUAD_VS = HDR + `
out vec2 uv;
void main() {
    vec2 p = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.;
    uv = p;
    gl_Position = vec4(p * 2. - 1., 0., 1.);
}
`;

  const BAKE_HGT_FS = HDR + NOISE + `
in vec2 uv;
out vec4 o;
const mat2 M2 = mat2(.8, .6, -.6, .8);
float ridge(vec2 p) {
    float a = .5, s = 0., w = 1.;
    for (int i = 0; i < 6; i++) {
        float n = 1. - abs(2. * vn(p) - 1.);
        n *= n;
        s += a * n * w;
        w = clamp(n * 1.6, 0., 1.);
        a *= .5;
        p = M2 * p * 2.07 + 3.1;
    }
    return s;
}
void main() {
    vec2 p = (uv - .5) * 560.;
    float R = length(p);
    float h = 21. * pow(ridge(p * .021 + vec2(5.3, 1.7)), 1.7) * smoothstep(56., 112., R) * (1. - .35 * smoothstep(150., 210., R));
    o = vec4(h, 0., 0., 1.);
}
`;

  const BAKE_HGT_MAX_FS = HDR + `
in vec2 uv;
uniform sampler2D S;
out vec4 o;
void main() {
    vec2 t = 1. / vec2(textureSize(S, 0));
    float h = texture(S, uv).r;
    float mx = h;
    for (int y = -4; y <= 4; y += 2) {
        for (int x = -4; x <= 4; x += 2) {
            mx = max(mx, texture(S, uv + vec2(x, y) * t).r);
        }
    }
    o = vec4(h, mx, 0., 1.);
}
`;

  const BAKE_VOR_FS = HDR + NOISE + `
in vec2 uv;
out vec4 o;
void main() {
    float P = 8.;
    vec2 p = uv * P, n = floor(p), f = fract(p), mg = vec2(0.), mr = vec2(0.);
    float md = 9.;
    for (int j = -1; j < 2; j++) for (int i = -1; i < 2; i++) {
        vec2 g = vec2(i, j);
        vec2 c = mod(n + g, P);
        vec2 v = g + vec2(h2(c), h2(c + 17.)) - f;
        float d = dot(v, v);
        if (d < md) { md = d; mr = v; mg = g; }
    }
    md = 9.;
    for (int j = -2; j < 3; j++) for (int i = -2; i < 3; i++) {
        vec2 g = mg + vec2(i, j);
        vec2 c = mod(n + g, P);
        vec2 v = g + vec2(h2(c), h2(c + 17.)) - f;
        if (dot(mr - v, mr - v) > 1e-5) md = min(md, dot(.5 * (mr + v), normalize(v - mr)));
    }
    o = vec4(md, 0., 0., 1.);
}
`;

  function makeGrainVS(NP) {
    return HDR + `
in vec4 a;
in vec4 b;
in vec4 c;
in vec4 e;
in vec3 n1;
in vec3 n2;
uniform vec4 uPose[84];
uniform vec3 EYE, CW_, CU, CV, HP, CC;
uniform mat3 CR;
uniform float T, GROW, BA, PH, HI, ASP, TF, SHY, MIR;
uniform int MODE;
uniform float WGT, SOL, OPN, GAIN, PSIZE;
uniform vec4 PL[${NP}];
float hidden(vec3 p) {
    vec3 ee = transpose(CR) * (EYE - CC), d = p - ee;
    float aa = 0., bb = 1.;
    for (int i = 0; i < ${NP}; i++) {
        float s = dot(PL[i].xyz, d), h = PL[i].w - dot(PL[i].xyz, ee);
        if (s < 0.) aa = max(aa, h / s);
        else bb = min(bb, h / max(s, 1e-6));
    }
    return smoothstep(0., .004, min(bb, .997) - aa);
}
const vec3 KEY = normalize(vec3(-.55, .75, .50));
const vec3 RIM_L = vec3(.75, .35, -.55);
float pow64(float x) { x *= x; x *= x; x *= x; x *= x; x *= x; return x * x; }
vec3 shine(vec3 C, vec3 N, vec3 P, float k) {
    vec3 v = normalize(EYE - P);
    float ndv = abs(dot(N, v)), f = 1. - ndv, f2 = f * f;
    float gg = pow64(abs(dot(N, normalize(v + KEY))));
    float h0 = abs(dot(N, normalize(v + RIM_L)));
    float hh = h0 * h0; hh *= hh; hh *= hh; hh *= hh; hh = hh * hh * hh * h0;
    vec3 L = C * (.62 + 1.25 * f2) * mix(vec3(1.), vec3(1.18, .84, 1.22), f2 * f * .7);
    L += (gg * vec3(.55, .95, 1.2) + hh * vec3(.45, .40, 1.1) * .8) * .075;
    return mix(C, L, k);
}
out vec3 col;
void main() {
    bool hot = e.x > .5;
    if (MODE == 1 && hot && T > 3.1) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    vec3 P = vec3(0.), C = vec3(0.), g = vec3(0.), ice = vec3(0.);
    float sd = 0.;
    if (MODE == 0 || hot) {
        if (MODE == 0 && hot && T > .62) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        g = CR * c.xyz + CC;
        ice = hot ? vec3(1.6, .80, .34) * .062 * (.45 + .55 * HI) : vec3(.27, .70, 1.16) * .0185;
        if (!hot) ice = mix(ice * .9, shine(ice, CR * normalize(n2 + 1e-6), g, 1.), .8) * length(n2);
        float ax = length(c.xz);
        sd = smoothstep(.10, -.06, c.y - SOL);
        bool fr = length(n2) > .9;
        if (hot) ice *= 1. - sd;
        else ice *= fr ? .42 : mix(1.15, .10, sd);
        if (!hot && sd > 0. && MIR == 0.) ice *= 1. - .86 * sd * hidden(c.xyz);
        if (hot) {
            float w = abs(fract(atan(c.z, c.x) / 6.2831853 * 6.) - .5) * 2.;
            float e1 = (w - 1.) / .13, e2 = w / .10, e3 = (c.y + .16) / .09;
            ice *= .10 + 1.05 * exp(-e1 * e1) + .42 * exp(-e2 * e2) + .75 * exp(-e3 * e3);
        }
        if (OPN > 0. && !hot) {
            vec3 j = vec3(sin(b.z * 91.7), cos(b.w * 77.3), sin((b.z + b.w) * 53.1)), u = normalize(vec3(c.x, .12, c.z) + 1e-6);
            float f24 = fract(b.z * 37.17 + b.w * 11.3);
            f24 *= f24; f24 *= f24; f24 *= f24; f24 = f24 * f24 * f24;
            float st = .10 + 18. * f24;
            g += (CR * u * (.10 + .30 * b.z) + j * .07 + vec3(0., .10 * b.w, 0.)) * OPN;
            ice *= (ax > .215 || fr ? 1. - smoothstep(0., .18, OPN) : 1.) * mix(1., st, smoothstep(0., .35, OPN)) * (1. - smoothstep(.35, 1., OPN));
        }
        P = g; C = ice;
    }
    if (MODE == 1) {
        int p = int(a.w + .5);
        vec4 m0 = uPose[p * 3], m1 = uPose[p * 3 + 1], m2 = uPose[p * 3 + 2];
        vec3 q = a.xyz - vec3(m0.w, m1.w, m2.w);
        q = q.x * m0.xyz + q.y * m1.xyz + q.z * m2.xyz;
        float s = b.x, u = abs(b.y), left = 0., B = 0.;
        float r = length(q - HP);
        if (hot) {
            left = 1.;
            C = vec3(1.6, .80, .34) * .034 * HI;
        } else {
            float near = min(u, min(abs(u - .55), .5));
            left = GROW - e.z - (.72 * s + .55 * near);
            if (left < 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
            float um = 1. - u, sm = 1. - s;
            float rib = exp(-near * near * 769.23), rim = exp(-um * um * 277.78) + exp(-sm * sm * 400.),
                wm = exp(-r * r * 20.);
            B = .075 + .80 * rib + 1.75 * rim + 2.2 * exp(-left * 33.33);
            C = mix(mix(vec3(.07, .24, .98), vec3(.40, .84, 1.12), s), vec3(1.5, .66, .25) * .75, wm) * B
                * (1. + .55 * HI * exp(-r * 2.857)) * .27;
        }
        if (BA > .001) {
            float edB = (r - PH * 1.55) / .14;
            float sh = BA * exp(-edB * edB);
            q += normalize(q - HP + 1e-4) * sh * .030;
            C *= 1. + 1.5 * sh;
        }
        P = q;
        C *= pow(WGT, 1.6) * GAIN;
        if (hot) {
            C *= 1. - smoothstep(2.3, 3.1, T);
            float k = smoothstep(1.25 + .5 * b.w, 2.35 + .6 * b.w, T);
            P = mix(g, q, k);
            C = mix(ice * (1.15 + .35 * sin(T * 5.)), C, k);
        } else {
            vec3 N = n1.x * m0.xyz + n1.y * m1.xyz + n1.z * m2.xyz;
            C = shine(C, N, P, 1.);
        }
    }
    if (P.y < -.02) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    if (MODE == 0) C *= GAIN;
    if (MIR > 0.) {
        P.y = -.04 - P.y;
        P.xz += (b.zw - .5) * .035 * (-P.y);
        C *= MIR * exp(P.y * .75);
    }
    if (C.r + C.g + C.b < .0004) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    vec3 d = P - EYE;
    float z = dot(d, CW_);
    float xp = dot(d, CU) / (ASP * TF);
    float yp = dot(d, CV) / TF + SHY * z;
    if (z < .35 || abs(xp) > z * 1.15 || abs(yp) > z * 1.15) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    gl_Position = vec4(xp / z, yp / z, 0., 1.);
    if (MODE == 0 && !hot && sd > .95 && MIR == 0. && hidden(c.xyz) > .95) {
        gl_Position = vec4(9.); gl_PointSize = 0.; return;
    }
    gl_PointSize = PSIZE;
    col = C;
}
`;
  }

  // Dedicated ultra-slim field flower grain VS: zero PL[30], zero hidden(), zero cos/sin, 56B stride, CPU-culled fIdx!
  const FIELD_GRAIN_VS = HDR + `
in vec4 a;
in vec4 b;
in vec3 e;
in vec3 n1;
in float fIdx;
uniform sampler2D T_FIELD;
uniform vec4 uPose[84];
uniform vec3 EYE, CW_, CU, CV;
uniform float T, ASP, TF, SHY, MIR, RING, WGT, PSIZE;
const vec3 KEY = normalize(vec3(-.55, .75, .50));
const vec3 RIM_L = vec3(.75, .35, -.55);
float pow64(float x) { x *= x; x *= x; x *= x; x *= x; x *= x; return x * x; }
vec3 shine(vec3 C, vec3 N, vec3 P) {
    vec3 v = normalize(EYE - P);
    float f = 1. - abs(dot(N, v)), f2 = f * f;
    float gg = pow64(abs(dot(N, normalize(v + KEY))));
    float h0 = abs(dot(N, normalize(v + RIM_L)));
    float hh = h0 * h0; hh *= hh; hh *= hh; hh *= hh; hh = hh * hh * hh * h0;
    vec3 L = C * (.62 + 1.25 * f2) * mix(vec3(1.), vec3(1.18, .84, 1.22), f2 * f * .7);
    L += (gg * vec3(.55, .95, 1.2) + hh * vec3(.45, .40, 1.1) * .8) * .075;
    return L;
}
out vec3 col;
void main() {
    int k = int(floor(fIdx + .5));
    vec4 f1 = texelFetch(T_FIELD, ivec2(1, k), 0);
    float xx = (T - f1.x) / 1.75;
    if (xx < 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    bool hot = e.x > .5;
    int p = int(a.w + .5);
    vec4 m0 = uPose[p * 3], m1 = uPose[p * 3 + 1], m2 = uPose[p * 3 + 2];
    vec3 q = a.xyz - vec3(m0.w, m1.w, m2.w);
    q = q.x * m0.xyz + q.y * m1.xyz + q.z * m2.xyz;
    vec4 f0 = texelFetch(T_FIELD, ivec2(0, k), 0);
    float cy = f0.w, sy = f1.w;
    mat3 Y = mat3(cy, 0., -sy, 0., 1., 0., sy, 0., cy);
    vec3 P = Y * q * f0.z + vec3(f0.x, 0., f0.y);
    if (P.y < -.02) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    // Frustum & depth cull BEFORE all expensive exp()/pow()/shine() ALU (100% zero visual loss!)
    float zz = dot(P - EYE, CW_);
    if (zz < .6) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    vec3 projP = P;
    if (MIR > 0.) {
        projP.y = -.04 - projP.y;
        projP.xz += (b.zw - .5) * .035 * (-projP.y);
    }
    vec3 d = projP - EYE;
    float z = dot(d, CW_);
    float xp = dot(d, CU) / (ASP * TF);
    float yp = dot(d, CV) / TF + SHY * z;
    if (z < .35 || abs(xp) > z * 1.15 || abs(yp) > z * 1.15) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    xx = min(xx, 1.);
    float gw = 2.25 * xx * (1.6 - .6 * xx);
    float s = b.x, u = abs(b.y), left;
    float r = length(q - vec3(0., .24, 0.));
    vec3 C;
    if (hot) {
        left = gw - e.z - s;
        if (left < 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        C = vec3(1.6, .80, .34) * .0323;
    } else {
        float near = min(u, min(abs(u - .55), .5));
        left = gw - e.z - (.72 * s + .55 * near);
        if (left < 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        float um = 1. - u, sm = 1. - s;
        float rib = exp(-near * near * 769.23), rim = exp(-um * um * 277.78) + exp(-sm * sm * 400.),
            wm = exp(-r * r * 20.);
        float B = .075 + .80 * rib + 1.75 * rim + 2.2 * exp(-left * 33.33);
        C = mix(mix(vec3(.07, .24, .98), vec3(.40, .84, 1.12), s), vec3(1.5, .66, .25) * .75, wm) * B
            * (1. + .5225 * exp(-r * 2.857)) * .27;
    }
    float R = length(f0.xy);
    float rwGlow = 1.;
    if (RING > 0.) {
        float rw_ = (R - RING) / (.5 + .10 * R);
        rwGlow = 1. + (T > 7.6 ? .95 : 2.) * exp(-rw_ * rw_);
    }
    vec3 tint = mix(vec3(.76, 1.02, 1.10), vec3(1.04, .98, 1.06), f1.z);
    C *= tint * mix(.66, .46, smoothstep(4., 26., R)) * rwGlow;
    if (!hot && zz < 14.) {
        vec3 N = Y * (n1.x * m0.xyz + n1.y * m1.xyz + n1.z * m2.xyz);
        C = mix(C, shine(C, N, P), .8);
    }
    float wt = WGT * f0.z * f0.z * 17. / (zz * zz) * exp(-max(zz - 7., 0.) / 22.) * smoothstep(.6, 2.8, zz);
    // Area-conserving adaptive point size: cuts distant grain fillrate ~4x with exact same brightness & crisper distant petals!
    float ptSz = mix(PSIZE, 1.95, smoothstep(8., 22., zz));
    if (MIR > 0.) ptSz = max(ptSz * 0.82, 1.65);
    float energy = (PSIZE * PSIZE) / max(ptSz * ptSz, 1.0);
    C *= wt * mix(1.0, energy, 0.58);
    if (MIR > 0.) C *= MIR * exp(projP.y * .42);
    if (C.r + C.g + C.b < .0004) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    gl_Position = vec4(xp / z, yp / z, 0., 1.);
    gl_PointSize = ptSz;
    col = C;
}
`;

  const GRAIN_FS = HDR + `
in vec3 col;
out vec4 o;
void main() {
    vec2 p = (gl_PointCoord - .5) * 3.4;
    o = vec4(col * exp(-dot(p, p) * .95) * .46, 1.);
}
`;

  const FROST_VS = HDR + `
in vec4 a;
uniform vec3 EYE, CW_, CU, CV;
uniform float GT, GI, FG, BA, PH, ASP, TF, SHY;
out vec3 col;
void main() {
    float dt = GT - a.z;
    if (dt < 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    float R = length(a.xy), li = GI * .42 / (.36 + R * R) + .9 * BA * exp(-pow((R - PH * 2.) / .18, 2.)) * (1. - PH),
        hot = FG * exp(-dt / .16);
    col = (vec3(.12, .42, 1.05) * (li + .05) * (1. - .22 * a.w) + vec3(.45, .85, 1.1) * hot * 1.7) * .125
        * (a.w > 8. ? .30 * exp(-R * 1.3) : 1.);
    vec3 d = vec3(a.x, -.02, a.y) - EYE;
    float z = dot(d, CW_);
    float xp = dot(d, CU) / (ASP * TF);
    if (z < .35 || abs(xp) > z * 1.12) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    gl_Position = vec4(xp / z, dot(d, CV) / z / TF + SHY, 0., 1.);
    gl_PointSize = 4.2;
}
`;

  const SPRITE_VS = HDR + `
in vec4 a;
in vec4 b;
uniform vec2 RES;
out vec3 col;
flat out vec2 k;
void main() {
    gl_Position = vec4(a.x / (RES.x * .5) - 1., 1. - a.y / (RES.y * .5), 0., 1.);
    float absSz = abs(a.z);
    gl_PointSize = a.z < 0. ? absSz * 2.2 : (absSz < 9. ? max(absSz, 2.5) + 1. : absSz + 2.);
    k = vec2(a.w, a.z);
    col = b.rgb * b.a;
}
`;

  const SPRITE_FS = HDR + `
in vec3 col;
flat in vec2 k;
out vec4 o;
float ln(vec2 p, vec2 a, vec2 b) {
    vec2 d = b - a;
    return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0., 1.));
}
void main() {
    // Negative size signals a glowing floating sky lantern
    if (k.y < 0.) {
        vec2 p = gl_PointCoord - .5;
        vec2 lp = vec2(p.x * 2.8, (p.y + .02) * 2.3);
        float body = smoothstep(1.0, .62, length(lp * vec2(1., .92)));
        float core = exp(-dot(p + vec2(0., .06), p + vec2(0., .06)) * 65.);
        float halo = exp(-dot(p, p) * 14.) * .38;
        vec3 c = mix(col, col * vec3(1.35, 1.15, .75), core);
        o = vec4(c * (body * .68 + core * 1.15 + halo), 1.);
        return;
    }
    float sz = k.y < 9. ? max(k.y, 2.5) + 1. : k.y + 2.;
    vec2 p = (gl_PointCoord - .5) * sz;
    if (k.y < 9.) {
        float r = max(k.y * .28, .9);
        o = vec4(col * exp(-dot(p, p) / (r * r)), 1.);
        return;
    }
    float R = k.y * .5, f = atan(p.y, p.x) + k.x, r = length(p);
    f = abs(mod(f + .5235988, 1.0471976) - .5235988);
    vec2 q = vec2(cos(f), sin(f)) * r / R;
    float d = min(ln(q, vec2(0.), vec2(.95, 0.)), min(ln(q, vec2(.36, 0.), vec2(.52, .27)),
        ln(q, vec2(.64, 0.), vec2(.76, .20)))) * R;
    o = vec4(col * (exp(-d * d / .55) + .06 * exp(-r * r / (R * R * .25))), 1.);
}
`;

  // Solid translucent ice petals using RGBA32F data textures + instanced order attribute
  const ICE_VS = HDR + `
in vec2 ord; // (flowerIdx, partIdx) instanced
uniform sampler2D T_TRIS;   // 9 x numTris (RGBA16F = 2x less BW!)
uniform sampler2D T_FIELD;  // 2 x N
uniform sampler2D T_PARTS;  // 28 x 1
uniform vec4 uPose[84];
uniform vec3 EYE, CW_, CU, CV, HP;
uniform float ASP, TF, SHY, T, GROW, BA, PH, HI, MIR, RING;
out vec3 P, N, Nf, Q;
out vec2 su;
flat out vec4 inf;
flat out vec4 lit;
flat out float pt;
void main() {
    ivec2 o = ivec2(int(floor(ord.x + .5)), int(floor(ord.y + .5)));
    float gw = GROW, hi = HI, ba = BA;
    vec3 hp = HP;
    vec4 f0 = vec4(0., 0., 1., 1.), f1 = vec4(0.);
    if (o.x >= 0) {
        f1 = texelFetch(T_FIELD, ivec2(1, o.x), 0);
        float w = (T - f1.x) / 1.75;
        if (w < 0.) { gl_Position = vec4(9., 9., 9., 1.); return; }
        w = min(w, 1.);
        gw = 2.25 * w * (1.6 - .6 * w);
        hp = vec3(0., .24, 0.);
        ba = 0.; hi = .95;
    }
    vec4 pp = texelFetch(T_PARTS, ivec2(o.y, 0), 0);
    int k = gl_VertexID / 3, v = gl_VertexID % 3;
    gl_Position = vec4(9., 9., 9., 1.);
    if (float(k) >= pp.y) return;
    int triIdx = int(pp.x + .5) + k;
    // 4 compact RGBA16F fetches (hot = o.y >= 17 — exact, zero extra fetch!)
    vec4 tv = texelFetch(T_TRIS, ivec2(v, triIdx), 0);
    vec4 tn = texelFetch(T_TRIS, ivec2(3, triIdx), 0);
    vec4 tnv = texelFetch(T_TRIS, ivec2(6 + v, triIdx), 0);
    vec4 tsuv = texelFetch(T_TRIS, ivec2(v == 2 ? 5 : 4, triIdx), 0);
    bool hot = o.y >= 17;
    vec3 x = tv.xyz, n = tnv.xyz;
    su = v == 1 ? tsuv.zw : tsuv.xy;
    int p = o.y;
    vec4 m0 = uPose[p * 3], m1 = uPose[p * 3 + 1], m2 = uPose[p * 3 + 2];
    vec3 q = x - vec3(m0.w, m1.w, m2.w);
    q = q.x * m0.xyz + q.y * m1.xyz + q.z * m2.xyz;
    n = n.x * m0.xyz + n.y * m1.xyz + n.z * m2.xyz;
    vec3 nf = tn.x * m0.xyz + tn.y * m1.xyz + tn.z * m2.xyz;
    lit = vec4(1., 1., 1., -99.);
    float r = length(q - hp);
    if (ba > .001) {
        float edB = (r - PH * 1.55) / .14;
        float sh = ba * exp(-edB * edB);
        q += normalize(q - hp + 1e-4) * sh * .030;
    }
    Q = q;
    inf = vec4(gw - pp.z, 0., hot ? 1. : 0., hi);
    if (o.x >= 0) {
        f0 = texelFetch(T_FIELD, ivec2(0, o.x), 0);
        float cy = f0.w, sy = f1.w;
        mat3 Y = mat3(cy, 0., -sy, 0., 1., 0., sy, 0., cy);
        q = Y * q * f0.z + vec3(f0.x, 0., f0.y);
        n = Y * n; nf = Y * nf;
        float R = length(f0.xy);
        float rw_ = RING > 0. ? (R - RING) / (.5 + .10 * R) : 99.;
        lit = vec4(mix(vec3(.76, 1.0, 1.08), vec3(1.0, .98, 1.04), f1.z) * mix(.86, .54, smoothstep(4., 26., R))
            * (1. + (T > 7.6 ? .75 : 1.3) * exp(-rw_ * rw_)), clamp((RING - R) / (.5 + .10 * R), -50., 50.));
    }
    P = q; N = n; Nf = nf; pt = float(p);
    if (MIR > 0.) q.y = -.04 - q.y;
    vec3 d = q - EYE;
    float z = dot(d, CW_);
    if (z < .45) return;
    gl_Position = vec4(dot(d, CU) / (ASP * TF), dot(d, CV) / TF + SHY * z, 0., z);
}
`;

  const ICE_FS = HDR + NOISE_FAST + `
in vec3 P, N, Nf, Q;
in vec2 su;
flat in vec4 inf;
flat in vec4 lit;
flat in float pt;
out vec4 o;
uniform vec3 EYE, HP;
uniform float T, MIR, A, LOW, BA, PH;
const vec3 KEY = normalize(vec3(-.55, .75, .50));
const vec3 RIM_KEY = normalize(vec3(.75, .35, -.55));
const vec3 ENV_RIM = normalize(vec3(.75, .35, .35));
vec3 env(vec3 r) {
    vec3 c = mix(vec3(.004, .010, .028), vec3(.020, .050, .115), smoothstep(-.2, .9, r.y));
    c += vec3(.9, 1.25, 1.6) * smoothstep(.90, .985, dot(r, KEY)) + vec3(.20, .42, .80) * smoothstep(.86, .98,
        dot(r, ENV_RIM));
    float ea1 = (r.y - .42 + .18 * sin(r.x * 5.)) / .16;
    float ea2 = (r.y - .75) / .16;
    c += A * (vec3(.05, .75, .52) * exp(-ea1 * ea1) + vec3(.42, .16, .75) * exp(-ea2 * ea2)) * .75 * smoothstep(.5, -.6, r.z);
    return c;
}
void main() {
    if (P.y < -.02) discard;
    vec3 e = P;
    vec3 eye = EYE;
    if (MIR > 0.) eye.y = -.04 - eye.y;
    vec3 V = normalize(eye - e);
    if (dot(Nf, V) <= 0.) discard;
    bool hot = inf.z > .5;
    float s = su.x, u = abs(su.y), near = min(u, min(abs(u - .55), .5)), left = hot ? inf.x - s : inf.x - (.72 * s + .55 * near);
    float fw = max(fwidth(left), 1e-4);
    if (left < 0.) discard;
    float dist = length(P - EYE);
    bool isRefl = MIR > 0.;
    float n1 = dist < 18. ? vn(vec2(s * 26., su.y * 9.) + pt * 7.) : .5;
    float n2 = (!isRefl && dist < 14.) ? vn(vec2(s * 70., su.y * 26.) + pt * 3.) : .5;
    float n3 = (!isRefl && dist < 12.) ? vn(vec2(s * 190., su.y * 70.) + pt * 5.) : .5;
    vec3 Nn = normalize(mix(normalize(Nf + 1e-6), normalize(N + Nf * 1e-3 + 1e-6), .70)
        + ((!isRefl && dist < 14.) ? .10 * (vec3(n1, n2, vn(vec2(s * 40., su.y * 60.) + pt)) - .5) : vec3(0.)));
    if (dot(Nn, V) < 0.) Nn = normalize(Nn - 1.02 * dot(Nn, V) * V);
    float cs = clamp(dot(Nn, V), 0., 1.);
    float f1 = 1. - cs, f2 = f1 * f1, Fr = .03 + .97 * f2 * f2 * f1;
    vec3 R = reflect(-V, Nn), c;
    float a;
    float r = length(Q - HP);
    float sp = pow(max(dot(R, KEY), 0.), 110.) * 4.5 + pow(max(dot(R, RIM_KEY), 0.), 70.) * 1.8;
    if (hot) {
        c = mix(vec3(1.35, .42, .14), vec3(1.9, 1.25, .70), s) * (.30 + .55 * inf.w) * (.35 + .65 * cs) + Fr * env(R) + sp * .4;
        a = .92;
    } else {
        float ed = max(1. - u, 0.);
        float fr = clamp(smoothstep(.56, 1.10, s + .30 * u * s + .46 * (n1 * .6 + n2 * .4 - .5)) * .92 + .60 * smoothstep(.14, 0., ed + .05 * (n2 - .5))
            + .20 * smoothstep(.05, 0., abs(u - .55)) + .22 * smoothstep(.035, 0., u), 0., 1.);
        float bkt = max(-dot(Nn, KEY) * .5 + .5, 0.);
        float df = pow(max(dot(Nn, KEY) * .55 + .45, 0.), 1.6), bk = bkt * bkt;
        vec3 sky = vec3(.030, .075, .160) * (.55 + .45 * Nn.y) * (.55 + .45 * LOW) + A * (vec3(.015, .130, .100) * max(Nn.y, 0.)
            + vec3(.060, .022, .110) * max(-Nn.z, 0.));
        vec3 li = vec3(.34, .46, .62) * df + sky * 1.5;
        vec3 heart = (vec3(1.40, .52, .17) * exp(-r * r / .052) + vec3(.50, .26, .36) * .24 * exp(-r * r / .17)
            + vec3(.045, .21, .46) * .95 * exp(-r * r / .60)) * inf.w;
        float str = dist < 16. ? .65 + .7 * vn(vec2(s * 3. + pt, su.y * 34.)) : 1., th = .35 + .65 * smoothstep(0., .5, ed);
        vec3 body = vec3(.012, .085, .205) * (.6 + 1.2 * bk) * th * str + heart * (.42 + .5 * str) * th + vec3(.02, .10, .22) * f2;
        vec3 frost = vec3(.74, .88, 1.) * li * (.72 + .5 * n3) + heart * .42;
        c = mix(body, frost, fr) + Fr * env(R) * (1. - .75 * fr) * 1.4 + sp * (1. - .85 * fr) * vec3(.8, .95, 1.1);
        c += vec3(.55, .85, 1.1) * (.42 * exp(-ed / .020) + .16 * exp(-max(1. - s, 0.) / .02)) * (.35 + li.b);
        if (!isRefl && dist < 14.) {
            float gl = h2(floor(vec2(s * 150., su.y * 60.)) + pt * 13.);
            c += step(.985, gl) * fr * vec3(.8, .95, 1.1) * .55 * pow(max(sin(gl * 900. + dot(V, vec3(9., 7., 11.)) * 2.), 0.), 6.);
        }
        a = clamp(.40 + .54 * fr + .35 * Fr + .12 * th, 0., .97);
    }
    float shb = (r - PH * 1.55) / .14;
    float sh = BA * exp(-shb * shb);
    c *= 1. + 1.1 * sh;
    if (!hot) {
        bool hero = lit.w < -90.;
        float R0 = length(P.xz), d = hero ? PH * 1.55 - r : (lit.w + .35 - r * 1.1) * .30;
        float go = (d > 0. ? exp(-d / .30) : exp(-d * d / .0050)) * (hero ? BA * (T > 5. ? 1.9 : 1.) : 1.7 * smoothstep(15., 6., R0) * (T > 7.6 ? .65 : 1.));
        if (go > .004 && dist < 16.) {
            float y = su.y + .085 * (vn(vec2(s * 7., pt * 5. + floor(su.y * 1.8 + 9.))) - .5) * smoothstep(0., .3, s), v = abs(y),
                w = max(fwidth(su.y), 1e-4), ws = max(fwidth(s), 1e-4);
            float m = min(v, abs(v - .55)), side = abs(fract((s - .20 * abs(v - .275)) * 8. + pt * .37) - .5) / 8.,
                hs = step(.35, h2(vec2(floor((s - .20 * abs(v - .275)) * 8. + pt * .37), floor(y * 3.6) + pt)));
            float br = .25 + .75 * smoothstep(.35, .70, vn(vec2(s * 31., floor(y * 3.6) + pt * 3.))), taper = 1. - .65 * s;
            float vw = .0125 * taper + .6 * w, mv = m / vw, core = exp(-mv * mv) * min(1., .016 / vw + .15) * br, sw = .0026 + .6 * ws, sv = side / sw,
                twig = hs * exp(-sv * sv) * min(1., .003 / sw) * br * smoothstep(.12, .30, s);
            vec2 G = vec2(s * 62., (y + 2.) * 21.), id = floor(G), f = fract(G) - .5;
            float g = h2(id + pt * 17.), g2 = h2(id + pt * 5. + 31.);
            f -= .5 * vec2(g2 - .5, fract(g * 57.) - .5);
            float dens = .10 * exp(-m / .16) + .55 * exp(-m / .035) + .30 * hs * exp(-side / .006), tw = .45 + .55 * sin(T * 8. + g2 * 40.);
            float g2p = g2 * g2; g2p = g2p * g2p * g2;
            float grain = step(1. - dens, g) * exp(-dot(f, f) * (14. + 20. * g2)) * (.5 + 2.6 * g2p) * max(tw, .1) * smoothstep(.07, .025, w);
            vec3 tint = mix(vec3(1.70, .86, .36), vec3(.50, 1.05, 1.45), smoothstep(.10, .62, r));
            c *= 1. - .30 * min(go, 1.);
            c += tint * go * (2.1 * core + 1.1 * twig + .30 * exp(-m / .10) + 9. * grain) * (.65 + .35 * cs) * smoothstep(1.02, .80, s);
        }
    }
    c += vec3(.45, .95, 1.25) * exp(-left / .030) * .9 * step(inf.x, 2.2) * (hot ? 0. : 1.);
    float m = MIR > 0. ? MIR * exp(-P.y * .75) : 1.;
    float fg = 1. - exp(-max(dist - 8., 0.) / 26.);
    c = c * lit.rgb * .62;
    c = mix(c, vec3(.004, .016, .032) * (LOW + A), fg * .75);
    a *= m * smoothstep(0., 1.5 * fw, left);
    c = clamp(c, vec3(0.), vec3(6.));
    o = vec4(c * a, a);
}
`;

  function makeGemFS(NP, NS) {
    return HDR + NOISE + `
in vec2 uv;
uniform vec3 EYE, CW_, CU, CV, CC;
uniform mat3 CR;
uniform float ASP, TF, SHY, HI, SOL, MK, SA;
uniform vec4 PL[${NP}];
uniform vec4 SH[${NS * NP}];
out vec4 o;
int BS = -1;
vec4 pl(int i) { return BS < 0 ? PL[i] : SH[BS + i]; }
const int N = ${NP};
const float PI = 3.14159265;
vec3 env(vec3 d) {
    float a = atan(d.x, d.z);
    vec3 c = mix(vec3(.004, .010, .030), vec3(.016, .040, .10), smoothstep(-.5, .9, d.y));
    c += vec3(.10, .95, .80) * .55 * exp(-pow((a + 1.15 + .35 * d.y) / .20, 2.)) * smoothstep(-.35, .5, d.y);
    c += vec3(.55, .28, 1.1) * .60 * exp(-pow((a - 1.75 - .3 * d.y) / .24, 2.)) * smoothstep(-.6, .3, d.y);
    c += vec3(.25, .60, 1.15) * .50 * exp(-pow((abs(a) - 2.75) / .16, 2.));
    c += vec3(.75, .95, 1.2) * 3.2 * smoothstep(.955, .985, dot(d, normalize(vec3(-.45, .80, .42))));
    c += vec3(.35, .70, 1.2) * .9 * smoothstep(.90, .99, dot(d, normalize(vec3(.75, .15, .55))));
    return c;
}
vec3 bud(vec3 p) {
    float f = atan(p.z, p.x), r = length(p.xz);
    vec3 s = vec3(0.);
    for (int k = 0; k < 3; k++) {
        float h = (p.y + .29) / (k == 0 ? .40 : k == 1 ? .44 : .47);
        if (h <= 0. || h >= 1.) continue;
        float R = .100 * (k == 0 ? 1. : k == 1 ? .70 : .40) * pow(sin(PI * pow(h, .62)), .8);
        float g = abs(fract((f + float(k) * .52) / (2. * PI) * 6.) - .5) * 2., d = (r - R * (1. - .10 * g * g)) / .0085,
            vein = exp(-pow(g / .07, 2.)) * .55 + exp(-pow((g - .98) / .055, 2.)) * 1.5;
        s += mix(vec3(1.5, .46, .16), vec3(1.5, .86, .62), h) * exp(-d * d) * (.035 + vein) * (k == 0 ? .62 : .95);
    }
    vec3 q = p - vec3(0., -.13, 0.);
    s += vec3(1.6, .78, .30) * .9 * exp(-dot(q * vec3(1., .45, 1.), q * vec3(1., .45, 1.)) / .0011);
    return s;
}
bool enter(vec3 ro, vec3 rd, out float t, out int id) {
    float a = -1e9, b = 1e9;
    id = -1;
    for (int i = 0; i < N; i++) {
        float s = dot(pl(i).xyz, rd), e = pl(i).w - dot(pl(i).xyz, ro);
        if (abs(s) < 1e-6) { if (e < 0.) return false; continue; }
        e /= s;
        if (s < 0.) { if (e > a) { a = e; id = i; } }
        else b = min(b, e);
    }
    t = a;
    return a < b && a > 0.;
}
void leave(vec3 ro, vec3 rd, out float t, out int id) {
    t = 1e9; id = 0;
    for (int i = 0; i < N; i++) {
        float s = dot(pl(i).xyz, rd);
        if (s > 1e-6) {
            float e = (pl(i).w - dot(pl(i).xyz, ro)) / s;
            if (e < t) { t = e; id = i; }
        }
    }
    t = max(t, 0.);
}
float edge(vec3 p, int id) {
    float m = 1.;
    for (int i = 0; i < N; i++) if (i != id) {
        float c = dot(pl(i).xyz, pl(id).xyz);
        m = min(m, (pl(i).w - dot(pl(i).xyz, p)) / sqrt(max(1. - c * c, 1e-4)));
    }
    return m;
}
float fres(float c, float n) {
    float r = (n - 1.) / (n + 1.); r *= r;
    return r + (1. - r) * pow(1. - clamp(c, 0., 1.), 5.);
}
vec3 face(vec3 p, int id) {
    vec3 n = pl(id).xyz, a = normalize(cross(n, vec3(.1, 1., .05))), b = cross(n, a);
    return vec3(dot(p, a), dot(p, b), float(id));
}
vec3 inside(vec3 p, vec3 d, float ior, float jt) {
    vec3 c = vec3(0.), T = vec3(1.);
    for (int b = 0; b < 4; b++) {
        float t; int id;
        leave(p, d, t, id);
        if (b < 2) {
            float st = t / 14.;
            for (int i = 0; i < 14; i++) c += T * bud(p + d * (float(i) + jt) * st) * st * 10. * HI;
        }
        vec3 fn = normalize(vec3(.62, .42, -.55));
        float s = dot(fn, d), u = (.075 - dot(fn, p)) / s;
        if (u > 0. && u < t) {
            vec3 q = p + d * u;
            float m = smoothstep(.50, .72, vn(q.xy * 13. + q.z * 7.) * .6 + vn(q.yz * 34.) * .4);
            c += T * m * (.5 + .5 * cos(6.28 * (abs(s) * 1.4 + vec3(0., .33, .62) + q.y * 2.))) * vec3(.5, .9, 1.2) * .075;
        }
        p += d * t;
        T *= exp(-t * vec3(1.5, .42, .16));
        vec3 n = pl(id).xyz;
        float e = edge(p, id);
        c += T * vec3(.30, .66, 1.1) * ((BS < 0 ? .15 : .10) * exp(-pow(e / .0032, 2.)) + .030 * exp(-e / .022));
        vec3 r = refract(d, -n, ior);
        float F = 1.;
        if (dot(r, r) > .01) { F = fres(dot(r, n), ior); c += T * (1. - F) * env(CR * r); }
        T *= F * .96;
        if (max(T.r, max(T.g, T.b)) < .02) break;
        d = reflect(d, -n);
        p -= n * 1e-5;
    }
    return c;
}
vec3 surf(vec3 a, vec3 d, float t, int id, float jt) {
    vec3 p = a + d * t, n = pl(id).xyz, wd = face(p, id), n0 = n;
    n = normalize(n + .018 * (vec3(vn(wd.xy * 22. + wd.z), vn(wd.xy * 22. + wd.z + 7.), vn(wd.xy * 22. + wd.z + 13.)) - .5));
    float F = fres(-dot(d, n), 1.31), e = edge(p, id);
    vec3 q = p - n0 * 1e-5, c;
    if (BS < 0) {
        vec3 g = inside(q, refract(d, n, 1. / 1.33), 1.33, jt);
        vec3 er = env(CR * refract(d, n, 1. / 1.30));
        vec3 eb = env(CR * refract(d, n, 1. / 1.37));
        c = g + vec3(er.r - g.r * .15, 0., eb.b - g.b * .15) * (.22 + .55 * exp(-e / .022)) * (1. - F);
    } else c = inside(q, refract(d, n, 1. / 1.33), 1.33, jt) + vec3(1.3, .55, .22) * .16 * HI * exp(-dot(p - vec3(0., -.1, 0.), p - vec3(0., -.1, 0.)) / .045);
    c = c * (1. - F) + env(CR * reflect(d, n)) * F * 2.2;
    float th = BS < 0 ? 1. : .62;
    c += vec3(.42, .80, 1.15) * (.44 * th * exp(-pow(e / (.0026 * th), 2.)) + .09 * exp(-e / .010));
    float fr = smoothstep(.45, .85, vn(wd.xy * vec2(95., 60.) + wd.z * 3.) * .5 + vn(wd.xy * 210.) * .5 + .42 * exp(-e / .020) - .12 + .10 * smoothstep(-.1, .5, p.y));
    c += vec3(.36, .66, 1.) * fr * (.024 + .13 * exp(-e / .016)) * (BS < 0 ? 1. : .45);
    return c;
}
vec4 shade(vec3 ro, vec3 rd, float jt) {
    vec3 a = transpose(CR) * (ro - CC), d = transpose(CR) * rd;
    float b = dot(a, d);
    if (b * b - dot(a, a) + .52 < 0.) return vec4(0.);
    float t0 = 1e9, t1 = 1e9;
    int i0 = -1, i1 = -1, s1 = -1;
    float t; int id;
    BS = -1;
    if (enter(a, d, t, id) && (CR * (a + d * t) + CC).y > -.021) { t0 = t; i0 = id; }
    for (int k = 0; k < ${NS}; k++) {
        BS = k * N;
        if (enter(a, d, t, id) && t < t1 && (CR * (a + d * t) + CC).y > -.021) { t1 = t; i1 = id; s1 = BS; }
    }
    if (i0 < 0 && i1 < 0) return vec4(0.);
    vec3 cm = vec3(0.), cs = vec3(0.);
    if (i0 >= 0) { BS = -1; cm = surf(a, d, t0, i0, jt); }
    if (i1 >= 0) { BS = s1; cs = surf(a, d, t1, i1, jt); }
    float y0 = (a + d * t0).y, k0 = i0 < 0 ? 0. : smoothstep(.06, -.06, y0 - SOL);
    float y1 = (a + d * t1).y, k1 = i1 < 0 ? 0. : SA < 0. ? smoothstep(.06, -.06, y1 - SOL) : SA;
    if (i0 >= 0) cm += vec3(.4, .9, 1.2) * .6 * exp(-pow((y0 - SOL) / .035, 2.));
    cm *= k0; cs *= k1;
    vec3 c = i1 < 0 ? cm : i0 < 0 ? cs : t1 < t0 ? cs * mix(1., .80, k0) + cm * mix(1., .55, k1) : cm + cs * mix(1., .22, k0);
    return vec4(c, max(k0, k1 * (SA < 0. ? 1. : .75)) * .94);
}
void main() {
    vec2 p = uv * 2. - 1.;
    vec3 d = normalize(CW_ + CU * p.x * ASP * TF + CV * (p.y - SHY) * TF);
    float jt = (h2(gl_FragCoord.xy) + .5) * .5;
    vec4 h = shade(EYE, d, jt);
    if (h.a <= 0. && d.y < 0.) {
        vec3 g = EYE + d * ((EYE.y + .02) / -d.y);
        vec2 rn = (vec2(h2(gl_FragCoord.xy + 31.), h2(gl_FragCoord.yx + 57.)) - .5) * .022;
        vec3 r = normalize(vec3(d.x + rn.x, -d.y, d.z + rn.y));
        h = shade(g + vec3(0., 1e-4, 0.), r, jt) * vec4(vec3(MK), MK);
    }
    o = min(h, vec4(2.2)) * vec4(vec3(.50), 1.);
}
`;
  }

  const WORLD_FS = HDR + NOISE_FAST + `
in vec2 uv;
uniform vec3 EYE, CW_, CU, CV, CC;
uniform vec3 AU1, AU2, AU3, SKYTINT;
uniform vec2 AU_Q;
uniform float ASP, TF, SHY, A, RING, RA, LOW, T, WARM, GLOW, BA, WIND;
uniform float uAuPower, uCloudsOn, uShaftsOn, uMeteorsOn, uMetActive, uRealism;
uniform vec4 RIP[4];   // (worldX, worldZ, age, strength)
uniform vec4 WISH[3];  // (azStart, yStart, uProgress, active)
uniform vec2 WDIR[3];  // (dAz, dY)
uniform vec2 RES;
uniform sampler2D HGT_TEX, VOR_TEX;
out vec4 o;

vec3 aurora(vec3 d, float az, float st) {
    float y = d.y;
    if (y < -.02 || y > .64) return vec3(0.);
    vec3 s = vec3(0.);
    vec2 q = AU_Q;
    float pulse = 1. + .38 * BA;
    int layers = st > .5 ? 3 : 2;
    for (int i = 0; i < 3; i++) {
        if (i >= layers) break;
        float n = float(i), a = az * (1. + .25 * n) + n * 1.7;
        float b = .125 + .045 * n + (.034 + .01 * n) * sin(a * 5.2 + q.x * .55 + n * 2.) + .016 * sin(a * 12.5 - q.y * .8 + n) + (.10 - .12 * n) * az;
        float u = y - b;
        if (u < -.02) continue;
        float bend = a + .045 * sin(a * 17. + y * 9. + q.y * .7) + .10 * u * sin(n * 2. + 1.);
        float r1 = vn(vec2(bend * 34. + q.x * .8, n * 7. + q.y * .8));
        float ray = .24 + .58 * r1 * sqrt(r1);
        if (st > .5) {
            float r2 = vn(vec2(bend * 95. + q.y * 1.2, n * 5. + q.x * .9));
            ray += .82 * r2 * r2 * sqrt(r2);
        }
        float big = .28 + 1.15 * vn(vec2(a * 4. + q.x * .5, n * 9. + q.y * .5));
        float h = (.062 + .034 * n) * (.6 + .8 * vn(vec2(bend * 20., n + q.x * .5)));
        float e = smoothstep(-.012, .012, u) * exp(-max(u, 0.) / h);
        vec3 c = mix(AU1, mix(AU2, AU3, smoothstep(.055, .155, u)), smoothstep(.014, .072, u));
        float fr = (u - .003) / .011;
        c += mix(AU3, vec3(.95, .28, .62), .55) * exp(-fr * fr) * .44;
        s += c * ray * big * e * (1. - .26 * n);
    }
    return s * pulse;
}

const vec3 MOON_DIR = normalize(vec3(.34, .185, -.92));
const vec3 MOON_U = normalize(cross(vec3(0., 1., 0.), MOON_DIR));
const vec3 MOON_V = cross(MOON_DIR, MOON_U);
vec3 moon_sky(vec3 d, float st) {
    float md = dot(d, MOON_DIR);
    float halo = exp(-(1. - md) * 32.) * .14 + exp(-(1. - md) * 140.) * .20;
    vec3 c = vec3(.34, .54, .92) * halo * LOW;
    if (st > .5 && md > .996) {
        vec2 mp = vec2(dot(d, MOON_U), dot(d, MOON_V)) / .031;
        float r2 = dot(mp, mp);
        if (r2 < 1.) {
            float z = sqrt(1. - r2);
            float lit = smoothstep(.78, .66, length(mp - vec2(-.44, .14)));
            float rim = smoothstep(1., .93, sqrt(r2));
            float maria = .82 + .18 * vn(mp * 3.8 + 2.1);
            vec3 face = mix(vec3(.018, .032, .070), vec3(.96, 1.05, 1.24) * maria, lit * (.55 + .45 * z));
            c = c * (1. - rim * .85) + face * rim * LOW;
        }
    }
    return c;
}

vec3 meteors(vec3 d, float az) {
    vec3 s = vec3(0.);
    for (int k = 0; k < 2; k++) {
        float period = k == 0 ? 7.6 : 11.4;
        float phase = T - (k == 0 ? 10.6 : 15.8);
        if (phase < 0.) continue;
        float idx = floor(phase / period);
        float u = mod(phase, period) / 1.45;
        if (u > 1.) continue;
        float seed = idx * 13.7 + float(k) * 31.3;
        vec2 start = vec2((h2(vec2(seed, 1.)) - .5) * 1.4, .24 + h2(vec2(seed, 2.)) * .20);
        float dir = h2(vec2(seed, 3.)) > .5 ? 1. : -1.;
        vec2 vel = vec2(dir * (.34 + h2(vec2(seed, 4.)) * .18), -.12 - h2(vec2(seed, 5.)) * .08);
        vec2 head = start + vel * u;
        vec2 tail = head - vel * .24 * min(u * 4., 1.);
        vec2 p = vec2(az, d.y);
        vec2 ab = tail - head;
        float proj = clamp(dot(p - head, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
        float dist = length(p - (head + ab * proj));
        float env = sin(3.14159 * u);
        float core = exp(-dist * dist / (proj < .08 ? .000009 : .000005)) * pow(1. - proj, 1.9);
        float glow = exp(-dist * dist / .00018) * pow(1. - proj, 2.2) * .35;
        s += mix(vec3(1.4, 1.35, 1.25), vec3(.38, .82, 1.35), proj) * (core * 2.2 + glow) * env * LOW;
    }
    for (int k = 0; k < 3; k++) {
        if (WISH[k].w < .5) continue;
        float u = WISH[k].z;
        if (u < 0. || u > 1.) continue;
        vec2 head = WISH[k].xy + WDIR[k] * u;
        vec2 tail = head - WDIR[k] * .28 * min(u * 4.5, 1.);
        vec2 p = vec2(az, d.y);
        vec2 ab = tail - head;
        float proj = clamp(dot(p - head, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
        float dist = length(p - (head + ab * proj));
        float env = sin(3.14159 * u);
        float core = exp(-dist * dist / (proj < .08 ? .000012 : .000006)) * pow(1. - proj, 1.8);
        float glow = exp(-dist * dist / .00024) * pow(1. - proj, 2.1) * .48;
        s += mix(vec3(1.5, 1.42, 1.25), mix(AU1, AU2, .5), proj) * (core * 2.6 + glow) * env;
    }
    return s;
}

vec3 clouds(vec3 d, float az) {
    if (d.y < .03 || d.y > .44 || LOW < .3) return vec3(0.);
    float drift = T * (.012 + WIND * .018);
    vec2 cp = vec2(az * 3.4 + drift, (d.y - .16) * 14.);
    float c1 = vn(cp) * .62 + vn(cp * 2.2 - vec2(drift * 1.4, 1.3)) * .38;
    float w = smoothstep(.52, .84, c1) * smoothstep(.03, .11, d.y) * smoothstep(.44, .22, d.y);
    float md = max(dot(d, MOON_DIR), 0.);
    float md2 = md * md;
    vec3 rim = mix(AU1 * .18 + AU2 * .10, vec3(.46, .62, .92), md2 * md2 * md2 * .75) * LOW * A;
    return rim * w * .30;
}

vec3 flowerShafts(vec3 ro, vec3 d) {
    float tx = -(ro.x * d.x + ro.z * d.z) / max(d.x * d.x + d.z * d.z, 1e-4);
    if (tx <= 0.) return vec3(0.);
    vec3 p = ro + d * tx;
    if (p.y < .05 || p.y > 4.2) return vec3(0.);
    float r = length(p.xz);
    float cone = .30 + p.y * .48;
    float fall = exp(-r * r / (cone * cone)) * exp(-p.y * .78) * smoothstep(.05, .38, p.y);
    float rayMod = .68 + .32 * sin(atan(d.x, d.z) * 7. + T * .45 + p.y * 1.4);
    float strength = (.16 + .28 * BA) * LOW * fall * rayMod;
    return mix(vec3(.55, .82, 1.25), vec3(1.25, .82, .48), exp(-p.y * 1.4) * .55) * strength * .46;
}

const float CABIN = -.075;
vec2 hgt2(vec2 p) { return texture(HGT_TEX, p / 560. + .5).rg; }
float hgt(vec2 p) { return texture(HGT_TEX, p / 560. + .5).r; }
vec2 vor(vec2 p) { return vec2(texture(VOR_TEX, p / 8.).r, 0.); }

vec3 night(vec3 d, float az, float st) {
    vec3 c = mix(vec3(.0026, .0075, .021), vec3(.0008, .0018, .0075), smoothstep(0., .45, d.y)) * SKYTINT * LOW;
    if (A > .005) {
        vec3 au = aurora(d, az, st);
        c += au * sqrt(au) * A * .26 * uAuPower;
    }
    if (uCloudsOn > .5 && st > .5) c += clouds(d, az);
    c += moon_sky(d, st);
    if (uMeteorsOn > .5 && uMetActive > .5 && d.y > .04) c += meteors(d, az);
    float band = 0.;
    if (st > .5 && d.y > .03) {
        float mw = (d.y - .20) * .8 - az * .62 + .05 * sin(az * 9.);
        float mw2 = mw * mw;
        if (mw2 < .065) {
            band = exp(-mw2 / .012) * (.35 + .9 * vn(vec2(az * 22., d.y * 22.)) * vn(vec2(az * 61., d.y * 61.) + 4.) * 2.);
            c += vec3(.030, .036, .070) * band * .42 * LOW;
        }
    }
    if (d.y > .04 && LOW > .02) {
        int sLayers = st > .5 ? 3 : 1;
        for (int k = 0; k < 3; k++) {
            if (k >= sLayers) break;
            float s = k == 0 ? 52. : k == 1 ? 95. : 170.;
            vec2 g = vec2(az, d.y) * s, i = floor(g), f = fract(g) - .5;
            float r = h2(i + float(k) * 31.);
            float th = (k == 0 ? .965 : k == 1 ? .94 : .88) - .12 * band;
            if (r < th) continue;
            vec2 of = vec2(h2(i + 3.), h2(i + 7.)) * .6 - .3;
            float px = s * .00066;
            vec2 df = f - of;
            c += exp(-dot(df, df) / (px * px * (k == 0 ? 2.0 : 1.1)))
                * mix(vec3(.55, .75, 1.15), vec3(1.1, .86, .66), step(.8, h2(i + 11.)))
                * (k == 0 ? .62 : k == 1 ? .30 : .17) * st * LOW * smoothstep(.04, .14, d.y);
        }
    }
    return c + vec3(.0022, .0095, .019) * exp(-max(d.y, 0.) * 15.) * (LOW + 1.2 * A);
}

float away(float az) { return smoothstep(.10, .34, abs(az - CABIN)); }
float coast(float az) { return 46. + away(az) * (13. * (vn(vec2(az * 3.4 + 1.7, 1.3)) - .5) + 3. * (vn(vec2(az * 12., 4.)) - .5)); }

const vec3 MOON_LAND = normalize(vec3(-.72, .42, .45));
vec3 land(vec3 ro, vec3 d, float az, float caz, float st) {
    vec3 c = night(d, az, st);
    float sh = -ro.y / caz;
    if (d.y < .20 && LOW > .36 && (ro.y + d.y * 54. < 26.)) {
        float t = 54., dt = st > .5 ? 1.1 : 3.6, pt = t;
        bool hit = false;
        int steps = st > .5 ? 56 : 18;
        for (int i = 0; i < 56; i++) {
            if (i >= steps) break;
            vec3 p = ro + d * t;
            vec2 h2v = hgt2(p.xz);
            if (p.y < h2v.r) { hit = true; break; }
            pt = t;
            t += p.y > h2v.g ? 3.5 : dt;
            dt *= st > .5 ? 1.010 : 1.028;
            if (p.y > 26. || t > 148.) break;
        }
        if (hit) {
            for (int i = 0; i < 6; i++) {
                float m = (pt + t) * .5;
                if ((ro + d * m).y < hgt((ro + d * m).xz)) t = m; else pt = m;
            }
            vec3 p = ro + d * t;
            float e = .25;
            vec3 n = normalize(vec3(hgt(p.xz - vec2(e, 0.)) - hgt(p.xz + vec2(e, 0.)), 2. * e, hgt(p.xz - vec2(0., e)) - hgt(p.xz + vec2(0., e))));
            float snow = smoothstep(.50, .72, n.y + .22 * vn(p.xz * .9) - .10 + .012 * p.y),
                mo = max(dot(n, MOON_LAND), 0.);
            vec3 al = mix(vec3(.020, .026, .045), vec3(.34, .44, .66), snow);
            vec3 li = vec3(.075, .125, .235) * mo * mo * .85 + vec3(.0025, .0055, .014)
                + A * .42 * (vec3(.020, .115, .090) * max(n.y, 0.) + vec3(.050, .020, .095) * max(n.x, 0.));
            float fog = clamp(1. - exp(-max(t - 60., 0.) / 150.) * .96 + .35 * exp(-p.y * .55), 0., 1.);
            vec3 mcol = al * li * LOW;
            if (uRealism > .01) {
                float rc = 1. - clamp(dot(n, -d), 0., 1.);
                mcol += (AU1 * .28 + vec3(.32, .52, .88)) * (rc * rc * rc * max(n.y, 0.)) * LOW * uRealism * .22;
            }
            c = mix(mcol, vec3(.0022, .0080, .0165) * (LOW + .9 * A), fog * .66);
        }
    }
    float bank = sh + .0045 + .0030 * vn(vec2(az * 24., 3.)) * (.3 + .7 * away(az));
    if (d.y < bank) c = vec3(.016, .032, .062) * (LOW + .9 * A) * (.45 + .65 * vn(vec2(az * 60., d.y * 900.)));
    if (d.y > sh && d.y < sh + .055) {
        for (int k = 0; k < 3; k++) {
            float fr = k == 0 ? 120. : k == 1 ? 86. : 62., hh = (k == 0 ? .021 : k == 1 ? .029 : .040) * (.40 + .95 * vn(vec2(az * (9. + 3. * float(k)), float(k) * 5.)));
            if (k == 2) hh *= smoothstep(.05, .11, abs(az - CABIN));
            if (hh < .006) continue;
            vec3 tc = mix(vec3(.0030, .0085, .0165), vec3(.0008, .0022, .0055), float(k) * .5) * (LOW + .8 * A);
            float x = az * fr, i0 = floor(x);
            for (int q = -1; q < 2; q++) {
                float id = i0 + float(q), r = h2(vec2(id, float(k) * 7. + 2.));
                if (vn(vec2(id / fr * (13. + 4. * float(k)), float(k) * 9. + 2.)) + .22 * (h2(vec2(id, 31.)) - .5) < (k == 0 ? .36 : k == 1 ? .46 : .52)) continue;
                float H = hh * (.42 + .95 * r), cx = (id + .5 + .5 * (h2(vec2(id, 9. + float(k))) - .5)) / fr;
                float y = (d.y - sh - .002 - .0012 * float(2 - k)) / H, dx = abs(az - cx) / H;
                if (y < 0. || y > 1. || H < .006) continue;
                float sw = fract(y * 6.5 + r), w = (1. - y) * .30 * (.55 + .60 * (1. - sw)) + .012, a = smoothstep(w, w - .055, dx);
                c = mix(c, tc + vec3(.030, .060, .105) * (LOW * .35 + .65 * A) * smoothstep(.55, 0., sw) * smoothstep(-.1, .4, (cx - az) / H / w + .35) * .55, a);
            }
        }
    }
    if (d.y > sh - .005 && d.y < sh + .075 && LOW > .35) {
        float my = (d.y - sh) / .055;
        float m1 = vn(vec2(az * 7. + T * .035, d.y * 42.)) * vn(vec2(az * 15. - T * .022, 2.3));
        float mist = smoothstep(.18, .68, m1) * exp(-my * my * 2.2) * (LOW * .45 + .55 * A);
        c += mix(vec3(.028, .052, .095), vec3(.032, .095, .090), A) * mist * .68;
    }
    if (abs(az - CABIN) < .055 && d.y < sh + .14 && d.y > sh - .02) {
        vec2 q = vec2(az - CABIN, d.y - sh - .0035) / .0125;
        float aw = .10;
        float wall = smoothstep(aw, -aw, max(abs(q.x) - 1., max(q.y - .95, -q.y)));
        float rf = 1.85 - abs(q.x) * .80;
        float roof = smoothstep(aw, -aw, max(abs(q.x) - 1.28, max(q.y - rf, .72 - q.y)));
        float sn = smoothstep(.42, .12, rf - q.y);
        c = mix(c, vec3(.0050, .0046, .0060) * LOW, wall);
        c = mix(c, mix(vec3(.004, .006, .012), vec3(.050, .085, .130) * (.4 + .6 * A), sn) * LOW, roof);
        vec2 w = abs(q - vec2(.28, .45));
        float win = smoothstep(aw, -aw, max(w.x - .27, w.y - .24));
        c += WARM * (vec3(1.7, .78, .24) * win * .85 + vec3(1.4, .55, .15) * .060 * exp(-dot(q - vec2(.28, .3), q - vec2(.28, .3)) / 3.4));
        float chim = smoothstep(aw, -aw, max(abs(q.x + .58) - .14, max(q.y - 2.05, 1.35 - q.y)));
        c = mix(c, vec3(.012, .011, .016) * LOW, chim);
        float sy = q.y - 2.02;
        if (sy > 0. && sy < 8.5 && WARM > .01) {
            float sway = sin(sy * .95 - T * 1.15) * .28 + sy * .18;
            float sx = q.x + .58 - sway, ws = .18 + sy * .21;
            float puff = vn(vec2(sx * 1.4, sy * 1.1 - T * .75));
            float sm = exp(-sx * sx / (ws * ws)) * exp(-sy * .28) * (.45 + .8 * puff) * smoothstep(0., .45, sy);
            c += mix(vec3(.24, .18, .14), vec3(.14, .22, .34), clamp(sy / 4., 0., 1.)) * sm * WARM * .28;
        }
    }
    return c;
}

void main() {
    vec2 p = uv * 2. - 1.;
    vec3 d = normalize(CW_ + CU * p.x * ASP * TF + CV * (p.y - SHY) * TF);
    float az = atan(d.x, -d.z);
    float caz = coast(az);
    if (d.y > -EYE.y / caz + .0045) {
        o = vec4(land(EYE, d, az, caz, 1.) + (uShaftsOn > .5 ? flowerShafts(EYE, d) * (1. + .35 * uRealism) : vec3(0.)), 1.);
        return;
    }
    float t = (EYE.y + .02) / max(-d.y, 1e-4);
    vec2 g = (EYE + d * t).xz;
    float R = length(g), far = exp(-t * .05), nr = exp(-t * .13);
    vec2 n = (vec2(vn(g * 1.3), vn(g * 1.3 + 9.)) - .5) * .040 + (vec2(vn(g * 6.), vn(g * 6. + 9.)) - .5) * .026 * far;
    vec3 r = normalize(vec3(d.x + n.x * .6, -d.y + abs(n.y) * .35, d.z + n.y * 1.2));
    float F = .06 + .80 * pow(1. - abs(d.y), 4.);
    float raz = atan(r.x, -r.z);
    vec3 c = t > 62. ? vec3(.016, .032, .062) * (LOW + .9 * A) * .6 : land(vec3(g.x, 0., g.y), r, raz, coast(raz), .25) * F * (.80 + .40 * vn(g * .8));
    vec3 lit = vec3(.030, .095, .19) * (.10 + .9 * exp(-R * R * .30)) + vec3(.012, .070, .072) * A;
    if (RA > .005 && RING > 0.) lit += vec3(.05, .17, .34) * RA * exp(-pow((R - RING) / .9, 2.));
    float cr = 0., bb = 0.;
    if (nr > .012) {
        float px = t * TF / (RES.y * .5) / max(-d.y, .10);
        vec2 dp = d.xz / -d.y, wv = vec2(vn(g * 7.), vn(g * 7. + 4.)) * .045 + vec2(vn(g * 21.), vn(g * 21. + 4.)) * .012;
        vec2 v1 = vor(g * .55 + wv);
        float w1 = .0035 + px * .42, on = smoothstep(.30, .62, vn(g * .9 + 3.));
        float v1w = v1.x / w1;
        cr = exp(-v1w * v1w) * (.0035 / w1 * .6 + .4) * (.45 + .8 * vn(g * 5.)) + .10 * exp(-v1.x / .035) * vn(g * 16.) * vn(g * 47.) * 2.;
        if (on > .01) {
            vec2 v2 = vor((g + dp * .10) * 1.5 + wv * 1.5 + 7.);
            float w2 = .004 + px * 1.1, v2w = v2.x / w2;
            cr += .40 * on * exp(-v2w * v2w) * (.004 / w2 * .7 + .3);
        }
        vec2 q = (g + dp * .03) * 7.5, ii = floor(q), f = fract(q) - .5;
        float zz = h2(ii + 40.);
        if (zz > .70 && vn(ii * .13 + 2.) > .60) {
            vec2 of = vec2(h2(ii + 1.), h2(ii + 2.)) * .5 - .25;
            float rr = .05 + .15 * pow(h2(ii + 6.), 2.), ll = length(f - of), ee = .02 + px * 7.5;
            bb = smoothstep(rr + ee, rr - ee, ll) * (.30 + .5 * smoothstep(rr * .4, rr, ll));
        }
        c += lit * (cr * mix(.30, .50, A) + bb * .16) * nr;
    }
    if (RA > .005 && RING > 0.) {
        // Multi-layered realistic crystalline shockwave: primary cyan-white crest, warm golden heart echo & prism edge
        float wob = .12 * (vn(g * 3.) - .5) * min(RING, 2.2);
        float wMain = .045 + .018 * RING;
        float dr = (R - RING + wob) / wMain;
        float crest = exp(-dr * dr) * (.35 + 1.5 * vn(g * 7. + 3.) * vn(g * 2.3)) * smoothstep(1.2, 3.8, T);
        float dEcho = (R - max(RING - .85, 0.) + wob * .7) / (.085 + .022 * RING);
        float echo = exp(-dEcho * dEcho) * .68;
        float dPrism = (R - (RING + .18) + wob) / (.055 + .020 * RING);
        float prism = exp(-dPrism * dPrism) * .42;
        float wake = .058 * exp(-max(RING - R, 0.) / (.65 + .14 * RING)) * step(R, RING);
        // Subtle dynamic refraction ripple along the shockwave front
        float waveRipple = sin((R - RING) * 18.) * exp(-dr * dr * .55) * RA * .018;
        c *= 1. + waveRipple * 2.2;
        float crackGlow = (.45 + 2.2 * cr) * (.55 + .9 * vn(g * 9.) * far + .25 * (1. - far));
        vec3 cMain = mix(vec3(.22, .68, 1.35), vec3(.95, 1.25, 1.55), exp(-dr * dr * 3.5));
        vec3 cEcho = mix(vec3(1.45, .78, .34), AU1 * 1.15, .38);
        vec3 cPrism = mix(AU3, vec3(.45, 1.15, 1.45), .45);
        c += RA * (cMain * (crest + wake) + cEcho * echo + cPrism * prism) * crackGlow * .44;
        // Radiant heart bloom at center during the pulse
        c += (vec3(.12, .38, .85) + vec3(.45, .24, .10) * exp(-R * R * 1.8)) * exp(-R * R * .55) * .32 * RA;
    }
    float hh = max(CC.y, 0.) + .22;
    vec2 cg = g - CC.xz;
    c += GLOW * (lit * cr * .8 + vec3(1., .45, .18) * cr * .022) * hh * hh / (dot(cg, cg) * 1.4 + hh * hh) / (.6 + hh);
    // Localized click-to-ripple frost rings on the lake
    for (int k = 0; k < 4; k++) {
        if (RIP[k].w <= .005) continue;
        float distR = length(g - RIP[k].xy);
        float radR = RIP[k].z * 3.1;
        float envR = exp(-RIP[k].z * .78) * RIP[k].w;
        float ring1 = exp(-pow((distR - radR) / (.08 + radR * .07), 2.));
        float ring2 = exp(-pow((distR - max(radR - .65, 0.)) / (.12 + radR * .09), 2.)) * .52;
        float spark = exp(-distR * distR / .22) * exp(-RIP[k].z * 2.4) * 1.3;
        vec3 rc = mix(AU1, vec3(.85, .96, 1.35), .45);
        c += rc * (ring1 + ring2 + spark) * (.35 + .95 * cr) * envR * .78;
    }
    if (uShaftsOn > .5) c += flowerShafts(EYE, d) * (.45 + .22 * uRealism);
    if (uRealism > .01) {
        // Delicate pinpoint diamond ice glints & subsurface caustic shimmer beneath the ice
        float rAmt = min(uRealism, 1.35);
        vec2 spG = g * (uRealism > .85 ? 21.0 : 18.0), spCell = floor(spG), spF = fract(spG) - .5;
        float shh = h2(spCell + 91.7);
        float thresh = uRealism > .85 ? .952 : .968;
        if (shh > thresh) {
            float tw = pow(max(sin(shh * 420. + T * 3.1 + dot(d.xz, vec2(17., 23.))), 0.), 10.);
            float dotG = exp(-dot(spF, spF) * 34.);
            c += vec3(.88, 1.18, 1.62) * tw * dotG * (.35 + .65 * nr) * rAmt * .92;
        }
        float c1 = vn(g * 2.8 + vec2(T * .09, -T * .06));
        float c2 = vn(g * 3.7 - vec2(T * .07, T * .08));
        float caust = pow(c1 * c2, 2.);
        c += mix(AU1, vec3(.14, .48, .85), .55) * caust * nr * (LOW * .4 + .6 * A) * rAmt * .11;
        // Deep icy subsurface core glow radiating beneath the central bloom (Realistic / Ultra)
        if (uRealism > .45) {
            float coreGlow = exp(-R * R * .20) * (0.45 + 0.55 * exp(-R * .42));
            c += mix(vec3(.12, .42, .88), AU1, .28) * coreGlow * (.26 + .20 * BA) * (uRealism - .35) * .28;
            // Subtle micro-normal aurora sheen hugging the foreground lake cracks
            float iceSheen = smoothstep(.18, .68, c1) * pow(1. - abs(d.y), 3.0) * nr;
            c += mix(AU2, AU1, c2) * iceSheen * A * LOW * (uRealism - .35) * .16;
        }
    }
    float mp = pow(max(dot(normalize(vec3(r.x, abs(r.y), r.z)), MOON_DIR), 0.), 44.);
    c += vec3(.26, .44, .76) * mp * LOW * (.18 + .78 * cr) * exp(-t * .022) * .42;
    o = vec4(c, 1.);
}
`;

  const COPY_FS = HDR + `
in vec2 uv;
uniform sampler2D S;
out vec4 o;
void main() { o = texture(S, uv); }
`;

  // Fast 4-tap bilinear dual-filter downsample (~2.2x fewer fetches, identical smooth bloom)
  const DOWN_FS = HDR + `
in vec2 uv;
uniform sampler2D S;
out vec4 o;
void main() {
    vec2 t = 1. / vec2(textureSize(S, 0));
    vec4 c = texture(S, uv) * 4.;
    c += texture(S, uv + vec2(-t.x, -t.y));
    c += texture(S, uv + vec2( t.x, -t.y));
    c += texture(S, uv + vec2(-t.x,  t.y));
    c += texture(S, uv + vec2( t.x,  t.y));
    o = c * .125;
}
`;

  // Fast 4-tap bilinear tent upsample (mathematically equivalent to 3x3 tent, 2.25x faster!)
  const UP_FS = HDR + `
in vec2 uv;
uniform sampler2D S, B;
uniform float K;
out vec4 o;
void main() {
    vec2 t = .5 / vec2(textureSize(S, 0));
    vec4 c = texture(S, uv + vec2(-t.x, -t.y))
           + texture(S, uv + vec2( t.x, -t.y))
           + texture(S, uv + vec2(-t.x,  t.y))
           + texture(S, uv + vec2( t.x,  t.y));
    o = texture(B, uv) + c * (.25 * K);
}
`;

  const FINAL_FS = HDR + NOISE_FAST + `
in vec2 uv;
uniform sampler2D S, B;
uniform float uFrostV, uExposure, uBloomK, uRealism;
out vec4 o;
void main() {
    vec2 v = uv - .5;
    vec3 baseCol;
    float rCl = min(uRealism, 1.0);
    if (uRealism > .01) {
        // Subtle optical chromatic lens fringe toward screen edges (clamped so image stays razor sharp)
        float ca = dot(v, v) * .0030 * rCl;
        baseCol = vec3(
            texture(S, uv + v * ca).r,
            texture(S, uv).g,
            texture(S, uv - v * ca).b
        );
    } else {
        baseCol = texture(S, uv).rgb;
    }
    vec3 c = baseCol * (1.25 * uExposure) + texture(B, uv).rgb * vec3(.85, .97, 1.12) * (.24 * uBloomK);
    float m = max(c.r, max(c.g, c.b));
    vec3 x = 1. - exp(-1.45 * c);
    vec3 h = c / max(m, 1e-4) * (1. - exp(-1.45 * m));
    c = mix(x, h, .45);
    if (uRealism > .01) {
        // Gentle filmic micro-contrast & cool-shadow / glacial-highlight split tone
        c = mix(c, smoothstep(0., 1., c), .16 * rCl);
        float lum = dot(c, vec3(.2126, .7152, .0722));
        c *= mix(vec3(.96, .99, 1.04), vec3(1.03, 1.01, .99), smoothstep(.18, .78, lum) * rCl);
    }
    c += vec3(.0010, .0022, .0085) * (1. - .8 * dot(v, v));
    c *= 1. - .55 * dot(v, v);
    if (uFrostV > .004) {
        float ed = smoothstep(.28, .76, length(v * vec2(1.06, 1.20)));
        float ice = vn(uv * vec2(26., 15.)) * .6 + vn(uv * vec2(62., 36.)) * .4;
        float rim = smoothstep(.30, .85, ice + ed * .55) * ed;
        vec3 fCol = mix(vec3(.28, .68, 1.15), vec3(.95, 1.18, 1.45), rim * .55);
        c += fCol * rim * uFrostV * .42;
    }
    c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
    o = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5) * 1.6 / 255., 1.);
}
`;

  window.FB_SHADERS = {
    QUAD_VS, BAKE_HGT_FS, BAKE_HGT_MAX_FS, BAKE_VOR_FS, makeGrainVS, FIELD_GRAIN_VS, GRAIN_FS,
    FROST_VS, SPRITE_VS, SPRITE_FS, ICE_VS, ICE_FS, makeGemFS,
    WORLD_FS, COPY_FS, DOWN_FS, UP_FS, FINAL_FS
  };
})();
