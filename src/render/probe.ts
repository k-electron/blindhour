/** Live reflections for the player's paint: one cube face per frame, so the cost stays flat. */
import {
  CubeCamera,
  CubeRenderTarget,
  HalfFloatType,
  type Scene,
  type Vector3,
  type WebGPURenderer,
} from 'three/webgpu';

export class Probe {
  readonly target: CubeRenderTarget;
  private readonly cube: CubeCamera;
  private face = 0;
  /** True once every face has been drawn at least once. */
  ready = false;

  constructor(renderer: WebGPURenderer, size: number, far: number) {
    this.target = new CubeRenderTarget(size, { type: HalfFloatType, generateMipmaps: false });
    // the sky dome sits near the main camera's far plane: see that far or the paint reflects black
    this.cube = new CubeCamera(0.4, far, this.target);
    this.cube.coordinateSystem = renderer.coordinateSystem;
    this.cube.updateCoordinateSystem();
  }

  /** Forget what was seen: not ready again until every face has been redrawn. */
  invalidate(): void {
    this.ready = false;
    this.face = 0;
  }

  /** Draw one face from `at`. The caller hides the car itself first. */
  step(renderer: WebGPURenderer, scene: Scene, at: Vector3): void {
    this.cube.position.copy(at);
    this.cube.updateMatrixWorld();
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(this.target, this.face);
    renderer.render(
      scene,
      this.cube.children[this.face] as CubeCamera['children'][number] & Parameters<WebGPURenderer['render']>[1],
    );
    renderer.setRenderTarget(previous);
    this.face = (this.face + 1) % 6;
    if (this.face === 0) {
      this.ready = true;
      this.target.texture.needsPMREMUpdate = true;
    }
  }

  dispose(): void {
    this.target.dispose();
  }
}
