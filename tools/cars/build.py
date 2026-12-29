"""Generate the car GLBs and manifest.

    python tools/cars/build.py [name ...]        # default: everything, wheels included

Needs numpy only (the Blender python has it). Compression runs through
`pnpm dlx @gltf-transform/cli meshopt`; pass --raw to skip it while iterating.
"""

import json
import pathlib
import re
import subprocess
import sys

sys.dont_write_bytecode = True

import numpy as np

import traffic  # noqa: F401  (adds its bodies to DESIGNS)
import wheels
from builder import Car
from designs import DESIGNS, PLAYER
from geom import weld
from glb import Glb

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / 'public/models/cars'
WORK = pathlib.Path(__file__).resolve().parent

MATS = {
    'body': dict(color=(0.55, 0.56, 0.58), metallic=0.55, roughness=0.28),
    'glass': dict(color=(0.012, 0.018, 0.024), metallic=0.0, roughness=0.04, alpha=0.6),
    'trim': dict(color=(0.012, 0.012, 0.013), metallic=0.0, roughness=0.55),
    'chrome': dict(color=(0.72, 0.73, 0.75), metallic=1.0, roughness=0.18),
    'head': dict(color=(0.85, 0.88, 0.9), metallic=0.0, roughness=0.15, emissive=(1.0, 0.93, 0.82)),
    'tail': dict(color=(0.32, 0.004, 0.008), metallic=0.0, roughness=0.2, emissive=(0.5, 0.0, 0.012)),
    'interior': dict(color=(0.028, 0.026, 0.028), metallic=0.0, roughness=0.75),
    'lightbar_r': dict(color=(0.5, 0.01, 0.02), metallic=0.0, roughness=0.15, emissive=(1.0, 0.02, 0.04)),
    'lightbar_b': dict(color=(0.01, 0.06, 0.55), metallic=0.0, roughness=0.15, emissive=(0.02, 0.2, 1.0)),
    'lod1': dict(color=(1, 1, 1), metallic=0.2, roughness=0.4),
}
LOD_COLOURS = {
    'body': (255, 255, 255),
    'glass': (0, 0, 255),
    'trim': (0, 0, 0),
    'chrome': (128, 128, 128),
    'head': (255, 255, 0),
    'tail': (255, 0, 0),
    'lightbar_r': (255, 0, 255),
    'lightbar_b': (0, 255, 255),
}
ORDER = ['body', 'glass', 'trim', 'chrome', 'head', 'tail', 'interior', 'lightbar_r', 'lightbar_b',
         'spoiler_1', 'spoiler_2', 'spoiler_3', 'kit_1', 'kit_2']


def physics_dims():
    """hx, hy, hz, wheelBase, track, wheelRadius per mesh, from the sim's own table so the two agree."""
    text = (ROOT / 'src/content/cars.ts').read_text()
    return {m[0]: [float(v) for v in m[1].split(',')] for m in re.findall(r'(\w+): dims\(([\d., ]+)\)', text)}


def fit(car, lod, w, target):
    """Stretch the finished model so axles, ends, width and roof match the collision box exactly."""
    hx, hy, hz, wb, track, r = target
    lo, hi = car.bounds
    zk = [lo[2], w['zr'], w['zf'], hi[2]]
    zt = [-hz, -wb / 2, wb / 2, hz]
    sx, sy = hx / hi[0], 2 * hy / hi[1]

    def warp(p, n, t):
        q = np.stack([p[:, 0] * sx, p[:, 1] * sy, np.interp(p[:, 2], zk, zt)], 1)
        below, above = p[:, 2] < zk[0], p[:, 2] > zk[-1]
        q[below, 2] = p[below, 2] - zk[0] + zt[0]
        q[above, 2] = p[above, 2] - zk[-1] + zt[-1]
        sz = np.full(len(p), (zt[2] - zt[1]) / (zk[2] - zk[1]))
        sz = np.where(p[:, 2] < zk[1], (zt[1] - zt[0]) / (zk[1] - zk[0]), sz)
        sz = np.where(p[:, 2] > zk[2], (zt[3] - zt[2]) / (zk[3] - zk[2]), sz)
        m = n / np.stack([np.full(len(p), sx), np.full(len(p), sy), sz], 1)
        return q, m / np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9), t

    for key, chunks in car.mesh.chunks.items():
        car.mesh.chunks[key] = [warp(*c) for c in chunks]
    lod = {k: [warp(*c) for c in v] for k, v in lod.items()}
    return lod, dict(w, zf=wb / 2, zr=-wb / 2, r=r, track=track)


def material(g, name):
    return g.material(name, **MATS[name])


