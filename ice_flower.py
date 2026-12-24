#!/usr/bin/env python3
"""Ice flower: a crystal hits a frozen lake, opens into a flower, and its heartbeat wakes the lake.

A 16.4 s seamless loop (9:16, 1080x1920, 60 fps). Python, numpy and GLSL through
moderngl, no 3D engine and no image files.

  1. Impact  - the crystal lands, frost branches over the ice, its shards open as petals.
  2. Lake    - the first heartbeat runs outward and a field of flowers grows behind it.
  3. Sky     - the second one wakes the northern lights, the third lights a cabin window.
  4. Return  - the flowers fall apart into grains, which build the crystal again.

  python ice_flower.py                                # live preview
  python ice_flower.py --snap 0,2.3,9.3 --out snaps
  python ice_flower.py --video ice_flower.mp4         # needs ffmpeg
"""
import argparse
import copy
import itertools
import math
import os
import subprocess
import time

import moderngl
import numpy as np
import pygame

W, H, FPS = 1920, 1080, 60
FRAMES = 1745                                   # 32 beats at 66 BPM
T_END = FRAMES / FPS                            # 29.08 s
BEAT = T_END / 32
HOLD = T_END - 982 / FPS                        # +12.72 s extended enchanted night act

# quality presets: grain density, field density, MSAA, crystal AA, mountain steps, snow, brightness gain
PRESETS = {
    "nvidia60": dict(petal=16000, heart=2200, frost=220, field=((16, 18000), (60, 5200), (260, 1400)),
                     msaa=0, gem_aa=1, gem_bounces=4, bud_hi=12, bud_lo=5, m_sky=76, m_ref=36, snow=3600,
                     gain=1.42, haze=30000, mirror_near=36, ps=3.2, bg_scale=0.90, r_scale=1.0, fast_bloom=False),
    "smooth60": dict(petal=6500, heart=950, frost=140, field=((16, 5200), (60, 1400), (260, 360)),
                     msaa=0, gem_aa=1, gem_bounces=4, bud_hi=10, bud_lo=4, m_sky=48, m_ref=22, snow=1600,
                     gain=2.10, haze=14000, mirror_near=10, ps=2.6, bg_scale=0.55, r_scale=0.75, fast_bloom=True),
    "fast": dict(petal=5000, heart=800, frost=100, field=((16, 5500), (60, 1500), (260, 380)),
                 msaa=0, gem_aa=1, gem_bounces=3, bud_hi=10, bud_lo=4, m_sky=40, m_ref=18, snow=1600,
                 gain=2.35, haze=11000, mirror_near=8, ps=2.4, bg_scale=0.50, r_scale=0.72, fast_bloom=True),
    "balanced": dict(petal=18000, heart=2400, frost=220, field=((16, 24000), (60, 7500), (260, 2000)),
                     msaa=2, gem_aa=2, gem_bounces=6, bud_hi=32, bud_lo=14, m_sky=84, m_ref=40, snow=3200,
                     gain=1.40, haze=34000, mirror_near=40, ps=3.6, bg_scale=1.0, r_scale=1.0, fast_bloom=False),
    "ultra": dict(petal=50000, heart=6000, frost=420, field=((16, 90000), (60, 26000), (260, 6500)),
                  msaa=8, gem_aa=4, gem_bounces=6, bud_hi=56, bud_lo=22, m_sky=150, m_ref=66, snow=5200,
                  gain=1.0, haze=60000, mirror_near=999, ps=5.0, bg_scale=1.0, r_scale=1.0, fast_bloom=False),
}
Q = PRESETS["nvidia60"]

# every time below is in seconds
T_HIT = .36                                     # the crystal touches the ice
OPEN0, OPEN1 = .60, 1.55                        # its shards tilt outward and become petals
BEATS = tuple(T_HIT + (4 + 2 * k) * BEAT for k in range(3)) + (12.8, 17.8)   # field, sky, cabin, 2 night pulses
T_LIGHT = BEATS[2] + .92                        # the window turns on
T_FREE = 9.85 + HOLD                            # the main flower starts to dissolve
T_GATHER = 12.0 + HOLD                          # its grains fly back
SOLID0, SOLID1 = 14.15 + HOLD, 15.2 + HOLD      # the grains turn into clear ice
T_WHOLE = 15.1 + HOLD
T_DROP = T_END - .45                            # the crystal falls again
FIELD_END = 16.0 + HOLD

TAN, SHIFT = .485, .040                          # field of view, and how far the picture is moved up
HEART = np.array([0, .24, 0])

# crystal
LENGTH = 1.22
AXIS = np.array([.38, .92, .05]) / np.linalg.norm([.38, .92, .05])
TIP = np.array([0., -.02, 0.])
DROP_HEIGHT = .85
# shards around it: direction, height on the body, tilt (deg), length, radius
SHARDS = ((.55, -.22, 25, .74, .078), (1.75, -.12, 17, .62, .062), (2.75, -.26, 34, .48, .064),
          (3.85, -.18, 21, .68, .072), (4.75, -.28, 40, .36, .052), (5.55, -.10, 15, .52, .054),
          (.05, -.30, 46, .30, .044))

PETAL_GRAINS, HEART_GRAINS, FROST_GRAINS = Q["petal"], Q["heart"], Q["frost"]
FIELD = Q["field"]   # flowers, grains per flower: near, middle, far
SNOW, SNOW_TOP = Q["snow"], 8.
MAX_SPRITES = 6000


# --------------------------------------------------------------- small helpers
def ease(a, b, x):
    k = np.clip((x - a) / (b - a), 0, 1)
    return k * k * (3 - 2 * k)


def unit(v):
    return v / np.linalg.norm(v)


def curve(t, *kv):
    """smooth curve through (time, value) keys that never overshoots (monotone Hermite)"""
    n = len(kv)
    if t <= kv[0][0]:
        return float(kv[0][1])
    if t >= kv[n - 1][0]:
        return float(kv[n - 1][1])
    h = [kv[i + 1][0] - kv[i][0] for i in range(n - 1)]
    d = [(kv[i + 1][1] - kv[i][1]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    for i in range(1, n - 1):
        p = d[i - 1] * d[i]
        if p > 0.0:
            m[i] = 2.0 * p / (d[i - 1] + d[i])
    i = 0
    while i < n - 2 and t >= kv[i + 1][0]:
        i += 1
    s = (t - kv[i][0]) / h[i]
    hi = h[i]
    u, v = m[i] * hi, m[i + 1] * hi
    e = kv[i + 1][1] - kv[i][1]
    r = u + v - 2.0 * e
    return float(kv[i][1] + s * (u + s * (e - u - r + s * r)))


# --------------------------------------------------------------- timeline
def grown(t):
    """how far the main flower has grown, one ring of petals after the other"""
    return float(np.interp(t, (.72, 1.15, 1.75, 2.35, 3.70), (0, .36, .68, 1.15, 2.2)))


def frost(t, hit, speed=3.5, lag=.55):
    """reach of the frost branches: fast at first, then slowing down, and it heals at the end"""
    if t < hit:
        return 0.
    grow = 1 - math.exp(-(t - hit) / lag)
    heal = 1 - ease(10.3 + HOLD, 11.9 + HOLD, t)
    return speed * grow * heal


def wave(r, start):
    """when the ring from the first heartbeat arrives at distance r"""
    a, b = 3.3, 1.1
    root = np.sqrt(b * b + 4 * a * (r - .3))
    return start + (root - b) / (2 * a)


def gather(p, t0, t1, goal, axis, t):
    """flakes swirl around the axis on their way back to the crystal"""
    x = np.clip((t - t0) / (t1 - t0), 0, 1)
    e = x ** 3 * (x * (6 * x - 15) + 10)
    a, b = p - axis, goal - axis
    ra, rb = np.hypot(a[:, 0], a[:, 2]), np.hypot(b[:, 0], b[:, 2])
    fa, fb = np.arctan2(a[:, 2], a[:, 0]), np.arctan2(b[:, 2], b[:, 0])
    f = fa + ((fb - fa + np.pi) % (2 * np.pi) - np.pi) * e + 1.1 * np.sin(np.pi * e)
    r = ra + (rb - ra) * e
    y = p[:, 1] * (1 - e) + goal[:, 1] * e
    return np.stack([axis[0] + r * np.cos(f), y, axis[2] + r * np.sin(f)], -1)


# --------------------------------------------------------------- flower mesh
class Flower:
    """17 petals, 11 needles in the heart, and the frost branches on the ice.

    A triangle is 36 floats: three corners, the flat normal, three (along, across)
    coordinates and three smooth normals. The spare fourth components hold a random
    number per facet (7), a flag for the heart (11) and one for the front side (22).
    """

    def __init__(self, seed=21):
        self.rng = np.random.default_rng(seed)
        self.tris, self.parts, self.frost = [], [], []
        self.branches()
        fork = copy.deepcopy(self.rng)
        self.petals()
        self.heart()
        self.rng = fork
        self.crystal = np.array(self.column(LENGTH, .24), "f4")
        self.tris, self.frost = np.array(self.tris, "f4"), np.array(self.frost, "f4")

    def branches(self):
        a = self.rng.uniform(0, 1)
        for k in range(7):
            turn = a + k * math.tau / 7 + self.rng.uniform(-.2, .2)
            self.branch(np.zeros(2), turn, self.rng.uniform(1.2, 2.3), 0, 0)

    def branch(self, q, a, length, level, t0):
        """segments (x0, z0, x1, z1, arrival, level) with side twigs at about 60 degrees"""
        g, n = self.rng, 5 if level == 0 else 3
        for i in range(n):
            a2 = a + g.uniform(-.13, .13)
            e = q + np.array([math.cos(a2), math.sin(a2)]) * length / n
            self.frost.append([*q, *e, t0 + i / n * length, level])
            if level < 2 and i > 0:
                for side in (-1, 1):
                    if g.random() < .78:
                        turn = a2 + side * g.uniform(.9, 1.15)
                        size = length * (.36 if level == 0 else .42) * (1 - .12 * i)
                        self.branch(e, turn, size, level + 1, t0 + (i + 1) / n * length)
            q = e

    def facets(self, P, faces, st, hot, front, outward):
        """triangles of a faceted surface; outward(center, s) says which way is out"""
        smooth, flat = np.zeros_like(P), []
        for q in faces:
            p = P[list(q)]
            n = np.cross(p[2] - p[0], p[3] - p[1]) if len(q) == 4 else np.cross(p[1] - p[0], p[2] - p[0])
            n = n / (np.linalg.norm(n) + 1e-9)
            flat.append(n)
            for i in q:
                smooth[i] += n
        smooth = np.array([v / (np.linalg.norm(v) + 1e-9) for v in smooth])
        out = []
        for q, n in zip(faces, flat):
            tone = self.rng.random()
            for t in ((0, 1, 2), (0, 2, 3))[:len(q) - 2]:
                a, b, c = (q[i] for i in t)
                s = (st[a][0] + st[b][0] + st[c][0]) / 3
                k = -1 if np.dot(n, outward((P[a] + P[b] + P[c]) / 3, s)) < 0 else 1
                kn = k * n
                if np.dot(np.cross(P[b] - P[a], P[c] - P[a]), kn) < 0:
                    b, c = c, b
                out.append([*P[a], 0, *P[b], tone, *P[c], hot, *kn, 0, *st[a], *st[b], *st[c], front, 0,
                            *(k * smooth[a]), 0, *(k * smooth[b]), 0, *(k * smooth[c]), 0])
        return out

    def add(self, tris, **info):
        first = len(self.tris)
        self.tris += tris
        self.parts.append(dict(first=first, count=len(tris), **info))

    def petals(self):
        g, R = self.rng, math.radians
        rings = ((6, 1.0, .27, 30, 9, 14, 0.), (6, .84, .27, 52, 33, 44, .16), (5, .56, .25, 75, 57, 126, .32))
        for ring, (n, size, wide, t0, t1, off, born) in enumerate(rings):
            for k in range(n):
                length = size * (1 + .055 * g.normal())
                a0, a1 = t0 + g.normal() * 2.5, t1 + g.normal() * 4
                if ring == 0 and k == 2:            # a few petals break the symmetry
                    length *= .88
                if ring == 0 and k == 5:
                    a1 -= 8
                if ring == 1 and k == 3:
                    a0, a1 = a0 + 4, a1 + 14
                yaw = R(off + k * 360 / n + g.normal() * 2.5)
                late = .05 * g.random()
                tris = self.petal(yaw, length, length * wide, R(a0), R(a1 - a0), (.07, .05, .045)[ring],
                                  (.045, .042, .036)[ring])
                self.add(tris, kind="petal", yaw=yaw, ring=ring, born=(0, .594, 1.09)[ring] + late,
                         free=(0, .28, .56)[ring] + 2 * late)

    def petal(self, yaw, length, width, tilt, curl, base, thick):
        """a plate of ice: narrow claw, broad shoulder, two soft kinks, barbs of rime on the rim"""
        g = self.rng
        S = np.array([0, .16, .37, .56, .73, .88, 1.])
        S[1:6] += g.uniform(-.025, .025, 5)
        U = np.array([-1, -.55, g.uniform(-.12, .12), .55, 1.])
        rows = len(S)
        fr = np.array([math.cos(yaw), 0, math.sin(yaw)])
        sd, up = np.array([-fr[2], 0, fr[0]]), np.array([0, 1., 0])
        lean = g.normal(0, .03)

        def wide(s):
            return width * np.interp(s, [0, .16, .37, .56, .73, .88, 1], [.17, .36, .72, .93, 1.0, .66, .02])

        def angle(s):
            return tilt + curl * np.interp(s, [0, .34, .40, .70, .76, 1], [0, .12, .45, .55, .88, 1])

        def spine(s):
            x = y = 0
            for i in range(30):
                a = angle((i + .5) / 30 * s)
                x += math.cos(a) * length * s / 30
                y += math.sin(a) * length * s / 30
            a = angle(s)
            return fr * (base + x) + up * (y + .03) + sd * lean * length * s * s, fr * -math.sin(a) + up * math.cos(a)

        twist, roll = g.uniform(-.08, .08), .16
        P, st, skew = [], [], g.choice([-1, 1])
        for front in (1, 0):
            for i, s in enumerate(S):
                for j, u in enumerate(U):
                    inner = 0 < i < rows - 1 and 0 < j < 4
                    uu = u + (g.uniform(-.07, .07) if inner else 0)
                    c, n = spine(s + ([0, .06, -.05, .05, 0][j] * skew if inner else 0))
                    w = wide(s) * (1 + (g.uniform(-.05, .05) if j in (0, 4) and 0 < i < rows - 1 else 0))
                    z = (thick if front else -thick * .55) * [0, .72, 1., .68, 0][j] * (1 - .7 * s) * (1 if i else .6)
                    cup = .26 * w * abs(uu) ** 1.5
                    P.append(c + sd * (w * uu) + n * (z + cup + (twist * s + roll) * uu * w))
                    st.append((s, uu))
        P, half, tris = np.array(P), rows * 5, []
        faces = [(i * 5 + j, i * 5 + j + 1, (i + 1) * 5 + j + 1, (i + 1) * 5 + j)
                 for i in range(rows - 1) for j in range(4)]
        for o, side in ((0, 1), (half, -1)):
            tris += self.facets(P[o:o + half], faces, st[o:o + half], 0, int(side > 0),
                                lambda c, s, side=side: spine(s)[1] * side)
        for side in (-1, 1):
            y = .50 + .1 * g.random()
            while y < .95:
                c, n = spine(y)
                w = wide(y)
                e = c + sd * side * w * .97 + n * (.26 * w + roll * side * w)
                ax = spine(min(y + .03, 1))[0] - c
                ax = ax / (np.linalg.norm(ax) + 1e-9)
                a = math.radians(58 if y < .75 else 36)
                d = ax * math.cos(a) + sd * side * math.sin(a)
                size = length * (.035 + .085 * g.random() ** 1.8)
                b = ax * size * .20
                barb = np.array([e - b - d * size * .2, e + b - d * size * .2, e + d * size])
                tris += self.facets(barb, [(0, 1, 2)], [(y, side)] * 3, 0, 1, self.as_is(barb))
                y += g.uniform(.06, .20)
        return tris

    @staticmethod
    def as_is(P):
        n = np.cross(P[1] - P[0], P[2] - P[0])
        return lambda c, s: n

    def heart(self):
        for k in range(11):
            f, lean = k * 2.39996 + .3, math.radians(5 + 30 * math.sqrt(k / 11))
            r = .028 * math.sqrt(k)
            o = np.array([math.cos(f) * r, .05, math.sin(f) * r])
            d = np.array([math.sin(lean) * math.cos(f), math.cos(lean), math.sin(lean) * math.sin(f)])
            tris = self.needle(o, d, .44 - .012 * k + .05 * self.rng.random(), .024)
            self.add(tris, kind="heart", born=.95 + k * .03, free=1.)

    def needle(self, o, d, length, radius):
        d = d / (np.linalg.norm(d) + 1e-9)
        a = np.cross(d, [.3, .2, 1.])
        a = a / (np.linalg.norm(a) + 1e-9)
        b = np.cross(d, a)
        P, st = [o], [(0, 0)]
        for h, r in ((.12, .85), (.66, 1.)):
            for k in range(6):
                f = k * math.pi / 3
                P.append(o + d * length * h + (a * math.cos(f) + b * math.sin(f)) * radius * r)
                st.append((h, k / 6))
        P.append(o + d * length + a * radius * .15)
        st.append((1, 0))
        faces = []
        for k in range(6):
            n = (k + 1) % 6
            faces += [(0, 1 + k, 1 + n), (1 + k, 1 + n, 7 + n, 7 + k), (7 + k, 7 + n, 13)]
        mid = o + d * length * .5
        return self.facets(np.array(P), faces, st, 1, 1, lambda c, s: c - mid)

    def column(self, length, radius):
        """rough hexagonal crystal; only its facets are used, to time the flakes that close it"""
        d = np.array([0, 1., 0])
        a = unit(np.cross(d, [.2, .1, 1.]))
        b = np.cross(d, a)
        P, st = [-d * length * .5], [(0, 0)]
        for h, r in ((.24, .80), (.47, 1.), (.74, .78)):
            for k in range(6):
                f, q = math.radians(60) * k + .35, r * (1 + .10 * self.rng.normal())
                y = d * length * (h - .5 + self.rng.uniform(-.03, .03))
                P.append(y + (a * math.cos(f) + b * math.sin(f)) * radius * q)
                st.append((h * .6, 0))
        P.append(d * length * .5 + a * radius * .12)
        st.append((.75, 0))
        faces = []
        for k in range(6):
            n = (k + 1) % 6
            faces += [(0, 1 + k, 1 + n), (1 + k, 1 + n, 7 + n, 7 + k),
                      (7 + k, 7 + n, 13 + n, 13 + k), (13 + k, 13 + n, 19)]
        return self.facets(np.array(P), faces, st, 0, 1, lambda c, s: c - d * np.dot(c, d) * .6)


# --------------------------------------------------------------- crystal
def hull_edges(P, use):
    """edges of the convex body bounded by the planes P, each with its outward direction"""
    X = []
    for t in itertools.combinations(use, 3):
        A = P[list(t), :3]
        if abs(np.linalg.det(A)) > 1e-4:
            x = np.linalg.solve(A, P[list(t), 3])
            if (P[:, :3] @ x <= P[:, 3] + 1e-6).all():
                X.append(x)
    X = np.unique(np.round(X, 5), axis=0)
    on, E = np.abs(X @ P[:, :3].T - P[:, 3]) < 1e-3, []
    for i, j in itertools.combinations(range(len(P)), 2):
        q = X[on[:, i] & on[:, j]]
        if len(q) >= 2:
            q = q[np.argsort(q @ np.cross(P[i, :3], P[j, :3]))]
            E.append((q[0], q[-1], unit(P[i, :3] + P[j, :3])))
    return E


def body_planes():
    """main crystal as planes (normal, distance): a column, two pyramids and beveled shoulders"""
    g, P, turn = np.random.default_rng(5), [], .35
    for ny, off, d, jit in ((0., turn, .205, .07), (.46, turn, .61 * .46, .02), (.24, turn + math.pi / 6, .235, .03),
                            (-.52, turn, .61 * .52, .0), (-.30, turn + math.pi / 6, .240, .03)):
        for k in range(6):
            f, c = k * math.pi / 3 + off + g.normal(0, .035), math.sqrt(1 - ny * ny)
            P.append((c * math.cos(f), ny, c * math.sin(f), d * (1 + g.uniform(-jit, jit))))
    return np.array(P)


BODY = body_planes()
NP = len(BODY)


def shard_planes(g):
    """a slim prism; it has as many planes as the body, the unused ones are far away"""
    P = np.tile((0., 1., 0., 9.), (NP, 1))
    for k in range(6):
        f = k * math.pi / 3 + .35 + g.normal(0, .05)
        for o, ny, d in ((0, .0, .205 * g.uniform(.86, 1.10)), (6, .72, .61 * .72 * g.uniform(.90, 1.0)),
                         (18, -.6, .61 * .6)):
            c = math.sqrt(1 - ny * ny)
            P[o + k] = (c * math.cos(f), ny, c * math.sin(f), d)
    return P, hull_edges(P, [*range(12), *range(18, 24)])


def grow_shards():
    g, planes, edges = np.random.default_rng(31), [], hull_edges(BODY, range(NP))
    for az, y, tilt, length, r in SHARDS:
        out, up = np.array([math.cos(az), 0, math.sin(az)]), np.array([0, 1., 0])
        d = unit(out * math.sin(math.radians(tilt)) + up * math.cos(math.radians(tilt)))
        x = unit(np.cross(d, (.3, .2, 1.)))
        R = np.stack([x, d, np.cross(x, d)], 1)
        s = np.array([r / .205, length / LENGTH, r / .205])
        P, E = shard_planes(g)
        c = out * .10 + up * y + d * length * .36
        n = P[:, :3] / s
        k = np.linalg.norm(n, axis=1, keepdims=True)
        n = n / k @ R.T
        planes.append(np.column_stack([n, P[:, 3] / k[:, 0] + n @ c]))
        edges += [(R @ (a * s) + c, R @ (b * s) + c, unit(R @ (m / s))) for a, b, m in E]
    return np.array(planes), edges


SIDES, EDGES = grow_shards()


def buried(p):
    """is the point inside the body or a shard"""
    m = (p @ BODY[:, :3].T < BODY[:, 3] - .002).all(1)
    for S in SIDES:
        m |= (p @ S[:, :3].T < S[:, 3] - .002).all(1)
    return m


def rime(g, count=2200):
    """short feathery needles growing out of the edges"""
    S = []
    while len(S) < count:
        a, b, n = EDGES[g.integers(len(EDGES))]
        p = a + (b - a) * g.random()
        if buried(p[None] + n * .004)[0] or g.random() > .25 + .75 * np.clip(p[1] + .45, 0, 1):
            continue
        d = unit(n + (0, .55, 0) + g.normal(0, .28, 3))
        S.append((p, p + d * (.005 + .017 * g.random() ** 2)))
    return S


# --------------------------------------------------------------- where the grains sit
def on_mesh(g, T, n, rim=0.):
    """n random points on triangles; the share `rim` is pulled toward the edges"""
    P = np.stack([T[:, 0:3], T[:, 4:7], T[:, 8:11]], 1)
    st = np.stack([T[:, 16:18], T[:, 18:20], T[:, 20:22]], 1)
    area = np.linalg.norm(np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]), axis=1)
    i, w = g.choice(len(T), n, p=area / area.sum()), g.dirichlet((1, 1, 1), n)
    if rim:
        m = g.random(n) < rim
        w[m, 0] *= g.random(m.sum()) ** 9
        w /= w.sum(1, keepdims=True)
    return (P[i] * w[..., None]).sum(1), (st[i] * w[..., None]).sum(1), i


