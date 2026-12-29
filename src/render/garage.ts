/**
 * The showroom used by the garage, dealer and title screens: a dark bay with light strips and a wet
 * concrete floor, far above the city so nothing else is in view.
 */

import { float, mix, positionWorld, reflector, smoothstep, texture, vec3 } from 'three/tsl';
import {
  BackSide,
  BoxGeometry,
  CircleGeometry,
  Color,
  CylinderGeometry,
  type DataTexture,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  type PerspectiveCamera,
  PMREMGenerator,
  RingGeometry,
  Scene,
  type Texture,
  TorusGeometry,
  Vector3,
  type WebGPURenderer,
} from 'three/webgpu';
import type { CameraRequest } from '../contracts/render';
import { clamp, damp } from './util';

export const SHOWROOM_Y = 2000;

const SODIUM = new Color(0xffb057);
const CYAN = new Color(0x36e0ff);

function glow(hex: Color, power: number): MeshBasicNodeMaterial {
  const m = new MeshBasicNodeMaterial();
  m.colorNode = vec3(hex.r * power, hex.g * power, hex.b * power);
  m.fog = false;
  return m;
}

export class Garage {
  readonly group = new Group();
  readonly environment: Texture;
  private readonly disposables: Array<{ dispose(): void }> = [];
  private yaw = 0.7;
  private pitch = 0.14;
  private dist = 7;
  private readonly target = new Vector3();

  constructor(renderer: WebGPURenderer, noise: DataTexture, mirror: boolean) {
    const group = this.group;
    group.position.y = SHOWROOM_Y;
    group.visible = false;
    const envScene = new Scene();
    envScene.background = new Color(0x07070c);

    const add = (mesh: Mesh, env = true) => {
      group.add(mesh);
      if (env) envScene.add(mesh.clone());
      this.disposables.push(mesh.geometry, mesh.material as MeshBasicNodeMaterial);
      return mesh;
    };
    const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: MeshBasicNodeMaterial) => {
      const m = new Mesh(new BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      return m;
    };

    // shell
    const wall = new MeshStandardNodeMaterial({ side: BackSide, roughness: 0.75, metalness: 0.2 });
    wall.colorNode = mix(
      vec3(0.014, 0.012, 0.022),
      vec3(0.028, 0.026, 0.04),
      texture(noise, positionWorld.xy.mul(0.09)).x,
    );
    const shell = new Mesh(new CylinderGeometry(17, 17, 9, 24, 1, true), wall);
    shell.position.y = 4.5;
    add(shell);
    const roof = new Mesh(new CircleGeometry(17, 24), new MeshStandardNodeMaterial({ color: 0x050508, roughness: 1 }));
    roof.rotation.x = Math.PI / 2;
    roof.position.y = 9;
    add(roof);

    // wet concrete
    const floorMat = new MeshStandardNodeMaterial();
    const coarse = texture(noise, positionWorld.xz.mul(0.045)).x;
    const fine = texture(noise, positionWorld.xz.mul(0.7)).y;
    const puddle = smoothstep(float(0.44), float(0.56), coarse);
    floorMat.colorNode = vec3(0.022, 0.021, 0.027)
      .mul(fine.mul(0.9).add(0.55))
      .mul(float(1).sub(puddle.mul(0.45)));
    // no smoother than this: the direct lights would turn into blinding pinpoints
    floorMat.roughnessNode = mix(float(0.55).add(fine.mul(0.2)), float(0.24), puddle);
    floorMat.metalnessNode = float(0.1);
    if (mirror) {
      const reflection = reflector({ resolutionScale: 0.5 });
      reflection.target.rotateX(-Math.PI / 2);
      group.add(reflection.target);
      reflection.uvNode = reflection.uvNode!.add(texture(noise, positionWorld.xz.mul(0.35)).yw.sub(0.5).mul(0.02));
      floorMat.emissiveNode = reflection.rgb.mul(mix(float(0.05), float(0.34), puddle));
      this.disposables.push(reflection.reflector);
    }
    const floor = new Mesh(new CircleGeometry(17, 48), floorMat);
    floor.rotation.x = -Math.PI / 2;
    add(floor, false);

    // light strips round the walls, alternating sodium and cyan
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2 + 0.2;
      const warm = i % 4 < 2;
      const strip = box(
        0.09,
        i % 2 ? 4.6 : 6.4,
        0.09,
        Math.sin(a) * 16.4,
        3.4,
        Math.cos(a) * 16.4,
        glow(warm ? SODIUM : CYAN, i % 2 ? 2.2 : 3.4),
      );
      add(strip);
    }
    // ceiling tubes: these are what draw the long highlights over the paint
    const white = new Color(0.75, 0.8, 1);
    for (const x of [-3.6, 0, 3.6]) add(box(0.22, 0.08, 9, x, 5.6, 0, glow(white, x === 0 ? 3.4 : 2.2)));
    for (const z of [-5.2, 5.2]) add(box(8, 0.08, 0.14, 0, 5.6, z, glow(white, 1.6)));

