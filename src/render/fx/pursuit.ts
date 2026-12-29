/** Night Division set dressing: the helicopter with its searchlight, and spike strips. */

import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { float, normalView, positionViewDirection, uniform, uv, vec3 } from 'three/tsl';
import {
  AdditiveBlending,
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type Object3D,
  SphereGeometry,
  SpotLight,
  Vector3,
} from 'three/webgpu';
import type { SceneExtras } from '../../contracts/render';
import type { CarLights } from '../cars/lights';
import { MatrixPool } from '../pool';
import { damp } from '../util';

function part(g: BufferGeometry, x: number, y: number, z: number, rx = 0): BufferGeometry {
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  return g;
}

export class PursuitProps {
  private readonly heli = new Group();
  private readonly rotor: Mesh;
  private readonly tailRotor: Mesh;
  private readonly cone: Mesh;
  private readonly coneStrength = uniform(0.1);
  private readonly spot: SpotLight;
  private readonly spikes: MatrixPool;
  private readonly m = new Matrix4();
  private readonly v = new Vector3();
  private readonly axis = new Vector3();
  private readonly rel = new Vector3();
  private readonly tmp = new Matrix4();
  private shown = 0;

  constructor(scene: Object3D) {
    const hullGeo = new SphereGeometry(1, 14, 10);
    hullGeo.scale(1.15, 1.1, 2.3);
    const body = mergeGeometries(
      [
        hullGeo,
        part(new CylinderGeometry(0.42, 0.16, 4.6, 8), 0, 0.25, -3.9, Math.PI / 2),
        part(new BoxGeometry(0.1, 1.5, 0.7), 0, 0.8, -6),
        part(new BoxGeometry(2.2, 0.08, 0.45), 0, 0.35, -5.4),
        part(new BoxGeometry(0.12, 0.12, 3.4), 0.95, -1.35, 0.1),
        part(new BoxGeometry(0.12, 0.12, 3.4), -0.95, -1.35, 0.1),
        part(new BoxGeometry(0.1, 0.7, 0.1), 0.85, -1, 0.8),
        part(new BoxGeometry(0.1, 0.7, 0.1), -0.85, -1, 0.8),
        part(new CylinderGeometry(0.1, 0.1, 0.6, 6), 0, 1.3, 0),
      ],
      false,
    )!;
    const hull = new MeshStandardNodeMaterial();
    hull.colorNode = vec3(0.02, 0.025, 0.035);
    hull.roughnessNode = float(0.35);
    hull.metalnessNode = float(0.6);
    this.heli.add(new Mesh(body, hull));
    const lamp = new MeshBasicNodeMaterial();
    lamp.colorNode = vec3(9, 8.4, 7);
    const eye = new Mesh(new SphereGeometry(0.22, 8, 6), lamp);
    eye.position.set(0, -0.95, 1.5);
    this.heli.add(eye);
    const blade = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
    blade.colorNode = vec3(0.05);
    blade.opacityNode = float(0.45);
    const blades = mergeGeometries([new BoxGeometry(11, 0.03, 0.3), new BoxGeometry(0.3, 0.03, 11)], false)!;
    this.rotor = new Mesh(blades, blade);
    this.rotor.position.y = 1.65;
    this.tailRotor = new Mesh(new BoxGeometry(0.04, 1.8, 0.14), blade);
    this.tailRotor.position.set(0.18, 0.9, -6);
    this.heli.add(this.rotor, this.tailRotor);

    const coneGeo = new ConeGeometry(1, 1, 24, 1, true);
    coneGeo.translate(0, -0.5, 0);
    coneGeo.rotateX(-Math.PI / 2);
    const cm = new MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      blending: AdditiveBlending,
    });
    cm.colorNode = vec3(0.75, 0.85, 1);
    cm.opacityNode = float(1)
      .sub(uv().y.oneMinus().mul(0.75))
      .mul(normalView.dot(positionViewDirection).abs().pow(1.5))
      .mul(this.coneStrength);
    cm.fog = false;
    this.cone = new Mesh(coneGeo, cm);
    this.cone.frustumCulled = false;
    this.cone.renderOrder = 8;
    this.spot = new SpotLight(0xd8e6ff, 0, 130, 0.14, 0.45, 0.6);
    this.heli.visible = false;
    this.cone.visible = false;
    scene.add(this.heli, this.cone, this.spot, this.spot.target);

    const strip = [new BoxGeometry(1, 0.035, 0.34)];
    for (let i = 0; i < 16; i++) {
      for (const z of [-0.09, 0.09]) {
        const c = new ConeGeometry(0.028, 0.11, 4);
        c.translate(-0.47 + (i / 15) * 0.94, 0.07, z);
        strip.push(c as never);
      }
    }
    const sm = new MeshStandardNodeMaterial();
    sm.colorNode = vec3(0.2, 0.2, 0.22);
    sm.metalnessNode = float(0.9);
    sm.roughnessNode = float(0.3);
    sm.emissiveNode = vec3(0.35, 0.02, 0.01);
    this.spikes = new MatrixPool(mergeGeometries(strip, false)!, sm, 6);
    scene.add(this.spikes.mesh);
  }

  update(extras: SceneExtras, lights: CarLights, time: number, dt: number, eye: Vector3): void {
    const h = extras.helicopter;
    this.shown = damp(this.shown, h?.active ? 1 : 0, 1.5, dt);
    const on = !!h && this.shown > 0.02;
    this.heli.visible = this.cone.visible = on;
    this.spot.intensity = on ? 48 * this.shown : 0;
    if (on && h) {
      this.heli.position.set(h.x, h.y + (1 - this.shown) * 40 + Math.sin(time * 1.7) * 0.5, h.z);
      this.heli.rotation.set(0.12, h.heading, Math.sin(time * 0.9) * 0.06, 'YXZ');
      this.rotor.rotation.y = (time * 31) % (Math.PI * 2);
      this.tailRotor.rotation.x = (time * 47) % (Math.PI * 2);
      const from = this.v.set(h.x, this.heli.position.y - 0.95, h.z);
      this.cone.position.copy(from);
      this.cone.lookAt(h.lightX, h.lightY, h.lightZ);
      const len = Math.hypot(h.lightX - from.x, h.lightY - from.y, h.lightZ - from.z);
      this.cone.scale.set(len * 0.11, len * 0.11, len);
      // inside the beam every pixel looks through its wall and the whole frame turns to milk
      this.axis
        .set(h.lightX, h.lightY, h.lightZ)
        .sub(from)
        .divideScalar(len || 1);
      this.rel.copy(eye).sub(from);
      const along = this.rel.dot(this.axis);
      const off = this.rel.addScaledVector(this.axis, -along).length() / Math.max(1, along * 0.11);
      const outside = along < 0 ? 1 : Math.min(1, Math.max(0, (off - 1) / 1.2));
      this.coneStrength.value = 0.07 * this.shown * outside;
      this.spot.position.copy(from);
      this.spot.distance = len + 25;
      this.spot.target.position.set(h.lightX, h.lightY, h.lightZ);
      this.spot.target.updateMatrixWorld();
      this.tmp.makeScale(15, 1, 15);
      this.tmp.setPosition(h.lightX, h.lightY + 0.12, h.lightZ);
      lights.decal(this.tmp, 0.7, 0.8, 1, 0.08 * this.shown, 1);
      const blink = (time * 1.4) % 1 < 0.12 ? 1 : 0;
      lights.glare(h.x, this.heli.position.y + 1.9, h.z, 3, 1, 0.1, 0.1, blink);
      lights.glare(h.x, this.heli.position.y - 1.1, h.z, 2.4, 0.9, 0.95, 1, 0.8 * this.shown);
    }

    this.spikes.begin();
    const list = extras.spikes;
    if (list) {
      for (let i = 0; i < list.length; i++) {
        const s = list[i];
        if (!s.active) continue;
        this.m.makeRotationY(s.heading);
        this.tmp.makeScale(s.halfWidth * 2, 1, 1);
        this.m.multiply(this.tmp);
        this.m.setPosition(s.x, s.y + 0.04, s.z);
        this.spikes.add(this.m);
      }
    }
    this.spikes.commit();
  }

  dispose(): void {
    this.spikes.dispose();
  }
}
