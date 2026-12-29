"""Parametric car shell: a B-spline cross-section lofted along the car, with rounded nose and tail.

A point on the left half is P(u, k): u runs tail -> nose, k runs through the design points
0 floor centre, 1 floor edge, 2 rocker, 3 widest, 4 shoulder crease, 5 belt / glass base,
6 roof rail (hood edge), 7 top centre. Windows, lamps and openings are cut out of the
triangle grid along signed-distance polygons, so their edges are exact curves.
"""

import numpy as np

from geom import unit

KS = 0.22  # metres per unit of k when measuring polygons in (z, k) space


class Curve:
    """Monotone cubic through (z, value) keys, lightly smoothed for clean highlights."""

    def __init__(self, keys, smooth=0.11):
        if np.isscalar(keys):
            keys = [(-20, keys), (20, keys)]
        keys = sorted(keys)
        x = np.array([k[0] for k in keys], dtype=float)
        y = np.array([k[1] for k in keys], dtype=float)
        h = np.diff(x)
        d = np.diff(y) / h
        m = np.zeros_like(y)
        for i in range(1, len(x) - 1):
            if d[i - 1] * d[i] > 0:
                w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
                m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
        if len(x) > 1:
            m[0], m[-1] = d[0], d[-1]
        step = 0.008
        lo, hi = x[0] - 0.6, x[-1] + 0.6
        xs = np.arange(lo, hi + step, step)
        i = np.clip(np.searchsorted(x, xs) - 1, 0, len(x) - 2)
        t = (xs - x[i]) / h[i]
        t2, t3 = t * t, t * t * t
        ys = (
            (2 * t3 - 3 * t2 + 1) * y[i]
            + (t3 - 2 * t2 + t) * h[i] * m[i]
            + (-2 * t3 + 3 * t2) * y[i + 1]
            + (t3 - t2) * h[i] * m[i + 1]
        )
        ys = np.where(xs < x[0], y[0] + (xs - x[0]) * m[0], ys)
        ys = np.where(xs > x[-1], y[-1] + (xs - x[-1]) * m[-1], ys)
        if smooth > 0:
            r = int(3 * smooth / step) + 1
            g = np.exp(-0.5 * (np.arange(-r, r + 1) * step / smooth) ** 2)
            g /= g.sum()
            pad = np.concatenate([2 * ys[0] - ys[r:0:-1], ys, 2 * ys[-1] - ys[-2 : -r - 2 : -1]])
            ys = np.convolve(pad, g, mode='valid')
        self.xs, self.ys = xs, ys

    def __call__(self, z):
        return np.interp(z, self.xs, self.ys)


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def round_poly(pts, r=0.04, steps=6):
    pts = [np.array(p[:2], dtype=float) for p in pts], [p[2] if len(p) > 2 else r for p in pts]
    pts, radii = pts
    out = []
    n = len(pts)
    for i in range(n):
        a, p, b = pts[i - 1], pts[i], pts[(i + 1) % n]
        la, lb = np.linalg.norm(a - p), np.linalg.norm(b - p)
        da = min(radii[i], 0.48 * la)
        db = min(radii[i], 0.48 * lb)
        if da < 1e-5 or db < 1e-5:
            out.append(p)
            continue
        s = p + (a - p) / la * da
        e = p + (b - p) / lb * db
        for t in np.linspace(0, 1, steps):
            out.append((1 - t) ** 2 * s + 2 * (1 - t) * t * p + t * t * e)
    return np.array(out)


def poly_sdf(poly, q):
    """Signed distance (negative inside) from points q (N,2) to a closed polygon."""
    a = poly
    b = np.roll(poly, -1, axis=0)
    d = np.full(len(q), np.inf)
    inside = np.zeros(len(q), dtype=bool)
    for pa, pb in zip(a, b):
        e = pb - pa
        w = q - pa
        l2 = e @ e
        t = np.clip((w @ e) / l2 if l2 > 0 else np.zeros(len(q)), 0, 1)
        d = np.minimum(d, np.linalg.norm(w - np.outer(t, e), axis=1))
        cond = (pa[1] > q[:, 1]) != (pb[1] > q[:, 1])
        if abs(e[1]) > 1e-12:
            xi = pa[0] + (q[:, 1] - pa[1]) / e[1] * e[0]
            inside ^= cond & (q[:, 0] < xi)
    return np.where(inside, -d, d)