def on_lines(g, S, n, spread):
    A, B = np.array([s[0] for s in S]), np.array([s[1] for s in S])
    size = np.linalg.norm(B - A, axis=1)
    k = g.choice(len(S), n, p=size / size.sum())
    return A[k] + (B - A)[k] * g.random((n, 1)) + g.normal(0, spread, (n, 3)), k


def in_bud(g, n):
    """the glowing bud inside the crystal: three closed layers of petals (same shape as bud() in GEM)"""
    h, k, f = g.random(n), g.integers(0, 3, n), g.uniform(0, 2 * math.pi, n)
    r = .100 * np.array([1, .70, .40])[k] * np.sin(np.pi * h ** .62) ** .8
    return np.stack([r * np.cos(f), -.29 + h * np.array([.40, .44, .47])[k], r * np.sin(f)], 1)


def on_crystal(g, n, needles):
    """points on the visible edges (90%) and the rime (10%), with normals; rime normals are longer than .9"""
    few = int(n * .10)
    p1, k = on_lines(g, EDGES, n * 2, .0010)
    keep = np.where(~buried(p1))[0][:n - few]
    p1, k = p1[keep], k[keep]
    p2, _ = on_lines(g, needles, n - len(p1), .0006)
    n1 = np.array([e[2] for e in EDGES])[k] * .8
    n2 = g.normal(0, 1, (len(p2), 3))
    n2 = n2 / np.linalg.norm(n2, axis=1, keepdims=True) * 1.15
    o = g.permutation(n)
    return np.concatenate([p1, p2])[o], np.concatenate([n1, n2])[o]


def make_grains(flower):
    """every grain has a place on the flower and another one on the crystal"""
    g, needles = np.random.default_rng(3), rime(np.random.default_rng(9))
    rows, normals, goals = [], [], []
    for p, m in enumerate(flower.parts):
        hot = m["kind"] == "heart"
        n = HEART_GRAINS if hot else PETAL_GRAINS
        T = flower.tris[m["first"]:m["first"] + m["count"]]
        if not hot:
            T = T[T[:, 22] > .5]
        q, st, i = on_mesh(g, T, n)
        on_mesh(g, flower.crystal, n, 0. if hot else .74)      # unused, keeps the random sequence of the video
        if hot:
            goal, gn, rank = in_bud(g, n), np.tile((0., 1., 0.), (n, 1)), g.random(n) * .25
        else:
            goal, gn = on_crystal(g, n, needles)
            rank = np.zeros(n)
            goals.append(goal[:4000])
        free = T_FREE + m["free"] + (1 - st[:, 0]) * .6 \
            + .10 * np.sin(st[:, 0] * 17 + p * 2.1) * np.cos(st[:, 1] * 5 + p)
        rows.append(np.column_stack([q, np.full(n, p), st, g.random((n, 2)), goal, rank,
                                     np.full(n, hot), free, np.full(n, m["born"]), np.zeros(n)]))
        normals.append(np.hstack([T[i, 12:15], gn]))
    return np.concatenate(rows).astype("f4"), np.concatenate(normals).astype("f4"), np.concatenate(goals), g


def make_frost(g, segments):
    """grains along the frost branches plus a thin haze around the flower"""
    out = []
    for s in segments:
        size = np.hypot(s[2] - s[0], s[3] - s[1])
        n = int(FROST_GRAINS * size / .25) + 20
        f = g.random(n)
        spread = np.where(g.random(n) < .75, .0028, .013)[:, None]
        out.append(np.column_stack([s[:2] + (s[2:4] - s[:2]) * f[:, None] + g.normal(0, 1, (n, 2)) * spread,
                                    s[4] + f * size, np.full(n, s[5]), g.random((n, 2))]))
    n = Q["haze"]
    r, f = 1.9 * g.random(n) ** .75, g.uniform(0, 2 * np.pi, n)
    out.append(np.column_stack([r * np.cos(f), r * np.sin(f), r * 1.05 + .1, np.full(n, 9.), g.random((n, 2))]))
    return np.concatenate(out).astype("f4")


def make_field():
    """(x, z, size, turn, born, free, tint, 0) per flower, and a shuffled order to thin out the grains"""
    g, P, tries = np.random.default_rng(12), [], 0
    order = g.permutation(17 * PETAL_GRAINS + 11 * HEART_GRAINS)
    while len(P) < sum(n for n, _ in FIELD) and tries < 200000:
        tries += 1
        r = 2.3 + 25 * g.random() ** .72
        a = g.normal(0, .62) if r > 6 else g.uniform(-2.0, 2.0)
        x, z, s = r * math.sin(a), -r * math.cos(a), g.uniform(.30, .82) * (1 if r > 3.2 else .62)
        if z > -.3 and abs(x) < 1.9:
            continue
        if all(math.hypot(x - q[0], z - q[1]) > 1.02 * (s + q[2]) for q in P) and math.hypot(x, z) > 1.25 + s:
            P.append((x, z, s, g.uniform(0, 6.28)))
    P = np.array(sorted(P, key=lambda q: math.hypot(q[0], q[1] - 5)))
    R = np.hypot(P[:, 0], P[:, 1])
    born = wave(R, BEATS[0] + .12) + g.uniform(0, .12, len(P))
    free = 9.35 + HOLD + .75 * (1 - R / R.max()) + g.uniform(0, .25, len(P))
    turns = P[:, 3].copy()
    P[:, 3] = np.cos(turns)
    return np.column_stack([P, born, free, g.random(len(P)), np.sin(turns)]).astype("f4"), order


class Flakes:
    """six-armed snowflakes: some leave the petals and return to the crystal, some splash on impact"""

    def __init__(self, flower, goals):
        g, cols = np.random.default_rng(4), []
        for p, m in enumerate(flower.parts):
            T = flower.tris[m["first"]:m["first"] + m["count"]]
            if m["kind"] == "heart":
                k, w = g.integers(0, len(T), 9), g.dirichlet((1, 1, 1), 9)
                rim = np.zeros(9, bool)
            else:
                T = T[T[:, 22] > .5]
            pos = np.stack([T[:, 0:3], T[:, 4:7], T[:, 8:11]], 1)
            st = np.stack([T[:, 16:18], T[:, 18:20], T[:, 20:22]], 1)
            if m["kind"] == "petal":
                area = np.linalg.norm(np.cross(pos[:, 1] - pos[:, 0], pos[:, 2] - pos[:, 0]), axis=1)
                k, w = g.choice(len(T), 4000, p=area / area.sum()), g.dirichlet((1, 1, 1), 4000)
            q, s = (pos[k] * w[..., None]).sum(1), (st[k] * w[..., None]).sum(1)
            if m["kind"] == "petal":                # evenly spaced, the rim first so the outline stays readable
                edge, got, rim = np.abs(s[:, 1]) > .90, [], []
                for want, gap in ((True, .021), (False, .050)):
                    for i in np.where(edge == want)[0]:
                        if not got or np.min(((q[got] - q[i]) ** 2).sum(1)) > gap * gap:
                            got.append(i)
                            rim.append(want)
                q, s, rim = q[got], s[got], np.array(rim)
            u = g.random(len(q))
            size = np.where(rim, np.select([u < .012, u < .05, u < .14], [42, 28, 18]),
                            np.select([u < .003, u < .015, u < .05], [42, 28, 18]))
            if m["kind"] == "heart":
                size[:] = 0
            g.random(len(q))                        # unused, keeps the random sequence of the video
            free = (1 - s[:, 0]) * .6 + .10 * np.sin(s[:, 0] * 17 + p * 2.1) * np.cos(s[:, 1] * 5 + p)
            cols.append((q, T_FREE + m["free"] + free, size))
        self.p, self.born, self.size = (np.concatenate(c) for c in zip(*cols))
        hot = np.concatenate([np.full(len(c[0]), m["kind"] == "heart") for c, m in zip(cols, flower.parts)])
        n, C = len(self.p), flower.crystal
        self.drift = (self.p - (0, .15, 0)) * .045 + g.normal(0, .008, (n, 3)) + (0, .025, 0)
        _, _, k = on_mesh(g, C, n)
        order = np.where(hot, 0, C[k, 7])           # the crystal closes facet by facet
        self.land = 13.45 + HOLD + (T_WHOLE - (13.45 + HOLD)) * order - .30 * g.random(n)
        self.start = np.maximum(T_GATHER + .5 * g.random(n) * (order > 0), self.land - g.uniform(1.1, 1.6, n))
        on_mesh(g, C, 14)                           # these two as well
        g.normal(0, .22, (14, 3))
        # the splash of the impact
        a, r = g.uniform(0, 2 * np.pi, 46), g.uniform(.5, 1.7, 46)
        self.v = np.stack([np.cos(a) * r, g.uniform(1.2, 3.1, 46), np.sin(a) * r], -1)
        self.big = g.choice([1, 1, 3, 3, 5], 46) > 1
        # places on the crystal, and 14 late flakes that still arrive while it falls
        g = np.random.default_rng(6)
        self.goal = goals[g.integers(0, len(goals), n)]
        self.late = goals[g.integers(0, len(goals), 14)]
        self.far = self.late * (3.2, .4, 3.2) + g.normal(0, .22, (14, 3)) + (0, .35, 0)
        self.when = np.linspace(-.35, .30, 14)
        g = np.random.default_rng(8)
        self.rot, self.spin = g.uniform(0, 6.28, n), g.uniform(-1.2, 1.2, n)
        few = np.random.default_rng(17).random(n) < .5
        self.on = (self.size > 18) | (self.size == 18) & (self.spin > .2)
        self.on &= ~few


# --------------------------------------------------------------- shaders
# Uniforms used by most of them: EYE, CW_, CU, CV camera position, forward, right, up | ASP, TF, SHY
# aspect, field of view, picture shift | T seconds | CC, CR crystal center and rotation | HP, HI heart
# position and brightness | BA, PH heartbeat strength and phase | RING, RA radius and strength of the
# ring on the ice | A, LOW, WARM northern lights, night sky, cabin window | MIR reflection strength.
NOISE = '''
float h2(vec2 p) {
    vec3 q = fract(vec3(p.xyx)*.1031);
    q += dot(q, q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
}
float vn(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.-2.*f);
    return mix(mix(h2(i), h2(i+vec2(1, 0)), f.x), mix(h2(i+vec2(0, 1)), h2(i+vec2(1, 1)), f.x), f.y);
}
'''

QUAD = '''#version 430
out vec2 uv;
void main() {
    vec2 p = vec2(gl_VertexID&1, gl_VertexID>>1)*2.;
    uv = p;
    gl_Position = vec4(p*2.-1., 0, 1);
}
'''

