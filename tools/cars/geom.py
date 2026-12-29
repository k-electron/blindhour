"""Small mesh toolkit for the car generator. Coordinates are GLB space: metres, +X left, +Y up, +Z forward."""

import numpy as np


class Mesh:
    """Triangle soup grouped by (node, material). Each chunk carries its own positions and normals."""

    def __init__(self):
        self.chunks = {}

    def add(self, node, mat, p, n, tri, col=None):
        p = np.asarray(p, dtype=np.float64).reshape(-1, 3)
        tri = np.asarray(tri, dtype=np.int64).reshape(-1, 3)
        if len(tri) == 0:
            return
        if n is None:
            p, n, tri = flat_or_smooth(p, tri)
        n = np.asarray(n, dtype=np.float64).reshape(-1, 3)
        self.chunks.setdefault((node, mat), []).append((p, n, tri))

    def merged(self, node, mat):
        ps, ns, ts, base = [], [], [], 0
        for p, n, t in self.chunks[(node, mat)]:
            ps.append(p)
            ns.append(n)
            ts.append(t + base)
            base += len(p)
        return weld(np.vstack(ps), np.vstack(ns), np.vstack(ts))

    def keys(self):
        return list(self.chunks.keys())

    def tris(self, pred=lambda node: True):
        return sum(len(self.merged(n, m)[2]) for n, m in self.chunks if pred(n))


def weld(p, n, t, tol=4e-4):
    """Merge vertices that share position and (nearly) normal; drop degenerate triangles."""
    key = np.concatenate([np.round(p / tol), np.round(n * 24)], axis=1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1)[t]
    p, n = p[first], n[first]
    keep = (t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])
    t = t[keep]
    area = np.linalg.norm(np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]), axis=1)
    t = t[area > 1e-9]
    used = np.unique(t)
    remap = np.full(len(p), -1)
    remap[used] = np.arange(len(used))
    return p[used], n[used], remap[t]


def unit(v):
    v = np.asarray(v, dtype=np.float64)
    l = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(l, 1e-12)


def flat_or_smooth(p, t, crease_deg=38):
    """Vertex normals that stay sharp across edges steeper than crease_deg."""
    fn = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
    fu = unit(fn)
    keyp = np.round(p / 2e-4).astype(np.int64)
    _, pid = np.unique(keyp, axis=0, return_inverse=True)
    pid = pid.reshape(-1)
    faces_of = {}
    for f, tri in enumerate(t):
        for v in tri:
            faces_of.setdefault(pid[v], []).append(f)
    cos = np.cos(np.radians(crease_deg))
    op, on, ot = [], [], []
    for f, tri in enumerate(t):
        idx = []
        for v in tri:
            adj = faces_of[pid[v]]
            sel = [g for g in adj if fu[g] @ fu[f] > cos]
            nv = unit(fn[sel].sum(axis=0)) if sel else fu[f]
            idx.append(len(op))
            op.append(p[v])
            on.append(nv)
        ot.append(idx)
    return np.array(op), np.array(on), np.array(ot)


def grid_tris(nu, nv, flip=False):
    """Triangles for an (nu, nv) vertex grid indexed i*nv + j."""
    i, j = np.meshgrid(np.arange(nu - 1), np.arange(nv - 1), indexing='ij')
    a = (i * nv + j).ravel()
    b = a + 1
    c = a + nv + 1
    d = a + nv
    t = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
    return t[:, ::-1] if flip else t


def loft(rings, closed=True, cap_start=False, cap_end=False):
    """Skin a list of equally sized point loops. Returns (p, t)."""
    rings = [np.asarray(r, dtype=np.float64) for r in rings]
    if closed:
        rings = [np.vstack([r, r[:1]]) for r in rings]
    nv = len(rings[0])
    p = np.vstack(rings)
    t = grid_tris(len(rings), nv)
    extra = []
    for flag, idx, rev in ((cap_start, 0, False), (cap_end, len(rings) - 1, True)):
        if not flag:
            continue
        r = rings[idx]
        c = len(p) + len(extra)
        extra.append(r[:-1].mean(axis=0) if closed else r.mean(axis=0))
        base = idx * nv
        for j in range(nv - 1):
            tri = [c, base + j + 1, base + j]
            t = np.vstack([t, tri[::-1] if rev else tri])
    if extra:
        p = np.vstack([p, extra])
    return p, orient(p, t)


