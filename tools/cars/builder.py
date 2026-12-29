"""Turns a design dictionary into meshes: shell, openings, lamps, arches, cabin, details, add-ons."""

import numpy as np

from geom import Mesh, flat_or_smooth, lathe, loft, orient, rbox, rot_x, rot_y, rot_z, superellipse, sweep, tube, unit
from loft import KS, Patch, Shell, poly_sdf, round_poly

SYM = np.array([-1.0, 1.0, 1.0])


class Car:
    def __init__(self, name, d):
        self.name, self.d = name, d
        d = dict(d)
        for key in ('dents', 'humps'):
            d[key] = [dict(f, _poly=round_poly(f['poly'], 0.08)) for f in d.get(key, [])]
        self.sh = Shell(d)
        self.d = d
        self.w = d['wheels']
        self.x_in = self.w['track'] / 2 - self.w['tw'] / 2 - 0.05
        self.mesh = Mesh()

    # ---- helpers ------------------------------------------------------------
    def add(self, node, mat, p, t, n=None):
        self.mesh.add(node, mat, p, n, t)

    def sym(self, node, mat, p, t, n=None):
        """Add a part and its mirror image across x = 0."""
        if n is None:
            p, n, t = flat_or_smooth(np.asarray(p, float), np.asarray(t))
        self.mesh.add(node, mat, p, n, t)
        self.mesh.add(node, mat, p * SYM, n * SYM, t[:, ::-1])

    def pts(self, space, pts, lift=0.0, step=0.035):
        """Densify a polyline given in surface space and return (positions, normals)."""
        pts = np.asarray(pts, float)
        scale = np.array([1.0, KS if space == 'zk' else 1.0])
        out = [pts[0]]
        for a, b in zip(pts[:-1], pts[1:]):
            n = max(1, int(np.ceil(np.linalg.norm((b - a) * scale) / step)))
            out += [a + (b - a) * (i / n) for i in range(1, n + 1)]
        u, k = self.sh.locate(space, np.array(out))
        P, N = self.sh.eval(u, k), self.sh.normal(u, k)
        return P + N * lift, N

    def strip(self, space, pts, width, mat, lift=0.002, node=None, step=0.035, mirror=True):
        P, N = self.pts(space, pts, lift, step)
        keep = np.concatenate([[True], np.linalg.norm(np.diff(P, axis=0), axis=1) > 2e-3])
        P, N = P[keep], N[keep]
        if len(P) < 2:
            return
        T = unit(np.gradient(P, axis=0))
        side = unit(np.cross(N, T))
        ring = np.stack([P - side * width / 2, P + side * width / 2], 1).reshape(-1, 3)
        nn = np.repeat(N, 2, axis=0)
        i = np.arange(len(P) - 1) * 2
        t = np.concatenate([np.stack([i, i + 3, i + 1], 1), np.stack([i, i + 2, i + 3], 1)])
        face = np.cross(ring[t[:, 1]] - ring[t[:, 0]], ring[t[:, 2]] - ring[t[:, 0]])
        flip = np.einsum('ij,ij->i', face, nn[t[:, 0]]) < 0
        t[flip] = t[flip][:, ::-1]
        (self.sym if mirror else self.add)(node or mat, mat, ring, t, nn)

    def surface_x(self, z, y):
        """Half width of the body side at (z, y), valid between the arches and nose caps."""
        ks = np.linspace(1.05, 5.4, 160)
        P = self.sh.eval(np.full(len(ks), z), ks)
        o = np.argsort(P[:, 1])
        return float(np.interp(y, P[o, 1], P[o, 0]))

    def deck(self, z, xs):
        """Height of the upper surface at station z for each |x| in xs."""
        ks = np.linspace(4.6, 7.0, 120)
        u = self.sh.u_of_z(np.full(len(ks), z), ks)
        P = self.sh.eval(u, ks)
        o = np.argsort(P[:, 0])
        return np.interp(np.abs(xs), P[o, 0], P[o, 1])

    # ---- shell and openings -------------------------------------------------
    def patch(self, nu, nk, lod=False):
        sh, d, w = self.sh, self.d, self.w
        pa = Patch(sh, nu, nk)
        for zw in (w['zf'], w['zr']):
            def arch(u, k, P, zw=zw):
                dz = P[:, 2] - zw
                dy = P[:, 1] - w['r']
                rad = np.where(dy > 0, np.hypot(dz, dy), np.abs(dz)) - w['arch']
                return np.maximum(np.maximum(rad, self.x_in - P[:, 0]), (k - 5.6) * KS)

            pa.cut(arch, 'hole')
        for g in d.get('glass', []):
            space, r = g.get('space', 'zk'), g.get('r', 0.07)
            poly = self.zk_poly(g['poly'], r) if space == 'zk' else round_poly(g['poly'], r)
            pa.cut(pa.region_sdf(space, poly, g.get('filt')), 'glass')
        for name, key in (('lampf', 'headlamp'), ('lampr', 'taillamp'), ('grille', 'grilles')):
            for f in d.get(key, []):
                space = f.get('space', {'lampf': 'fq', 'lampr': 'rq', 'grille': 'fq'}[name])
                zone = {'z': (sh.zf - f.get('zone', 0.85), None)} if space[0] == 'f' else {}
                if space[0] == 'r':
                    zone = {'z': (None, sh.zr + f.get('zone', 0.8))}
                filt = dict(zone, k=(0.5, 6.7), **f.get('filt', {}))
                pa.cut(pa.region_sdf(space, round_poly(f['poly'], f.get('r', 0.025)), filt), name)
        for key, label in (('black', 'trim'), ('bright', 'chrome'), ('reds', 'tail')):
            for f in d.get(key, []):
                space = f.get('space', 'zk')
                poly = self.zk_poly(f['poly'], f.get('r', 0.03)) if space == 'zk' else round_poly(f['poly'], f.get('r', 0.03))
                pa.cut(pa.region_sdf(space, poly, f.get('filt')), label)
        floor_k = d.get('floor_k', 1.12)
        pa.cut(lambda u, k, P: (k - floor_k) * KS, 'trim')
        return pa

    def zk_poly(self, poly, r):
        return round_poly([(p[0], p[1] * KS, *p[2:]) for p in poly], r)

    def shell(self):
        d, sh = self.d, self.sh
        pa = self.patch(d.get('nu', 84), d.get('nk', 34))
        N = pa.normals()
        self.pa = pa
        used = np.unique(pa.T[pa.L != pa.label('hole')])
        self.bounds = (pa.P[used].min(axis=0), pa.P[used].max(axis=0))

        def emit(label, node, mat, depth=0.0, wall=None, cover=False):
            tri = pa.faces(label)
            if len(tri) == 0:
                return
            used, t = pa.compact(tri)
            self.sym(node, mat, pa.P[used] - N[used] * depth, t, N[used])
            if cover:
                self.sym('glass', 'glass', pa.P[used] + N[used] * 0.001, t, N[used])
            if wall:
                E = pa.boundary(label)
                if len(E):
                    a, b = pa.P[E[:, 0]], pa.P[E[:, 1]]
                    a2, b2 = a - N[E[:, 0]] * depth, b - N[E[:, 1]] * depth
                    p = np.concatenate([a, b, b2, a2])
                    m = len(E)
                    i = np.arange(m)
                    t = np.concatenate(
                        [np.stack([i, i + m, i + 2 * m], 1), np.stack([i, i + 2 * m, i + 3 * m], 1)]
                    )
                    self.sym(node if wall == mat else wall, wall, p, t)

        emit('body', 'body', 'body')
        emit('trim', 'trim', 'trim')
        emit('chrome', 'chrome', 'chrome')
        emit('tail', 'tail', 'tail')
        emit('glass', 'glass', 'glass', 0.005, 'trim')
        head = d.get('headlamp', [{}])[0]
        tail = d.get('taillamp', [{}])[0]
        emit('lampf', 'trim', 'trim', head.get('depth', 0.055), 'chrome', head.get('cover', True))
        emit('lampr', 'trim', 'trim', tail.get('depth', 0.028), 'trim', tail.get('cover', False))
        emit('grille', 'trim', 'trim', d.get('grilles', [{}])[0].get('depth', 0.07), 'trim')
        self.arches(pa, N)

    def arches(self, pa, N):
        w = self.w
        E = pa.boundary('body', ['hole']).tolist()
        for other in ('trim', 'chrome', 'glass'):
            E += pa.boundary(other, ['hole']).tolist()
        E = np.array([e for e in E if min(pa.P[e[0], 0], pa.P[e[1], 0]) > self.x_in + 0.004])
        a, b = pa.P[E[:, 0]], pa.P[E[:, 1]]

        def band(x_of_a, x_of_b, x_of_a2, x_of_b2, node, mat):
            p0, p1, p2, p3 = b.copy(), a.copy(), a.copy(), b.copy()
            p0[:, 0], p1[:, 0], p2[:, 0], p3[:, 0] = x_of_b, x_of_a, x_of_a2, x_of_b2
            m = len(a)
            i = np.arange(m)
            t = np.concatenate([np.stack([i, i + m, i + 2 * m], 1), np.stack([i, i + 2 * m, i + 3 * m], 1)])
            self.sym(node, mat, np.concatenate([p0, p1, p2, p3]), t)

        lip_a = np.maximum(a[:, 0] - 0.022, self.x_in)
        lip_b = np.maximum(b[:, 0] - 0.022, self.x_in)
        inn = np.full(len(a), self.x_in)
        band(a[:, 0], b[:, 0], lip_a, lip_b, 'body', 'body')
        band(lip_a, lip_b, inn, inn, 'trim', 'trim')
        for zw in (w['zf'], w['zr']):  # inner wall of the wheel well
            ang = np.linspace(-0.25, np.pi + 0.25, 20)
            R = w['arch'] * 1.02
            ring = np.stack([np.full(20, self.x_in), w['r'] + R * np.sin(ang), zw + R * np.cos(ang)], 1)
            p = np.vstack([[self.x_in, w['r'] * 0.7, zw], ring])
            t = np.array([[0, i + 1, i + 2] for i in range(19)])
            if np.cross(p[t[5, 1]] - p[0], p[t[5, 2]] - p[0])[0] < 0:
                t = t[:, ::-1]
            self.sym('trim', 'trim', p, t)

    # ---- lamps and grille furniture ------------------------------------------
    def lamps(self):
        d = self.d
        for f in d.get('headlamp', []):
            dp = f.get('depth', 0.055)
            for line in f.get('drl', []):
                self.strip('fq', line, f.get('drl_w', 0.018), 'head', -dp * 0.3, step=0.025)
            for line in f.get('bezel', []):
                self.strip('fq', line, 0.012, 'chrome', -dp * 0.55, step=0.025)
            for q, y, r in f.get('proj', []):
                P, N = self.pts('fq', [(q, y), (q + 0.001, y)])
                self.projector(P[0] - N[0] * dp * 0.8, N[0], r, dp * 0.6)
        for f in d.get('taillamp', []):
            dp = f.get('depth', 0.028)
            for line in f.get('bars', []):
                self.strip('rq', line, f.get('bar_w', 0.024), 'tail', -dp * 0.35, step=0.025)
            for q, y, r in f.get('rounds', []):
                P, N = self.pts('rq', [(q, y), (q + 0.001, y)])
                self.round_lamp(P[0] - N[0] * dp * 0.9, N[0], r, dp)
        for f in d.get('grilles', []):
            self.slats(f)

    def frame(self, n):
        side = unit(np.cross([0, 1, 0], n))
        up = unit(np.cross(n, side))
        return side, up

    def disc(self, c, n, r0, r1, segs=14):
        side, up = self.frame(n)
        a = np.linspace(0, 2 * np.pi, segs, endpoint=False)
        ring = lambda r: c + r * (np.outer(np.cos(a), side) + np.outer(np.sin(a), up))
        return ring

    def round_piece(self, node, mat, c, n, profile, segs=14, mirror=True):
        """Revolve (offset along n, radius) pairs around the axis n through c."""
        segs = 9 if self.d.get('lite') else segs
        side, up = self.frame(n)
        a = np.linspace(0, 2 * np.pi, segs, endpoint=False)
        rings = [c + n * o + r * (np.outer(np.cos(a), side) + np.outer(np.sin(a), up)) for o, r in profile]
        p, t = loft(rings)
        mid = t[len(t) // 2]
        face = np.cross(p[mid[1]] - p[mid[0]], p[mid[2]] - p[mid[0]])
        if face @ (n + unit(p[mid].mean(axis=0) - c)) < 0:
            t = t[:, ::-1]
        (self.sym if mirror else self.add)(node, mat, p, t)

    def projector(self, c, n, r, h):
        self.round_piece('chrome', 'chrome', c, n, [(0, r * 1.25), (h, r * 1.2), (h, r * 0.95), (h * 0.6, r * 0.9)])
        self.round_piece('head', 'head', c, n, [(h * 0.55, r * 0.9), (h * 0.85, r * 0.6), (h * 0.95, r * 0.05)])

    def round_lamp(self, c, n, r, h):
        self.round_piece('chrome', 'chrome', c, n, [(0, r * 1.18), (h * 0.9, r * 1.15), (h * 0.9, r), (h * 0.4, r)])
        self.round_piece('tail', 'tail', c, n, [(h * 0.45, r), (h * 0.75, r * 0.7), (h * 0.85, r * 0.04)])

    def slats(self, f):
        style, poly = f.get('style', 'slats'), round_poly(f['poly'], f.get('r', 0.025))
        if self.d.get('lite') and style == 'mesh':
            style = 'slats'
        if style == 'open':
            return
        space = f.get('space', 'fq')
        depth = f.get('depth', 0.07)
        mat = f.get('mat', 'trim')
        q0, y0 = poly.min(axis=0)
        q1, y1 = poly.max(axis=0)
        q0 = max(q0, 0)
        if style == 'slats':
            lines = [((q0 - 0.02, y), (q1 + 0.02, y)) for y in np.arange(y0 + f.get('pitch', 0.045) * 0.6, y1, f.get('pitch', 0.045))]
        elif style == 'mesh':
            lines = []
            p = f.get('pitch', 0.075)
            h = y1 - y0
            for s in (1, -1):
                for c in np.arange(q0 - h, q1 + h, p):
                    lines.append(((c, y0 if s > 0 else y1), (c + h, y1 if s > 0 else y0)))
        else:  # vertical bars
            lines = [((q, y0 - 0.02), (q, y1 + 0.02)) for q in np.arange(q0 + f.get('pitch', 0.05) / 2, q1, f.get('pitch', 0.05))]
        for a, b in lines:
            a, b = np.array(a), np.array(b)
            s = np.linspace(0, 1, 60)
            q = a + np.outer(s, b - a)
            inside = (poly_sdf(poly, q) < -0.006) & (q[:, 0] >= 0)
            if inside.sum() < 3:
                continue
            idx = np.nonzero(inside)[0]
            seg = q[idx[0] : idx[-1] + 1]
            seg = [seg[0], seg[len(seg) // 2], seg[-1]]
            self.strip(space, seg, f.get('slat_w', 0.011), mat, -depth * 0.35, node=mat, step=0.12 if self.d.get('lite') else 0.06)

    # ---- details ------------------------------------------------------------
    def lines(self):
        for space, pts in self.d.get('lines', []):
            self.strip(space, pts, 0.007, 'trim', 0.0045, step=0.085 if self.d.get('lite') else 0.032)
        for space, pts, width, mat, lift in self.d.get('strips', []):
            self.strip(space, pts, width, mat, lift, step=0.09 if self.d.get('lite') else 0.035)

    def mirrors(self):
        m = self.d.get('mirror')
        if not m:
            return
        z, k = m['at']
        P, _ = self.pts('zk', [(z, k), (z + 0.001, k)])
        base = P[0]
        c = base + np.array([m.get('out', 0.17), m.get('up', 0.07), -0.02])
        hw, hh = m.get('w', 0.105), m.get('h', 0.062)
        n = 10 if self.d.get('lite') else 16
        rings = []
        for dz, sx, sy in [(-0.055, 0.93, 0.9), (-0.05, 1.0, 1.0), (-0.01, 1.04, 1.04), (0.03, 0.92, 0.9), (0.062, 0.62, 0.62), (0.075, 0.2, 0.25)]:
            s = superellipse(hw * sx, hh * sy, 3.2, n, np.pi / n)
            rings.append(np.stack([c[0] + s[:, 0] - 0.02 * (dz > 0.02), c[1] + s[:, 1], np.full(n, c[2] + dz)], 1))
        p, t = loft(rings, cap_end=True)
        self.sym('body', 'body', p, t)
        s = superellipse(hw * 0.93, hh * 0.9, 3.2, n, np.pi / n)
        face = np.stack([c[0] + s[:, 0], c[1] + s[:, 1], np.full(n, c[2] - 0.053)], 1)
        p = np.vstack([face, [c[0], c[1], c[2] - 0.053]])
        t = np.array([[n, i, (i + 1) % n] for i in range(n)])
        if np.cross(p[t[0, 1]] - p[t[0, 0]], p[t[0, 2]] - p[t[0, 0]])[2] > 0:
            t = t[:, ::-1]
        self.sym('chrome', 'chrome', p, t)
        stalk = np.array([base + [-0.02, -0.01, 0.0], base * 0.45 + c * 0.55 + [0, -0.045, 0], c + [-hw * 0.55, -hh * 0.55, 0]])
        p, t = sweep(stalk, superellipse(0.035, 0.012, 3, 6 if self.d.get('lite') else 8), up=(0, 1, 0))
        self.sym('trim', 'trim', p, t)

    def exhausts(self):
        for x, y, r, *rest in self.d.get('exhaust', []):
            zt = float(self.sh.tail(y)) + (rest[0] if rest else 0.008)
            c = (x, y, zt)
            segs = 8 if self.d.get('lite') else 16
            p, t = lathe([(0.22, r), (0.0, r), (-0.012, r * 0.93), (-0.012, r * 0.82), (0.0, r * 0.78), (0.12, r * 0.76)], segs, axis=2, center=c)
            face = np.cross(p[t[0, 1]] - p[t[0, 0]], p[t[0, 2]] - p[t[0, 0]])
            if face @ (p[t[0, 0]] - np.array([x, y, p[t[0, 0], 2]])) < 0:
                t = t[:, ::-1]
            self.sym('chrome', 'chrome', p, t)
            p, t = lathe([(0.1, 0.001), (0.1, r * 0.77)], segs, axis=2, center=c)
            if np.cross(p[t[1, 1]] - p[t[1, 0]], p[t[1, 2]] - p[t[1, 0]])[2] > 0:
                t = t[:, ::-1]
            self.sym('trim', 'trim', p, t)

    def diffuser(self):
        f = self.d.get('diffuser')
        if not f:
            return
        y0, y1, half, fins = f['y0'], f['y1'], f['half'], f.get('fins', 4)
        zt = float(self.sh.tail((y0 + y1) / 2))
        for x in np.linspace(-half, half, fins):
            prof = [(zt - 0.008, y0), (zt + 0.3, y0 + 0.02), (zt + 0.3, y1), (zt + 0.02, y1 - 0.015)]
            p = np.array([(x + s * 0.008, y, z) for s in (-1, 1) for z, y in prof])
            t = [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6]]
            for i in range(4):
                j = (i + 1) % 4
                t += [[i, i + 4, j + 4], [i, j + 4, j]]
            t = orient(p, np.array(t))
            self.add('trim', 'trim', p, t)

    def plate(self):
        y = self.d.get('plate_y')
        if y is None:
            return
        z = float(self.sh.tail(y))
        p, t = rbox((0, y, z - 0.004), (0.42, 0.13, 0.02), 0.008, axis='z', segs=8 if self.d.get('lite') else 16)
        self.add('trim', 'trim', p, t)

    def wipers(self):
        for a, b in self.d.get('wipers', []):
            P, N = self.pts('zk', [a, b], 0.014)
            p, t = tube(P[:: max(1, len(P) // (4 if self.d.get('lite') else 8))], 0.008, 4 if self.d.get('lite') else 6)
            self.add('trim', 'trim', p, t)

    def handles(self):
        for z, k in self.d.get('handles', []):
            P, N = self.pts('zk', [(z - 0.07, k), (z + 0.07, k)], 0.006, step=0.08 if self.d.get('lite') else 0.05)
            p, t = sweep(P, superellipse(0.016, 0.009, 3, 8), up=N, scale=[0.5] + [1] * (len(P) - 2) + [0.5])
            self.sym(self.d.get('handle_mat', 'chrome'), self.d.get('handle_mat', 'chrome'), p, t)

    def fins(self):
        z = self.d.get('antenna')
        if z is None:
            return
        y = float(self.deck(z, np.array([0.0]))[0])
        rings = []
        for dz, w, h in [(-0.11, 0.008, 0.004), (-0.09, 0.016, 0.06), (-0.04, 0.022, 0.055), (0.05, 0.022, 0.028), (0.11, 0.005, 0.004)]:
            yb = float(self.deck(z + dz, np.array([0.0]))[0]) - 0.01
            rings.append(np.array([(-w, yb, z + dz), (-w * 0.45, yb + h * 0.8, z + dz), (0, yb + h + 0.008, z + dz), (w * 0.45, yb + h * 0.8, z + dz), (w, yb, z + dz)]))
        p, t = loft(rings, closed=False)
        if np.cross(p[t[1, 1]] - p[t[1, 0]], p[t[1, 2]] - p[t[1, 0]]) @ (p[t[1]].mean(axis=0) - [0, y - 0.05, z]) < 0:
            t = t[:, ::-1]
        self.add('trim', 'trim', p, t)

    # ---- cabin ----------------------------------------------------------------
    def sheet(self, node, rows, up):
        """Single-sided surface through rows of points, facing towards `up`."""
        p, t = loft(rows, closed=False)
        n = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]).sum(axis=0)
        if n @ np.asarray(up, float) < 0:
            t = t[:, ::-1]
        self.add(node, node, p, t)

    def cabin(self):
        c = self.d.get('cabin')
        if not c:
            return
        sh = self.sh
        z1, z0 = c['front'], c['rear']
        zs = np.linspace(z0, z1, 7)
        width = sh.c['width'](zs) - sh.belt_in(zs) - 0.07
        belt = sh.c['belt'](zs) - 0.035
        fy = c.get('floor', 0.24)
        self.sheet('interior', [np.array([(-w, fy, z), (0, fy, z), (w, fy, z)]) for z, w in zip(zs, width)], (0, 1, 0))
        for s in (-1, 1):
            self.sheet('interior', [np.array([(s * w, fy, z), (s * (w + 0.02), (fy + b) / 2, z), (s * w, b, z)]) for z, w, b in zip(zs, width, belt)], (-s, 0, 0))
        for z, w, b, face in ((z0, width[0], belt[0], 1), (z1, width[-1], belt[-1], -1)):
            self.sheet('interior', [np.array([(x, fy, z), (x, b, z)]) for x in (-w, 0, w)], (0, 0, face))
        shelf = c.get('shelf')
        if shelf is not None:
            zz = np.linspace(shelf, z0, 4)
            ww = sh.c['width'](zz) - sh.belt_in(zz) - 0.07
            yy = sh.c['belt'](zz) - 0.05
            self.sheet('interior', [np.array([(-w, y, z), (0, y, z), (w, y, z)]) for z, w, y in zip(zz, ww, yy)], (0, 1, 0))
        roof = c.get('roof')
        if roof:
            zz = np.linspace(roof[0], roof[1], 7)
            rows = []
            for z in zz:
                xt, yt, yc = float(sh.c['rail_x'](z)) - 0.05, float(sh.c['rail_y'](z)) - 0.04, float(sh.c['top'](z)) - 0.045
                rows.append(np.array([(-xt, yt, z), (-xt * 0.55, (yt + yc) / 2 + 0.012, z), (0, yc, z), (xt * 0.55, (yt + yc) / 2 + 0.012, z), (xt, yt, z)]))
            self.sheet('interior', rows, (0, -1, 0))
        wdash = float(sh.c['width'](z1) - sh.belt_in(z1)) - 0.08
        bdash = float(sh.c['belt'](z1)) - 0.03
        prof = np.array([(-0.02, -0.16), (0.2, -0.14), (0.23, -0.04), (0.14, 0.0), (-0.02, -0.03)])
        p, t = sweep(np.array([(x, bdash, z1 - 0.02) for x in np.linspace(-wdash, wdash, 5)]), prof)
        self.add('interior', 'interior', p, t)
        sx = min(0.37, wdash * 0.52)
        seat_z = c['seat']
        hy = c.get('head_y', float(sh.c['top'](seat_z - 0.25)) - 0.2)
        for x in (sx, -sx):
            self.seat(x, fy, seat_z, hy)
        p, t = rbox((0, fy + 0.09, (z0 + z1) / 2 + 0.1), (0.2, 0.2, (z1 - z0) * 0.62), 0.05)
        self.add('interior', 'interior', p, t)
        wz, wy = z1 - 0.27, bdash - 0.03
        ang = np.linspace(0, 2 * np.pi, 11 if self.d.get('lite') else 21)
        tilt = rot_x(0.35)
        ring = np.stack([0.165 * np.cos(ang), 0.165 * np.sin(ang), np.zeros(len(ang))], 1) @ tilt.T + [sx, wy, wz]
        p, t = tube(ring, 0.019, 4 if self.d.get('lite') else 6, caps=False)
        self.add('trim', 'trim', p, t)
        for a in (0.0, np.pi, -np.pi / 2):
            spoke = np.array([(0, 0, 0), (0.16 * np.cos(a), 0.16 * np.sin(a), 0)]) @ tilt.T + [sx, wy, wz]
            p, t = tube(spoke, 0.014, 5)
            self.add('trim', 'trim', p, t)

    def seat(self, x, fy, z, head_y):
        lite = self.d.get('lite')

        def box(c, size, r=0.05, ang=0.0):
            p, t = rbox((0, 0, 0), size, r, axis='y', segs=8 if lite else 12, rot=None)
            p = p @ rot_x(ang).T + c
            self.add('interior', 'interior', p, t)

        base = fy + 0.14
        h = max(head_y - base - 0.14, 0.36)
        box((x, base, z + 0.04), (0.44, 0.13, 0.48))
        box((x, base + h / 2 + 0.02, z - 0.24), (0.42, h, 0.12), 0.05, -0.2)
        box((x, base + h + 0.085, z - 0.24 - h * 0.11), (0.21, 0.13, 0.09), 0.04, -0.15)
        for s in () if lite else (-1, 1):
            box((x + s * 0.215, base + h * 0.4, z - 0.2), (0.075, h * 0.75, 0.17), 0.03, -0.2)
            box((x + s * 0.215, base + 0.04, z + 0.06), (0.075, 0.12, 0.44), 0.03)

    # ---- aero add-ons -------------------------------------------------------
    def outward_path(self, u, k):
        P, N = self.sh.eval(u, np.full(len(u), k)), self.sh.normal(u, np.full(len(u), k))
        out = N.copy()
        out[:, 1] = 0
        return P, unit(out)

    def rail(self, node, mat, u, k, profile, taper=(0.4, 0.4)):
        """Extrude a closed (outward, up) profile along a line of constant k; mirrored."""
        P, out = self.outward_path(u, k)
        sc = np.ones(len(u))
        sc[0], sc[-1] = taper
        rings = [p + s * np.outer(profile[:, 0], o) + s * np.outer(profile[:, 1], [0, 1, 0]) for p, o, s in zip(P, out, sc)]
        p, t = loft(rings, cap_start=True, cap_end=True)
        self.sym(node, mat, p, t)

    def arch_edge_u(self, zw, side, k):
        """Station where the line of constant k meets the wheel arch."""
        P = self.sh.eval(np.array([zw]), np.array([k]))[0]
        dy = max(P[1] - self.w['r'], 0)
        return zw + side * np.sqrt(max(self.w['arch'] ** 2 - dy**2, 0))

    def splitter(self, node, reach, thick=0.022, k=1.45):
        u0 = self.arch_edge_u(self.w['zf'], 1, k) + 0.02
        u = np.concatenate([np.linspace(u0, self.sh.zB, 6)[:-1], np.linspace(self.sh.zB, self.sh.umax, 22)])
        prof = np.array([(-0.06, -thick - 0.02), (reach, -thick - 0.02), (reach, -0.02), (-0.06, 0.004)])
        self.rail(node, 'trim', u, k, prof, (0.5, 1.0))

    def skirt(self, node, reach, height, k=1.5, mat='trim'):
        u0 = self.arch_edge_u(self.w['zr'], 1, k) + 0.015
        u1 = self.arch_edge_u(self.w['zf'], -1, k) - 0.015
        prof = np.array([(-0.06, -0.055), (reach, -0.055), (reach - 0.006, -0.028), (0.012, height), (-0.04, height)])
        self.rail(node, mat, np.linspace(u0, u1, 14), k, prof, (0.55, 0.55))

    def flare(self, node, zw):
        w = self.w
        ang = np.linspace(-0.12, np.pi + 0.12, 26)
        R = w['arch']
        rings = []
        for i, a in enumerate(ang):
            f = min(1.0, min(i, len(ang) - 1 - i) / 4 + 0.15)
            prof = []
            for dr, dx in ((-0.006, -0.05), (-0.008, 0.02 + 0.035 * f), (0.012, 0.022 + 0.042 * f), (0.06, 0.012 + 0.04 * f), (0.105, -0.012)):
                z, y = zw + (R + dr) * np.cos(a), w['r'] + (R + dr) * np.sin(a)
                x = self.surface_x(z, y if y > 0.22 else 0.22)
                prof.append((x + dx, y, z))
            rings.append(np.array(prof))
        p, t = loft(rings, closed=False)
        n = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]]).sum(axis=0)
        if n[0] < 0:
            t = t[:, ::-1]
        self.sym(node, 'body', p, t)

    def spoilers(self):
        s = self.d.get('spoiler')
        if not s:
            return
        z0, half = s['z'], s['half']

        def path(half, dz, dy, n=15, follow=True, sag=0.0):
            xs = np.linspace(-half, half, n)
            y = self.deck(z0 + dz, xs) if follow else np.full(n, float(self.deck(z0 + dz, np.array([0.0]))[0]))
            return np.stack([xs, y + dy - sag * (xs / half) ** 2, np.full(n, z0 + dz)], 1)

        # 1: lip that grows out of the deck (profile a = rearwards, b = up)
        lip = np.array([(-0.1, -0.012), (0.015, -0.012), (0.055, 0.042), (0.04, 0.052), (-0.015, 0.022)])
        p, t = sweep(path(half, 0, 0), lip, scale=[0.35] + [1] * 13 + [0.35])
        self.add('spoiler_1', 'body', p, t)

        def foil(chord, th, aoa):
            pts = np.array([(-0.5, 0.0), (-0.42, 0.55), (-0.15, 0.62), (0.5, 0.1), (0.15, -0.28), (-0.35, -0.38)])
            pts = pts * [chord, th]
            c, s_ = np.cos(aoa), np.sin(aoa)
            return pts @ np.array([[c, s_], [-s_, c]])

        for node, hgt, span, chord, th in (('spoiler_2', s.get('h2', 0.14), half * 1.02, 0.2, 0.038), ('spoiler_3', s.get('h3', 0.3), half * 1.2, 0.3, 0.05)):
            wing = path(span, 0.0, hgt, follow=False, sag=0.012)
            p, t = sweep(wing, foil(chord, th, 0.14))
            self.add(node, 'body' if node == 'spoiler_2' else 'trim', p, t)
            for sx in (-1, 1):
                x = sx * half * 0.55
                yd = float(self.deck(z0 + 0.1, np.array([x]))[0])
                yw = float(wing[len(wing) // 2, 1])
                top = node == 'spoiler_3'
                stand = np.array([(x, yd - 0.02, z0 + 0.12), (x, (yd + yw) / 2, z0 + 0.075), (x, yw + (th if top else -0.005), z0 + 0.02)])
                if top:
                    stand = np.vstack([stand, [x, yw + th * 0.4, z0 - 0.035]])
                p, t = sweep(stand, superellipse(0.009, 0.035, 3, 8), up=(0, 0, 1))
                self.add(node, 'trim', p, t)
                ex = sx * (span + 0.008)
                ye = yw - 0.012
                ph, pc = (0.14, chord * 1.25) if top else (0.075, chord * 1.1)
                prof = [(z0 - pc * 0.55, ye - ph * 0.35), (z0 + pc * 0.45, ye - ph * 0.1), (z0 + pc * 0.4, ye + ph * 0.3), (z0 - pc * 0.6, ye + ph * 0.55)]
                p = np.array([(ex + o, y, z) for o in (-0.007, 0.007) for z, y in prof])
                tt = [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6]]
                for i in range(4):
                    j = (i + 1) % 4
                    tt += [[i, i + 4, j + 4], [i, j + 4, j]]
                self.add(node, 'body', p, orient(p, np.array(tt)))

    def kits(self):
        if not self.d.get('spoiler'):
            return
        self.splitter('kit_1', 0.05)
        self.skirt('kit_1', 0.045, 0.02)
        self.splitter('kit_2', 0.095, 0.028)
        self.skirt('kit_2', 0.09, 0.045)
        for zw in (self.w['zf'], self.w['zr']):
            self.flare('kit_2', zw)
        for k, drop in ((2.35, 0.0), (3.0, 0.0)):  # front canards
            u = np.linspace(self.sh.zB + 0.14, self.sh.zB + 0.14 + self.sh.Lf * 0.34, 7)
            prof = np.array([(-0.02, -0.006), (0.04, -0.01), (0.04, 0.002), (-0.02, 0.01)])
            self.rail('kit_2', 'trim', u, k, prof, (0.15, 0.3))
        zt = float(self.sh.tail(0.3))
        for x in (-0.48, -0.16, 0.16, 0.48):
            prof = [(zt - 0.02, 0.22), (zt + 0.22, 0.22), (zt + 0.2, 0.34), (zt + 0.01, 0.32)]
            p = np.array([(x + s * 0.009, y, z) for s in (-1, 1) for z, y in prof])
            t = [[0, 1, 2], [0, 2, 3], [4, 6, 5], [4, 7, 6]]
            for i in range(4):
                j = (i + 1) % 4
                t += [[i, i + 4, j + 4], [i, j + 4, j]]
            self.add('kit_2', 'trim', p, orient(p, np.array(t)))

    # ---- level of detail ------------------------------------------------------
    def lod(self):
        pa = self.patch(self.d.get('lod_nu', 27), self.d.get('lod_nk', 12), lod=True)
        N = pa.normals()
        colour = {'body': 'body', 'glass': 'glass', 'trim': 'trim', 'chrome': 'chrome', 'lampf': 'head', 'lampr': 'tail', 'tail': 'tail', 'grille': 'trim'}
        out = {}
        for label, mat in colour.items():
            tri = pa.faces(label)
            if len(tri) == 0:
                continue
            used, t = pa.compact(tri)
            p, n = pa.P[used], N[used]
            out.setdefault(mat, []).append((p, n, t))
            out[mat].append((p * SYM, n * SYM, t[:, ::-1]))
        w = self.w
        xo = w['track'] / 2
        for zw in (w['zf'], w['zr']):
            for s in (-1, 1):
                a, b = s * (xo - w['tw'] / 2), s * (xo + w['tw'] / 2)
                for mat, prof in (('trim', [(a, w['r'] * 0.3), (a, w['r']), (b, w['r']), (b, w['r'] * 0.68)]), ('chrome', [(b - s * 0.02, w['r'] * 0.68), (b - s * 0.01, 0.01)])):
                    p, t = lathe(prof, 10, axis=0, center=(0, w['r'], zw))
                    mid = np.array([np.mean([q[0] for q in prof]), w['r'], zw])
                    f = np.cross(p[t[:, 1]] - p[t[:, 0]], p[t[:, 2]] - p[t[:, 0]])
                    cen = p[t].mean(axis=1)
                    outward = cen - mid if mat == 'trim' else np.tile([s, 0, 0], (len(t), 1))
                    if np.einsum('ij,ij->i', f, outward).sum() < 0:
                        t = t[:, ::-1]
                    out.setdefault(mat, []).append(flat_or_smooth(p, t))
        for f in self.d.get('lod_extra', []):
            for mat, p, t in f(self):
                out.setdefault(mat, []).append(flat_or_smooth(np.asarray(p, float), np.asarray(t)))
        return out

    def extras(self):
        for fn in self.d.get('extra', []):
            fn(self)

    def build(self):
        if self.d.get('custom'):
            return self.d['custom'](self)
        self.shell()
        self.lamps()
        self.lines()
        self.mirrors()
        self.exhausts()
        self.diffuser()
        self.plate()
        self.wipers()
        self.handles()
        self.fins()
        self.cabin()
        self.spoilers()
        self.kits()
        self.extras()
        return self.lod()