# Grains for crystal (MODE 0) and main flower (MODE 1).
# Field flowers use dedicated slim FIELD_GRAIN_VS (no PL[30], no hidden(), 36% smaller vertex stride).
GRAIN_VS = '''#version 430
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
uniform float WGT, SOL, OPN, GAIN, PSIZE, TFREE, TGATHER;
uniform vec4 PL[@NP@];
float hidden(vec3 p) {
    vec3 e = transpose(CR)*(EYE-CC), d = p-e;
    float a = 0., b = 1.;
    for (int i = 0; i<@NP@; i++) {
        float s = dot(PL[i].xyz, d), h = PL[i].w-dot(PL[i].xyz, e);
        if (s<0.) a = max(a, h/s);
        else b = min(b, h/max(s, 1e-6));
    }
    return smoothstep(.0, .004, min(b, .997)-a);
}
const vec3 KEY = normalize(vec3(-.55, .75, .50));
const vec3 RIM_L = vec3(.75, .35, -.55);
float pow64(float x) { x *= x; x *= x; x *= x; x *= x; x *= x; return x * x; }
vec3 shine(vec3 C, vec3 N, vec3 P, float k) {
    vec3 v = normalize(EYE-P);
    float f = 1.-abs(dot(N, v)), f2 = f*f;
    float g = pow64(abs(dot(N, normalize(v+KEY))));
    float h0 = abs(dot(N, normalize(v+RIM_L)));
    float h = h0*h0; h *= h; h *= h; h *= h; h = h*h*h*h0;
    vec3 L = C*(.62+1.25*f2)*mix(vec3(1), vec3(1.18, .84, 1.22), f2*f*.7);
    L += (g*vec3(.55, .95, 1.2)+h*vec3(.45, .40, 1.1)*.8)*.075;
    return mix(C, L, k);
}
out vec3 col;
const float PI = 3.14159265;
void main() {
    bool hot = e.x>.5;
    bool early = T<6.;
    vec3 P = vec3(0), C = vec3(0), g = vec3(0), ice = vec3(0);
    float ax = 0., sd = 0., rk = 0.;
    bool fr = false;
    if (MODE == 0 || (early && hot) || T > TGATHER - .1) {
        if (MODE == 0 && hot && T>.62) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        ax = length(c.xz);
        fr = length(n2)>.9;
        rk = hot ? c.w : .10+.40*(c.y/1.22+.5)+.85*max(ax-.20, 0.)+.16*b.w+(fr ? .12 : 0.);
        g = CR*c.xyz+CC;
        ice = (hot ? vec3(1.6, .80, .34)*.062*(.45+.55*HI) : vec3(.27, .70, 1.16)*.0185);
        if (!hot) ice = mix(ice*.9, shine(ice, CR*normalize(n2), g, 1.), .8)*length(n2);
        sd = smoothstep(.10, -.06, c.y-SOL);
        if (hot) ice *= 1.-sd;
        else ice *= fr ? .42 : mix(1.15, .10, sd);
        if (!hot && sd>0. && MIR == 0.) ice *= 1.-.86*sd*hidden(c.xyz);
        if (hot) {
            float w = abs(fract(atan(c.z, c.x)/6.2831853*6.)-.5)*2.;
            float e1 = (w-1.)/.13, e2 = w/.10, e3 = (c.y+.16)/.09;
            ice *= .10+1.05*exp(-e1*e1)+.42*exp(-e2*e2)+.75*exp(-e3*e3);
        }
        if (early && OPN>0. && !hot) {
            vec3 j = vec3(sin(b.z*91.7), cos(b.w*77.3), sin((b.z+b.w)*53.1)), u = normalize(vec3(c.x, .12, c.z));
            float f24 = fract(b.z*37.17+b.w*11.3);
            f24 *= f24; f24 *= f24; f24 *= f24; f24 = f24*f24*f24;
            float st = .10+18.*f24;
            g += (CR*u*(.10+.30*b.z)+j*.07+vec3(0, .10*b.w, 0))*OPN;
            ice *= (ax>.215 || fr ? 1.-smoothstep(0., .18, OPN) : 1.)*mix(1., st, smoothstep(0., .35, OPN))
                *(1.-smoothstep(.35, 1., OPN));
        }
        P = g; C = ice;
    }
    if (MODE == 1) {
        int p = int(a.w);
        vec4 m0 = uPose[p*3], m1 = uPose[p*3+1], m2 = uPose[p*3+2];
        vec3 q = a.xyz-vec3(m0.w, m1.w, m2.w);
        q = q.x*m0.xyz+q.y*m1.xyz+q.z*m2.xyz;
        float s = b.x, u = abs(b.y), left, B = 0.;
        float r = length(q-HP);
        vec3 N = n1.x*m0.xyz+n1.y*m1.xyz+n1.z*m2.xyz;
        if (hot && early) {
            left = 1.;
            C = vec3(1.6, .80, .34)*.034*HI;
        } else if (hot) {
            left = GROW-e.z-s;
            C = vec3(1.6, .80, .34)*.034*HI;
        } else {
            float near = min(u, min(abs(u-.55), .5));
            left = GROW-e.z-(.72*s+.55*near);
            if (left<0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
            float um = 1.-u, sm = 1.-s;
            float rib = exp(-near*near*769.23), rim = exp(-um*um*277.78)+exp(-sm*sm*400.),
                wm = exp(-r*r*20.);
            B = .075+.80*rib+1.75*rim+2.2*exp(-left*33.33);
            C = mix(mix(vec3(.07, .24, .98), vec3(.40, .84, 1.12), s), vec3(1.5, .66, .25)*.75, wm)*B
                *(1.+.55*HI*exp(-r*2.857))*.27;
        }
        if (left<0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        if (BA>.001) {
            float eb = (r-PH*1.55)/.14;
            float sh = BA*exp(-eb*eb);
            q += normalize(q-HP+1e-4)*sh*.030;
            C *= 1.+1.5*sh;
        }
        float age = T-e.y, solid = 1.-clamp(age/.3, 0., 1.);
        if (age>0.) {
            float k = 1.-exp(-age/.30);
            vec3 o = q-vec3(0, .15, 0);
            vec3 j = vec3(sin(b.z*91.7), cos(b.w*77.3), sin((b.z+b.w)*53.1));
            q += k*(o*.045+vec3(0, .025, 0)+j*(.010+.045*b.z*b.z*b.z));
            float star = .035+30.*pow(fract(b.z*37.17+b.w*11.3), 48.);
            vec3 loose = hot ? C*star*1.6 : star*mix(vec3(.16, .42, 1.05), vec3(.62, .92, 1.12), b.w)
                *(.030+.20*min(B, 1.6)*.62);
            C = mix(C, loose, k)*(1.+1.6*exp(-age/.07));
        }
        P = q;
        C *= hot && early ? 1.-smoothstep(2.3, 3.1, T) : smoothstep(0., .12, age);
        C *= pow(WGT, 1.6)*GAIN;
        if (!hot) C = shine(C, N, P, solid);
        if (early && hot) {
            float k = smoothstep(1.25+.5*b.w, 2.35+.6*b.w, T);
            P = mix(g, q, k);
            C = mix(ice*(1.15+.35*sin(T*5.)), C, k);
        }
        if (T > TGATHER - .1) {
            float t1 = mix(TGATHER+1.3, TGATHER+2.95, rk)-.25*b.z, t0 = max(TGATHER+.45*b.w, t1-1.35-.35*b.w),
                x = clamp((T-t0)/(t1-t0), 0., 1.);
            if (x>0.) {
                float k = x*x*x*(x*(6.*x-15.)+10.);
                vec3 A = q-CC, G = g-CC;
                float ra = length(A.xz), rb = length(G.xz), fa = atan(A.z, A.x), fb = atan(G.z, G.x);
                float f = fa+(mod(fb-fa+PI, 2.*PI)-PI)*k+1.1*sin(PI*k), R = mix(ra, rb, k);
                P = vec3(CC.x+R*cos(f), mix(q.y, g.y, k), CC.z+R*sin(f));
                if (x >= 1.) {
                    if (!hot && sd > .95 && MIR == 0. && hidden(c.xyz) > .95) {
                        gl_Position = vec4(9.); gl_PointSize = 0.; return;
                    }
                    P = g;
                }
                float ex = (x-1.)/.05;
                C = mix(C, ice, smoothstep(.72, 1., x))*(1.+.9*exp(-ex*ex)*step(x, .9999));
            }
        }
    }
    if (P.y<-.02) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    if (MODE == 0) C *= GAIN;
    if (MIR>0.) {
        P.y = -.04-P.y;
        P.xz += (b.zw-.5)*.035*(-P.y);
        C *= MIR*exp(P.y*.75);
    }
    if (C.r+C.g+C.b < .0004) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    vec3 d = P-EYE;
    float z = dot(d, CW_);
    float x = dot(d, CU)/(ASP*TF);
    if (z < .35 || abs(x) > z*1.12) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    gl_Position = vec4(x/z, dot(d, CV)/z/TF+SHY, 0, 1);
    if (MODE == 0 && !hot && sd > .95 && MIR == 0. && hidden(c.xyz) > .95) {
        gl_Position = vec4(9.); gl_PointSize = 0.; return;
    }
    gl_PointSize = PSIZE;
    col = C;
}
'''.replace("@NP@", str(NP))

# Dedicated slim vertex shader strictly for field flowers (MODE 2):
# Zero PL[30], zero hidden(), zero cos/sin, 56-byte vertex stride, uPose constant cache!
FIELD_GRAIN_VS = '''#version 430
in vec4 a;
in vec4 b;
in vec3 e;
in vec3 n1;
layout(std430, binding = 4) buffer B4 {
    vec4 F[];
};
uniform vec4 uPose[84];
uniform vec3 EYE, CW_, CU, CV;
uniform float T, ASP, TF, SHY, MIR, RING, WGT, PSIZE, TFREE;
uniform int BASE;
const vec3 KEY = normalize(vec3(-.55, .75, .50));
const vec3 RIM_L = vec3(.75, .35, -.55);
float pow64(float x) { x *= x; x *= x; x *= x; x *= x; x *= x; return x * x; }
vec3 shine(vec3 C, vec3 N, vec3 P, float k) {
    vec3 v = normalize(EYE-P);
    float f = 1.-abs(dot(N, v)), f2 = f*f;
    float g = pow64(abs(dot(N, normalize(v+KEY))));
    float h0 = abs(dot(N, normalize(v+RIM_L)));
    float h = h0*h0; h *= h; h *= h; h *= h; h = h*h*h*h0;
    vec3 L = C*(.62+1.25*f2)*mix(vec3(1), vec3(1.18, .84, 1.22), f2*f*.7);
    L += (g*vec3(.55, .95, 1.2)+h*vec3(.45, .40, 1.1)*.8)*.075;
    return mix(C, L, k);
}
out vec3 col;
void main() {
    int k = BASE+gl_InstanceID;
    vec4 f0 = F[k*2];
    vec3 fRoot = vec3(f0.x, .2, f0.y) - EYE;
    float fz = dot(fRoot, CW_);
    if (fz < -.8 || abs(dot(fRoot, CU)) / (ASP * TF) > max(fz, .5) * 1.18 + f0.z * 1.65) {
        gl_Position = vec4(9.); gl_PointSize = 0.; return;
    }
    vec4 f1 = F[k*2+1];
    float x = (T-f1.x)/1.75;
    if (x<0. || T-f1.y>5.4 || T-f1.y+TFREE-e.y<=0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    x = min(x, 1.);
    float gw = 2.25*x*(1.6-.6*x);
    bool hot = e.x>.5;
    int p = int(a.w);
    vec4 m0 = uPose[p*3], m1 = uPose[p*3+1], m2 = uPose[p*3+2];
    vec3 q = a.xyz-vec3(m0.w, m1.w, m2.w);
    q = q.x*m0.xyz+q.y*m1.xyz+q.z*m2.xyz;
    float s = b.x, u = abs(b.y), left, B = 0.;
    float r = length(q-vec3(0, .24, 0));
    vec3 C;
    if (hot) {
        left = gw-e.z-s;
        if (left<0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        C = vec3(1.6, .80, .34)*.0323;
    } else {
        float near = min(u, min(abs(u-.55), .5));
        left = gw-e.z-(.72*s+.55*near);
        if (left<0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
        float um = 1.-u, sm = 1.-s;
        float rib = exp(-near*near*769.23), rim = exp(-um*um*277.78)+exp(-sm*sm*400.),
            wm = exp(-r*r*20.);
        B = .075+.80*rib+1.75*rim+2.2*exp(-left*33.33);
        C = mix(mix(vec3(.07, .24, .98), vec3(.40, .84, 1.12), s), vec3(1.5, .66, .25)*.75, wm)*B
            *(1.+.5225*exp(-r*2.857))*.27;
    }
    float PS = PSIZE;
    float age = T - f1.y + TFREE - e.y, solid = 1. - clamp(age / .3, 0., 1.);
    if (age <= 0.) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    if (age>0.) {
        float kk = 1.-exp(-age/.30);
        vec3 o = q-vec3(0, .15, 0);
        vec3 j = vec3(sin(b.z*91.7), cos(b.w*77.3), sin((b.z+b.w)*53.1));
        q += kk*(o*.045+vec3(0, .025, 0)+j*(.010+.045*b.z*b.z*b.z));
        float star = .035+30.*pow(fract(b.z*37.17+b.w*11.3), 48.);
        vec3 loose = hot ? C*star*1.6 : star*mix(vec3(.16, .42, 1.05), vec3(.62, .92, 1.12), b.w)
            *(.030+.20*min(B, 1.6)*.62);
        C = mix(C, loose, kk)*(1.+1.6*exp(-age/.07));
    }
    C *= smoothstep(0., .12, age);
    float cy = f0.w, sy = f1.w;
    mat3 Y = mat3(cy, 0, -sy, 0, 1, 0, sy, 0, cy);
    vec3 P = Y*q*f0.z+vec3(f0.x, 0, f0.y);
    float R = length(f0.xy);
    float gap = exp(-f0.x*f0.x/1.1)*exp(-max(-f0.y-2., 0.)/5.);
    vec3 tint = mix(vec3(.76, 1.02, 1.10), vec3(1.04, .98, 1.06), f1.z);
    float rw_ = RING > 0. ? (R-RING)/(.5+.10*R) : 99.;
    C *= tint*mix(.60, .40, smoothstep(4., 22., R))*(1.-.62*gap)*(1.+(T>7.6 ? .9 : 2.)*exp(-rw_*rw_));
    if (age>0.) {
        P += vec3(sin(age*1.3+b.z*20.)*.10*age, (.16+.46*b.w)*(age-(1.-exp(-1.3*age))/1.3),
            cos(age*1.1+b.w*20.)*.10*age);
        float life = 2.5+2.7*fract(b.z*7.31+b.w*3.17);
        C *= (1.15+.55*exp(-age/.35))*(1.-smoothstep(life-1.3, life, age));
        float big = step(.62, fract(b.z*13.7+b.w*5.1)), lo = min(age/.8, 1.);
        C *= mix(1., big*1.55, lo);
        PS = mix(PSIZE, PSIZE*1.55, lo*big);
    }
    if (P.y<-.02) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    float zz = dot(P-EYE, CW_);
    if (zz<.8) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    float wt = WGT*f0.z*f0.z*17./(zz*zz)*exp(-max(zz-7., 0.)/20.)*smoothstep(.8, 3.2, zz);
    if (!hot && zz < 14.) {
        vec3 N = Y*(n1.x*m0.xyz+n1.y*m1.xyz+n1.z*m2.xyz);
        C = mix(C, shine(C, N, P, solid), .8);
    }
    C *= wt;
    if (MIR>0.) {
        P.y = -.04-P.y;
        P.xz += (b.zw-.5)*.035*(-P.y);
        C *= MIR*exp(P.y*.4);
    }
    if (C.r+C.g+C.b < .0004) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    vec3 d = P-EYE;
    float z = dot(d, CW_);
    float xp = dot(d, CU)/(ASP*TF);
    if (z < .35 || abs(xp) > z*1.12) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    gl_Position = vec4(xp/z, dot(d, CV)/z/TF+SHY, 0, 1);
    gl_PointSize = PS;
    col = C;
}
'''

GRAIN_FS = '''#version 430
in vec3 col;
out vec4 o;
void main() {
    vec2 p = (gl_PointCoord-.5)*3.4;
    o = vec4(col*exp(-dot(p, p)*.95)*.46, 1.);
}
'''

FROST_VS = '''#version 430
in vec4 a;
in vec2 b;
uniform vec3 EYE, CW_, CU, CV;
uniform float GT, GI, FG, BA, PH, ASP, TF, SHY;
out vec3 col;
void main() {
    float dt = GT-a.z;
    if (dt<0.) {
        gl_Position = vec4(9.);
        gl_PointSize = 0.;
        return;
    }
    float R = length(a.xy), li = GI*.42/(.36+R*R)+.9*BA*exp(-pow((R-PH*2.)/.18, 2.))*(1.-PH),
        hot = FG*exp(-dt/.16);
    col = (vec3(.12, .42, 1.05)*(li+.05)*(1.-.22*a.w)+vec3(.45, .85, 1.1)*hot*1.7)*.125
        *(a.w>8. ? .30*exp(-R*1.3) : 1.);
    vec3 d = vec3(a.x, -.02, a.y)-EYE;
    float z = dot(d, CW_);
    gl_Position = vec4(dot(d, CU)/z/(ASP*TF), dot(d, CV)/z/TF+SHY, 0, 1);
    gl_PointSize = 5.;
}
'''

SNOW_VS = '''#version 430
in vec3 p0;
in vec4 s0;   // size, phaseX, phaseY, phaseZ
in vec4 s1;   // swayX, swayY, turnX, turnY
in float spin;
uniform vec3 EYE, CW_, CU, CV;
uniform vec2 RES;
uniform float T, TEND, TOP, ASP, TF, SHY;
out vec3 col;
flat out vec2 k;
void main() {
    float a = 6.2831853 * T / TEND;
    float py = mod(p0.y - TOP * T / TEND, TOP);
    if (py < 0.) py += TOP;
    vec3 p = vec3(p0.x + s1.x * sin(s1.z * a + s0.y), py, p0.z + s1.y * sin(s1.w * a + s0.z));
    vec3 d = p - EYE;
    float z = dot(d, CW_);
    if (z <= .7) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    float x = ((dot(d, CU) / z) / (ASP * TF) + 1.) * (RES.x * .5);
    float y = (1. - (dot(d, CV) / z) / TF - SHY) * (RES.y * .5);
    if (x < -40. || x > RES.x + 40. || y < -40. || y > RES.y + 40.) {
        gl_Position = vec4(9.); gl_PointSize = 0.; return;
    }
    float size = s0.x * 5. / z;
    float al = .50 * clamp((z - .7) / .9, 0., 1.) * pow(clamp(size / 5., .10, 1.), 1.3);
    al *= clamp(py / .25, 0., 1.) * clamp((TOP - py) / .8, 0., 1.);
    if (size > 16.) al *= clamp(1.5 - size / 60., .35, 1.);
    float sz = min(size, 30.);
    gl_Position = vec4(x / (RES.x * .5) - 1., 1. - y / (RES.y * .5), 0., 1.);
    gl_PointSize = sz < 9. ? max(sz, 2.5) + 1. : sz + 2.;
    k = vec2(s0.w + spin * a, sz);
    col = vec3(.45, .75, 1.) * al;
}
'''

FF_VS = '''#version 430
in vec4 p0;   // x, y, z, spd
in vec3 s0;   // ph0, ph1, size
in vec3 fc;   // color
uniform vec3 EYE, CW_, CU, CV;
uniform vec2 RES;
uniform float T, ENV, ASP, TF, SHY;
out vec3 col;
flat out vec2 k;
void main() {
    float py = mod(p0.y + p0.w * T, 3.8);
    vec3 p = vec3(p0.x + .28 * sin(T * .65 + s0.x), py, p0.z + .22 * cos(T * .52 + s0.y));
    vec3 d = p - EYE;
    float z = dot(d, CW_);
    if (z <= .9) { gl_Position = vec4(9.); gl_PointSize = 0.; return; }
    float x = ((dot(d, CU) / z) / (ASP * TF) + 1.) * (RES.x * .5);
    float y = (1. - (dot(d, CV) / z) / TF - SHY) * (RES.y * .5);
    if (x < -30. || x > RES.x + 30. || y < -30. || y > RES.y + 30.) {
        gl_Position = vec4(9.); gl_PointSize = 0.; return;
    }
    float s = .5 + .5 * sin(T * 2.4 + s0.x * 3.);
    float tw = .35 + .65 * s * s;
    float hf = clamp(py / .45, 0., 1.) * clamp((3.8 - py) / .7, 0., 1.);
    float sz = min(s0.z * 5. / z, 8.8);
    gl_Position = vec4(x / (RES.x * .5) - 1., 1. - y / (RES.y * .5), 0., 1.);
    gl_PointSize = max(sz, 2.5) + 1.;
    k = vec2(0., sz);
    col = fc * (ENV * tw * hf * .85);
}
'''

SPRITE_VS = '''#version 430
in vec4 a;
in vec4 b;
uniform vec2 RES;
out vec3 col;
flat out vec2 k;
void main() {
    gl_Position = vec4(a.x/(RES.x*.5)-1., 1.-a.y/(RES.y*.5), 0, 1);
    gl_PointSize = a.z < 9. ? max(a.z, 2.5)+1. : a.z+2.;
    k = vec2(a.w, a.z);
    col = b.rgb*(b.a);
}
'''

SPRITE_FS = '''#version 430
in vec3 col;
flat in vec2 k;
out vec4 o;
float ln(vec2 p, vec2 a, vec2 b) {
    vec2 d = b-a;
    return length(p-a-d*clamp(dot(p-a, d)/dot(d, d), 0., 1.));
}
void main() {
    float sz = k.y < 9. ? max(k.y, 2.5)+1. : k.y+2.;
    vec2 p = (gl_PointCoord-.5)*sz;
    if (k.y<9.) {
        float r = max(k.y*.28, .9);
        o = vec4(col*exp(-dot(p, p)/(r*r)), 1);
        return;
    }
    float R = k.y*.5, f = atan(p.y, p.x)+k.x, r = length(p);
    f = abs(mod(f+.5235988, 1.0471976)-.5235988);
    vec2 q = vec2(cos(f), sin(f))*r/R;
    // one of six mirrored arms with two pairs of twigs
    float d = min(ln(q, vec2(0), vec2(.95, 0)), min(ln(q, vec2(.36, 0), vec2(.52, .27)),
        ln(q, vec2(.64, 0), vec2(.76, .20))))*R;
    o = vec4(col*(exp(-d*d/.55)+.06*exp(-r*r/(R*R*.25))), 1);
}
'''

