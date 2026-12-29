"""Turntable previews with Cycles (CPU).

    python tools/cars/render.py OUTDIR name [name ...] [--views f,r,s] [--rim 1] [--kit 0] [--spoiler 0]

Needs the Blender python module (bpy). Build with --raw first: previews read uncompressed GLBs.
"""

import json
import pathlib
import sys

sys.dont_write_bytecode = True

import bpy
import mathutils
import numpy as np

ROOT = pathlib.Path(__file__).resolve().parents[2]
MODELS = ROOT / 'public/models/cars'


def opt(flag, dflt):
    return sys.argv[sys.argv.index(flag) + 1] if flag in sys.argv else dflt


def environment(scene):
    """A dusk studio: graded sky, dark floor and long soft boxes that draw highlight lines."""
    w, h = 1024, 512
    el = (np.arange(h) / h - 0.5) * np.pi
    az = np.arange(w) / w * 2 * np.pi
    E, A = np.meshgrid(el, az, indexing='ij')
    sky = np.where(E[..., None] > 0, np.array([0.55, 0.62, 0.75]) * (1 - np.clip(E / 1.57, 0, 1) * 0.55)[..., None],
                   np.array([0.09, 0.085, 0.08]))
    sky = sky + np.exp(-((E - 0.06) / 0.09) ** 2)[..., None] * np.array([0.9, 0.8, 0.68])

    def box(e0, a0, eh, ah, col):
        d = np.angle(np.exp(1j * (A - a0)))
        m = 1 / (1 + np.exp((np.abs(E - e0) - eh) * 90)) / (1 + np.exp((np.abs(d) - ah) * 40))
        return m[..., None] * np.array(col)

    sky += box(1.1, 0.0, 0.16, 2.4, (3.2, 3.2, 3.3))
    sky += box(0.42, 1.0, 0.09, 0.7, (2.6, 2.5, 2.3))
    sky += box(0.42, 4.2, 0.09, 0.7, (1.6, 2.0, 2.8))
    sky += box(0.25, 2.7, 0.2, 0.08, (3.0, 2.2, 1.4))
    sky += box(0.25, 5.6, 0.2, 0.08, (1.2, 2.2, 3.2))
    img = bpy.data.images.new('env', w, h, float_buffer=True)
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[..., :3] = sky
    img.pixels.foreach_set(rgba.ravel())
    world = bpy.data.worlds.new('w')
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    tex = nt.nodes.new('ShaderNodeTexEnvironment')
    tex.image = img
    nt.links.new(tex.outputs['Color'], nt.nodes['Background'].inputs['Color'])


def load(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    return [o for o in bpy.data.objects if o not in before]


def wheel_bank(out):
    """The shipped wheels.glb is meshopt-compressed, which bpy cannot read: rebuild an uncompressed copy."""
    sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
    import wheels

    path = out / 'wheels_preview.glb'
    wheels.write(path, lambda g, p, raw: g.save(p), True)
    return path


def setup(name, args):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    environment(scene)
    objs = load(MODELS / f'{name}.glb')
    wheels = load(pathlib.Path(args['wheels']))
    bank = {o.name.split('.')[0]: o for o in wheels}
    kit, spoiler, rim = int(args['kit']), int(args['spoiler']), int(args['rim'])
    paint = json.loads(args['paints']).get(name)
    empties = []
    for o in objs:
        base = o.name.split('.')[0]
        hidden = base == 'lod1'
        if args['lod']:
            hidden = base != 'lod1'
        top = o
        while top.parent:
            if top.name.split('.')[0].startswith(('spoiler_', 'kit_', 'lod1')):
                break
            top = top.parent
        tn = top.name.split('.')[0]
        if tn.startswith('spoiler_'):
            hidden = tn != f'spoiler_{spoiler}' or args['lod']
        if tn.startswith('kit_'):
            hidden = tn != f'kit_{kit}' or args['lod']
        if o.type == 'MESH':
            o.hide_render = hidden
            for slot in o.material_slots:
                m = slot.material
                if not m:
                    continue
                bsdf = m.node_tree.nodes.get('Principled BSDF')
                if m.name.split('.')[0] == 'body' and paint and bsdf:
                    bsdf.inputs['Base Color'].default_value = (*paint[:3], 1)
                    bsdf.inputs['Metallic'].default_value = paint[3]
                    bsdf.inputs['Coat Weight'].default_value = 0.6
                    bsdf.inputs['Coat Roughness'].default_value = 0.03
                if m.name.split('.')[0] in ('head', 'tail') and bsdf:
                    bsdf.inputs['Emission Strength'].default_value = 1.2 if m.name.startswith('head') else 0.8
        if o.type == 'EMPTY' and base.startswith('wheel_'):
            empties.append(o)
    bpy.context.view_layer.update()
    for e in empties:
        if args['lod']:
            break
        r, tw = e.get('radius'), e.get('width')
        for part in (f'rim_{rim}', 'tyre', 'disc', 'caliper'):
            c = bank[part].copy()
            scene.collection.objects.link(c)
            c.parent = None
            c.location = e.matrix_world.translation
            right = e.matrix_world.translation.x < 0
            c.rotation_mode = 'XYZ'
            c.rotation_euler = (0, 0, np.pi if right else 0)
            base_scale = bank[part].matrix_world.to_scale()
            offset = bank[part].matrix_world.translation
            off = mathutils.Vector((offset.x * tw * (-1 if right else 1), offset.y * r, offset.z * r))
            c.location = e.matrix_world.translation + off
            c.scale = (base_scale.x * tw, base_scale.y * r, base_scale.z * r)
    for o in wheels:
        o.hide_render = True
    bpy.ops.mesh.primitive_plane_add(size=200)
    floor = bpy.context.object
    mat = bpy.data.materials.new('floor')
    mat.use_nodes = True
    b = mat.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.025, 0.025, 0.028, 1)
    b.inputs['Roughness'].default_value = 0.3
    floor.data.materials.append(mat)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    scene.collection.objects.link(sun)
    sun.data.energy = 1.4
    sun.data.angle = 0.25
    sun.rotation_euler = (0.7, 0.3, 0.6)
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = int(args['samples'])
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.render.resolution_x, scene.render.resolution_y = args['res']
    scene.view_settings.view_transform = 'AgX'
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam)
    scene.camera = cam
    return scene, cam


