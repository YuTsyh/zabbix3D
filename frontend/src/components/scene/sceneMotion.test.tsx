import { act, fireEvent, render } from '@testing-library/react';
import { PerspectiveCamera, Vector3 } from 'three';
import { afterEach, expect, test, vi } from 'vitest';
import { CableLine } from './CableLine';
import { OrbitCameraBridge } from './OrbitCameraBridge';
import type { CameraViewState } from './cameraTypes';

const scene = {
  camera: new PerspectiveCamera(),
  size: { width: 800, height: 600 },
  invalidate: vi.fn(),
};
let frame: (state: typeof scene, delta: number) => void;
vi.mock('@react-three/fiber', () => ({
  useThree: () => scene,
  useFrame: (tick: typeof frame) => { frame = tick; },
}));
vi.mock('@react-three/drei', async () => {
  const { useImperativeHandle } = await import('react');
  return {
    OrbitControls({ ref }: { ref: React.Ref<unknown> }) {
      useImperativeHandle(ref, () => ({ target: new Vector3(), update() {} }), []);
      return null;
    },
    Line: ({ dashed }: { dashed?: boolean }) => <text>{dashed ? 'flow' : 'wire'}</text>,
    Html: () => null,
  };
});

function preferences() {
  const media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal('matchMedia', () => media);
  return (matches: boolean) => act(() => {
    media.matches = matches;
    media.dispatchEvent(new Event('change'));
  });
}
afterEach(() => { vi.unstubAllGlobals(); });

function camera() {
  const state = { current: null as CameraViewState | null };
  const bridge = (view?: CameraViewState) => <OrbitCameraBridge sceneKey="lab"
    defaultPosition={[0, 3, 4]} defaultTarget={[0, 0, 0]} roomSize={[6, 5, 3]}
    cameraStateRef={state} request={view && { roomId: 'lab', view }} />;
  const { rerender } = render(bridge());
  frame(scene, .016);
  return (view?: CameraViewState) => {
    if (view) rerender(bridge(view));
    frame(scene, .016);
    return state.current;
  };
}
const first: CameraViewState = { position: [1, 3, 4], target: [1, 1, 1] };
const second: CameraViewState = { position: [3, 4, 6], target: [4, 2, 1] };

test.each(['mouse', 'touch'])('keyboard navigation interrupts a %s flight immediately', pointerType => {
  preferences();
  const tick = camera();
  fireEvent.pointerDown(document.body, { pointerType });
  expect(tick(first)?.position[0]).toBeGreaterThan(0);
  expect(tick()?.position[0]).toBeLessThan(1);
  fireEvent.keyDown(document.body, { key: 'Enter' });
  expect(tick(second)).toEqual(second);
  expect(tick()).toEqual(second);
  fireEvent.pointerDown(document.body, { pointerType });
  expect(tick(first)?.position[0]).toBeGreaterThan(1);
});

test('enabling reduced motion completes the latest flight on the next frame', () => {
  const reduce = preferences();
  const tick = camera();
  tick(first);
  tick(second);
  reduce(true);
  expect(tick()).toEqual(second);
  expect(tick(first)).toEqual(first);
});

test('a focused cable keeps its wire but switches flow with the live motion preference', () => {
  const reduce = preferences();
  const { queryByText, getAllByText } = render(<svg><CableLine points={[new Vector3(), new Vector3(1, 1, 1)]}
    light={false} color="blue" isReversed={false} dimmed={false} focused guided label="link"
    onHoverChange={vi.fn()} onSelect={vi.fn()} /></svg>);
  expect(queryByText('flow')).toBeInTheDocument();
  reduce(true);
  expect(queryByText('flow')).not.toBeInTheDocument();
  expect(getAllByText('wire').length).toBeGreaterThan(0);
  reduce(false);
  expect(queryByText('flow')).toBeInTheDocument();
});

test('switching to analysis keeps a focused wire visible without suggesting live traffic', () => {
  preferences();
  const cable = (showFlow: boolean) => <svg><CableLine points={[new Vector3(), new Vector3(1, 1, 1)]}
    light={false} color="blue" isReversed={false} dimmed={false} focused guided showFlow={showFlow} label="link"
    onHoverChange={vi.fn()} onSelect={vi.fn()} /></svg>;
  const { queryByText, getAllByText, rerender } = render(cable(true));
  expect(queryByText('flow')).toBeInTheDocument();
  rerender(cable(false));
  expect(queryByText('flow')).not.toBeInTheDocument();
  expect(getAllByText('wire').length).toBeGreaterThan(0);
  rerender(cable(true));
  expect(queryByText('flow')).toBeInTheDocument();
});