# Solid ice petals.
ICE_VS = '''#version 430
struct Tri {
    vec4 a, b, c, n, st, s2, na, nb, nc;
};
layout(std430, binding = 0) buffer B0 {
    Tri TR[];
};
layout(std430, binding = 4) buffer B4 {
    vec4 F[];
};
layout(std430, binding = 5) buffer B5 {
    ivec2 ORD[];
};
layout(std430, binding = 6) buffer B6 {
    vec4 PT[];
};
uniform vec4 uPose[84];
uniform vec3 EYE, CW_, CU, CV, HP;
uniform float ASP, TF, SHY, T, GROW, BA, PH, HI, MIR, RING, TFREE;
uniform int FIRST;
out vec3 P, N, Nf, Q;
out vec2 su;
flat out vec4 inf;
flat out vec4 lit;
flat out float pt;
void main() {
    ivec2 o = ORD[FIRST+gl_InstanceID];
    vec4 pp = PT[o.y];
    int k = gl_VertexID/3, v = gl_VertexID%3;
    gl_Position = vec4(9, 9, 9, 1);
    if (float(k) >= pp.y) return;
    vec4 f0 = vec4(0, 0, 1, 1), f1 = vec4(0);
    float gw = GROW, TT = T, hi = HI, ba = BA;
    vec3 hp = HP;
    lit = vec4(1, 1, 1, -99);
    // x < 0 is the main flower, otherwise a flower of the field
    if (o.x >= 0) {
        f1 = F[o.x*2+1];
        float w = (T-f1.x)/1.75;
        if (w<0. || T-f1.y>3.) return;
        w = min(w, 1.);
        gw = 2.25*w*(1.6-.6*w);
        TT = T-f1.y+TFREE;
        hp = vec3(0, .24, 0);
        ba = 0.;
        hi = .95;
    }
    Tri t = TR[int(pp.x)+k];
    vec3 x = v == 0 ? t.a.xyz : v == 1 ? t.b.xyz : t.c.xyz, n = v == 0 ? t.na.xyz : v == 1
        ? t.nb.xyz : t.nc.xyz;
    su = v == 0 ? t.st.xy : v == 1 ? t.st.zw : t.s2.xy;
    int p = o.y;
    vec4 m0 = uPose[p*3], m1 = uPose[p*3+1], m2 = uPose[p*3+2];
    vec3 a = m0.xyz, b = m1.xyz, c = m2.xyz, q = x-vec3(m0.w, m1.w, m2.w);
    q = q.x*a+q.y*b+q.z*c;
    n = n.x*a+n.y*b+n.z*c;
    vec3 nf = t.n.x*a+t.n.y*b+t.n.z*c;
    bool hot = p >= 17;
    float r = length(q-hp);
    Q = q;
    if (ba > .001) {
        float eb = (r-PH*1.55)/.14;
        float sh = ba*exp(-eb*eb);
        q += normalize(q-hp+1e-4)*sh*.030;
    }
    inf = vec4(gw-pp.z, TT-TFREE-pp.w, hot ? 1. : 0., hi);
    if (o.x >= 0) {
        f0 = F[o.x*2];
        float cy = f0.w, sy = f1.w;
        mat3 Y = mat3(cy, 0, -sy, 0, 1, 0, sy, 0, cy);
        q = Y*q*f0.z+vec3(f0.x, 0, f0.y);
        n = Y*n;
        nf = Y*nf;
        float R = length(f0.xy), gap = exp(-f0.x*f0.x/1.1)*exp(-max(-f0.y-2., 0.)/5.);
        float rw_ = RING > 0. ? (R-RING)/(.5+.10*R) : 99.;
        lit = vec4(mix(vec3(.76, 1.0, 1.08), vec3(1.0, .98, 1.04), f1.z)*mix(.80, .50, smoothstep(4., 22., R))
            *(1.-.45*gap)*(1.+(T>7.6 ? .7 : 1.3)*exp(-rw_*rw_)), clamp((RING-R)/(.5+.10*R),
            -50., 50.));
    }
    P = q;
    N = n;
    Nf = nf;
    pt = float(p);
    if (MIR>0.) q.y = -.04-q.y;
    vec3 d = q-EYE;
    float z = dot(d, CW_);
    if (z<.5) return;
    gl_Position = vec4(dot(d, CU)/(ASP*TF), dot(d, CV)/TF+SHY*z, 0., z);
}
'''

ICE_FS = '''#version 430
in vec3 P, N, Nf, Q;
in vec2 su;
flat in vec4 inf;
flat in vec4 lit;
flat in float pt;
out vec4 o;
uniform vec3 EYE, HP;
uniform float T, MIR, A, LOW, BA, PH;
@NOISE@
const vec3 KEY = normalize(vec3(-.55, .75, .50));
vec3 env(vec3 r) {
    vec3 c = mix(vec3(.004, .010, .028), vec3(.020, .050, .115), smoothstep(-.2, .9, r.y));
    c += vec3(.9, 1.25, 1.6)*smoothstep(.90, .985, dot(r, KEY))+vec3(.20, .42, .80)*smoothstep(.86, .98,
        dot(r, normalize(vec3(.75, .35, .35))));
    c += A*(vec3(.05, .75, .52)*exp(-pow((r.y-.42+.18*sin(r.x*5.))/.16, 2.))+vec3(.42, .16, .75)
        *exp(-pow((r.y-.75)/.16, 2.)))*.75*smoothstep(.5, -.6, r.z);
    return c;
}
void main() {
    vec3 e = P;
    vec3 eye = EYE;
    if (MIR>0.) eye.y = -.04-eye.y;
    vec3 V = normalize(eye-e);
    if (dot(Nf, V) <= 0.) discard;
    bool hot = inf.z>.5;
    float s = su.x, u = abs(su.y), near = min(u, min(abs(u-.55), .5)), left = hot ? inf.x-s : inf.x
        -(.72*s+.55*near);
    float fw = max(fwidth(left), 1e-4);
    if (left<0.) discard;
    float dist = length(P-EYE);
    float age = inf.y-(1.-s)*.6-.10*sin(s*17.+pt*2.1)*cos(su.y*5.+pt);
    float n1 = dist<18. ? vn(vec2(s*26., su.y*9.)+pt*7.) : .5;
    float n2 = dist<14. ? vn(vec2(s*70., su.y*26.)+pt*3.) : .5;
    float n3 = dist<12. ? vn(vec2(s*190., su.y*70.)+pt*5.) : .5;
    // the petal dissolves from the tip to the base
    float keep = 1.-smoothstep(-.02, .26, age+.22*(n2-.5));
    if (keep <= 0.) discard;
    vec3 Nn = normalize(mix(normalize(Nf+1e-6), normalize(N+Nf*1e-3+1e-6), .70)
        +(dist<14. ? .10*(vec3(n1, n2, vn(vec2(s*40., su.y*60.)+pt))-.5) : vec3(0)));
    if (dot(Nn, V)<0.) Nn = normalize(Nn-1.02*dot(Nn, V)*V);
    float cs = clamp(dot(Nn, V), 0., 1.), Fr = .03+.97*pow(1.-cs, 5.);
    vec3 R = reflect(-V, Nn), c;
    float a;
    float r = length(Q-HP);
    float sp = pow(max(dot(R, KEY), 0.), 110.)*4.5+pow(max(dot(R, normalize(vec3(.75, .35, -.55))), 0.), 70.)
        *1.8;
    if (hot) {
        c = mix(vec3(1.35, .42, .14), vec3(1.9, 1.25, .70), s)*(.30+.55*inf.w)*(.35+.65*cs)+Fr*env(R)+sp*.4;
        a = .92;
    } else {
        float ed = max(1.-u, 0.);
        // frost on the tips, the rim and the veins, clear ice between them
        float fr = clamp(smoothstep(.56, 1.10, s+.30*u*s+.46*(n1*.6+n2*.4-.5))*.92+.60*smoothstep(.14, .0, ed
            +.05*(n2-.5))+.20*smoothstep(.05, .0, abs(u-.55))+.22*smoothstep(.035, .0, u), 0., 1.);
        float df = pow(max(dot(Nn, KEY)*.55+.45, 0.), 1.6), bk = pow(max(-dot(Nn, KEY)*.5+.5, 0.), 2.);
        vec3 sky = vec3(.030, .075, .160)*(.55+.45*Nn.y)*(.55+.45*LOW)+A*(vec3(.015, .130, .100)*max(Nn.y, 0.)
            +vec3(.060, .022, .110)*max(-Nn.z, 0.));
        vec3 li = vec3(.34, .46, .62)*df+sky*1.5;
        // light of the heart passing through the ice
        vec3 heart = (vec3(1.40, .52, .17)*exp(-r*r/.052)+vec3(.50, .26, .36)*.24*exp(-r*r/.17)
            +vec3(.045, .21, .46)*.95*exp(-r*r/.60))*inf.w;
        float str = dist<16. ? .65+.7*vn(vec2(s*3.+pt, su.y*34.)) : 1., th = .35+.65*smoothstep(0., .5, ed);
        vec3 body = vec3(.012, .085, .205)*(.6+1.2*bk)*th*str+heart*(.42+.5*str)*th+vec3(.02, .10, .22)
            *pow(1.-cs, 2.);
        vec3 frost = vec3(.74, .88, 1.)*li*(.72+.5*n3)+heart*.42;
        c = mix(body, frost, fr)+Fr*env(R)*(1.-.75*fr)*1.4+sp*(1.-.85*fr)*vec3(.8, .95, 1.1);
        c += vec3(.55, .85, 1.1)*(.42*exp(-ed/.020)+.16*exp(-max(1.-s, 0.)/.02))*(.35+li.b);
        // glitter
        if (dist<14.) {
            float gl = h2(floor(vec2(s*150., su.y*60.))+pt*13.);
            c += step(.985, gl)*fr*vec3(.8, .95, 1.1)*.55*pow(max(sin(gl*900.+dot(V, vec3(9., 7., 11.))*2.), 0.),
                6.);
        }
        a = clamp(.40+.54*fr+.35*Fr+.12*th, 0., .97);
    }
    float sh = BA*exp(-pow((r-PH*1.55)/.14, 2.));
    c *= 1.+1.1*sh;
    // sparks of light run along the veins when the heart beats
    if (!hot) {
        bool hero = lit.w<-90.;
        float R0 = length(P.xz), d = hero ? PH*1.55-r : (lit.w+.35-r*1.1)*.30;
        float go = (d>0. ? exp(-d/.30) : exp(-d*d/.0050))*(hero ? BA*(T>5. ? 1.9 : 1.) : 1.7*smoothstep(15., 6.,
            R0)*(T>7.6 ? .65 : 1.));
        if (go>.004 && dist<16.) {
            float y = su.y+.085*(vn(vec2(s*7., pt*5.+floor(su.y*1.8+9.)))-.5)*smoothstep(0., .3, s), v = abs(y),
                w = max(fwidth(su.y), 1e-4), ws = max(fwidth(s), 1e-4);
            float m = min(v, abs(v-.55)), side = abs(fract((s-.20*abs(v-.275))*8.+pt*.37)-.5)/8.,
                hs = step(.35, h2(vec2(floor((s-.20*abs(v-.275))*8.+pt*.37), floor(y*3.6)+pt)));
            float br = .25+.75*smoothstep(.35, .70, vn(vec2(s*31., floor(y*3.6)+pt*3.))), taper = 1.-.65*s;
            float vw = .0125*taper+.6*w, core = exp(-pow(m/vw, 2.))*min(1., .016/vw+.15)*br, sw = .0026+.6*ws,
                twig = hs*exp(-pow(side/sw, 2.))*min(1., .003/sw)*br*smoothstep(.12, .30, s);
            vec2 G = vec2(s*62., (y+2.)*21.), id = floor(G), f = fract(G)-.5;
            float g = h2(id+pt*17.), g2 = h2(id+pt*5.+31.);
            f -= .5*vec2(g2-.5, fract(g*57.)-.5);
            float dens = .10*exp(-m/.16)+.55*exp(-m/.035)+.30*hs*exp(-side/.006), tw = .45+.55*sin(T*8.+g2*40.);
            float grain = step(1.-dens, g)*exp(-dot(f, f)*(14.+20.*g2))*(.5+2.6*pow(g2, 5.))*max(tw, .1)
                *smoothstep(.07, .025, w);
            vec3 tint = mix(vec3(1.70, .86, .36), vec3(.50, 1.05, 1.45), smoothstep(.10, .62, r));
            c *= 1.-.30*min(go, 1.);
            c += tint*go*(2.1*core+1.1*twig+.30*exp(-m/.10)+9.*grain)*(.65+.35*cs)*smoothstep(1.02, .80, s);
        }
    }
    // the freezing edge while the petal grows
    c += vec3(.45, .95, 1.25)*exp(-left/.030)*.9*step(inf.x, 2.2)*(hot ? 0. : 1.);
    c += vec3(.5, .85, 1.2)*.9*smoothstep(.05, .20, age+.22*(n2-.5))*keep;
    if (P.y<-.02) discard;
    float m = MIR>0. ? MIR*exp(-P.y*.75) : 1.;
    float fg = 1.-exp(-max(dist-8., 0.)/26.);
    c = c*lit.rgb*.62;
    c = mix(c, vec3(.004, .016, .032)*(LOW+A), fg*.75);
    a *= keep*m*smoothstep(0., 1.5*fw, left);
    c = clamp(c, vec3(0), vec3(6));
    if (any(isnan(c)) || isnan(a)) discard;
    o = vec4(c*a, a);
}
'''.replace("@NOISE@", NOISE)

COPY = '''#version 430
in vec2 uv;
uniform sampler2D S;
out vec4 o;
void main() { o = texture(S, uv); }
'''

