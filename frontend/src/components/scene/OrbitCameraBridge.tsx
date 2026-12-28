import { useLayoutEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { TOUCH, Vector3 } from 'three';
import { fitCable, fitRoom, type CameraViewState, type CameraRequest } from './cameraTypes';
import { useReducedMotion } from './useReducedMotion';

function isValidVec3(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v)
    && v.length === 3
    && v.every((n) => typeof n === 'number' && Number.isFinite(n))
  );
}

export function isValidCameraState(s: CameraViewState | null | undefined): s is CameraViewState {
  return !!s && isValidVec3(s.position) && isValidVec3(s.target);
}

/**
 * Restore / persist orbit camera so admin mode layout changes do not reset the view.
 *
 * Important: apply target/position only after OrbitControls ref exists (useFrame),
 * not in a one-shot useEffect — otherwise target stays at (0,0,0) and left-drag
 * orbits the room corner (pivot "runs off").
 */
export function OrbitCameraBridge({
  defaultTarget,
  defaultPosition,
  cameraStateRef,
  request,
  guidePath,
  roomSize,
  enabled = true, touchPan = false,
  sceneKey,
}: {
  defaultTarget: [number, number, number];
  defaultPosition: [number, number, number];
  cameraStateRef?: React.MutableRefObject<CameraViewState | null>;
  request?: CameraRequest;
  guidePath?: Vector3[];
  roomSize: [number, number, number];
  enabled?: boolean;
  touchPan?: boolean;
  /** Room id (or similar). When it changes, re-center; do not reuse other-room pivot. */
  sceneKey?: string;
}) {
  const { camera, size, invalidate } = useThree();
  const reducedMotion = useReducedMotion();
  const keyboard = useRef(false);
  useLayoutEffect(() => {
    const onKey = () => { keyboard.current = true; };
    const onPointer = () => { keyboard.current = false; };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer, true);
    };
  }, []);
  // A camera request changes refs, not mesh props. Wake the demand loop explicitly.
  useLayoutEffect(() => { invalidate(); }, [invalidate, sceneKey, request, guidePath]);
  const controlsRef = useRef<any>(null);
  const guidedAspect = useRef<number | null>(null);
  const lastRequest = useRef<CameraRequest | undefined>(undefined);
  const flight = useRef<{
    duration: number; from: Vector3; to: Vector3; pivot: Vector3; target: Vector3; elapsed: number;
  } | null>(null);
  /** null = not yet applied for current sceneKey */
  const appliedKeyRef = useRef<string | null>(null);
  const defaultsRef = useRef({ defaultTarget, defaultPosition });
  defaultsRef.current = { defaultTarget, defaultPosition };

  // Room switch: drop previous room's camera so left-drag does not orbit a ghost pivot
  useLayoutEffect(() => {
    const key = sceneKey ?? '__default__';
    if (appliedKeyRef.current !== null && appliedKeyRef.current !== key) {
      if (cameraStateRef) cameraStateRef.current = null;
    }
    // Reset before the first frame so an immediate search cannot lose its flight.
    appliedKeyRef.current = null;
  }, [sceneKey, cameraStateRef]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    if (!controls) return;

    const key = sceneKey ?? '__default__';
    if (appliedKeyRef.current !== key) {
      flight.current = null;
      const { defaultTarget: dt, defaultPosition: dp } = defaultsRef.current;
      const saved = cameraStateRef?.current;
      if (isValidCameraState(saved)) {
        camera.position.set(saved.position[0], saved.position[1], saved.position[2]);
        controls.target.set(saved.target[0], saved.target[1], saved.target[2]);
      } else {
        camera.position.set(dp[0], dp[1], dp[2]);
        controls.target.set(dt[0], dt[1], dt[2]);
      }
      // Sync spherical state after programmatic target/position change
      controls.update();
      appliedKeyRef.current = key;
    }

    const aspect = size.width / Math.max(1, size.height);
    const tracing = guidePath && guidePath.length > 1;
    const refit = tracing ? guidedAspect.current !== aspect : guidedAspect.current !== null;
    if (request && request.roomId === key && (lastRequest.current !== request || refit)) {
      lastRequest.current = request;
      guidedAspect.current = tracing ? aspect : null;
      let next = request.view;
      if (tracing) next = fitCable(guidePath, aspect);
      else if (request.frameRacks) next = { position: defaultPosition, target: defaultTarget };
      else if (request.zoom) {
        // A second tap continues towards the previous zoom destination.
        const offset = camera.position.clone().sub(controls.target);
        const pending = flight.current;
        const distance = pending?.duration === .2 ? pending.to.distanceTo(pending.target) : offset.length();
        offset.setLength(Math.max(controls.minDistance, Math.min(controls.maxDistance, distance * request.zoom)));
        next = { position: offset.add(controls.target).toArray(), target: controls.target.toArray() };
      } else next ??= fitRoom(...roomSize, aspect);
      if (isValidCameraState(next)) {
        flight.current = {
          duration: request.zoom ? .2 : .48,
          from: camera.position.clone(), to: new Vector3(...next.position),
          pivot: controls.target.clone(), target: new Vector3(...next.target),
          elapsed: keyboard.current ? 1 : 0,
        };
      }
    }
    const move = flight.current;
    if (move) {
      // The first frame after a long idle may contain the whole idle interval.
      move.elapsed += Math.min(delta, 0.05);
      const t = reducedMotion ? 1 : Math.min(1, move.elapsed / move.duration);
      const ease = t * t * (3 - 2 * t);
      camera.position.lerpVectors(move.from, move.to, ease);
      controls.target.lerpVectors(move.pivot, move.target, ease);
      controls.update();
      if (t === 1) flight.current = null;
      else invalidate();
    }

    if (cameraStateRef && appliedKeyRef.current === key) {
      cameraStateRef.current = {
        position: [camera.position.x, camera.position.y, camera.position.z],
        target: [controls.target.x, controls.target.y, controls.target.z],
      };
    }
  });

  return (
    <OrbitControls
      ref={controlsRef}
      onStart={() => { flight.current = null; }}
      touches={{ ONE: touchPan ? TOUCH.PAN : TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN }}
      makeDefault
      enabled={enabled}
      maxPolarAngle={Math.PI / 2 - 0.05}
      minDistance={.45}
      maxDistance={Math.max(...roomSize, 10) * 5 / Math.min(1, size.width / Math.max(1, size.height))}
      enableDamping
      dampingFactor={0.08}
      // Pan in screen space — target stays under cursor feel; left-drag remains rotate
      screenSpacePanning
    />
  );
}
