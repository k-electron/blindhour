/**
 * The showroom used by the garage, dealer and title screens: a dark bay with light strips and a wet
 * concrete floor, far above the city so nothing else is in view.
 */

import {
  float,
  length,
  lights,
  mix,
  positionLocal,
  positionWorld,
  reflector,
  smoothstep,
  texture,
  vec3,
} from 'three/tsl';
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
    floorMat.roughnessNode = mix(float(0.55).add(fine.mul(0.2)), float(0.09), puddle);
    floorMat.metalnessNode = float(0.1);
    // a faked pool of light under the car: real direct lights would mirror straight into the lens
    const pool = smoothstep(float(9), float(0), length(positionLocal.xy)).pow(1.6);
    let emissive = vec3(0.012, 0.012, 0.022).mul(pool).mul(fine.add(0.5));
    if (mirror) {
      const reflection = reflector({ resolutionScale: 0.5, generateMipmaps: true });
      reflection.target.rotateX(-Math.PI / 2);
      group.add(reflection.target);
      reflection.uvNode = reflection.uvNode!.add(texture(noise, positionWorld.xz.mul(0.35)).yw.sub(0.5).mul(0.005));
      // capped, or the ceiling tubes come back as thick white stripes
      // blurred by the mip chain: sharp only in the puddles, so the tubes never read as painted stripes
      const soft = reflection.level(mix(float(4.5), float(2.4), puddle)).rgb.min(vec3(0.42));
      emissive = emissive.add(soft.mul(mix(float(0.05), float(0.14), puddle)));
      this.disposables.push(reflection.reflector);
    }
    floorMat.emissiveNode = emissive;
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

    const key = new DirectionalLight(0xffe2c0, 0.8);
    key.position.set(2, 9, 1);
    const rim = new DirectionalLight(0x4fd8ff, 0.7);
    rim.position.set(-4, 8, -3);
    const fill = new HemisphereLight(0x3b3c66, 0x3a2a1c, 1.3);
    group.add(key, key.target, rim, rim.target, fill);
    floorMat.lightsNode = lights([fill]);
    wall.lightsNode = lights([fill]);
    // at a grazing angle the floor would mirror the softboxes meant for the paint into a white sheet
    floorMat.envNode = vec3(0.006, 0.006, 0.012);
    wall.envNode = vec3(0.004, 0.004, 0.008);

    // softboxes only the reflections see, placed round the car like a photo studio: long ones
    // overhead draw the highlight down the body, tall ones at the sides show the paint colour
    const softbox = (w: number, h: number, x: number, y: number, z: number, hex: number, power: number) => {
      const card = new Mesh(new BoxGeometry(w, h, 0.05), glow(new Color(hex), power));
      card.position.set(x, y, z);
      card.lookAt(0, 0.8, 0);
      envScene.add(card);
      this.disposables.push(card.geometry, card.material as MeshBasicNodeMaterial);
    };
    softbox(3, 9, 0, 6, 0.5, 0xf2f5ff, 3.2);
    softbox(1.1, 9, -4.5, 4.2, 0, 0xcfe4ff, 2.6);
    softbox(1.1, 9, 4.5, 4.2, 0, 0xffe6c8, 2.6);
    softbox(8, 1.6, 7, 2.2, 6, 0xfff0dc, 1.3);
    softbox(8, 1.6, -7, 2.0, -6, 0x8fe0ff, 1.1);
    softbox(7, 1.2, -8, 1.6, 5, 0xa897ff, 0.8);
    softbox(7, 1.2, 8, 1.6, -5, 0xffa862, 0.8);
    const pmrem = new PMREMGenerator(renderer);
    const target = pmrem.fromScene(envScene, 0.015, 0.1, 60, { position: new Vector3(0, 0.9, 0) });
    this.environment = target.texture;
    this.disposables.push(target, pmrem);
  }

  /** Orbit the car. The car sits right of centre so menus can have the left side. */
  camera(cam: PerspectiveCamera, req: CameraRequest, time: number, dt: number, size: number, cut: boolean): void {
    const title = req.mode === 'title';
    let yaw = title ? 0.72 + Math.sin(time * 0.07) * 0.55 : (req.yaw ?? 0.7 + time * 0.07);
    const pitch = title ? 0.075 + Math.sin(time * 0.05) * 0.03 : clamp(req.pitch ?? 0.16, 0.02, 0.9);
    // on a phone the menus take both sides: a smaller car, in the gap between them (same limit as the style sheet)
    const phone = !title && window.innerHeight <= 560;
    const dist = ((title ? 6.6 : phone ? 10 : 7.2) * size) / clamp(req.zoom ?? 1, 0.5, 2.2);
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
    // shift the picture, not the orbit, so dragging still turns about the car.
    // three sets cam.aspect from the full size given here, so it has to have the screen's shape.
    const w = 1000 * cam.aspect;
    cam.setViewOffset(w, 1000, w * (title ? -0.15 : phone ? -0.01 : -0.11), title ? -20 : 0, w, 1000);
    cam.updateMatrixWorld();
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