def shoot(scene, cam, az, height, dist, lens, target, path):
    a = np.radians(az)
    # Blender space after import: forward = -Y, up = +Z, left = +X.
    pos = mathutils.Vector((np.sin(a) * dist, -np.cos(a) * dist, height))
    cam.location = pos
    cam.data.lens = lens
    cam.rotation_euler = (mathutils.Vector(target) - pos).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def sheet(paths, out, cols):
    imgs = []
    for p in paths:
        im = bpy.data.images.load(str(p))
        w, h = im.size
        a = np.empty(w * h * 4, dtype=np.float32)
        im.pixels.foreach_get(a)
        imgs.append(a.reshape(h, w, 4))
        bpy.data.images.remove(im)
    h, w = imgs[0].shape[:2]
    rows = (len(imgs) + cols - 1) // cols
    big = np.zeros((rows * h, cols * w, 4), dtype=np.float32)
    big[..., 3] = 1
    for i, im in enumerate(imgs):
        r, c = divmod(i, cols)
        big[(rows - 1 - r) * h : (rows - r) * h, c * w : (c + 1) * w] = im
    res = bpy.data.images.new('sheet', cols * w, rows * h, alpha=True)
    res.pixels.foreach_set(big.ravel())
    res.filepath_raw = str(out)
    res.file_format = 'PNG'
    res.save()


PAINT = {  # linear rgb + metallic
    'hatch': (0.62, 0.16, 0.012, 0.45), 'coupe': (0.015, 0.09, 0.42, 0.6), 'coupe2': (0.09, 0.1, 0.115, 0.85),
    'sedan': (0.012, 0.11, 0.09, 0.6), 'muscle': (0.33, 0.008, 0.012, 0.5), 'muscle2': (0.05, 0.22, 0.03, 0.55),
    'super': (0.75, 0.42, 0.005, 0.35), 'super2': (0.5, 0.01, 0.015, 0.55), 'hyper': (0.78, 0.8, 0.82, 0.55),
    'taxi': (0.8, 0.47, 0.01, 0.1), 'van': (0.55, 0.56, 0.57, 0.2), 'suv': (0.05, 0.06, 0.035, 0.6),
    'truck': (0.04, 0.11, 0.22, 0.2), 'bus': (0.015, 0.2, 0.24, 0.3), 'wagon': (0.16, 0.035, 0.02, 0.6),
    'police': (0.012, 0.014, 0.02, 0.35), 'policesuv': (0.012, 0.014, 0.02, 0.35),
}

VIEWS = {  # azimuth from the nose towards the left side
    'f': (38, 1.75, 8.4, 70),
    'r': (142, 1.75, 8.4, 70),
    's': (90, 0.95, 12.6, 90),
    'n': (0, 0.9, 9.0, 85),
    'b': (180, 0.9, 9.0, 85),
    'c': (55, 1.5, 6.0, 80),
    't': (90.01, 11.0, 0.3, 70),
}


def main():
    argv = sys.argv[1:]
    out = pathlib.Path(argv[0]).resolve()
    out.mkdir(parents=True, exist_ok=True)
    names = []
    for a in argv[1:]:
        if a.startswith('--'):
            break
        names.append(a)
    res = tuple(int(v) for v in opt('--res', '760x430').split('x'))
    args = dict(wheels=str(wheel_bank(out)), kit=opt('--kit', 0), spoiler=opt('--spoiler', 0), rim=opt('--rim', 1), samples=opt('--samples', 20),
                res=res, lod='--lod' in sys.argv, paints=json.dumps(PAINT))
    views = opt('--views', 'f,r,s').split(',')
    tag = opt('--tag', '')
    for name in names:
        scene, cam = setup(name, args)
        manifest = json.loads((MODELS / 'manifest.json').read_text())['cars'][name]
        k = max(manifest['length'] / 4.5, manifest['height'] / 1.9, 1.0)
        paths = []
        for v in views:
            az, ht, dist, lens = VIEWS[v]
            p = out / f'{name}{tag}_{v}.png'
            tgt = (0, 0, manifest['height'] * 0.4)
            shoot(scene, cam, az, ht * max(k * 0.9, 1), dist * k, lens, tgt, p)
            paths.append(p)
        sheet(paths, out / f'{name}{tag}.png', 2 if len(paths) > 3 else 1)


main()
