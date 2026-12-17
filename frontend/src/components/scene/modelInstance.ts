import * as THREE from 'three';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';

const noPick = () => undefined;

export function createModelInstance(source: THREE.Object3D) {
  // Only transforms and raycasting are changed. Geometry, materials and
  // textures can stay owned by the shared GLTF cache. Cable focus uses a
  // separate ghost box; it never edits a model's cached materials.
  const object = clone(source);
  object.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) child.raycast = noPick;
  });
  // Measure once, before adding the instance to the rack. Remeasuring the
  // rendered model would include its prior scaling and its rack transform.
  const bounds = new THREE.Box3().setFromObject(object);
  const center = bounds.getCenter(new THREE.Vector3());
  const size = bounds.getSize(new THREE.Vector3());
  const bottom = bounds.isEmpty() ? 0 : bounds.min.y;
  return {
    object,
    transform(width: number, height: number, depth: number) {
      const scale: [number, number, number] = [
        size.x > 0 ? width / size.x : 1,
        size.y > 0 ? height / size.y : 1,
        size.z > 0 ? depth / size.z : 1,
      ];
      const position: [number, number, number] = [
        -center.x * scale[0], -height / 2 - bottom * scale[1], -center.z * scale[2],
      ];
      return { scale, position };
    },
  };
}
