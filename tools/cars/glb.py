"""Minimal binary glTF writer (indexed triangles, PBR factors, empties with extras)."""

import json
import struct

import numpy as np


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.accessors, self.meshes, self.nodes, self.materials = [], [], [], [], []
        self.mat_index = {}
        self.roots = []

    def material(self, name, color, metallic=0.0, roughness=0.5, emissive=None, alpha=1.0, double=False, extra=None):
        if name in self.mat_index:
            return self.mat_index[name]
        m = {
            'name': name,
            'pbrMetallicRoughness': {
                'baseColorFactor': [*color, alpha],
                'metallicFactor': metallic,
                'roughnessFactor': roughness,
            },
        }
        if emissive is not None:
            m['emissiveFactor'] = list(emissive)
        if alpha < 1:
            m['alphaMode'] = 'BLEND'
        if double:
            m['doubleSided'] = True
        self.mat_index[name] = len(self.materials)
        self.materials.append(m)
        return self.mat_index[name]

    def _accessor(self, arr, comp, typ, target, normalized=False, minmax=False):
        while len(self.bin) % 4:
            self.bin.append(0)
        data = arr.tobytes()
        self.views.append({'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(data), 'target': target})
        self.bin += data
        a = {'bufferView': len(self.views) - 1, 'componentType': comp, 'count': len(arr), 'type': typ}
        if normalized:
            a['normalized'] = True
        if minmax:
            a['min'] = [float(v) for v in arr.min(axis=0)]
            a['max'] = [float(v) for v in arr.max(axis=0)]
        self.accessors.append(a)
        return len(self.accessors) - 1

    def primitive(self, p, n, t, mat, uvs=(), color=None):
        attrs = {
            'POSITION': self._accessor(p.astype(np.float32), 5126, 'VEC3', 34962, minmax=True),
            'NORMAL': self._accessor(n.astype(np.float32), 5126, 'VEC3', 34962),
        }
        for i, uv in enumerate(uvs):
            attrs[f'TEXCOORD_{i}'] = self._accessor(uv.astype(np.float32), 5126, 'VEC2', 34962)
        if color is not None:
            attrs['COLOR_0'] = self._accessor(color.astype(np.uint8), 5121, 'VEC4', 34962, normalized=True)
        if len(p) < 65535:
            idx = self._accessor(t.astype(np.uint16).reshape(-1, 1), 5123, 'SCALAR', 34963)
        else:
            idx = self._accessor(t.astype(np.uint32).reshape(-1, 1), 5125, 'SCALAR', 34963)
        return {'attributes': attrs, 'indices': idx, 'material': mat}

    def node(self, name, primitives=None, translation=None, extras=None, parent=None):
        node = {'name': name}
        if primitives:
            self.meshes.append({'name': name, 'primitives': primitives})
            node['mesh'] = len(self.meshes) - 1
        if translation is not None:
            node['translation'] = [round(float(v), 5) for v in translation]
        if extras:
            node['extras'] = extras
        self.nodes.append(node)
        i = len(self.nodes) - 1
        if parent is None:
            self.roots.append(i)
        else:
            self.nodes[parent].setdefault('children', []).append(i)
        return i

    def save(self, path):
        while len(self.bin) % 4:
            self.bin.append(0)
        doc = {
            'asset': {'version': '2.0', 'generator': 'blindhour tools/cars', 'copyright': 'MIT, original design'},
            'scene': 0,
            'scenes': [{'nodes': self.roots}],
            'nodes': self.nodes,
            'meshes': self.meshes,
            'materials': self.materials,
            'accessors': self.accessors,
            'bufferViews': self.views,
            'buffers': [{'byteLength': len(self.bin)}],
        }
        js = json.dumps(doc, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(self.bin)))
            f.write(struct.pack('<II', len(js), 0x4E4F534A))
            f.write(js)
            f.write(struct.pack('<II', len(self.bin), 0x004E4942))
            f.write(self.bin)
