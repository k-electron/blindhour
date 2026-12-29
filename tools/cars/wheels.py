"""wheels.glb: six rim designs plus tyre, disc and caliper. Unit wheel: tyre radius 1, width 1, outer face +X.

Every spinning part also comes as `<name>_lo`, about a fifth of the triangles, for cars that are not the player's
once they are more than a few metres from the lens: same silhouette and spoke pattern, no tread, lugs or chamfers.
"""

import functools

import numpy as np

from geom import flat_or_smooth, lathe, loft, orient
from glb import Glb

TAU = 2 * np.pi
LOW_SEGS = 24


def pol(x, r, a):
    """Cylindrical (axial x, radius, angle) to 3D; a = 0 points up, positive towards +Z."""
    return np.stack([x * np.ones_like(a), r * np.cos(a), r * np.sin(a)], -1)


def spoke(a0, r0, r1, width, face, thick, twist=0.0, n=8, lo=False):
    """A chamfered spoke from radius r0 to r1. width/face/thick are (hub, mid, rim) triples."""
    if lo:
        n = 4 if abs(twist) > 0.5 else 3
    rings = []
    for t in np.linspace(0, 1, n):
        r = r0 + (r1 - r0) * t
        interp = lambda v: np.interp(t, [0, 0.55, 1], v)
        w, x, th = interp(width), interp(face), interp(thick)
        a = a0 + twist * t**1.4
        c = min(0.022, w * 0.3)
        sec = [(-w / 2, x - th), (-w / 2 * 1.04, x - 0.028), (-w / 2 + c, x), (w / 2 - c, x), (w / 2 * 1.04, x - 0.028), (w / 2, x - th)]
        if lo:  # a plain box section, ends buried in the hub and barrel
            sec = [(-w / 2, x - th), (-w / 2, x), (w / 2, x), (w / 2, x - th)]
        rings.append(np.array([pol(ax, np.hypot(r, s), a + np.arctan2(s, r)) for s, ax in sec]))
    return loft(rings, cap_start=not lo, cap_end=not lo)


def barrel(lip_r, lip_x, segs=36, step=0.0, lo=False):
    if lo:
        prof = [(0.36, 0.705), (lip_x, lip_r + 0.012), (lip_x + 0.012, lip_r - 0.004), (lip_x - 0.055 - step, lip_r - 0.055), (-0.36, 0.605)]
        return lathe(prof, LOW_SEGS, axis=0)
    prof = [
        (0.36, 0.705), (lip_x, lip_r + 0.012), (lip_x + 0.012, lip_r - 0.004), (lip_x - 0.008, lip_r - 0.024),
        (lip_x - 0.055 - step, lip_r - 0.055), (0.08, 0.618), (-0.36, 0.605), (-0.4, 0.7),
    ]
    return lathe(prof, segs, axis=0)


def hub(x, radius=0.2, lugs=5, lug_r=0.125, lo=False):
    if lo:
        return [lathe([(x - 0.015, radius), (x + 0.004, radius * 0.45), (x + 0.04, 0.001)], 10, axis=0)]
    parts = [lathe([(x - 0.12, radius * 1.05), (x - 0.015, radius), (x, radius * 0.86), (x + 0.004, radius * 0.45), (x + 0.03, radius * 0.4), (x + 0.04, 0.001)], 24, axis=0)]
    for i in range(lugs):
        a = TAU * i / lugs + TAU / lugs / 2
        c = pol(0, lug_r, a)
        parts.append(lathe([(x - 0.01, 0.028), (x + 0.028, 0.027), (x + 0.036, 0.016), (x + 0.036, 0.001)], 8, axis=0, center=c))
    return parts


def lip(prof, lo):
    """The decorative ring some rims carry inside the barrel; the low one drops its hidden edges."""
    return lathe(prof[-4:-1] if lo else prof, LOW_SEGS if lo else 36, axis=0)


def rim(kind, lo=False):
    spk = functools.partial(spoke, lo=lo)
    brl = functools.partial(barrel, lo=lo)
    centre = functools.partial(hub, lo=lo)
    parts = []
    if kind == 1:  # five tapered blades, concave
        parts.append(brl(0.735, 0.43))
        for i in range(5):
            a = TAU * i / 5
            parts.append(spk(a, 0.15, 0.675, (0.2, 0.13, 0.17), (0.27, 0.31, 0.42), (0.1, 0.075, 0.07)))
        parts += centre(0.29, 0.21)
    elif kind == 2:  # twin five
        parts.append(brl(0.74, 0.43))
        for i in range(5):
            a = TAU * i / 5
            for s in (-1, 1):
                parts.append(spk(a + s * 0.12, 0.17, 0.68, (0.085, 0.062, 0.07), (0.33, 0.37, 0.41), (0.08, 0.065, 0.06), twist=s * 0.11))
        parts += centre(0.35, 0.21)
    elif kind == 3:  # fine mesh of Y spokes
        parts.append(brl(0.66, 0.44, step=0.02))
        for i in range(10):
            a = TAU * i / 10
            parts.append(spk(a, 0.16, 0.42, (0.075, 0.055, 0.052), (0.34, 0.35, 0.37), (0.07, 0.055, 0.05), n=4))
            for s in (-1, 1):
                parts.append(spk(a + s * 0.01, 0.4, 0.62, (0.05, 0.045, 0.048), (0.37, 0.385, 0.41), (0.055, 0.05, 0.045), twist=s * 0.26, n=5))
        parts.append(lip([(0.3, 0.66), (0.405, 0.645), (0.425, 0.62), (0.39, 0.6), (0.3, 0.6)], lo))
        parts += centre(0.355, 0.2, lug_r=0.12)
    elif kind == 4:  # six chunky rally spokes
        parts.append(brl(0.72, 0.42))
        for i in range(6):
            a = TAU * i / 6
            parts.append(spk(a, 0.17, 0.67, (0.15, 0.135, 0.19), (0.31, 0.39, 0.4), (0.12, 0.1, 0.09), n=7))
        parts += centre(0.33, 0.23, lugs=6, lug_r=0.14)
    elif kind == 5:  # deep dish, five broad spokes
        parts.append(brl(0.74, 0.47, step=0.13))
        for i in range(5):
            a = TAU * i / 5
            parts.append(spk(a, 0.14, 0.655, (0.19, 0.24, 0.2), (0.3, 0.22, 0.24), (0.1, 0.08, 0.07), n=7))
        parts.append(lip([(0.2, 0.65), (0.285, 0.645), (0.3, 0.625), (0.25, 0.6)], lo))
        parts += centre(0.33, 0.2)
    else:  # swept aero turbine
        parts.append(brl(0.75, 0.43))
        for i in range(11):
            a = TAU * i / 11
            parts.append(spk(a, 0.17, 0.69, (0.11, 0.17, 0.2), (0.36, 0.41, 0.415), (0.05, 0.04, 0.04), twist=0.62, n=8))
        parts.append(lip([(0.34, 0.71), (0.415, 0.695), (0.43, 0.67), (0.37, 0.655)], lo))
        parts += centre(0.38, 0.22, lugs=0)
    return parts


