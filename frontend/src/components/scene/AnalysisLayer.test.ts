import { BoxGeometry, Color, InstancedMesh, MeshBasicMaterial, Vector3 } from 'three';
import { expect, test } from 'vitest';
import { analysisLayout, paintAnalysis } from './AnalysisLayer';
import type { RoomData } from './roomTypes';

const common = {
  name: 'Lab', zabbixHostId: null, zabbixHostName: null,
  assetModel: { name: 'Server', type: 'SERVER', heightU: 2, glbPath: null },
};
const room: RoomData = {
  id: 'lab', name: 'Lab', width: 8, depth: 6,
  racks: [{ id: 'rack', name: 'Rack', x: 2, y: 3, width: .6, depth: 1, heightU: 42, rotation: 90,
    devices: [{ ...common, id: 'chassis', uPosition: 6 }] }],
  devices: [{ ...common, id: 'floor', uPosition: null, x: 4, y: 5, z: .5, rotation: -90,
    width: 1, height: 1.5, depth: .4, assetModel: { ...common.assetModel, glbPath: '/sample.glb' } }],
};

test('the front of each overlay follows rack U positions and raised, rotated custom floor equipment', () => {
  const boxes = analysisLayout(room);
  expect(boxes).toHaveLength(2);
  const fronts = new Map(boxes.map(({ id, matrix }) => [id, new Vector3(0, 0, .5).applyMatrix4(matrix)]));
  expect(fronts.get('chassis')?.toArray()).toEqual([expect.closeTo(2.45, 2), .3, 3]);
  expect(fronts.get('floor')?.toArray()).toEqual([expect.closeTo(3.8, 2), 1.25, 5]);
});

test('a new frame paints each equipment ID and clears missing samples from the previous frame', () => {
  const boxes = analysisLayout(room);
  const mesh = new InstancedMesh(new BoxGeometry(), new MeshBasicMaterial(), boxes.length);
  const read = (id: string) => {
    const color = new Color();
    mesh.getColorAt(boxes.findIndex(box => box.id === id), color);
    return color.getHexString();
  };
  paintAnalysis(mesh, boxes, new Map([['floor', '#ef4444'], ['chassis', '#06b6d4']]));
  expect(read('floor')).toBe('ef4444');
  expect(read('chassis')).toBe('06b6d4');
  paintAnalysis(mesh, boxes, new Map([['chassis', '#34d399']]));
  expect(read('floor')).toBe('64748b');
  expect(read('chassis')).toBe('34d399');
});