class Shell:
    def __init__(self, s):
        self.s = s
        cur = lambda keys, sm=0.11: Curve(keys, sm)
        sm = s.get('smooth', {})
        self.c = {k: cur(s[k], sm.get(k, 0.11)) for k in ('top', 'belt', 'rail_y', 'rail_x', 'width')}
        self.nose = Curve(s['nose'], 0.012)
        self.tail = Curve(s['tail'], 0.012)
        self.zf = max(v for _, v in s['nose'])
        self.zr = min(v for _, v in s['tail'])
        self.df, self.dr = s.get('df', 0.4), s.get('dr', 0.32)
        self.nf, self.nr = s.get('nf', 3.0), s.get('nr', 3.6)
        self.zA, self.zB = self.zr + self.dr, self.zf - self.df
        self.Lf = self.df + float(self.c['width'](self.zB))
        self.Lr = self.dr + float(self.c['width'](self.zA))
        self.umin, self.umax = self.zA - self.Lr, self.zB + self.Lf
        opt = lambda name, dflt: Curve(s.get(name, dflt), sm.get(name, 0.11))
        self.floor = opt('floor', 0.17)
        self.floor_in = opt('floor_in', 0.13)
        self.rocker_y = opt('rocker_y', 0.3)
        self.rocker_in = opt('rocker_in', 0.045)
        self.mid_y = opt('mid_y', 0.56)
        self.sh_in = opt('sh_in', 0.022)
        self.sh_drop = opt('sh_drop', 0.085)
        self.belt_in = opt('belt_in', 0.085)
        self.crown = opt('crown', 0.028)
        self.bulge = {
            i: opt(f'bulge{i}', d) for i, d in ((2, 0.012), (3, 0.018), (4, 0.012), (5, 0.012))
        }
        self.radius = s.get('radius', [0.05, 0.05, 0.07, 0.16, 0.035, 0.03, 0.075, 0.12])
        self.wheels = s['wheels']  # dict: zf, zr, r, arch, track, tw
        self._q_tables = {}

    # ---- section -----------------------------------------------------------
    def design_points(self, z, w):
        """(N, 8, 2) half-section points; w is the 0..1 end-cap weight."""
        c = self.c
        xm = c['width'](z)
        yc = c['top'](z)
        yb = c['belt'](z)
        yf = self.floor(z)
        xb = np.minimum(xm - self.belt_in(z), xm)
        ys = yb - self.sh_drop(z)
        ym = np.minimum(self.mid_y(z), ys - 0.05)
        yr = np.minimum(self.rocker_y(z), ym - 0.04)
        yt = c['rail_y'](z)
        xt = np.minimum(c['rail_x'](z), xb - 0.03)
        ys_ = [yf, yf, yr, ym, ys, yb, yt, yc]
        # Ends: keep the collapsing centreline monotone so the faces never fold.
        for i in range(6, 1, -1):
            ys_[i] = ys_[i] + w * (np.minimum(ys_[i], ys_[i + 1] - 0.006) - ys_[i])
        xs_ = [
            np.zeros_like(z),
            xm - self.floor_in(z),
            xm - self.rocker_in(z),
            xm,
            xm - self.sh_in(z),
            xb,
            xt,
            np.zeros_like(z),
        ]
        return np.stack([np.stack(xs_, 1), np.stack(ys_, 1)], 2)

    def controls(self, z, w):
        D = self.design_points(z, w)
        N = len(z)
        C = np.zeros((N, 29, 2))
        crown = self.crown(z)
        for i in range(7):
            p0, p1 = D[:, i], D[:, i + 1]
            d = p1 - p0
            L = np.linalg.norm(d, axis=1)
            dn = d / np.maximum(L, 1e-9)[:, None]
            a = p0 + dn * np.minimum(self.radius[i], 0.42 * L)[:, None]
            b = p1 - dn * np.minimum(self.radius[i + 1], 0.42 * L)[:, None]
            if i == 6:
                bul = crown
            elif i in self.bulge:
                bul = self.bulge[i](z)
            else:
                bul = np.zeros(N)
            out = np.stack([dn[:, 1], -dn[:, 0]], 1)
            m = (a + b) / 2 + out * bul[:, None]
            C[:, 4 * i] = p0
            C[:, 4 * i + 1] = a
            C[:, 4 * i + 2] = m
            C[:, 4 * i + 3] = b
        C[:, 28] = D[:, 7]
        return C

    def eval(self, u, k):
        u = np.atleast_1d(np.asarray(u, dtype=float))
        k = np.atleast_1d(np.asarray(k, dtype=float))
        N = len(u)
        front, rear = u > self.zB, u < self.zA
        phi = np.zeros(N)
        phi = np.where(front, (u - self.zB) / self.Lf * np.pi / 2, phi)
        phi = np.where(rear, (self.zA - u) / self.Lr * np.pi / 2, phi)
        n = np.where(front, self.nf, self.nr)
        cs, sn = np.cos(phi), np.sin(phi)
        rr = (np.abs(cs) ** n + np.abs(sn) ** n) ** (-1 / n)
        kx, tz = rr * cs, rr * sn
        zs = np.where(front, self.zB + self.df * np.abs(tz), u)
        zs = np.where(rear, self.zA - self.dr * np.abs(tz), zs)
        w = smoothstep(0.3, 1.0, np.abs(tz)) * (front | rear)
        C = self.controls(zs, w)
        mir = np.array([-1.0, 1.0])
        E = np.concatenate(
            [C[:, 2:3] * mir, C[:, 1:2] * mir, C, C[:, 27:28] * mir, C[:, 26:27] * mir], axis=1
        )  # index i of C is i+2 of E
        tau = np.clip(4 * k, -1, 29)
        j = np.minimum(np.floor(tau).astype(int), 28)
        f = tau - j
        b0 = (1 - f) ** 3 / 6
        b1 = (3 * f**3 - 6 * f**2 + 4) / 6
        b2 = (-3 * f**3 + 3 * f**2 + 3 * f + 1) / 6
        b3 = f**3 / 6
        idx = np.arange(N)
        P2 = sum(b[:, None] * E[idx, j + 1 + o] for o, b in enumerate((b0, b1, b2, b3)))
        x, y = P2[:, 0], P2[:, 1]
        z = u.copy()
        z = np.where(front, self.zB + tz * (self.nose(y) - self.zB), z)
        z = np.where(rear, self.zA + tz * (self.tail(y) - self.zA), z)
        x = x * np.where(front | rear, kx, 1.0)
        x, y = self.sculpt(x, y, z, k)
        return np.stack([x, y, z], 1)

    def sculpt(self, x, y, z, k):
        s = self.s
        sign = np.where(x < 0, -1.0, 1.0)
        ax = np.abs(x)
        side = smoothstep(0.55, 0.72, ax) * smoothstep(1.2, 2.0, k) * (1 - smoothstep(5.3, 6.0, k))
        w = self.wheels
        for zw, flare in ((w['zf'], s.get('flare_f', 0.012)), (w['zr'], s.get('flare_r', 0.016))):
            dz = z - zw
            dy = np.maximum(y - w['r'], 0)
            d = np.sqrt(dz * dz + dy * dy) - w['arch']
            g = np.exp(-((np.maximum(d, 0) / s.get('flare_w', 0.1)) ** 2))
            ax = ax + flare * g * side
        for f in s.get('dents', []):  # (z, y) polygon pushed in (negative = bulge out)
            sd = poly_sdf(f['_poly'], np.stack([z, y], 1))
            soft = f.get('soft', 0.05)
            g = 1 - smoothstep(-soft, soft, sd)
            ax = ax - f['depth'] * g * side
        for f in s.get('humps', []):  # (z, x) polygon raised on upper surfaces
            sd = poly_sdf(f['_poly'], np.stack([z, ax], 1))
            soft = f.get('soft', 0.06)
            g = 1 - smoothstep(-soft, soft, sd)
            y = y + f['height'] * g * smoothstep(5.2, 6.2, k)
        return ax * sign, y

    def normal(self, u, k):
        h = 1.5e-3
        u = np.asarray(u, dtype=float)
        k = np.asarray(k, dtype=float)
        centre = (k > 6.98) | (np.abs(self.eval(u, k)[:, 0]) < 1e-5)
        # The nose/tail centreline and the two seams are parametric poles: step just off them.
        u = np.clip(u, self.umin + 0.015, self.umax - 0.015)
        k = np.clip(k, 0.02, 6.985)

        def raw(u, k):
            du = self.eval(u + h, k) - self.eval(u - h, k)
            dk = self.eval(u, k + h) - self.eval(u, k - h)
            return np.cross(dk, du)

        n = raw(u, k)
        bad = np.linalg.norm(n, axis=1) < 2e-8
        if bad.any():
            n[bad] = raw(u[bad], np.where(k[bad] < 3.5, k[bad] + 0.35, k[bad] - 0.35))
        n[centre, 0] = 0
        return unit(n)

    # ---- unwrapped front/rear coordinates ------------------------------------
    def q_table(self, end):
        if end not in self._q_tables:
            ks = np.linspace(0, 7, 141)
            us = np.linspace(0, self.umax, 420) if end == 'f' else np.linspace(0, self.umin, 420)
            U, K = np.meshgrid(us, ks, indexing='ij')
            P = self.eval(U.ravel(), K.ravel()).reshape(len(us), len(ks), 3)
            seg = np.hypot(np.diff(P[:, :, 0], axis=0), np.diff(P[:, :, 2], axis=0))
            q = np.zeros(U.shape)
            q[:-1] = np.cumsum(seg[::-1], axis=0)[::-1]
            self._q_tables[end] = (us, ks, q, P)
        return self._q_tables[end]

    def q_of(self, end, u, k):
        us, ks, q, _ = self.q_table(end)
        a = np.abs(u)
        sel = u >= 0 if end == 'f' else u <= 0
        fu = np.clip(a / np.abs(us[-1]) * (len(us) - 1), 0, len(us) - 1.001)
        fk = np.clip(k / 7 * (len(ks) - 1), 0, len(ks) - 1.001)
        i, j = fu.astype(int), fk.astype(int)
        a_, b_ = fu - i, fk - j
        v = (
            q[i, j] * (1 - a_) * (1 - b_)
            + q[i + 1, j] * a_ * (1 - b_)
            + q[i, j + 1] * (1 - a_) * b_
            + q[i + 1, j + 1] * a_ * b_
        )
        return np.where(sel, v, 9.0)

    # ---- inverse mappings for decorations ------------------------------------
    def u_of_z(self, z, k):
        z = np.asarray(z, dtype=float)
        k = np.asarray(k, dtype=float)
        lo, hi = np.full(z.shape, self.umin), np.full(z.shape, self.umax)
        for _ in range(26):
            mid = (lo + hi) / 2
            below = self.eval(mid, k)[:, 2] < z
            lo = np.where(below, mid, lo)
            hi = np.where(below, hi, mid)
        return (lo + hi) / 2

    def locate(self, space, pts, zone=None, krange=(0.3, 6.9)):
        """(u, k) for points given as (z,k) 'zk', or (q,y) on the front 'fq' / rear 'rq' face."""
        pts = np.asarray(pts, dtype=float)
        if space == 'zk':
            return self.u_of_z(pts[:, 0], pts[:, 1]), pts[:, 1].copy()
        end = space[0]
        us, ks, q, P = self.q_table(end)
        z = P[:, :, 2]
        zone = zone or 0.8
        mask = (z > self.zf - zone) if end == 'f' else (z < self.zr + zone)
        mask &= (ks[None, :] >= krange[0]) & (ks[None, :] <= krange[1])
        ii, jj = np.nonzero(mask)
        cq, cy = q[ii, jj], P[ii, jj, 1]
        u, k = np.zeros(len(pts)), np.zeros(len(pts))
        for n, (tq, ty) in enumerate(pts):
            best = np.argmin((cq - tq) ** 2 + (cy - ty) ** 2)
            u[n], k[n] = us[ii[best]], ks[jj[best]]
        for _ in range(3):  # Newton
            def f(u, k):
                return np.stack([self.q_of(end, u, k), self.eval(u, k)[:, 1]], 1)

            h = 4e-3
            r = f(u, k) - pts
            ju = (f(u + h, k) - f(u - h, k)) / (2 * h)
            jk = (f(u, k + h) - f(u, k - h)) / (2 * h)
            det = ju[:, 0] * jk[:, 1] - jk[:, 0] * ju[:, 1]
            ok = np.abs(det) > 1e-4
            det = np.where(ok, det, 1)
            du = (r[:, 0] * jk[:, 1] - jk[:, 0] * r[:, 1]) / det
            dk = (ju[:, 0] * r[:, 1] - r[:, 0] * ju[:, 1]) / det
            u = u - np.where(ok, np.clip(du, -0.04, 0.04), 0)
            k = np.clip(k - np.where(ok, np.clip(dk, -0.15, 0.15), 0), 0.05, 7.0)
        return u, k

    # ---- tessellation ----------------------------------------------------------
    def samples(self, n, axis):
        """Non-uniform parameter samples: dense where the surface turns."""
        if axis == 'u':
            t = np.linspace(self.umin, self.umax, 1400)
            lines = [self.eval(t, np.full(len(t), k)) for k in (1, 2, 3, 4, 5, 6, 7)]
            cell, turn = (self.umax - self.umin) / n * 1.7, np.radians(11)
        else:
            t = np.linspace(0, 7, 700)
            us = [self.umin + 0.35 * self.Lr, self.zA, -0.8, 0.0, 0.7, self.zB, self.umax - 0.35 * self.Lf]
            lines = [self.eval(np.full(len(t), u), t) for u in us]
            cell, turn = 4.2 / n, np.radians(13)
        m = np.zeros(len(t) - 1)
        for P in lines:
            d = np.diff(P, axis=0)
            L = np.linalg.norm(d, axis=1)
            T = d / np.maximum(L, 1e-9)[:, None]
            ang = np.zeros(len(d))
            ang[1:] = np.arccos(np.clip(np.einsum('ij,ij->i', T[1:], T[:-1]), -1, 1))
            ang[L < 2e-4] = 0
            m = np.maximum(m, L / cell + np.minimum(ang, 0.3) / turn)
        cum = np.concatenate([[0], np.cumsum(m)])
        if axis == 'k':  # keep every design point as a grid line
            out = [0.0]
            for i in range(7):
                a, b = np.interp(i, t, cum), np.interp(i + 1, t, cum)
                c = max(1, int(round((b - a) / cum[-1] * n)))
                out += list(np.interp(np.linspace(a, b, c + 1)[1:], cum, t))
            return np.array(out)
        return np.interp(np.linspace(0, cum[-1], n), cum, t)