def tyre(lo=False):
    if lo:
        half = [(0.355, 0.69), (0.47, 0.745), (0.5, 0.815), (0.496, 0.915), (0.43, 0.985), (0.235, 1.0)]
        return [lathe(half + [(-x, r) for x, r in reversed(half)], LOW_SEGS, axis=0)]
    half = [(0.355, 0.69), (0.425, 0.712), (0.47, 0.745), (0.5, 0.815), (0.497, 0.855), (0.503, 0.865), (0.496, 0.915), (0.472, 0.955), (0.43, 0.985),
            (0.35, 0.998), (0.235, 1.0), (0.222, 0.962), (0.18, 0.962), (0.167, 1.0), (0.065, 1.0), (0.052, 0.962)]
    prof = half + [(-x, r) for x, r in reversed(half)]
    return [lathe(prof, 36, axis=0)]


def disc(lo=False):
    if lo:
        return [lathe([(0.0, 0.575), (0.11, 0.575), (0.11, 0.36), (0.13, 0.27), (0.22, 0.24), (0.225, 0.001)], 20, axis=0)]
    return [
        lathe([(0.03, 0.34), (0.105, 0.35), (0.11, 0.36), (0.11, 0.565), (0.1, 0.575), (0.065, 0.575), (0.065, 0.55), (0.045, 0.55), (0.045, 0.575), (0.01, 0.575), (0.0, 0.565), (0.0, 0.34)], 32, axis=0),
        lathe([(0.105, 0.36), (0.13, 0.27), (0.21, 0.25), (0.225, 0.22), (0.225, 0.001)], 32, axis=0),
    ]


def caliper():
    ang = np.linspace(-2.05, -0.95, 10)
    rings = []
    for i, a in enumerate(ang):
        end = 0.0 if 0 < i < len(ang) - 1 else 0.022
        sec = [(-0.06 + end, 0.45 + end), (-0.05, 0.615 - end), (0.0, 0.625 - end), (0.15 - end, 0.615 - end), (0.185 - end, 0.58), (0.185 - end, 0.45), (0.14, 0.4 + end), (-0.03, 0.41 + end)]
        rings.append(np.array([pol(x, r, a) for x, r in sec]))
    return [loft(rings, cap_start=True, cap_end=True)]


def merge(parts, crease=42):
    ps, ns, ts, base = [], [], [], 0
    for p, t in parts:
        p, n, t = flat_or_smooth(p, t, crease)
        ps.append(p)
        ns.append(n)
        ts.append(t + base)
        base += len(p)
    p, n, t = np.vstack(ps), np.vstack(ns), np.vstack(ts)
    key = np.concatenate([np.round(p / 4e-4), np.round(n * 30)], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1)[t]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    return p[first], n[first], t


def write(path, finish, raw):
    g = Glb()
    tris = {}
    alloy = dict(color=(0.55, 0.56, 0.58), metallic=1.0, roughness=0.28)
    rubber = dict(color=(0.006, 0.006, 0.007), metallic=0.0, roughness=0.82)
    steel = dict(color=(0.2, 0.2, 0.21), metallic=1.0, roughness=0.42)
    nodes = []
    for suffix, lo in (('', False), ('_lo', True)):
        nodes += [(f'rim_{i}{suffix}', rim(i, lo), alloy) for i in range(1, 7)]
        nodes += [(f'tyre{suffix}', tyre(lo), rubber), (f'disc{suffix}', disc(lo), steel)]
    nodes.append(('caliper', caliper(), dict(color=(0.55, 0.015, 0.012), metallic=0.2, roughness=0.32)))
    for name, parts, mat in nodes:
        # Orient each closed part outwards; open lathes are drawn double sided.
        parts = [(p, orient(p, t)) for p, t in parts]
        p, n, t = merge(parts)
        tris[name] = int(len(t))
        g.node(name, [g.primitive(p, n, t, g.material(name, double=True, **mat))])
    finish(g, path, raw)
    print('wheels', tris, path.stat().st_size // 1024, 'KB')
    return {'radius': 1, 'width': 1, 'rimRadius': 0.72, 'rims': [f'rim_{i}' for i in range(1, 7)], 'triangles': tris}