def orient(p, t):
    """Flip a closed-ish shell so that its signed volume is positive."""
    c = p.mean(axis=0)
    a, b, d = p[t[:, 0]] - c, p[t[:, 1]] - c, p[t[:, 2]] - c
    vol = np.einsum('ij,ij->i', a, np.cross(b, d)).sum()
    return t if vol >= 0 else t[:, ::-1]


def superellipse(rx, ry, n=2.0, count=16, rot=0.0):
    a = np.linspace(0, 2 * np.pi, count, endpoint=False) + rot
    c, s = np.cos(a), np.sin(a)
    return np.stack([rx * np.sign(c) * np.abs(c) ** (2 / n), ry * np.sign(s) * np.abs(s) ** (2 / n)], 1)


def rbox(center, size, r=0.02, axis='z', n_corner=4.5, segs=16, rot=None):
    """Rounded box built as a loft of superellipse sections along `axis`."""
    sx, sy, sz = size
    ax = 'xyz'.index(axis)
    other = [i for i in range(3) if i != ax]
    half = [sx / 2, sy / 2, sz / 2]
    l = half[ax]
    r = min(r, l, half[other[0]], half[other[1]]) * 0.999
    stations = [(-l, 1.0), (-l + r * 0.35, 0.3), (-l + r, 0.0), (l - r, 0.0), (l - r * 0.35, 0.3), (l, 1.0)]
    rings = []
    for d, shrink in stations:
        sec = superellipse(half[other[0]] - r * shrink, half[other[1]] - r * shrink, n_corner, segs, np.pi / segs)
        ring = np.zeros((segs, 3))
        ring[:, other[0]] = sec[:, 0]
        ring[:, other[1]] = sec[:, 1]
        ring[:, ax] = d
        rings.append(ring)
    p, t = loft(rings, cap_start=True, cap_end=True)
    if rot is not None:
        p = p @ rot.T
    return p + np.asarray(center), t


def rot_x(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = np.cos(a), np.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


def sweep(path, profile, up=(0, 1, 0), caps=True, scale=None):
    """Sweep a closed 2D profile (a = sideways, b = up) along a 3D path."""
    path = np.asarray(path, dtype=np.float64)
    tang = unit(np.gradient(path, axis=0))
    up = np.broadcast_to(np.asarray(up, dtype=np.float64), path.shape)
    side = unit(np.cross(up, tang))
    upv = unit(np.cross(tang, side))
    sc = np.ones(len(path)) if scale is None else np.asarray(scale)
    rings = [path[i] + sc[i] * (np.outer(profile[:, 0], side[i]) + np.outer(profile[:, 1], upv[i])) for i in range(len(path))]
    return loft(rings, cap_start=caps, cap_end=caps)


def tube(path, radius, segs=8, caps=True):
    path = np.asarray(path, dtype=np.float64)
    tang = unit(np.gradient(path, axis=0))
    ref = np.array([0.0, 1.0, 0.0])
    if np.abs(tang @ ref).max() > 0.9:
        ref = np.array([1.0, 0.0, 0.0])
        if np.abs(tang @ ref).max() > 0.9:
            ref = np.array([0.0, 0.0, 1.0])
    return sweep(path, superellipse(radius, radius, 2, segs), up=ref, caps=caps)


def lathe(profile, segs=32, axis=0, center=(0, 0, 0), closed=False, a0=0.0, a1=2 * np.pi):
    """Revolve a list of (along_axis, radius) points around the given axis."""
    profile = np.asarray(profile, dtype=np.float64)
    full = abs((a1 - a0) - 2 * np.pi) < 1e-6
    ang = np.linspace(a0, a1, segs + 1)
    o1, o2 = [(1, 2), (2, 0), (0, 1)][axis]
    rings = []
    for a in ang:
        ring = np.zeros((len(profile), 3))
        ring[:, axis] = profile[:, 0]
        ring[:, o1] = profile[:, 1] * np.cos(a)
        ring[:, o2] = profile[:, 1] * np.sin(a)
        rings.append(ring + np.asarray(center))
    nv = len(profile)
    p = np.vstack(rings)
    t = grid_tris(len(rings), nv)
    if closed:
        extra = []
        for i in range(len(rings) - 1):
            a, b = i * nv, (i + 1) * nv
            extra += [[a + nv - 1, a, b], [a + nv - 1, b, b + nv - 1]]
        t = np.vstack([t, extra])
    _ = full
    return p, t


def mirror_x(p, t, n=None):
    p2 = p * np.array([-1, 1, 1])
    t2 = t[:, ::-1]
    n2 = None if n is None else n * np.array([-1, 1, 1])
    return p2, t2, n2
