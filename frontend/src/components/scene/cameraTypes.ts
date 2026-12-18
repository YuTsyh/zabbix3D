export type CameraViewState = {
  position: [number, number, number];
  target: [number, number, number];
};

/** Each explicit navigation action creates one request. Polling keeps the same object. */
export type CameraRequest = { roomId: string; view: CameraViewState | null; zoom?: number; frameRacks?: boolean };

/** Frame all eight room corners at a 45 degree vertical field of view.
 * Project each corner onto camera right, up and back, then keep a small margin.
 */
export function fitRoom(width: number, depth: number, height: number, aspect: number): CameraViewState {
  const yaw = -Math.PI / 8, pitch = Math.PI / 6;
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
  const target: CameraViewState['target'] = [width / 2, height / 2, depth / 2];
  const tangent = Math.tan(Math.PI / 8);
  const ratio = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  let distance = 2;
  for (const x of [-width / 2, width / 2]) {
    for (const y of [-height / 2, height / 2]) {
      for (const z of [-depth / 2, depth / 2]) {
        const horizontal = cy * x - sy * z;
        const forward = sy * x + cy * z;
        const vertical = cp * y - sp * forward;
        const near = sp * y + cp * forward;
        distance = Math.max(distance, near + 1.06 * Math.max(Math.abs(horizontal) / ratio, Math.abs(vertical)) / tangent);
      }
    }
  }
  return { target, position: [
    target[0] + distance * sy * cp, target[1] + distance * sp, target[2] + distance * cy * cp,
  ] };
}

/** Frame the complete cable in profile, keeping its two endpoint tags inside the canvas. */
export function fitCable(points: readonly { x: number; y: number; z: number }[], aspect: number): CameraViewState {
  const first = points[0], last = points[points.length - 1];
  const dx = last.x - first.x, dz = last.z - first.z;
  const yaw = Math.hypot(dx, dz) < .05 ? -.45 : Math.atan2(-dz, dx);
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = .53, cp = Math.sqrt(1 - sp * sp);
  const mid = (axis: 'x' | 'y' | 'z') => {
    const values = points.map(p => p[axis]);
    return (Math.max(...values) + Math.min(...values)) / 2;
  };
  const target: CameraViewState['target'] = [mid('x'), mid('y'), mid('z')];
  let distance = 1.35;
  for (const p of points) {
    const x = p.x - target[0], y = p.y - target[1], z = p.z - target[2];
    const along = sy * x + cy * z;
    const width = Math.abs(cy * x - sy * z) / (.73 * Math.max(.1, aspect));
    const height = Math.abs(cp * y - sp * along) / .57;
    distance = Math.max(distance, along * cp + y * sp + Math.max(width, height) / Math.tan(Math.PI / 8));
  }
  return { target, position: [
    target[0] + sy * cp * distance, target[1] + sp * distance, target[2] + cy * cp * distance,
  ] };
}
