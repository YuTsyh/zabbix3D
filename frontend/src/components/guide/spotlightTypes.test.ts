import { chooseCableExample } from './cableExample';
import { buildOperations } from '../../lib/operations';
import { fitCable } from '../scene/cameraTypes';
import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { DEFAULT_GUIDE_FEATURES } from '../../data/userGuideContent';
import { SPOTLIGHT_TOURS, hasSpotlightTour, firstFreeSlot, navigationPose, deviceFace } from './spotlightTypes';

describe('spotlight tours', () => {
  test('every tour has at least one step with a data-tour selector', () => {
    const ids = Object.keys(SPOTLIGHT_TOURS);
    expect(ids.length).toBeGreaterThanOrEqual(20);
    for (const id of ids) {
      expect(hasSpotlightTour(id)).toBe(true);
      const steps = SPOTLIGHT_TOURS[id as keyof typeof SPOTLIGHT_TOURS]!;
      expect(steps.length).toBeGreaterThanOrEqual(1);
      for (const s of steps) {
        expect(s.selector).toMatch(/data-tour=/);
        expect(s.title('zh').length).toBeGreaterThan(0);
        expect(s.body('zh').length).toBeGreaterThan(0);
      }
    }
  });

  test('all ordinary walkthroughs target individual controls or rows in both languages', () => {
    for (const feature of DEFAULT_GUIDE_FEATURES) {
      if (feature.id === 'systemLog' || feature.id === 'cable3d' || feature.id === 'nav3d') continue;
      const steps = SPOTLIGHT_TOURS[feature.id]!;
      expect(steps?.length, feature.id).toBeGreaterThan(0);
      for (const step of steps) {
        expect(step.title('en').trim()).toBeTruthy();
        expect(step.body('en').trim()).toBeTruthy();
        expect(step.selector).not.toMatch(/^\[data-tour="(?:viewport|header|toolbar|toolbar-status|operations|ops-filters|help-hud|info-panel|info-metrics|info-alerts|info-vms|info-topo|info-cabling|info-notes|admin-left|admin-right|admin-.*-(?:form|list))"\]$/);
      }
    }
  });

  test('navigation previews rotate, pan and zoom without changing the saved view', () => {
    const view = { position: [0, 3, 4], target: [0, 0, 0] } as const;
    const poses = [0, 1, 2].map(i => navigationPose({ position: [...view.position], target: [...view.target] }, i));
    const distance = (p: typeof poses[number]) => new Vector3(...p.position).distanceTo(new Vector3(...p.target));
    expect(poses[0].target).toEqual(view.target);
    expect(poses[0].position).not.toEqual(view.position);
    expect(poses[1].target).not.toEqual(view.target);
    expect(distance(poses[1])).toBeCloseTo(5);
    expect(poses[2].target).toEqual(poses[1].target);
    expect(distance(poses[2])).toBeLessThan(5);
  });

  test('tour ids are guide feature ids', () => {
    const guideIds = new Set(DEFAULT_GUIDE_FEATURES.map((f) => f.id));
    for (const id of Object.keys(SPOTLIGHT_TOURS)) {
      expect(guideIds.has(id as any)).toBe(true);
    }
  });
});

describe('live cable walkthrough', () => {
  const device = (id: string, bank = false) => ({
    id, name: id, uPosition: null, zabbixHostId: null, zabbixHostName: null,
    assetModel: { name: id, type: bank ? 'PDU' : 'SERVER', heightU: 1, glbPath: null,
      powerInputs: 1, networkPorts: 2, powerOutlets: bank ? 12 : 0,
      portLayout: JSON.stringify({ powerOutlets: { face: 'front', rows: 1 }, networkPorts: { face: 'rear' } }) },
  });
  const data = buildOperations([
    { id: 'one', name: 'one', width: 6, depth: 6, racks: [], devices: [device('a'), device('b'), device('bank', true)] },
    { id: 'two', name: 'two', width: 8, depth: 6, racks: [], devices: [device('c'), device('d')] },
  ], 0, 7, {});
  const power = { id: 'p', sourceDeviceId: 'a', targetDeviceId: 'bank', sourcePort: 'Power Input 1', targetPort: 'Outlet 10' };
  const network = { id: 'n', sourceDeviceId: 'b', targetDeviceId: 'a', sourcePort: 'Port 2', targetPort: 'Port 1' };
  const other = { ...network, id: 'other', sourceDeviceId: 'c', targetDeviceId: 'd' };

  test('slot preview skips occupied U spans and finds the first free slot in another rack', () => {
    const rack = { id: 'full', name: 'Rack', x: 1, y: 2, width: .6, depth: 1, heightU: 2, rotation: 90,
      devices: [{ ...device('rack-server'), uPosition: 1, assetModel: { ...device('rack-server').assetModel, heightU: 2 } }] };
    expect(firstFreeSlot([rack])).toBeUndefined();
    expect(firstFreeSlot([rack, { ...rack, id: 'next', heightU: 4 }])).toEqual({ rackId: 'next', u: 4 });
    const [x, y, z] = deviceFace({ ...data.byId.get('a')!, rack, device: rack.devices[0] });
    expect(x).toBeCloseTo(1.45);
    expect(y).toBeCloseTo(.05);
    expect(z).toBeCloseTo(2);
  });

  test('a pinned connection on the selected device wins, including incoming links', () => {
    expect(hasSpotlightTour('cable3d')).toBe(true);
    expect(chooseCableExample(data, [power, network], 'one', 'a', 'n')).toMatchObject({
      id: 'n', deviceId: 'a', port: 'Port 1', peerId: 'b', peerPort: 'Port 2', socket: false,
    });
  });

  test('uses the current room and supports a bank that is not monitored', () => {
    expect(chooseCableExample(data, [other, network, power], 'one', 'not-wired')).toMatchObject({
      deviceId: 'bank', id: 'p', socket: true, port: 'Outlet 10',
    });
    expect(chooseCableExample(data, [power, other], 'two')?.id).toBe('other');
    expect(chooseCableExample(data, [other], 'one')?.id).toBe('other');
  });

  test('rejects missing, cross-room and out-of-range endpoints', () => {
    expect(chooseCableExample(data, [])).toBeNull();
    expect(chooseCableExample(data, [
      { ...power, targetPort: 'Outlet 13' }, { ...network, targetDeviceId: 'c' },
      { ...network, sourceDeviceId: 'gone' }, { ...network, sourcePort: '' }, { ...power, id: undefined },
    ])).toBeNull();
  });

  test('the entire routed path and both ends remain in frame in portrait and landscape', () => {
    const wire = [new Vector3(1, .12, 5), new Vector3(1, .018, 5.4), new Vector3(6, .018, 6), new Vector3(5, 1.8, 5.6)];
    for (const aspect of [.55, 1, 2.3]) {
      const view = fitCable(wire, aspect);
      const camera = new PerspectiveCamera(45, aspect, .1, 100);
      camera.position.set(...view.position);
      camera.lookAt(...view.target);
      camera.updateMatrixWorld();
      for (const point of wire) {
        const p = point.clone().project(camera);
        expect(Math.abs(p.x)).toBeLessThan(.74);
        expect(Math.abs(p.y)).toBeLessThan(.58);
        expect(Math.abs(p.z)).toBeLessThan(1);
      }
    }
  });
});
