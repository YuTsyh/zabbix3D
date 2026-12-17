import { expect, test } from 'vitest';
import * as THREE from 'three';
import { createModelInstance } from './modelInstance';

test('model stays centered and at exact device size through repeated resizing and rack rotation', () => {
  const source = new THREE.Group();
  source.position.set(6, -4, 9);
  source.scale.set(2, 3, 4);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 1, 3), new THREE.MeshStandardMaterial());
  mesh.position.set(3, 4, -2);
  source.add(mesh);
  const model = createModelInstance(source);
  const outer = new THREE.Group();
  outer.add(model.object);
  const rack = new THREE.Group();
  rack.add(outer);
  rack.rotation.y = Math.PI / 2;
  for (const [width,height,depth] of [[.5,.1,.8],[.5,.1,.8],[.8,.15,1.2]]) {
    const transform = model.transform(width,height,depth);
    outer.scale.fromArray(transform.scale);
    outer.position.fromArray(transform.position);
    const bounds = new THREE.Box3().setFromObject(rack);
    const size = bounds.getSize(new THREE.Vector3());
    const center = bounds.getCenter(new THREE.Vector3());
    expect(size.x).toBeCloseTo(depth, 8);
    expect(size.y).toBeCloseTo(height, 8);
    expect(size.z).toBeCloseTo(width, 8);
    for (const axis of ['x','y','z'] as const) expect(center[axis]).toBeCloseTo(0, 8);
  }
  expect(source.position.toArray()).toEqual([6,-4,9]);
  expect(source.scale.toArray()).toEqual([2,3,4]);
});

test('model instances share authored GPU resources without mutating cached source or peers', () => {
  const source = new THREE.Group();
  const geom = new THREE.BoxGeometry();
  const map = new THREE.Texture();
  const material = new THREE.MeshStandardMaterial({
    color:'#4a88f2', opacity:.8, aoMap: map, lightMap: map, transparent:true,
  });
  const sourceMesh = new THREE.Mesh(geom, material);
  source.add(sourceMesh);
  const left = createModelInstance(source);
  const right = createModelInstance(source);
  const leftMesh = left.object.children[0] as THREE.Mesh;
  const rightMesh = right.object.children[0] as THREE.Mesh;
  expect(leftMesh).not.toBe(rightMesh);
  expect(leftMesh.geometry).toBe(geom);
  expect(leftMesh.material).toBe(material);
  expect(rightMesh.material).toBe(material);
  expect((leftMesh.material as THREE.MeshStandardMaterial).aoMap).toBe(map);
  expect((leftMesh.material as THREE.MeshStandardMaterial).transparent).toBe(true);
  expect(leftMesh.raycast).not.toBe(sourceMesh.raycast);
  leftMesh.position.x = 6;
  expect(rightMesh.position.x).toBe(0);
  expect(sourceMesh.position.x).toBe(0);
});