def write_car(name, raw):
    d = DESIGNS[name]
    target = physics_dims().get(name)
    if target:
        d = dict(d, wheels=dict(d['wheels'], r=target[5]))
    car = Car(name, d)
    lod = car.build()
    mesh = car.mesh
    w = d['wheels']
    if target and not d.get('nofit'):
        lod, w = fit(car, lod, w, target)
    every = np.vstack([mesh.merged(n, m)[0] for n, m in mesh.keys() if not n.startswith(('spoiler', 'kit'))])
    lo, hi = every.min(axis=0), every.max(axis=0)
    half_w = max(hi[0], -lo[0])

    def uvs(p):
        along = np.clip((p[:, 2] - lo[2]) / (hi[2] - lo[2]), 0, 1)
        side = np.stack([along, np.clip(p[:, 1] / hi[1], 0, 1)], 1)
        top = np.stack([along, np.clip((p[:, 0] + half_w) / (2 * half_w), 0, 1)], 1)
        return [side, top]

    g = Glb()
    root = g.node(name)
    tris = {}
    nodes = sorted({n for n, _ in mesh.keys()}, key=ORDER.index)
    for node in nodes:
        prims = []
        for mat in sorted(m for n, m in mesh.keys() if n == node):
            p, n, t = mesh.merged(node, mat)
            prims.append(g.primitive(p, n, t, material(g, mat), uvs(p) if mat == 'body' else ()))
            tris[node] = tris.get(node, 0) + len(t)
        g.node(node, prims, parent=root)

    ps, ns, ts, cs, base = [], [], [], [], 0
    for mat, chunks in lod.items():
        for p, n, t in chunks:
            ps.append(p)
            ns.append(n)
            ts.append(t + base)
            cs.append(np.tile([*LOD_COLOURS[mat], 255], (len(p), 1)))
            base += len(p)
    p, n, t, c = np.vstack(ps), np.vstack(ns), np.vstack(ts), np.vstack(cs)
    key = np.concatenate([np.round(p / 4e-4), np.round(n * 24), c[:, :3]], 1).astype(np.int64)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    t = inv.reshape(-1)[t]
    p, n, c = p[first], n[first], c[first]
    t = t[(t[:, 0] != t[:, 1]) & (t[:, 1] != t[:, 2]) & (t[:, 0] != t[:, 2])]
    g.node('lod1', [g.primitive(p, n, t, material(g, 'lod1'), color=c)], parent=root)

    for tag, sx, sz in (('fl', 1, 'zf'), ('fr', -1, 'zf'), ('rl', 1, 'zr'), ('rr', -1, 'zr')):
        g.node(f'wheel_{tag}', translation=(sx * w['track'] / 2, w['r'], w[sz]),
               extras={'radius': round(w['r'], 3), 'width': round(w['tw'], 3)}, parent=root)

    path = OUT / f'{name}.glb'
    finish(g, path, raw)
    addons = sum(v for k, v in tris.items() if k.startswith(('spoiler', 'kit')))
    entry = {
        'length': round(float(hi[2] - lo[2]), 3),
        'width': round(float(2 * half_w), 3),
        'bodyWidth': round(float(2 * max(np.abs(mesh.merged('body', 'body')[0][:, 0]).max(), 0)), 3),
        'height': round(float(hi[1]), 3),
        'wheelBase': round(w['zf'] - w['zr'], 3),
        'track': round(w['track'], 3),
        'wheelRadius': round(w['r'], 3),
        'wheelWidth': round(w['tw'], 3),
        'zMin': round(float(lo[2]), 3),
        'zMax': round(float(hi[2]), 3),
        'triangles': {'lod0': int(sum(tris.values()) - addons), 'addons': int(addons), 'lod1': int(len(t))},
        'kind': 'player' if name in PLAYER else 'traffic',
    }
    print(f"{name:10s} lod0 {entry['triangles']['lod0']:6d} addons {addons:5d} lod1 {len(t):5d} "
          f"{entry['length']} x {entry['bodyWidth']} x {entry['height']}  {path.stat().st_size // 1024} KB")
    return entry


def finish(g, path, raw):
    if raw:
        g.save(path)
        return
    tmp = path.with_suffix('.raw.glb')
    g.save(tmp)
    subprocess.run(['pnpm', 'dlx', '@gltf-transform/cli@4.5.1', 'meshopt', str(tmp), str(path), '--level', 'high'],
                   check=True, capture_output=True, cwd=ROOT)
    tmp.unlink()


def main():
    args = sys.argv[1:]
    raw = '--raw' in args
    names = [a for a in args if not a.startswith('--')] or [*DESIGNS, 'wheels']
    OUT.mkdir(parents=True, exist_ok=True)
    mf = OUT / 'manifest.json'
    manifest = json.loads(mf.read_text()) if mf.exists() else {}
    manifest['format'] = {
        'axes': '+Z forward, +Y up, +X left, metres. Origin on the ground at the middle of the wheelbase.',
        'uv': 'body material only. TEXCOORD_0 = side projection (u: tail 0 -> nose 1, v: ground 0 -> roof 1). '
              'TEXCOORD_1 = top projection (u: tail 0 -> nose 1, v: right side 0 -> left side 1).',
        'lod1': 'Single mesh incl. static wheels (do not add wheels). COLOR_0 encodes the material: '
                'white body, blue glass, black trim, grey chrome, yellow head, red tail, magenta lightbar_r, cyan lightbar_b.',
        'addons': 'spoiler_1..3 and kit_1..2 nodes are all visible in the file: hide them, show at most one of each.',
        'wheels': 'wheels.glb parts share one unit: tyre outer radius 1, width 1, outer face +X. Scale by '
                  '(width, radius, radius) from the wheel_* extras; rotate right-hand wheels PI about Y. '
                  'rim_1..6, tyre, disc spin; caliper does not. rim_N_lo, tyre_lo and disc_lo are the cheap '
                  'set for other cars seen from more than a few metres.',
        'compression': 'EXT_meshopt_compression + KHR_mesh_quantization (needs MeshoptDecoder; mesh nodes carry '
                       'dequantisation transforms, so apply matrixWorld if you pull geometry out).',
    }
    cars = manifest.get('cars', {})
    for name in names:
        if name == 'wheels':
            manifest['wheels'] = wheels.write(OUT / 'wheels.glb', finish, raw)
        else:
            cars[name] = write_car(name, raw)
    manifest['cars'] = {k: cars[k] for k in DESIGNS if k in cars}
    mf.write_text(json.dumps(manifest, indent=1) + '\n')
    total = sum(f.stat().st_size for f in OUT.iterdir())
    print(f'folder: {total / 1e6:.2f} MB')


if __name__ == '__main__':
    main()