# The crystal, ray traced as planes with refraction, up to six bounces inside.
GEM = '''#version 430
in vec2 uv;
uniform vec3 EYE, CW_, CU, CV, CC;
uniform mat3 CR;
uniform float ASP, TF, SHY, HI, SOL, MK, SA;
uniform vec2 RES;
uniform vec4 PL[@NP@];
out vec4 o;
@NOISE@
uniform vec4 SH[@NS@ * @NP@];
int BS = -1;
vec4 pl(int i) {
    return BS<0 ? PL[i] : SH[BS+i];
}
const int N = @NP@;
const float PI = 3.14159265;
// what the ice reflects: a dark night with a few soft curtains of light
vec3 env(vec3 d) {
    float a = atan(d.x, d.z);
    vec3 c = mix(vec3(.004, .010, .030), vec3(.016, .040, .10), smoothstep(-.5, .9, d.y));
    c += vec3(.10, .95, .80)*.55*exp(-pow((a+1.15+.35*d.y)/.20, 2.))*smoothstep(-.35, .5, d.y);
    c += vec3(.55, .28, 1.1)*.60*exp(-pow((a-1.75-.3*d.y)/.24, 2.))*smoothstep(-.6, .3, d.y);
    c += vec3(.25, .60, 1.15)*.50*exp(-pow((abs(a)-2.75)/.16, 2.));
    c += vec3(.75, .95, 1.2)*3.2*smoothstep(.955, .985, dot(d, normalize(vec3(-.45, .80, .42))));
    c += vec3(.35, .70, 1.2)*.9*smoothstep(.90, .99, dot(d, normalize(vec3(.75, .15, .55))));
    return c;
}
// the glowing bud inside
vec3 bud(vec3 p) {
    float f = atan(p.z, p.x), r = length(p.xz);
    vec3 s = vec3(0);
    for (int k = 0; k<3; k++) {
        float h = (p.y+.29)/(k == 0 ? .40 : k == 1 ? .44 : .47);
        if (h <= 0. || h >= 1.) continue;
        float R = .100*(k == 0 ? 1. : k == 1 ? .70 : .40)*pow(sin(PI*pow(h, .62)), .8);
        float g = abs(fract((f+float(k)*.52)/(2.*PI)*6.)-.5)*2., d = (r-R*(1.-.10*g*g))/.0085,
            vein = exp(-pow(g/.07, 2.))*.55+exp(-pow((g-.98)/.055, 2.))*1.5;
        s += mix(vec3(1.5, .46, .16), vec3(1.5, .86, .62), h)*exp(-d*d)*(.035+vein)*(k == 0 ? .62 : .95);
    }
    vec3 q = p-vec3(0, -.13, 0);
    s += vec3(1.6, .78, .30)*.9*exp(-dot(q*vec3(1, .45, 1), q*vec3(1, .45, 1))/.0011);
    return s;
}
// where a ray enters and leaves a convex body made of planes
bool enter(vec3 ro, vec3 rd, out float t, out int id) {
    float a = -1e9, b = 1e9;
    id = -1;
    for (int i = 0; i<N; i++) {
        float s = dot(pl(i).xyz, rd), e = (pl(i).w-dot(pl(i).xyz, ro));
        if (abs(s)<1e-6) {
            if (e<0.) return false;
            continue;
        }
        e /= s;
        if (s<0.) {
            if (e>a) {
                a = e;
                id = i;
            }
        } else b = min(b, e);
    }
    t = a;
    return a<b && a>0.;
}
void leave(vec3 ro, vec3 rd, out float t, out int id) {
    t = 1e9;
    id = 0;
    for (int i = 0; i<N; i++) {
        float s = dot(pl(i).xyz, rd);
        if (s>1e-6) {
            float e = (pl(i).w-dot(pl(i).xyz, ro))/s;
            if (e<t) {
                t = e;
                id = i;
            }
        }
    }
    t = max(t, 0.);
}
float edge(vec3 p, int id) {
    float m = 1.;
    for (int i = 0; i<N; i++) if (i != id) {
        float c = dot(pl(i).xyz, pl(id).xyz);
        m = min(m, (pl(i).w-dot(pl(i).xyz, p))/sqrt(max(1.-c*c, 1e-4)));
    }
    return m;
}
float fres(float c, float n) {
    float r = (n-1.)/(n+1.);
    r *= r;
    return r+(1.-r)*pow(1.-clamp(c, 0., 1.), 5.);
}
vec3 face(vec3 p, int id) {
    vec3 n = pl(id).xyz, a = normalize(cross(n, vec3(.1, 1, .05))), b = cross(n, a);
    return vec3(dot(p, a), dot(p, b), float(id));
}
// follow the ray inside: collect the bud, a thin iridescent crack and bright edges
vec3 inside(vec3 p, vec3 d, float ior, float jt) {
    vec3 c = vec3(0), T = vec3(1);
    for (int b = 0; b<@GEM_BOUNCES@; b++) {
        float t;
        int id;
        leave(p, d, t, id);
        int M = b<2 ? @BUD_HI@ : @BUD_LO@;
        float st = t/float(M);
        if (b < 2 || @GEM_BOUNCES@ > 4) {
            for (int i = 0; i<M; i++) {
                vec3 q = p+d*(float(i)+jt)*st;
                c += T*bud(q)*st*10.*HI;
            }
        }
        vec3 fn = normalize(vec3(.62, .42, -.55));
        float s = dot(fn, d), u = (.075-dot(fn, p))/s;
        if (u>0. && u<t) {
            vec3 q = p+d*u;
            float m = smoothstep(.50, .72, vn(q.xy*13.+q.z*7.)*.6+vn(q.yz*34.)*.4);
            c += T*m*(.5+.5*cos(6.28*(abs(s)*1.4+vec3(0, .33, .62)+q.y*2.)))*vec3(.5, .9, 1.2)*.075;
        }
        p += d*t;
        T *= exp(-t*vec3(1.5, .42, .16));
        vec3 n = pl(id).xyz;
        float e = edge(p, id);
        c += T*vec3(.30, .66, 1.1)*((BS<0 ? .15 : .10)*exp(-pow(e/.0032, 2.))+.030*exp(-e/.022));
        vec3 r = refract(d, -n, ior);
        float F = 1.;
        if (dot(r, r)>.01) {
            F = fres(dot(r, n), ior);
            c += T*(1.-F)*env(CR*r);
        }
        T *= F*.96;
        if (max(T.r, max(T.g, T.b))<.02) break;
        d = reflect(d, -n);
        p -= n*1e-5;
    }
    return c;
}
// chromatic dispersion: full 3-ray split in ultra, crisp single-ray + prism rim in fast modes
vec3 surf(vec3 a, vec3 d, float t, int id, float jt) {
    vec3 p = a+d*t, n = pl(id).xyz, wd = face(p, id), n0 = n;
    n = normalize(n+.018*(vec3(vn(wd.xy*22.+wd.z), vn(wd.xy*22.+wd.z+7.), vn(wd.xy*22.+wd.z+13.))-.5));
    float F = fres(-dot(d, n), 1.31), e = edge(p, id);
    vec3 q = p-n0*1e-5, c;
    if (BS<0) {
        if (@FULL_DISP@ == 1) {
            vec3 g = inside(q, refract(d, n, 1./1.33), 1.33, jt);
            c = vec3(inside(q, refract(d, n, 1./1.30), 1.30, jt).r, g.g, inside(q, refract(d, n, 1./1.37), 1.37,
                jt).b);
        } else {
            vec3 g = inside(q, refract(d, n, 1./1.33), 1.33, jt);
            vec3 er = env(CR*refract(d, n, 1./1.30));
            vec3 eb = env(CR*refract(d, n, 1./1.37));
            float rim = exp(-e/.022);
            c = g + vec3(er.r - g.r*.15, 0., eb.b - g.b*.15) * (.22 + .55*rim) * (1.-F);
        }
    } else c = inside(q, refract(d, n, 1./1.33), 1.33, jt)+vec3(1.3, .55, .22)*.16*HI
        *exp(-dot(p-vec3(0, -.1, 0), p-vec3(0, -.1, 0))/.045);
    c = c*(1.-F)+env(CR*reflect(d, n))*F*2.2;
    float th = BS<0 ? 1. : .62;
    c += vec3(.42, .80, 1.15)*(.44*th*exp(-pow(e/(.0026*th), 2.))+.09*exp(-e/.010));
    float fr = smoothstep(.45, .85, vn(wd.xy*vec2(95., 60.)+wd.z*3.)*.5+vn(wd.xy*210.)*.5+.42*exp(-e/.020)-.12
        +.10*smoothstep(-.1, .5, p.y));
    c += vec3(.36, .66, 1.)*fr*(.024+.13*exp(-e/.016))*(BS<0 ? 1. : .45);
    return c;
}
vec4 shade(vec3 ro, vec3 rd, float jt) {
    vec3 a = transpose(CR)*(ro-CC), d = transpose(CR)*rd;
    float b = dot(a, d);
    if (b*b-dot(a, a)+.52<0.) return vec4(0);
    float t0 = 1e9, t1 = 1e9;
    int i0 = -1, i1 = -1, s1 = -1;
    float t;
    int id;
    BS = -1;
    if (enter(a, d, t, id) && (CR*(a+d*t)+CC).y>-.021) {
        t0 = t;
        i0 = id;
    }
    for (int k = 0; k<@NS@; k++) {
        BS = k*N;
        if (enter(a, d, t, id) && t<t1 && (CR*(a+d*t)+CC).y>-.021) {
            t1 = t;
            i1 = id;
            s1 = BS;
        }
    }
    if (i0<0 && i1<0) return vec4(0);
    vec3 cm = vec3(0), cs = vec3(0);
    if (i0 >= 0) {
        BS = -1;
        cm = surf(a, d, t0, i0, jt);
    }
    if (i1 >= 0) {
        BS = s1;
        cs = surf(a, d, t1, i1, jt);
    }
    float y0 = (a+d*t0).y, k0 = i0<0 ? 0. : smoothstep(.06, -.06, y0-SOL), y1 = (a+d*t1).y, k1 = i1<0
        ? 0. : SA<0. ? smoothstep(.06, -.06, y1-SOL) : SA;
    if (i0 >= 0) cm += vec3(.4, .9, 1.2)*.6*exp(-pow((y0-SOL)/.035, 2.));
    if (i1 >= 0 && SA<0.) cs += vec3(.4, .9, 1.2)*.6*exp(-pow((y1-SOL)/.035, 2.));
    cm *= k0;
    cs *= k1;
    vec3 c = i1<0 ? cm : i0<0 ? cs : t1<t0 ? cs*mix(1., .80, k0)+cm*mix(1., .55, k1) : cm+cs*mix(1., .22, k0);
    return vec4(c, max(k0, k1*(SA<0. ? 1. : .75))*.94);
}
void main() {
    vec4 s = vec4(0);
    vec2 px = 2./RES;
    const int SAMPLES = @GEM_AA@;
    for (int i = 0; i<SAMPLES; i++) {
        vec2 j = SAMPLES == 1 ? vec2(0) : (vec2(i == 0 ? .125 : i == 1 ? -.375 : i == 2 ? .375 : -.125, i == 0 ? .375 : i == 1
            ? .125 : i == 2 ? -.125 : -.375))*px;
        vec2 p = uv*2.-1.+j;
        vec3 d = normalize(CW_+CU*p.x*ASP*TF+CV*(p.y-SHY)*TF);
        float jt = (h2(gl_FragCoord.xy+float(i)*17.)+.5)*.5;
        vec4 h = shade(EYE, d, jt);
        if (h.a <= 0. && d.y<0.) {
            vec3 g = EYE+d*((EYE.y+.02)/-d.y);
            vec2 rn = (vec2(h2(gl_FragCoord.xy+float(i)*31.), h2(gl_FragCoord.yx+float(i)*57.))-.5)*.022;
            vec3 r = normalize(vec3(d.x+rn.x, -d.y, d.z+rn.y));
            h = shade(g+vec3(0, 1e-4, 0), r, jt)*vec4(vec3(MK), MK);
        }
        s += min(h, vec4(2.2));
    }
    o = s/float(SAMPLES)*vec4(vec3(.50), 1.);
}
'''.replace("@NOISE@", NOISE).replace("@NP@", str(NP)).replace("@NS@", str(len(SHARDS)))

# Sky, mountains, trees, cabin and the lake ice.
WORLD = '''#version 430
in vec2 uv;
uniform vec3 EYE, CW_, CU, CV, CC;
uniform vec2 AU_Q;
uniform float ASP, TF, SHY, A, RING, RA, LOW, T, WARM, GLOW, BA, MET_ON;
uniform vec2 RES;
uniform sampler2D HGT_TEX, VOR_TEX;
out vec4 o;
@NOISE@
// curtains with a sharp lower edge and subtle magenta fringe; AU_Q = (cos(LP), sin(LP))
vec3 aurora(vec3 d, float az, float st) {
    float y = d.y;
    if (y < -.02 || y > .64) return vec3(0);
    vec3 s = vec3(0);
    vec2 q = AU_Q;
    float pulse = 1. + .22 * BA;
    for (int i = 0; i<3; i++) {
        float n = float(i), a = az*(1.+.25*n)+n*1.7;
        float b = .125+.045*n+(.034+.01*n)*sin(a*5.2+q.x*.55+n*2.)+.016*sin(a*12.5-q.y*.8+n)+(.10-.12*n)*az;
        float u = y-b;
        if (u < -.02) continue;
        float bend = a+.045*sin(a*17.+y*9.+q.y*.7)+.10*u*sin(n*2.+1.);
        float r1 = vn(vec2(bend*34.+q.x*.8, n*7.+q.y*.8));
        float r2 = vn(vec2(bend*95.+q.y*1.2, n*5.+q.x*.9));
        float ray = .24+.58*r1*sqrt(r1)+.82*r2*r2*sqrt(r2);
        float big = .28+1.15*vn(vec2(a*4.+q.x*.5, n*9.+q.y*.5));
        float h = (.062+.034*n)*(.6+.8*vn(vec2(bend*20., n+q.x*.5)));
        float e = smoothstep(-.012, .012, u)*exp(-max(u, 0.)/h);
        vec3 c = mix(vec3(.08, 1.05, .74), mix(vec3(.12, .52, 1.05), vec3(.72, .22, 1.08),
            smoothstep(.055, .155, u)), smoothstep(.014, .072, u));
        float fr = (u-.003)/.011;
        c += vec3(.85, .16, .58)*exp(-fr*fr)*.48;
        s += c*ray*big*e*(1.-.26*n);
    }
    return s * pulse;
}
const vec3 MOON_DIR = normalize(vec3(.34, .195, -.92));
const vec3 MOON_U = normalize(cross(vec3(0, 1, 0), MOON_DIR));
const vec3 MOON_V = cross(MOON_DIR, MOON_U);
// luminous crescent moon + soft atmospheric halo
vec3 moon_sky(vec3 d, float st) {
    float md = dot(d, MOON_DIR);
    float halo = exp(-(1.-md)*28.)*.14 + exp(-(1.-md)*120.)*.20;
    vec3 c = vec3(.34, .52, .88) * halo * LOW;
    if (st > .5 && md > .996) {
        vec2 mp = vec2(dot(d, MOON_U), dot(d, MOON_V)) / .034;
        float r2 = dot(mp, mp);
        if (r2 < 1.0) {
            float z = sqrt(1. - r2);
            vec2 sp = mp - vec2(-.50, .18);
            float lit = smoothstep(.78, .66, length(sp));
            float rim = smoothstep(1.0, .93, sqrt(r2));
            float maria = .82 + .18 * vn(mp * 3.8 + 2.1);
            vec3 face = mix(vec3(.02, .035, .075), vec3(.95, 1.04, 1.22) * maria, lit * (.55 + .45 * z));
            c += face * rim * LOW;
        }
    }
    return c;
}
// three choreographed shooting stars across the enchanted night sky
vec3 meteors(vec3 d, float az) {
    vec3 s = vec3(0);
    for (int k = 0; k < 3; k++) {
        float t0 = k == 0 ? 10.6 : k == 1 ? 15.8 : 20.4;
        float u = (T - t0) / 1.45;
        if (u < 0. || u > 1.) continue;
        vec2 start = k == 0 ? vec2(-.55, .36) : k == 1 ? vec2(.52, .32) : vec2(-.18, .41);
        vec2 vel = k == 0 ? vec2(.38, -.16) : k == 1 ? vec2(-.44, -.15) : vec2(.30, -.13);
        vec2 head = start + vel * u;
        vec2 tail = head - vel * .24 * min(u * 4., 1.);
        vec2 p = vec2(az, d.y);
        vec2 ab = tail - head;
        float proj = clamp(dot(p - head, ab) / max(dot(ab, ab), 1e-6), 0., 1.);
        float dist = length(p - (head + ab * proj));
        float env = sin(3.14159 * u);
        float core = exp(-dist * dist / (proj < .08 ? .000009 : .000005)) * pow(1. - proj, 1.9);
        float glow = exp(-dist * dist / .00018) * pow(1. - proj, 2.2) * .35;
        vec3 col = mix(vec3(1.4, 1.35, 1.25), vec3(.38, .82, 1.35), proj);
        s += col * (core * 2.2 + glow) * env * LOW;
    }
    return s;
}
const float CABIN = -.075;
vec2 hgt2(vec2 p) { return texture(HGT_TEX, p / 560. + .5).rg; }
float hgt(vec2 p) { return texture(HGT_TEX, p / 560. + .5).r; }
// stars and milky way
vec3 night(vec3 d, float az, float st) {
    vec3 c = mix(vec3(.0026, .0075, .021), vec3(.0008, .0018, .0075), smoothstep(0., .45, d.y))*LOW;
    if (A > .005) {
        vec3 au = aurora(d, az, st);
        c += au*sqrt(au)*A*.26;
    }
    c += moon_sky(d, st);
    if (MET_ON > .5 && d.y > .04) c += meteors(d, az);
    float band = 0.;
    if (st > .5 && d.y > .03) {
        float mw = (d.y-.20)*.8-az*.62+.05*sin(az*9.);
        float mw2 = mw*mw;
        if (mw2 < .065) {
            band = exp(-mw2/.012)*(.35+.9*vn(vec2(az*22., d.y*22.))*vn(vec2(az*61., d.y*61.)+4.)*2.);
            c += vec3(.030, .036, .070)*band*.42*LOW;
        }
    }
    if (d.y > .04 && LOW > .02) {
        int sLayers = st > .5 ? 3 : 1;
        for (int k = 0; k<3; k++) {
            if (k >= sLayers) break;
            float s = k == 0 ? 52. : k == 1 ? 95. : 170.;
            vec2 g = vec2(az, d.y)*s, i = floor(g), f = fract(g)-.5;
            float r = h2(i+float(k)*31.);
            float th = (k == 0 ? .965 : k == 1 ? .94 : .88)-.12*band;
            if (r < th) continue;
            vec2 of = vec2(h2(i+3.), h2(i+7.))*.6-.3;
            float px = s*.00066;
            vec2 df = f-of;
            c += exp(-dot(df, df)/(px*px*(k == 0 ? 2.0 : 1.1)))*mix(vec3(.55, .75, 1.15), vec3(1.1, .86, .66),
                step(.8, h2(i+11.)))*(k == 0 ? .62 : k == 1 ? .30 : .17)*st*LOW*smoothstep(.04, .14, d.y);
        }
    }
    return c+vec3(.0022, .0095, .019)*exp(-max(d.y, 0.)*15.)*(LOW+1.2*A);
}
// the shore is flat around the cabin and curves elsewhere
float away(float az) {
    return smoothstep(.10, .34, abs(az-CABIN));
}
float coast(float az) {
    return 46.+away(az)*(13.*(vn(vec2(az*3.4+1.7, 1.3))-.5)+3.*(vn(vec2(az*12., 4.))-.5));
}
vec3 land(vec3 ro, vec3 d, float az, float caz, float st) {
    vec3 c = night(d, az, st);
    float sh = -ro.y/caz;
    if (d.y<.20 && LOW>.36) {
        float t = 54., dt = st>.5 ? .75 : 2., pt = t;
        bool hit = false;
        int steps = st>.5 ? @M_SKY@ : @M_REF@;
        for (int i = 0; i<steps; i++) {
            vec3 p = ro+d*t;
            vec2 h2v = hgt2(p.xz);
            if (p.y < h2v.r) { hit = true; break; }
            pt = t;
            // Conservative 9x9 max-height empty-space skip (exact original horizon range, ~3x fewer fetches!)
            t += p.y > h2v.g ? 3.2 : dt;
            dt *= st>.5 ? 1.004 : 1.012;
            if (p.y>26. || t>125.) break;
        }
        if (hit) {
            for (int i = 0; i<6; i++) {
                float m = (pt+t)*.5;
                vec3 p = ro+d*m;
                if (p.y<hgt(p.xz)) t = m;
                else pt = m;
            }
            vec3 p = ro+d*t;
            float e = .22;
            vec3 n = normalize(vec3(hgt(p.xz-vec2(e, 0))-hgt(p.xz+vec2(e, 0)), 2.*e,
                hgt(p.xz-vec2(0, e))-hgt(p.xz+vec2(0, e))));
            float snow = smoothstep(.50, .72, n.y+.22*vn(p.xz*.9)-.10+.012*p.y),
                mo = max(dot(n, normalize(vec3(-.72, .42, .45))), 0.);
            vec3 al = mix(vec3(.020, .026, .045), vec3(.34, .44, .66), snow);
            vec3 li = vec3(.075, .125, .235)*mo*mo*.85+vec3(.0025, .0055, .014)
                +A*.42*(vec3(.020, .115, .090)*max(n.y, 0.)+vec3(.050, .020, .095)*max(n.x, 0.));
            vec3 m = al*li*LOW;
            float fog = 1.-exp(-max(t-60., 0.)/150.)*.96;
            fog = clamp(fog+.35*exp(-p.y*.55), 0., 1.);
            c = mix(m, vec3(.0022, .0080, .0165)*(LOW+.9*A), fog*.66);
        }
    }
    float bank = sh+.0045+.0030*vn(vec2(az*24., 3.))*(.3+.7*away(az));
    if (d.y<bank) c = vec3(.016, .032, .062)*(LOW+.9*A)*(.45+.65*vn(vec2(az*60., d.y*900.)));
    if (d.y > sh && d.y < sh + .055) {
        for (int k = 0; k<3; k++) {
            float fr = k == 0 ? 120. : k == 1 ? 86. : 62., hh = (k == 0 ? .021 : k == 1 ? .029 : .040)
                *(.40+.95*vn(vec2(az*(9.+3.*float(k)), float(k)*5.)));
            if (k == 2) hh *= smoothstep(.05, .11, abs(az-CABIN));
            if (hh < .006) continue;
            vec3 tc = mix(vec3(.0030, .0085, .0165), vec3(.0008, .0022, .0055), float(k)*.5)*(LOW+.8*A);
            float x = az*fr, i0 = floor(x);
            for (int q = -1; q<2; q++) {
                float id = i0+float(q), r = h2(vec2(id, float(k)*7.+2.));
                if (vn(vec2(id/fr*(13.+4.*float(k)), float(k)*9.+2.))+.22*(h2(vec2(id, 31.))-.5)<(k == 0
                    ? .36 : k == 1 ? .46 : .52)) continue;
                float H = hh*(.42+.95*r), cx = (id+.5+.5*(h2(vec2(id, 9.+float(k)))-.5))/fr;
                float y = (d.y-sh-.002-.0012*float(2-k))/H, dx = abs(az-cx)/H;
                if (y<0. || y>1. || H<.006) continue;
                float sw = fract(y*6.5+r), w = (1.-y)*.30*(.55+.60*(1.-sw))+.012, a = smoothstep(w, w-.055, dx);
                vec3 b = tc+vec3(.030, .060, .105)*(LOW*.35+.65*A)*smoothstep(.55, .0, sw)*smoothstep(-.1, .4,
                    (cx-az)/H/w+.35)*.55;
                c = mix(c, b, a);
            }
        }
    }
    if (d.y > sh - .005 && d.y < sh + .075 && LOW > .35) {
        float my = (d.y - sh) / .055;
        float m1 = vn(vec2(az * 7. + T * .035, d.y * 42.)) * vn(vec2(az * 15. - T * .022, 2.3));
        float mist = smoothstep(.18, .68, m1) * exp(-my * my * 2.2) * (LOW * .45 + .55 * A);
        c += mix(vec3(.028, .052, .095), vec3(.032, .095, .090), A) * mist * .68;
    }
    if (abs(az-CABIN) < .055 && d.y < sh + .14 && d.y > sh - .02) {
        vec2 q = vec2(az-CABIN, d.y-sh-.0035)/.0125;
        float aw = .10;
        float wall = smoothstep(aw, -aw, max(abs(q.x)-1., max(q.y-.95, -q.y)));
        float rf = 1.85-abs(q.x)*.80;
        float roof = smoothstep(aw, -aw, max(abs(q.x)-1.28, max(q.y-rf, .72-q.y+.0)));
        float sn = smoothstep(.42, .12, rf-q.y);
        c = mix(c, vec3(.0050, .0046, .0060)*LOW, wall);
        c = mix(c, mix(vec3(.004, .006, .012), vec3(.050, .085, .130)*(.4+.6*A), sn)*LOW, roof);
        vec2 w = abs(q-vec2(.28, .45));
        float win = smoothstep(aw, -aw, max(w.x-.27, w.y-.24));
        c += WARM*(vec3(1.7, .78, .24)*win*.85+vec3(1.4, .55, .15)*.060
            *exp(-dot(q-vec2(.28, .3), q-vec2(.28, .3))/3.4));
        float chim = smoothstep(aw, -aw, max(abs(q.x+.58)-.14, max(q.y-2.05, 1.35-q.y)));
        c = mix(c, vec3(.012, .011, .016)*LOW, chim);
        float sy = q.y - 2.02;
        if (sy > 0. && sy < 8.5 && WARM > .01) {
            float sway = sin(sy * .95 - T * 1.15) * .28 + sy * .18;
            float sx = q.x + .58 - sway;
            float w_s = .18 + sy * .21;
            float puff = vn(vec2(sx * 1.4, sy * 1.1 - T * .75));
            float sm = exp(-sx * sx / (w_s * w_s)) * exp(-sy * .28) * (.45 + .8 * puff) * smoothstep(0., .45, sy);
            vec3 sc = mix(vec3(.24, .18, .14), vec3(.14, .22, .34), clamp(sy / 4., 0., 1.));
            c += sc * sm * WARM * .28;
        }
    }
    return c;
}
vec2 vor(vec2 p) {
    return vec2(texture(VOR_TEX, p / 8.).r, 0.);
}
void main() {
    vec2 p = uv*2.-1.;
    vec3 d = normalize(CW_+CU*p.x*ASP*TF+CV*(p.y-SHY)*TF);
    float az = atan(d.x, -d.z);
    float caz = coast(az);
    if (d.y > -EYE.y/caz+.0045) {
        o = vec4(land(EYE, d, az, caz, 1.), 1);
        return;
    }
    float t = (EYE.y+.02)/max(-d.y, 1e-4);
    vec2 g = (EYE+d*t).xz;
    float R = length(g), far = exp(-t*.05), nr = exp(-t*.13);
    vec2 n = (vec2(vn(g*1.3), vn(g*1.3+9.))-.5)*.040+(vec2(vn(g*6.), vn(g*6.+9.))-.5)*.026*far;
    vec3 r = normalize(vec3(d.x+n.x*.6, -d.y+abs(n.y)*.35, d.z+n.y*1.2));
    float F = .06+.80*pow(1.-abs(d.y), 4.);
    float raz = atan(r.x, -r.z);
    vec3 c = t>62. ? vec3(.016, .032, .062)*(LOW+.9*A)*.6 : land(vec3(g.x, 0., g.y), r, raz, coast(raz), .25)*F
        *(.80+.40*vn(g*.8));
    vec3 lit = vec3(.030, .095, .19)*(.10+.9*exp(-R*R*.30))+vec3(.012, .070, .072)*A;
    if (RA > .005 && RING > 0.) lit += vec3(.05, .17, .34)*RA*exp(-pow((R-RING)/.9, 2.));
    float cr = 0., bb = 0.;
    if (nr > .012) {
        float px = t*TF/(RES.y*.5)/max(-d.y, .10);
        vec2 dp = d.xz/-d.y, wv = vec2(vn(g*7.), vn(g*7.+4.))*.045+vec2(vn(g*21.), vn(g*21.+4.))*.012;
        vec2 v1 = vor(g*.55+wv);
        float w1 = .0035+px*.42, on = smoothstep(.30, .62, vn(g*.9+3.));
        float v1w = v1.x/w1;
        cr = exp(-v1w*v1w)*(.0035/w1*.6+.4)*(.45+.8*vn(g*5.))+.10*exp(-v1.x/.035)*vn(g*16.)*vn(g*47.)*2.;
        if (on > .01) {
            vec2 v2 = vor((g+dp*.10)*1.5+wv*1.5+7.);
            float w2 = .004+px*1.1, v2w = v2.x/w2;
            cr += .40*on*exp(-v2w*v2w)*(.004/w2*.7+.3);
        }
        vec2 q = (g+dp*.03)*7.5, i = floor(q), f = fract(q)-.5;
        float z = h2(i+40.);
        if (z>.70 && vn(i*.13+2.)>.60) {
            vec2 of = vec2(h2(i+1.), h2(i+2.))*.5-.25;
            float rr = (.05+.15*pow(h2(i+6.), 2.)), l = length(f-of), e = .02+px*7.5;
            bb = smoothstep(rr+e, rr-e, l)*(.30+.5*smoothstep(rr*.4, rr, l));
        }
        c += lit*(cr*mix(.30, .50, A)+bb*.16)*nr;
    }
    if (RA > .005 && RING > 0.) {
        float dr = (R-RING+.10*(vn(g*3.)-.5)*min(RING, 2.))/(.014+.013*RING);
        float rg = exp(-dr*dr)*(.25+1.5*vn(g*vec2(7., 7.)+3.)*vn(g*2.3))*smoothstep(1.2, 4.2, t)
            +.045*exp(-max(RING-R, 0.)/(.5+.12*RING))*step(R, RING);
        c += rg*RA*vec3(.045, .20, .42)*(.55+.9*vn(g*9.)*far+.25*(1.-far));
        c += vec3(.05, .16, .34)*exp(-R*R*.9)*.10*RA;
    }
    float hh = max(CC.y, .0)+.22;
    vec2 cg = g-CC.xz;
    c += GLOW*(lit*cr*.8+vec3(1., .45, .18)*cr*.022)*hh*hh/(dot(cg, cg)*1.4+hh*hh)/(.6+hh);
    float mp = pow(max(dot(normalize(vec3(r.x, abs(r.y), r.z)), MOON_DIR), 0.), 42.);
    c += vec3(.26, .44, .76) * mp * LOW * (.18 + .78 * cr) * exp(-t * .022) * .44;
    o = vec4(c, 1);
}
'''.replace("@NOISE@", NOISE)