    // turntable ring
    const ring = new Mesh(new RingGeometry(3.45, 3.52, 96), glow(CYAN, 1.3));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.012;
    add(ring, false);
    const inner = new Mesh(new RingGeometry(4.3, 4.32, 96), glow(SODIUM, 0.6));
    inner.rotation.x = -Math.PI / 2;
    inner.position.y = 0.012;
    add(inner, false);

    // the mark: a closed eye drawn as a road running to its vanishing point
    const mark = new Group();
    const neon = glow(SODIUM, 4.5);
    const cool = glow(CYAN, 3.5);
    const lid = new Mesh(new TorusGeometry(3, 0.05, 6, 48, Math.PI * 0.62), neon);
    lid.rotation.z = Math.PI * 1.19;
    lid.position.y = 2.6;
    mark.add(lid);
    for (let i = -2; i <= 2; i++) {
      const a = Math.PI * 1.5 + i * 0.36;
      const lash = box(0.07, 0.7, 0.07, Math.cos(a) * 3.42, 2.6 + Math.sin(a) * 3.42, 0, neon);
      lash.rotation.z = a - Math.PI / 2;
      mark.add(lash);
    }
    for (const s of [-1, 1]) {
      const lane = box(0.06, 2.5, 0.06, s * 0.62, 1.55, 0, cool);
      lane.rotation.z = s * 0.46;
      mark.add(lane);
    }
    for (let i = 0; i < 3; i++) mark.add(box(0.07 - i * 0.015, 0.36 - i * 0.09, 0.05, 0, 0.75 + i * 0.6, 0, cool));
    // behind the car as first framed
    mark.position.set(-Math.sin(0.7) * 15.6, 2.1, -Math.cos(0.7) * 15.6);
    mark.rotation.y = 0.7;
    mark.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) this.disposables.push(m.geometry);
    });
    this.disposables.push(neon, cool);
    group.add(mark);
    envScene.add(mark.clone());

    const key = new DirectionalLight(0xffe2c0, 1.15);
    key.position.set(5, 7, 4);
    const rim = new DirectionalLight(0x4fd8ff, 1.3);
    rim.position.set(-6, 3, -5);
    const fill = new HemisphereLight(0x3b3c66, 0x150e08, 0.55);
    group.add(key, key.target, rim, rim.target, fill);

    // large dim cards only the reflections see: they give the paint its form
    for (const [x, y, z, w, h, hex, power] of [
      [-9, 3.2, 2, 0.2, 2.6, 0x8c7bff, 0.55],
      [9, 2.4, -3, 0.2, 1.8, 0xffa050, 0.6],
      [0, 3, 10, 12, 1.2, 0x9fb4ff, 0.4],
    ]) {
      const card = box(w, h, 7, x, y, z, glow(new Color(hex), power));
      if (w > 1) card.scale.z = 0.03;
      envScene.add(card);
      this.disposables.push(card.geometry, card.material as MeshBasicNodeMaterial);
    }
    const pmrem = new PMREMGenerator(renderer);
    const target = pmrem.fromScene(envScene, 0.015, 0.1, 60);
    this.environment = target.texture;
    this.disposables.push(target, pmrem);
  }

  /** Orbit the car. The car sits right of centre so menus can have the left side. */
  camera(cam: PerspectiveCamera, req: CameraRequest, time: number, dt: number, size: number, cut: boolean): void {
    const title = req.mode === 'title';
    let yaw = title ? 0.72 + Math.sin(time * 0.07) * 0.55 : (req.yaw ?? 0.7 + time * 0.07);
    const pitch = title ? 0.075 + Math.sin(time * 0.05) * 0.03 : clamp(req.pitch ?? 0.16, 0.02, 0.9);
    const dist = ((title ? 6.6 : 7.2) * size) / clamp(req.zoom ?? 1, 0.5, 2.2);
    if (cut) {
      this.yaw = yaw;
      this.pitch = pitch;
      this.dist = dist;
    }
    // shortest way round
    yaw = this.yaw + Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw));
    this.yaw = damp(this.yaw, yaw, 9, dt);
    this.pitch = damp(this.pitch, pitch, 9, dt);
    this.dist = damp(this.dist, dist, 7, dt);
    const c = Math.cos(this.pitch);
    this.target.set(0, SHOWROOM_Y + 0.68, 0);
    cam.position.set(
      Math.sin(this.yaw) * c * this.dist,
      this.target.y + Math.sin(this.pitch) * this.dist,
      Math.cos(this.yaw) * c * this.dist,
    );
    cam.lookAt(this.target);
    const widen = cam.aspect < 1.7 ? 1.7 / Math.max(cam.aspect, 1) : 1;
    cam.fov = (2 * Math.atan(Math.tan((34 * Math.PI) / 360) * widen) * 180) / Math.PI;
    // shift the picture, not the orbit, so dragging still turns about the car
    cam.setViewOffset(1000, 1000, title ? -150 : -110, title ? -20 : 0, 1000, 1000);
    cam.updateMatrixWorld();
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
