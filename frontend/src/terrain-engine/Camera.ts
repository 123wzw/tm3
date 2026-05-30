import { mat4, vec3, vec2 } from 'gl-matrix';
import { CameraState } from './types';

export class Camera {
  private state: CameraState;
  private viewMatrix: mat4;
  private projMatrix: mat4;
  private viewProjMatrix: mat4;
  private dirty: boolean = true;

  constructor() {
    this.state = {
      position: new Float32Array([0, 10000, 10000]),
      target: new Float32Array([0, 0, 0]),
      up: new Float32Array([0, 1, 0]),
      fov: Math.PI / 4,
      near: 1,
      far: 1000000
    };
    this.viewMatrix = mat4.create();
    this.projMatrix = mat4.create();
    this.viewProjMatrix = mat4.create();
  }

  getPosition(): Float32Array {
    return this.state.position;
  }

  setPosition(x: number, y: number, z: number): void {
    this.state.position[0] = x;
    this.state.position[1] = y;
    this.state.position[2] = z;
    this.dirty = true;
  }

  setTarget(x: number, y: number, z: number): void {
    this.state.target[0] = x;
    this.state.target[1] = y;
    this.state.target[2] = z;
    this.dirty = true;
  }

  getState(): CameraState {
    return { ...this.state };
  }

  getViewMatrix(): mat4 {
    if (this.dirty) this.updateMatrices();
    return this.viewMatrix;
  }

  getProjMatrix(aspect: number): mat4 {
    if (this.dirty) this.updateProjMatrix(aspect);
    return this.projMatrix;
  }

  getViewProjMatrix(aspect: number): mat4 {
    if (this.dirty) {
      this.updateMatrices();
      this.updateProjMatrix(aspect);
    }
    mat4.multiply(this.viewProjMatrix, this.projMatrix, this.viewMatrix);
    return this.viewProjMatrix;
  }

  private updateMatrices(): void {
    mat4.lookAt(
      this.viewMatrix,
      this.state.position as unknown as vec3,
      this.state.target as unknown as vec3,
      this.state.up as unknown as vec3
    );
    this.dirty = true;
  }

  private updateProjMatrix(aspect: number): void {
    mat4.perspective(
      this.projMatrix,
      this.state.fov,
      aspect,
      this.state.near,
      this.state.far
    );
  }

  orbit(deltaX: number, deltaY: number): void {
    const pos = this.state.position as unknown as vec3;
    const target = this.state.target as unknown as vec3;
    const up = this.state.up as unknown as vec3;

    const toTarget = vec3.create();
    vec3.subtract(toTarget, pos, target);
    const distance = vec3.length(toTarget);

    const theta = Math.atan2(toTarget[0], toTarget[2]);
    const phi = Math.acos(Math.max(-1, Math.min(1, toTarget[1] / distance)));

    const newTheta = theta + deltaX * 0.01;
    const newPhi = Math.max(0.1, Math.min(Math.PI - 0.1, phi + deltaY * 0.01));

    vec3.set(
      pos,
      target[0] + distance * Math.sin(newPhi) * Math.sin(newTheta),
      target[1] + distance * Math.cos(newPhi),
      target[2] + distance * Math.sin(newPhi) * Math.cos(newTheta)
    );

    this.dirty = true;
  }

  zoom(delta: number): void {
    const pos = this.state.position as unknown as vec3;
    const target = this.state.target as unknown as vec3;
    
    const direction = vec3.create();
    vec3.subtract(direction, pos, target);
    const distance = vec3.length(direction);
    vec3.normalize(direction, direction);

    const newDistance = Math.max(100, Math.min(500000, distance * (1 + delta * 0.001)));
    vec3.scaleAndAdd(pos, target, direction, newDistance);

    this.dirty = true;
  }

  pan(deltaX: number, deltaY: number): void {
    const pos = this.state.position as unknown as vec3;
    const target = this.state.target as unknown as vec3;
    const up = this.state.up as unknown as vec3;

    const forward = vec3.create();
    vec3.subtract(forward, target, pos);
    vec3.normalize(forward, forward);

    const right = vec3.create();
    vec3.cross(right, forward, up);
    vec3.normalize(right, right);

    const actualUp = vec3.create();
    vec3.cross(actualUp, right, forward);
    vec3.normalize(actualUp, actualUp);

    const distance = vec3.length(vec3.subtract(vec3.create(), pos, target));
    const panScale = distance * 0.001;

    const delta = vec3.create();
    vec3.scaleAndAdd(delta, delta, right, -deltaX * panScale);
    vec3.scaleAndAdd(delta, delta, actualUp, deltaY * panScale);

    vec3.add(pos, pos, delta);
    vec3.add(target, target, delta);

    this.dirty = true;
  }

  getDistanceToPoint(point: vec3): number {
    const pos = this.state.position as unknown as vec3;
    return vec3.distance(pos, point);
  }
}