# Pre-bake static mountain heightmap (+ conservative 9x9 max height in G) and tileable Voronoi cracks once
BAKE_HGT = '''#version 430
in vec2 uv;
out float o;
@NOISE@
const mat2 M2 = mat2(.8, .6, -.6, .8);
float ridge(vec2 p) {
    float a = .5, s = 0., w = 1.;
    for (int i = 0; i<6; i++) {
        float n = 1.-abs(2.*vn(p)-1.);
        n *= n;
        s += a*n*w;
        w = clamp(n*1.6, 0., 1.);
        a *= .5;
        p = M2*p*2.07+3.1;
    }
    return s;
}
void main() {
    vec2 p = (uv - .5) * 560.;
    float R = length(p);
    o = 21.*pow(ridge(p*.021+vec2(5.3, 1.7)), 1.7)*smoothstep(56., 112., R)*(1.-.35*smoothstep(150., 210., R));
}
'''.replace("@NOISE@", NOISE)

BAKE_HGT_MAX = '''#version 430
in vec2 uv;
uniform sampler2D S;
out vec2 o;
void main() {
    vec2 t = 1. / vec2(textureSize(S, 0));
    float h = texture(S, uv).r;
    float mx = h;
    for (int y = -4; y <= 4; y++) {
        for (int x = -4; x <= 4; x++) {
            mx = max(mx, texture(S, uv + vec2(x, y) * t).r);
        }
    }
    o = vec2(h, mx);
}
'''

BAKE_VOR = '''#version 430
in vec2 uv;
out float o;
@NOISE@
void main() {
    float P = 8.;
    vec2 p = uv * P, n = floor(p), f = fract(p), mg, mr;
    float md = 9.;
    for (int j = -1; j<2; j++) for (int i = -1; i<2; i++) {
        vec2 g = vec2(i, j);
        vec2 c = mod(n + g, P);
        vec2 v = g + vec2(h2(c), h2(c + 17.)) - f;
        float d = dot(v, v);
        if (d < md) { md = d; mr = v; mg = g; }
    }
    md = 9.;
    for (int j = -2; j<3; j++) for (int i = -2; i<3; i++) {
        vec2 g = mg + vec2(i, j);
        vec2 c = mod(n + g, P);
        vec2 v = g + vec2(h2(c), h2(c + 17.)) - f;
        if (dot(mr - v, mr - v) > 1e-5) md = min(md, dot(.5*(mr + v), normalize(v - mr)));
    }
    o = md;
}
'''.replace("@NOISE@", NOISE)

DOWN = '''#version 430
in vec2 uv;
uniform sampler2D S;
out vec4 o;
void main() {
    vec2 t = 1./vec2(textureSize(S, 0));
    vec4 c = texture(S, uv)*4.;
    c += texture(S, uv+vec2(-t.x, -t.y));
    c += texture(S, uv+vec2( t.x, -t.y));
    c += texture(S, uv+vec2(-t.x,  t.y));
    c += texture(S, uv+vec2( t.x,  t.y));
    o = c*.125;
}
'''

UP = '''#version 430
in vec2 uv;
uniform sampler2D S, B;
uniform float K;
out vec4 o;
void main() {
    vec2 t = .5/vec2(textureSize(S, 0));
    vec4 c = texture(S, uv+vec2(-t.x, -t.y))
           + texture(S, uv+vec2( t.x, -t.y))
           + texture(S, uv+vec2(-t.x,  t.y))
           + texture(S, uv+vec2( t.x,  t.y));
    o = texture(B, uv)+c*(.25*K);
}
'''

FINAL = '''#version 430
in vec2 uv;
uniform sampler2D S, B;
out vec4 o;
void main() {
    vec3 c = texture(S, uv).rgb*1.25+texture(B, uv).rgb*vec3(.85, .97, 1.12)*.24;
    float m = max(c.r, max(c.g, c.b));
    vec2 v = uv-.5;
    // keeps the hue when it gets bright
    vec3 x = 1.-exp(-1.45*c);
    vec3 h = c/max(m, 1e-4)*(1.-exp(-1.45*m));
    c = mix(x, h, .45);
    c += vec3(.0010, .0022, .0085)*(1.-.8*dot(v, v));
    c *= 1.-.55*dot(v, v);
    c = pow(clamp(c, 0., 1.), vec3(1./2.2));
    o = vec4(c+(fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233)))*43758.5453)-.5)*1.6/255., 1);
}
'''