class Patch:
    """The tessellated left half with a material label per triangle."""

    def __init__(self, shell, nu, nk):
        self.sh = shell
        us, ks = shell.samples(nu, 'u'), shell.samples(nk, 'k')
        U, K = np.meshgrid(us, ks, indexing='ij')
        self.u, self.k = U.ravel(), K.ravel()
        self.P = shell.eval(self.u, self.k)
        n, m = len(us), len(ks)
        i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij')
        a = (i * m + j).ravel()
        b, c, d = a + 1, a + m + 1, a + m
        self.T = np.concatenate([np.stack([a, b, c], 1), np.stack([a, c, d], 1)])
        self.L = np.zeros(len(self.T), dtype=int)
        self.names = ['body']
        self.snap = True

    def label(self, name):
        if name not in self.names:
            self.names.append(name)
        return self.names.index(name)

    def coords(self, space, u, k, P):
        if space == 'zk':
            return np.stack([P[:, 2], k * KS], 1)
        if space == 'side':
            return np.stack([P[:, 2], P[:, 1]], 1)
        if space == 'top':
            return np.stack([P[:, 2], P[:, 0]], 1)
        end = space[0]
        return np.stack([self.sh.q_of(end, u, k), P[:, 1]], 1)

    def region_sdf(self, space, poly, filt):
        def fn(u, k, P):
            d = poly_sdf(poly, self.coords(space, u, k, P))
            vals = {'z': P[:, 2], 'x': P[:, 0], 'y': P[:, 1], 'k': k}
            for key, (lo, hi) in (filt or {}).items():
                scale = KS if key == 'k' else 1
                v = vals[key]
                if lo is not None:
                    d = np.maximum(d, (lo - v) * scale)
                if hi is not None:
                    d = np.maximum(d, (v - hi) * scale)
            return d

        return fn

    def cut(self, sdf, name, only=('body',)):
        """Split triangles along sdf == 0 and label the inside."""
        lab = self.label(name)
        d = sdf(self.u, self.k, self.P)
        d = np.where(np.abs(d) < 2e-5, -2e-5, d)
        allowed = np.isin(self.L, [self.label(o) for o in only])
        inside = d < 0
        cnt = inside[self.T].sum(axis=1)
        self.L = np.where((cnt == 3) & allowed, lab, self.L)
        mixed = np.nonzero((cnt > 0) & (cnt < 3))[0]
        if len(mixed) == 0:
            return
        E = np.concatenate([self.T[mixed][:, [0, 1]], self.T[mixed][:, [1, 2]], self.T[mixed][:, [2, 0]]])
        E = np.sort(E[inside[E[:, 0]] != inside[E[:, 1]]], axis=1)
        E = np.unique(E, axis=0)
        a, b = E[:, 0], E[:, 1]
        t0, t1 = np.zeros(len(E)), np.ones(len(E))
        d0, d1 = d[a].copy(), d[b].copy()
        for _ in range(3):  # false position, so curved parameterisations still land on the edge
            t = np.clip(t0 - d0 * (t1 - t0) / (d1 - d0 + 1e-30), 0.02, 0.98)
            u = self.u[a] + t * (self.u[b] - self.u[a])
            k = self.k[a] + t * (self.k[b] - self.k[a])
            P = self.sh.eval(u, k)
            dm = sdf(u, k, P)
            same = (dm < 0) == (d0 < 0)
            t0, d0 = np.where(same, t, t0), np.where(same, dm, d0)
            t1, d1 = np.where(same, t1, t), np.where(same, d1, dm)
        base = len(self.u)
        self.u = np.concatenate([self.u, u])
        self.k = np.concatenate([self.k, k])
        self.P = np.vstack([self.P, P])
        mid = {(int(x), int(y)): base + i for i, (x, y) in enumerate(E)}
        T, L = [], []
        for f in mixed:
            tri, old, ok = self.T[f], self.L[f], allowed[f]
            ins = inside[tri]
            lone_in = ins.sum() == 1
            r = int(np.nonzero(ins == lone_in)[0][0])
            v0, v1, v2 = (int(tri[(r + i) % 3]) for i in range(3))
            m01 = mid[tuple(sorted((v0, v1)))]
            m02 = mid[tuple(sorted((v0, v2)))]
            lone = lab if (lone_in and ok) else old
            rest = lab if (not lone_in and ok) else old
            T += [[v0, m01, m02], [m01, v1, v2], [m01, v2, m02]]
            L += [lone, rest, rest]
        keep = np.ones(len(self.T), dtype=bool)
        keep[mixed] = False
        self.T = np.vstack([self.T[keep], T])
        self.L = np.concatenate([self.L[keep], L])

    def faces(self, name):
        return self.T[self.L == self.label(name)]

    def boundary(self, name, others=None):
        """Directed edges (a, b) of region `name` whose neighbour belongs to another region."""
        owner = {}
        for f, (a, b, c) in enumerate(self.T):
            for e in ((a, b), (b, c), (c, a)):
                owner[e] = f
        lab = self.label(name)
        oth = None if others is None else {self.label(o) for o in others}
        out = []
        for (a, b), f in owner.items():
            if self.L[f] != lab:
                continue
            g = owner.get((b, a))
            if g is None or self.L[g] == lab:
                continue
            if oth is None or self.L[g] in oth:
                out.append((a, b))
        return np.array(out, dtype=int).reshape(-1, 2)

    def normals(self):
        used = np.unique(self.T)
        N = np.zeros_like(self.P)
        N[used] = self.sh.normal(self.u[used], self.k[used])
        return N

    def compact(self, tri):
        used = np.unique(tri)
        remap = np.full(len(self.P), -1)
        remap[used] = np.arange(len(used))
        return used, remap[tri]