# --------------------------------------------------------------- scene
class Scene:
    def __init__(self, ctx=None, quality="smooth60"):
        global Q, PETAL_GRAINS, HEART_GRAINS, FROST_GRAINS, FIELD, SNOW
        Q = PRESETS[quality]
        PETAL_GRAINS, HEART_GRAINS, FROST_GRAINS = Q["petal"], Q["heart"], Q["frost"]
        FIELD, SNOW = Q["field"], Q["snow"]
        c = self.ctx = ctx or moderngl.create_standalone_context(require=430)
        self.live = ctx is not None
        self.gpu = c.info["GL_RENDERER"]
        flower = Flower()
        self.parts = flower.parts
        grains, normals, goals, g = make_grains(flower)
        self.count = len(grains)
        self.flakes = Flakes(flower, goals)
        field, order = make_field()
        self.field_born = field[:, 4].copy()
        self.field_free = field[:, 5].copy()
        self.field_pos = np.column_stack([field[:, 0], np.zeros(len(field)), field[:, 1]])
        self.field_rad = field[:, 2].copy() * 1.45 + 0.35
        self.flowers = len(field)

        def program(vs, fs):
            return c.program(vertex_shader=vs, fragment_shader=fs)

        gem_fs = (GEM.replace("@BUD_HI@", str(Q["bud_hi"]))
                  .replace("@BUD_LO@", str(Q["bud_lo"]))
                  .replace("@GEM_AA@", str(Q["gem_aa"]))
                  .replace("@GEM_BOUNCES@", str(Q["gem_bounces"]))
                  .replace("@FULL_DISP@", "1" if quality == "ultra" else "0"))
        world_fs = (WORLD.replace("@M_SKY@", str(Q["m_sky"]))
                    .replace("@M_REF@", str(Q["m_ref"])))

        self.p_grain, self.p_frost = program(GRAIN_VS, GRAIN_FS), program(FROST_VS, GRAIN_FS)
        self.p_field = program(FIELD_GRAIN_VS, GRAIN_FS)
        self.p_snow, self.p_ff = program(SNOW_VS, SPRITE_FS), program(FF_VS, SPRITE_FS)
        self.p_sprite, self.p_ice = program(SPRITE_VS, SPRITE_FS), program(ICE_VS, ICE_FS)
        self.p_gem, self.p_world, self.p_copy = program(QUAD, gem_fs), program(QUAD, world_fs), program(QUAD, COPY)
        self.p_down, self.p_up, self.p_final = program(QUAD, DOWN), program(QUAD, UP), program(QUAD, FINAL)
        self.full = {p: c.vertex_array(p, []) for p in (self.p_gem, self.p_world, self.p_copy, self.p_down,
                                                        self.p_up, self.p_final)}
        self.put(self.p_sprite, RES=(float(W), float(H)))
        self.put(self.p_snow, RES=(float(W), float(H)), TEND=float(T_END), TOP=float(SNOW_TOP))
        self.put(self.p_ff, RES=(float(W), float(H)))
        self.put(self.p_gem, RES=(float(W), float(H)))
        self.put(self.p_world, RES=(float(W), float(H)))
        self.put(self.p_grain, GAIN=float(Q["gain"]), PSIZE=float(Q["ps"]), TFREE=float(T_FREE), TGATHER=float(T_GATHER))
        self.put(self.p_field, PSIZE=float(Q["ps"]), TFREE=float(T_FREE))
        self.put(self.p_ice, TFREE=float(T_FREE))

        # Bind static sampler units once at startup
        self.put(self.p_copy, S=0)
        self.put(self.p_down, S=0)
        self.put(self.p_up, S=0, B=1)
        self.put(self.p_final, S=0, B=1)

        # pre-bake mountain heightmap (+ conservative 9x9 max height in G) and tileable Voronoi cracks once
        def bake(fs, size, repeat, ch=1):
            t = c.texture((size, size), ch, dtype="f2")
            t.filter = (moderngl.LINEAR, moderngl.LINEAR)
            t.repeat_x = t.repeat_y = repeat
            fb = c.framebuffer([t])
            fb.use()
            p = program(QUAD, fs)
            c.vertex_array(p, []).render(moderngl.TRIANGLES, 3)
            return t
        hgt_raw = bake(BAKE_HGT, 512, False, 1)
        self.hgt_tex = c.texture((512, 512), 2, dtype="f2")
        self.hgt_tex.filter = (moderngl.LINEAR, moderngl.LINEAR)
        self.hgt_tex.repeat_x = self.hgt_tex.repeat_y = False
        fb_hm = c.framebuffer([self.hgt_tex])
        fb_hm.use()
        p_hm = program(QUAD, BAKE_HGT_MAX)
        self.put(p_hm, S=0)
        hgt_raw.use(0)
        c.vertex_array(p_hm, []).render(moderngl.TRIANGLES, 3)
        fb_hm.release(); hgt_raw.release()
        self.vor_tex = bake(BAKE_VOR, 512, True, 1)
        self.p_world["HGT_TEX"].value = 2
        self.p_world["VOR_TEX"].value = 3

        def points_full(a, n):
            return c.vertex_array(self.p_grain, [(c.buffer(a.tobytes()), "4f 4f 4f 4f", "a", "b", "c", "e"),
                                                 (c.buffer(n.tobytes()), "3f 3f", "n1", "n2")])
        k = order[:FIELD[0][1]]
        self.v_grain = points_full(grains, normals)
        # Compact 56-byte/vert field buffer (drops dead crystal goal c, e.w, and crystal normal n2 = -36% BW!)
        f_compact = np.hstack([grains[k, 0:8], grains[k, 12:15], normals[k, 0:3]]).astype("f4")
        self.v_field = c.vertex_array(self.p_field, [(c.buffer(f_compact.tobytes()), "4f 4f 3f 3f", "a", "b", "e", "n1")])
        self.v_frost = c.vertex_array(self.p_frost, [(c.buffer(make_frost(g, flower.frost).tobytes()), "4f 8x", "a")])
        self.sprite_buf = c.buffer(reserve=MAX_SPRITES * 32)
        self.v_sprite = c.vertex_array(self.p_sprite, [(self.sprite_buf, "4f 4f", "a", "b")])
        self.v_ice = c.vertex_array(self.p_ice, [])
        self.p_gem["PL"].write(BODY.astype("f4").tobytes())
        self.p_grain["PL"].write(BODY.astype("f4").tobytes())

        # storage buffers: 0 triangles, 4 field, 5 drawing order, 6 parts (pose uses constant-cache uPose[84])
        self.order_buf = c.buffer(reserve=(self.flowers + 1) * len(self.parts) * 8)
        table = np.array([(m["first"], m["count"], m["born"], m["free"]) for m in self.parts], "f4")
        self.ssbo = {0: c.buffer(flower.tris.tobytes()), 4: c.buffer(field.tobytes()),
                     5: self.order_buf, 6: c.buffer(table.tobytes())}
        for i, b in self.ssbo.items():
            b.bind_to_storage_buffer(i)
        self.ice_vertices = max(m["count"] for m in self.parts) * 3
        self.sort_table(flower, field)

        # Precompute vectorized petal pose matrices & sort cache state
        n_parts = len(self.parts)
        self.pose_arr = np.zeros((n_parts, 3, 4), "f4")
        self.pose_arr[:, 0, 0] = 1.; self.pose_arr[:, 1, 1] = 1.; self.pose_arr[:, 2, 2] = 1.
        self._petal_idx = np.array([i for i, m in enumerate(self.parts) if m["kind"] == "petal"], "i4")
        self._petal_ring = np.array([self.parts[i]["ring"] for i in self._petal_idx], "f4")
        pyaw = np.array([self.parts[i]["yaw"] for i in self._petal_idx], "f4")
        kx, kz = -np.sin(pyaw), np.cos(pyaw)
        K = np.zeros((len(self._petal_idx), 3, 3), "f4")
        K[:, 0, 1] = -kz; K[:, 1, 0] = kz; K[:, 1, 2] = -kx; K[:, 2, 1] = kx
        self._petal_K = K
        self._petal_K2 = K @ K
        self._pose_bytes = b""
        self._sort_key = None
        self._cached_mir = b""
        self._cached_main = b""
        self._cached_mir_n = 0
        self._cached_main_n = 0
        self._p_all = np.arange(n_parts, dtype="i4")
        self._p_petal = np.arange(sum(1 for m in self.parts if m["kind"] == "petal"), dtype="i4")
        self._p_outer = np.arange(sum(1 for m in self.parts if m["kind"] == "petal" and m["ring"] < 2), dtype="i4")
        self._p_ring0 = np.arange(6, dtype="i4")

        def texture(w, h):
            t = c.texture((w, h), 4, dtype="f2")
            t.filter = (moderngl.LINEAR,) * 2
            t.repeat_x = t.repeat_y = False
            return t
        self.hdr, self.flat = texture(W, H), texture(W, H)
        bg_w, bg_h = max(320, int(W * Q["bg_scale"])), max(180, int(H * Q["bg_scale"]))
        self.bg_tex = texture(bg_w, bg_h) if Q["bg_scale"] < 0.99 else None
        self.f_bg = c.framebuffer([self.bg_tex]) if self.bg_tex is not None else None
        self.mip = [texture(max(1, W >> i), max(1, H >> i)) for i in range(1, 8)]
        self.blur = [texture(max(1, W >> i), max(1, H >> i)) for i in range(1, 7)]
        self.f_hdr, self.f_flat = c.framebuffer([self.hdr]), c.framebuffer([self.flat])
        self.f_mip, self.f_blur = [c.framebuffer([t]) for t in self.mip], [c.framebuffer([t]) for t in self.blur]
        self.msaa = Q["msaa"]
        self.f_ms = c.framebuffer([c.renderbuffer((W, H), 4, samples=self.msaa, dtype="f2")]) if self.msaa > 0 else None
        self.f_out = None if self.live else c.framebuffer([c.texture((W, H), 4, dtype="f1")])
        self.petal_parts = sum(1 for m in self.parts if m["kind"] == "petal")
        self.outer_petals = sum(1 for m in self.parts if m["kind"] == "petal" and m["ring"] < 2)

        # snow falls on the GPU (SNOW_VS) — zero per-frame CPU work!
        g, n = np.random.default_rng(14), SNOW
        self.snow = np.column_stack([g.uniform(-11, 11, n), g.uniform(0, SNOW_TOP, n), g.uniform(-22, 6.5, n)])
        self.snow_size = 3.4 + 8.5 * g.random(n) ** 3
        self.snow_phase, self.snow_sway = g.uniform(0, 2 * math.pi, (n, 3)), g.uniform(.06, .22, (n, 2))
        self.snow_turns, self.snow_spin = g.integers(1, 4, (n, 2)), g.choice([-2, -1, 1, 2], n)
        snow_gpu = np.column_stack([self.snow, self.snow_size, self.snow_phase, self.snow_sway,
                                    self.snow_turns, self.snow_spin]).astype("f4")
        self.v_snow = c.vertex_array(self.p_snow, [(c.buffer(snow_gpu.tobytes()), "3f 4f 4f 1f", "p0", "s0", "s1", "spin")])

        # rising golden & icy-cyan fireflies on the GPU (FF_VS) — zero per-frame CPU work!
        nf = 140
        fa = g.uniform(0, 2 * math.pi, nf)
        fr = np.where(g.random(nf) < .35, g.uniform(.1, 1.3, nf), g.uniform(1.5, 11.5, nf))
        self.ff_pos = np.column_stack([np.cos(fa) * fr, g.uniform(.08, 3.6, nf), np.sin(fa) * fr - 2.2 * (fr > 2)])
        self.ff_spd = g.uniform(.18, .48, nf)
        self.ff_ph = g.uniform(0, 2 * math.pi, (nf, 2))
        self.ff_sz = g.uniform(4.2, 8.2, nf)
        warm_m = g.random(nf) < .62
        self.ff_col = np.where(warm_m[:, None], np.array([[1.45, .86, .34]]), np.array([[.48, 1.05, 1.35]]))
        ff_gpu = np.column_stack([self.ff_pos, self.ff_spd, self.ff_ph, self.ff_sz, self.ff_col]).astype("f4")
        self.v_ff = c.vertex_array(self.p_ff, [(c.buffer(ff_gpu.tobytes()), "4f 3f 3f", "p0", "s0", "fc")])

        # each shard leans toward the nearest free petal of the outer ring
        R0 = self.upright(1.)[0]
        want = [math.atan2(*(R0.T @ (math.cos(m["yaw"]), 0, math.sin(m["yaw"])))[[2, 0]]) for m in self.parts[:6]]
        self.aim, free = [], list(want)
        for az, *_ in SHARDS:
            b = min(free or want, key=lambda w: abs(math.remainder(w - az, 2 * math.pi)))
            if b in free:
                free.remove(b)
            self.aim.append(az + math.remainder(b - az, 2 * math.pi))

    def sort_table(self, flower, field):
        """world position of every petal of every flower, to draw the see-through ice back to front"""
        q = np.array([flower.tris[m["first"]:m["first"] + m["count"], :3].mean(0) for m in self.parts])
        size, cy, sy = field[:, 2:3], field[:, 3:4], field[:, 7:8]
        w = np.stack([(cy * q[:, 0] + sy * q[:, 2]) * size + field[:, 0:1],
                      np.broadcast_to(q[:, 1], (len(field), len(q))) * size,
                      (-sy * q[:, 0] + cy * q[:, 2]) * size + field[:, 1:2]], -1)
        self.where = np.concatenate([q[None], w]).reshape(-1, 3)
        root = np.column_stack([field[:, 0], 0 * field[:, 0], field[:, 1]])
        self.root = np.concatenate([np.zeros((1, 3)), root]).repeat(len(q), 0)
        self.ids = np.array([(f, p) for f in range(-1, len(field)) for p in range(len(q))], "i4")

    @staticmethod
    def put(p, **k):
        for n, v in k.items():
            if n in p:
                p[n].value = v

    # ---- motion
    def camera(self, t):
        """looks down at the flower, glides low for a sweeping enchanted-night panorama, and climbs back"""
        el = math.radians(curve(t, (0, 45.6), (2.5, 45.6), (6.3, 11.0), (10.5, 7.6), (16.5, 9.2),
                                (21.6, 8.2), (22.7 + HOLD - 10.0, 45.6)))
        dist = curve(t, (.6, 4.65), (2.6, 4.60), (3.7, 4.45), (6.6, 6.2), (11.0, 6.8), (16.5, 7.4),
                     (21.6, 6.9), (22.7 + HOLD - 10.0, 4.65))
        up = curve(t, (2.7, .20), (6.4, .78), (11.0, .86), (16.5, .92), (21.6, .86), (22.7 + HOLD - 10.0, .20))
        yaw = .18 * math.sin(2 * math.pi * (t / T_END - .10)) \
            + curve(t, (2.9, 0.), (6.4, -.22), (11.2, .16), (16.5, -.28), (21.6, .08), (22.4 + HOLD - 10.0, 0.))
        q = t - T_HIT
        jolt = .022 * math.exp(-q / .09) * math.cos(q * 40) if q > 0 else 0.
        at = np.array([0, up + jolt, 0])
        eye = at + dist * np.array([math.sin(yaw) * math.cos(el), math.sin(el), math.cos(yaw) * math.cos(el)])
        w = unit(at - eye)
        u = unit(np.cross(w, (0, 1., 0)))
        return eye, w, u, np.cross(u, w)

    @staticmethod
    def turned(d, spin):
        x = unit(np.cross(d, (0, 0, 1.)))
        z = np.cross(x, d)
        c, k = math.cos(spin), math.sin(spin)
        R = np.stack([x * c + z * k, d, z * c - x * k], 1)
        if np.linalg.det(R) < 0:
            R[:, 2] *= -1
        return R

    def upright(self, x):
        """after the impact the crystal stays in place and straightens up"""
        d = unit(AXIS * (1 - x) + np.array([0, 1., 0]) * x)
        return self.turned(d, .9 * T_HIT), TIP + d * (LENGTH / 2)

    def crystal(self, t):
        """rotation and center; one path for gathering, hanging, falling and hitting"""
        if T_HIT < t <= 6:
            R, c = self.upright(float(ease(.5, 1.5, t)))
            return R, c - R[:, 1] * .20 * (1 - math.exp(-(t - T_HIT) / .035))
        t = t - T_END if t > 6 else t
        t0 = T_DROP - T_END
        if t < t0:
            s = DROP_HEIGHT + .018 * math.sin((t - t0) * 2.6) * float(ease(0, .5, t0 - t))
        else:
            s = DROP_HEIGHT * (1 - ((t - t0) / (T_HIT - t0)) ** 2)
        return self.turned(AXIS, .9 * t), TIP + AXIS * (LENGTH / 2 + s)

    def shards(self, x):
        """planes of the shards; x = 0 closed, 1 open like petals"""
        if x <= 0:
            return SIDES
        out = []

        def direction(a, th):
            return np.array([math.cos(a) * math.sin(th), math.cos(th), math.sin(a) * math.sin(th)])
        for S, (az, y, tilt, length, _), az1 in zip(SIDES, SHARDS, self.aim):
            e = min(1., x)
            a, th = az + (az1 - az) * e, math.radians(tilt + (64 - tilt) * e)
            d0, d1 = direction(az, math.radians(tilt)), direction(a, th)
            v, c = np.cross(d0, d1), d0 @ d1
            K = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
            R = np.eye(3) + K + K @ K / (1 + c)
            c0 = np.array([math.cos(az) * .10, y, math.sin(az) * .10]) + d0 * length * .36
            c1 = np.array([math.cos(a), 0, math.sin(a)]) * (.10 - .02 * e) + (0, y + (-.36 - y) * e, 0) \
                + d1 * length * .36
            n = S[:, :3] @ R.T
            out.append(np.column_stack([n, S[:, 3] - S[:, :3] @ c0 + n @ c1]))
        return np.array(out)

    def pose_petals(self, t, beat):
        """vectorized petal hinge pose -> constant-cache uPose[84]"""
        live = float(ease(3.5, 5, t)) * (1 - float(ease(7.6, 8.6, t)))
        opened = np.clip((t - (.8 + .909 * self._petal_ring)) / (3.1 - .409 * self._petal_ring), 0., 1.)
        opened = opened * opened * (3. - 2. * opened)
        a = np.radians((1. - opened) * 7. + live * .55 * np.sin(t * 2.1 + self._petal_idx * 1.7) - 1.5 * beat)
        s = np.sin(a)[:, None, None].astype("f4")
        om = (1. - np.cos(a))[:, None, None].astype("f4")
        R = np.eye(3, dtype="f4")[None] + s * self._petal_K + om * self._petal_K2
        # hinge at (0, 0.03, 0): c = o - R @ o => -R.T @ c = R.T @ (R @ o - o) = o - R.T @ o
        Rt = R.transpose(0, 2, 1)
        M = self.pose_arr
        M[self._petal_idx, :, :3] = Rt
        M[self._petal_idx, :, 3] = np.array([0., .03, 0.], "f4") - Rt[:, :, 1] * .03
        raw = M.tobytes()
        self._pose_bytes = raw
        self.p_grain["uPose"].write(raw)
        self.p_field["uPose"].write(raw)
        self.p_ice["uPose"].write(raw)

    # ---- sprites
    @staticmethod
    def project(p, cam):
        eye, w, u, v = cam
        q = p - eye
        z = q @ w
        return ((q @ u) / z / (TAN * W / H) + 1) * W / 2, (1 - (q @ v) / z / TAN - SHIFT) * H / 2, z

    def sprites(self, t, cam, pose):
        """active petal flakes and impact splash only (snow & fireflies run 100% on GPU!)"""
        f, (R, c), out = self.flakes, pose, []

        def add(p, size, rot, color, alpha):
            x, y, z = self.project(p, cam)
            n = len(x)
            out.append(np.column_stack([x, y, size * 5.0 / z, rot, np.tile(color, (n, 1)), np.broadcast_to(alpha, n)]))
        m = f.on & (t >= f.born) & (t < f.land)
        if m.any():
            age = t - f.born[m]
            p = f.p[m] + f.drift[m] * 1.5 * (1 - np.exp(-age / .30))[:, None]
            if t > T_GATHER:
                p = gather(p, f.start[m], f.land[m], f.goal[m] @ R.T + c, c, t)
            x = np.clip((f.land[m] - t) / .5, 0, 1)
            add(p, f.size[m] * np.clip(age / .25, 0, 1) * (.35 + .65 * x), f.rot[m] + f.spin[m] * t,
                (.55, .88, 1.1), .85 * np.minimum(1, x + .2))
        tn = t if t < 6 else t - T_END
        x = np.clip((tn - f.when + .55) / .55, 0, 1)
        m = (x > 0) & (x < 1) & (tn < T_HIT)
        if m.any():
            e = (x[m] ** 2)[:, None]
            add((f.far[m] * (1 - e) + f.late[m] * e) @ R.T + c, 22 * np.sin(np.pi * x[m]) ** .5, f.rot[:14][m],
                (.55, .88, 1.1), .9)
        q = t - T_HIT
        if 0 <= q < 1.1:
            p = f.v * (1 - math.exp(-2.2 * q)) / 2.2 - (0, 2.6 * q * q, 0)
            m = p[:, 1] > 0
            add(p[m], np.where(f.big[m], 20., 9.), f.rot[:46][m] + 4 * q, (.5, .85, 1.1), 1.1 * (1 - q / 1.1))
        if not out:
            return 0
        a = np.concatenate(out)[:MAX_SPRITES].astype("f4")
        self.sprite_buf.write(a.tobytes())
        return len(a)

    def fireflies(self, t, cam):
        env = float(ease(4.5, 7.2, t)) * (1 - float(ease(T_FREE - .4, T_FREE + 1.8, t)))
        if env <= 0.01:
            return np.empty((0, 8), "f4")
        p = self.ff_pos.copy()
        p[:, 1] = (p[:, 1] + self.ff_spd * t) % 3.8
        p[:, 0] += .28 * np.sin(t * .65 + self.ff_ph[:, 0])
        p[:, 2] += .22 * np.cos(t * .52 + self.ff_ph[:, 1])
        m = (p - cam[0]) @ cam[1] > .9
        if not m.any():
            return np.empty((0, 8), "f4")
        p = p[m]
        x, y, z = self.project(p, cam)
        on = (x > -30) & (x < W + 30) & (y > -30) & (y < H + 30)
        if not on.any():
            return np.empty((0, 8), "f4")
        tw = .35 + .65 * (0.5 + 0.5 * np.sin(t * 2.4 + self.ff_ph[m, 0] * 3.0)) ** 2
        hf = np.clip(p[:, 1] / .45, 0, 1) * np.clip((3.8 - p[:, 1]) / .7, 0, 1)
        size = np.minimum(self.ff_sz[m] * 5.0 / z, 8.8)
        al = env * tw * hf * .85
        return np.column_stack([x[on], y[on], size[on], np.zeros(on.sum()), self.ff_col[m][on], al[on]])

    def snowfall(self, t, cam):
        a, p = 2 * math.pi * t / T_END, self.snow.copy()
        p[:, 1] = (p[:, 1] - SNOW_TOP * t / T_END) % SNOW_TOP
        for i in (0, 1):
            p[:, 2 * i] += self.snow_sway[:, i] * np.sin(self.snow_turns[:, i] * a + self.snow_phase[:, i])
        m = (p - cam[0]) @ cam[1] > .7
        p = p[m]
        x, y, z = self.project(p, cam)
        size = self.snow_size[m] * 5 / z
        al = .50 * np.clip((z - .7) / .9, 0, 1) * np.clip(size / 5, .10, 1) ** 1.3
        al *= np.clip(p[:, 1] / .25, 0, 1) * np.clip((SNOW_TOP - p[:, 1]) / .8, 0, 1)
        al *= np.where(size > 16, np.clip(1.5 - size / 60, .35, 1), 1)
        on = (x > -40) & (x < W + 40) & (y > -40) & (y < H + 40)
        rot = self.snow_phase[m, 2] + self.snow_spin[m] * a
        return np.column_stack([x, y, np.minimum(size, 30), rot, np.tile((.45, .75, 1.), (len(x), 1)), al])[on]

    # ---- drawing
    def quad(self, p):
        self.full[p].render(moderngl.TRIANGLES, 3)

    def gem_scissor(self, pose, cam, opened):
        """tight screen-space scissor box around the crystal and its lake reflection"""
        cc = pose[1]
        r = 1.05 if opened > 0.05 else 0.78
        pts = []
        for sx in (-1, 1):
            for sy in (-1, 1):
                for sz in (-1, 1):
                    p = cc + np.array([sx, sy, sz]) * r
                    pts.append(p)
                    if p[1] > 0.0:
                        pts.append(np.array([p[0], -0.04 - p[1], p[2]]))
        pts = np.array(pts)
        x, y, z = self.project(pts, cam)
        m = z > 0.2
        if not m.any():
            return None
        pad = 24
        x0 = max(0, int(np.floor(x[m].min())) - pad)
        x1 = min(W, int(np.ceil(x[m].max())) + pad)
        # OpenGL scissor origin is bottom-left; project() returns top-left Y
        y_top = int(np.floor(y[m].min())) - pad
        y_bot = int(np.ceil(y[m].max())) + pad
        y0 = max(0, H - y_bot)
        y1 = min(H, H - y_top)
        if x1 <= x0 or y1 <= y0:
            return None
        return (x0, y0, x1 - x0, y1 - y0)

    def draw_ice(self, t, cam, mirror, shared):
        """the solid flowers, frustum-culled, hardware-backface-culled, sort-cached"""
        c, n = self.ctx, len(self.parts)
        eye, w, u, _ = cam
        alive_count = 0
        need_sort = self._sort_key is None
        if t > BEATS[0]:
            alive_m = (self.field_born <= t) & (t - self.field_free <= 3.0)
            alive_count = int(alive_m.sum())
        if not need_sort:
            lx, lz, lw0, lw2, la = self._sort_key
            need_sort = (abs(eye[0] - lx) + abs(eye[2] - lz)
                         + (abs(w[0] - lw0) + abs(w[2] - lw2)) * 8.0 > 0.14
                         or alive_count != la)
        if need_sort:
            self._sort_key = (eye[0], eye[2], w[0], w[2], alive_count)
            part_mask = self._p_all
            if t > BEATS[0] and alive_count > 0:
                q = self.field_pos - eye
                z_f = q @ w
                x_f = np.abs(q @ u)
                lim_x = z_f * (W / H * TAN * 1.15) + self.field_rad
                vis = alive_m & (z_f > -self.field_rad) & (x_f < lim_x)
                alive_f = np.nonzero(vis)[0]
                if len(alive_f):
                    near_f = alive_f[alive_f < 20]
                    mid_f = alive_f[(alive_f >= 20) & (alive_f < 75)]
                    far_f = alive_f[(alive_f >= 75) & (alive_f < 150)]
                    vfar_f = alive_f[alive_f >= 150]
                    chunks = [part_mask]
                    if len(near_f):
                        chunks.append(((near_f + 1)[:, None] * n + self._p_all[None, :]).ravel())
                    if len(mid_f):
                        chunks.append(((mid_f + 1)[:, None] * n + self._p_petal[None, :]).ravel())
                    if len(far_f):
                        chunks.append(((far_f + 1)[:, None] * n + self._p_outer[None, :]).ravel())
                    if len(vfar_f):
                        chunks.append(((vfar_f + 1)[:, None] * n + self._p_ring0[None, :]).ravel())
                    part_mask = np.concatenate(chunks)
            mir_limit = (Q["mirror_near"] + 1) * n
            for mir_flag in (True, False):
                idx = part_mask[part_mask < mir_limit] if mir_flag else part_mask
                if len(idx) == 0:
                    if mir_flag:
                        self._cached_mir, self._cached_mir_n = b"", 0
                    else:
                        self._cached_main, self._cached_main_n = b"", 0
                    continue
                p = self.where[idx]
                if mir_flag:
                    p = p * (1, -1, 1)
                d_root = (self.root[idx] - eye) @ w
                d_part = (p - eye) @ w
                o = np.argsort(-(np.round(d_root, 2) * 100.0 + np.clip(d_part - d_root, -2.0, 2.0)))
                raw = self.ids[idx][o].tobytes()
                if mir_flag:
                    self._cached_mir, self._cached_mir_n = raw, len(idx)
                else:
                    self._cached_main, self._cached_main_n = raw, len(idx)
        direct = self.f_ms is None
        if not direct:
            self.f_ms.use()
            c.clear(0, 0, 0, 0)
        c.blend_func = moderngl.ONE, moderngl.ONE_MINUS_SRC_ALPHA
        c.enable(moderngl.CULL_FACE)
        self.put(self.p_ice, FIRST=0, **shared)
        if mirror > 0.01 and self._cached_mir_n > 0:
            c.front_face = "cw"
            self.order_buf.write(self._cached_mir)
            self.p_ice["MIR"].value = mirror * 1.15
            self.v_ice.render(moderngl.TRIANGLES, vertices=self.ice_vertices, instances=self._cached_mir_n)
        if self._cached_main_n > 0:
            c.front_face = "ccw"
            self.order_buf.write(self._cached_main)
            self.p_ice["MIR"].value = 0.
            self.v_ice.render(moderngl.TRIANGLES, vertices=self.ice_vertices, instances=self._cached_main_n)
        c.disable(moderngl.CULL_FACE)
        c.front_face = "ccw"
        if not direct:
            c.copy_framebuffer(self.f_flat, self.f_ms)
            self.f_hdr.use()
            self.flat.use(0)
            self.quad(self.p_copy)
        c.blend_func = moderngl.ONE, moderngl.ONE

    def draw_grains(self, t, mirror):
        dim = curve(t, (3.9, 1.), (6.2, .66), (9.8 + HOLD, .66), (11.6 + HOLD, 1.))
        self.p_grain["WGT"].value = dim
        if t < 1.7:
            self.p_grain["MODE"].value = 0
            self.p_grain["MIR"].value = 0.
            self.v_grain.render(moderngl.POINTS)
            if mirror > 0.01:
                self.p_grain["MIR"].value = mirror
                self.v_grain.render(moderngl.POINTS)
        if t > .62 and (t <= 3.1 or t >= T_FREE - .12):
            self.p_grain["MODE"].value = 1
            self.p_grain["MIR"].value = 0.
            self.v_grain.render(moderngl.POINTS)
            if mirror > 0.01:
                self.p_grain["MIR"].value = mirror
                self.v_grain.render(moderngl.POINTS)
        if 9.20 + HOLD < t < FIELD_END:
            first = 0
            for tier, (num, n) in enumerate(FIELD):
                num = min(num, self.flowers - first)
                self.p_field["BASE"].value = first
                self.p_field["WGT"].value = self.count / n
                self.p_field["MIR"].value = 0.
                self.v_field.render(moderngl.POINTS, vertices=n, instances=num)
                if mirror > 0.01 and (tier == 0 or Q["mirror_near"] >= 100):
                    self.p_field["MIR"].value = mirror
                    self.v_field.render(moderngl.POINTS, vertices=n, instances=num)
                first += num

    def finish(self, to_screen=None):
        """bloom, tone mapping, optional readback"""
        src = self.hdr
        if Q["fast_bloom"]:
            for i in range(1, 7):
                self.f_mip[i].use()
                src.use(0)
                self.quad(self.p_down)
                src = self.mip[i]
            self.p_up["K"].value = .68
            for i in range(5, 0, -1):
                self.f_blur[i].use()
                src.use(0)
                self.mip[i].use(1)
                self.quad(self.p_up)
                src = self.blur[i]
        else:
            for tex, fb in zip(self.mip, self.f_mip):
                fb.use()
                src.use(0)
                self.quad(self.p_down)
                src = tex
            self.p_up["K"].value = .62
            for i in range(5, -1, -1):
                self.f_blur[i].use()
                src.use(0)
                self.mip[i].use(1)
                self.quad(self.p_up)
                src = self.blur[i]
        if to_screen is not None:
            self.ctx.screen.use()
            self.ctx.viewport = (0, 0, to_screen[0], to_screen[1])
            self.hdr.use(0)
            src.use(1)
            self.quad(self.p_final)
            return None
        self.f_out.use()
        self.hdr.use(0)
        src.use(1)
        self.quad(self.p_final)
        return np.frombuffer(self.f_out.read(components=3), "u1").reshape(H, W, 3)[::-1].copy()

    def render(self, t, to_screen=None):
        c, early = self.ctx, t < 6
        pose, cam = self.crystal(t), self.camera(t)

        beat = phase = 0.
        for b, a in zip(BEATS, (1., .75, .75, .62, .62)):
            if b <= t < b + .90:
                phase = (t - b) / .90
                beat = a * min(1, (t - b) / .06) * (1 - float(ease(.75, 1, phase)))
        self.pose_petals(t, beat * math.sin(math.pi * min(phase * 1.6, 1)))

        # the ring: field, sky, cabin, then two serene enchanted-night pulses
        ring = ring_light = 0.
        for n, b in enumerate(BEATS):
            s = t - b - .12
            if 0 <= s < 2.6 and (n == len(BEATS) - 1 or t < BEATS[n + 1] + .12):
                ring = .3 + 1.1 * s + (3.3, 6., 52., 8., 10.)[n] * s * s
                ring_light = (1., .55, .60, .48, .48)[n] * math.exp(-s / (1.2, .9, .9, 1.1, 1.1)[n]) * float(ease(0, .25, s))

        # brightness of the heart and of the frost
        q = t - T_HIT
        first = BEATS[0] + .1
        glow = .5 * beat + curve(t, (0, 1.), (1.6, .95), (3.6, .85), (first, 1.15), (6.2, .85),
                                 (9.6 + HOLD, .85), (11.6 + HOLD, .8), (14.6 + HOLD, 1.))
        frost_light = curve(t, (T_HIT - .1, 0.), (T_HIT, 1.), (1.6, .7), (3.6, .8), (first, 1.1), (6.0, .7),
                            (9.5 + HOLD, .7), (10.6 + HOLD, .8), (12.0 + HOLD, .5))
        if q > 0:
            frost_light += 1.6 * math.exp(-q / .16)
        frost_tip = curve(t, (1.0, 1.), (2.6, 0.), (10.3 + HOLD, 0.), (10.7 + HOLD, .5), (12.0 + HOLD, .5))

        # crystal <-> flower
        x = float(ease(.6, 1.6, t)) if early else 1 - float(ease(T_GATHER, 13.7 + HOLD, t))
        heart = pose[1] * (1 - x) + HEART * x
        opened = 1 - (1 - float(np.clip((t - OPEN0) / (OPEN1 - OPEN0), 0, 1))) ** 2.2 if early else 0.
        shard_ice = 1 - float(ease(1.15, 1.75, t)) if early else -1.
        solid = .75 - 1.5 * float(ease(OPEN0 - .06, 1.0, t)) if early \
            else -.72 + 1.47 * float(ease(SOLID0, SOLID1, t))

        # sky and cabin
        aurora = curve(t, (BEATS[1] + .1, 0.), (BEATS[1] + 1.5, 1.), (10.3 + HOLD, 1.), (12.2 + HOLD, 0.))
        night = .35 + .65 * curve(t, (3.4, 0.), (5.4, .55), (BEATS[1] + 1.3, 1.),
                                  (10.3 + HOLD, 1.), (12.4 + HOLD, 0.))
        s = t - T_LIGHT
        window = 0. if s < 0 else (1 - math.exp(-s / .07)) * (1 + .9 * math.exp(-s / .28)) \
            * (1 - float(ease(10.6 + HOLD, 12. + HOLD, t)))
        spill = (1 - .45 * float(ease(.7, 2.6, t))) * (1 - float(ease(3.0, 5.0, t))) if early \
            else float(ease(13.4 + HOLD, 15. + HOLD, t))

        eye, w, u, v = (tuple(k) for k in cam)
        view = dict(EYE=eye, CW_=w, CU=u, CV=v, ASP=W / H, TF=TAN, SHY=SHIFT, T=t, CC=tuple(pose[1]),
                    CR=tuple(pose[0].T.flatten()), SOL=solid, BA=beat, PH=phase)
        plant = dict(GROW=grown(t), HI=glow, HP=tuple(heart))
        lp = 2 * math.pi * t / T_END
        met_on = 1.0 if ((10.6 <= t <= 12.1) or (15.8 <= t <= 17.3) or (20.4 <= t <= 21.9)) else 0.0
        self.put(self.p_grain, OPN=opened, **plant, **view)
        self.put(self.p_field, EYE=eye, CW_=w, CU=u, CV=v, ASP=W / H, TF=TAN, SHY=SHIFT, T=t,
                 RING=ring if ring_light > .015 else -50.)
        self.put(self.p_frost, GT=float(frost(t, T_HIT)), GI=frost_light, FG=frost_tip, **view)
        self.put(self.p_world, A=aurora, LOW=night, AU_Q=(math.cos(lp), math.sin(lp)), RING=ring, RA=ring_light,
                 WARM=window, GLOW=spill, MET_ON=met_on, **view)
        self.put(self.p_gem, MK=.30, HI=1., SA=shard_ice, **view)
        self.put(self.p_snow, EYE=eye, CW_=w, CU=u, CV=v, ASP=W / H, TF=TAN, SHY=SHIFT, T=t)
        ff_env = float(ease(4.5, 7.2, t)) * (1 - float(ease(T_FREE - .4, T_FREE + 1.8, t)))
        if ff_env > 0.01:
            self.put(self.p_ff, EYE=eye, CW_=w, CU=u, CV=v, ASP=W / H, TF=TAN, SHY=SHIFT, T=t, ENV=ff_env)

        c.disable(moderngl.BLEND)
        self.hgt_tex.use(2)
        self.vor_tex.use(3)
        if self.f_bg is not None:
            self.f_bg.use()
            self.quad(self.p_world)
            self.f_hdr.use()
            self.bg_tex.use(0)
            self.quad(self.p_copy)
        else:
            self.f_hdr.use()
            self.quad(self.p_world)
        if t < 1.8 or t > SOLID0 - .1:
            box = self.gem_scissor(pose, cam, opened)
            if box is not None:
                self.p_gem["SH"].write(self.shards(opened).reshape(-1, 4).astype("f4").tobytes())
                c.enable(moderngl.BLEND)
                c.blend_func = moderngl.ONE, moderngl.ONE_MINUS_SRC_ALPHA
                c.scissor = box
                self.quad(self.p_gem)
                c.scissor = None
        c.enable(moderngl.BLEND | moderngl.PROGRAM_POINT_SIZE)
        c.blend_func = moderngl.ONE, moderngl.ONE
        self.v_frost.render(moderngl.POINTS)
        mirror = curve(t, (3.2, .17), (6.2, .42), (9.8 + HOLD, .42), (12.0 + HOLD, .17))
        if .7 < t < 13.2 + HOLD:
            self.draw_ice(t, cam, mirror, dict(A=aurora, LOW=night, RING=ring, **plant, **view))
        self.draw_grains(t, mirror)
        sp_n = self.sprites(t, cam, pose)
        if sp_n > 0:
            self.v_sprite.render(moderngl.POINTS, vertices=sp_n)
        self.v_snow.render(moderngl.POINTS)
        if ff_env > 0.01:
            self.v_ff.render(moderngl.POINTS)
        c.disable(moderngl.BLEND)
        return self.finish(to_screen=to_screen)


# --------------------------------------------------------------- run
def main():
    global W, H
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--res", help="render resolution WxH (default: desktop 16:9)")
    ap.add_argument("--scale", type=float, default=None, help="internal render scale (defaults to preset scale)")
    ap.add_argument("--quality", choices=sorted(PRESETS), default=None,
                    help="auto (nvidia60 on NVIDIA, smooth60 on iGPU), fast, balanced, ultra")
    ap.add_argument("--fullscreen", action="store_true", help="run fullscreen")
    ap.add_argument("--windowed", action="store_true", help="show window title bar/frame")
    ap.add_argument("--vsync", action="store_true", help="cap frame rate to monitor refresh rate")
    ap.add_argument("--snap", help="save PNGs at these seconds and exit, e.g. 0,2.3,9.3")
    ap.add_argument("--out", default="snaps", help="output folder for --snap")
    ap.add_argument("--video", help="save as 60 fps mp4 (needs ffmpeg)")
    args = ap.parse_args()

    # use true physical desktop resolution on Windows (avoids 125% DPI downscaling)
    if os.name == "nt":
        try:
            import ctypes
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass

    if args.res:
        rw, rh = (int(x) for x in args.res.lower().split("x"))
    else:
        pygame.display.init()
        info = pygame.display.Info()
        rw, rh = info.current_w, info.current_h
        if rw <= 0 or rh <= 0:
            rw, rh = 1920, 1080

    if args.snap or args.video:
        quality = args.quality or "nvidia60"
        scale = args.scale if args.scale is not None else PRESETS[quality]["r_scale"]
        W = max(320, int(round(rw * scale / 2)) * 2)
        H = max(180, int(round(rh * scale / 2)) * 2)
        t0 = time.perf_counter()
        sc = Scene(quality=quality)
        print(f"ready in {time.perf_counter() - t0:.1f}s, {sc.gpu} ({W}x{H}, {quality})")
        if args.snap:
            os.makedirs(args.out, exist_ok=True)
            for s in sorted(float(v) for v in args.snap.split(",")):
                p = os.path.join(args.out, f"ice_flower_{s:05.2f}.png")
                pygame.image.save(pygame.image.frombuffer(sc.render(s % T_END).tobytes(), (W, H), "RGB"), p)
                print(f"saved {p}")
            return
        cmd = ["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
               "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
               "-vf", "scale=out_color_matrix=bt709:out_range=tv", "-colorspace", "bt709",
               "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
               "-c:v", "libx264", "-preset", "fast", "-crf", "16", "-pix_fmt", "yuv420p",
               "-movflags", "+faststart", args.video]
        proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
        t1 = time.perf_counter()
        for i in range(FRAMES):
            proc.stdin.write(sc.render(i / FPS).tobytes())
            if i % 60 == 0:
                print(f"\r{i / FPS:5.1f}/{T_END:.1f} s", end="", flush=True)
        proc.stdin.close()
        if proc.wait():
            raise SystemExit("ffmpeg failed")
        print(f"\nwrote {args.video} ({time.perf_counter() - t1:.1f}s)")
        return

    pygame.init()
    pygame.display.gl_set_attribute(pygame.GL_CONTEXT_MAJOR_VERSION, 4)
    pygame.display.gl_set_attribute(pygame.GL_CONTEXT_MINOR_VERSION, 3)
    pygame.display.gl_set_attribute(pygame.GL_CONTEXT_PROFILE_MASK, pygame.GL_CONTEXT_PROFILE_CORE)
    flags = pygame.OPENGL | pygame.DOUBLEBUF
    if args.fullscreen:
        flags |= pygame.FULLSCREEN
    elif not args.windowed:
        flags |= pygame.NOFRAME
    pygame.display.set_mode((rw, rh), flags, vsync=1 if args.vsync else 0)
    pygame.display.set_caption("FROST BLOOM")
    ctx = moderngl.create_context(require=430)
    gpu_name = ctx.info["GL_RENDERER"]
    quality = args.quality or ("nvidia60" if "NVIDIA" in gpu_name.upper() else "smooth60")
    scale = args.scale if args.scale is not None else PRESETS[quality]["r_scale"]
    W = max(320, int(round(rw * scale / 2)) * 2)
    H = max(180, int(round(rh * scale / 2)) * 2)

    t0 = time.perf_counter()
    sc = Scene(ctx=ctx, quality=quality)
    print(f"ready in {time.perf_counter() - t0:.1f}s, {sc.gpu} ({rw}x{rh} display, {W}x{H} render, {quality})")

    start = time.perf_counter()
    fps_t, frames = start, 0
    while True:
        for e in pygame.event.get():
            if e.type == pygame.QUIT or (e.type == pygame.KEYDOWN and e.key == pygame.K_ESCAPE):
                return
            if e.type == pygame.KEYDOWN and e.key == pygame.K_SPACE:
                start = time.perf_counter()
        sc.render((time.perf_counter() - start) % T_END, to_screen=(rw, rh))
        pygame.display.flip()
        frames += 1
        now = time.perf_counter()
        if now - fps_t >= 1.0:
            fps = frames / (now - fps_t)
            pygame.display.set_caption(f"FROST BLOOM — {fps:.0f} FPS ({rw}x{rh}, {quality})")
            print(f"fps: {fps:.1f}", flush=True)
            fps_t, frames = now, 0


if __name__ == "__main__":
    main()
