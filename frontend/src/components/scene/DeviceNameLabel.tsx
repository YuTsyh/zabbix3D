import React, { useCallback, useMemo, useRef, useState, useEffect } from 'react';
import * as THREE from 'three';
import { createDeferredNameplate } from './nameplateAsset';
import { useNameplate, useNameplateMaskHeight } from './NameplateLayout';

// Both themes use the same glyph metrics and plane dimensions. Only the ink
// and the soft contrast behind the lettering change when toggling themes.
const LABEL_CANVAS_FONT_PX = 88;
const LABEL_FONT = `700 ${LABEL_CANVAS_FONT_PX}px "Segoe UI", "Microsoft JhengHei", Roboto, Arial, sans-serif`;
const NAMEPLATE_QUAD = new THREE.PlaneGeometry(1, 1);
let labelMeasureContext: CanvasRenderingContext2D | null | undefined;

function measureNameplate(name: string, maskHeight: number) {
  if (labelMeasureContext === undefined) {
    labelMeasureContext = document.createElement('canvas').getContext('2d');
  }
  const fontPx = LABEL_CANVAS_FONT_PX;
  const padX = Math.ceil(fontPx * .72);
  const h = Math.ceil(fontPx * 1.9);
  const ctx = labelMeasureContext;
  if (!ctx) return { maskHeight, w: h, h, padX, baseline: h / 2 };
  ctx.font = LABEL_FONT;
  const metrics = ctx.measureText(name);
  const w = Math.min(2048, Math.ceil(metrics.width) + padX * 2);
  return {
    maskHeight, w, h, padX,
    baseline: (h + metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2,
  };
}

function createNameplateTexture(name: string, { maskHeight, w, h, padX, baseline }: ReturnType<typeof measureNameplate>) {
  const fontPx = LABEL_CANVAS_FONT_PX;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * maskHeight / h);
  canvas.height = maskHeight;
  canvas.dataset.deviceNameplate = '';
  const ctx = canvas.getContext('2d');
  if (!ctx) return new THREE.CanvasTexture(canvas);

  ctx.scale(canvas.width / w, canvas.height / h);
  // Fade out in both directions to soften vents without a visible rectangular plate.
  // Bake coverage only. Colour uniforms can change without re-uploading every label.
  const rim = '0, 0, 0';
  const glow = ctx.createLinearGradient(0, 0, 0, h);
  glow.addColorStop(0, 'transparent');
  glow.addColorStop(.36, `rgba(${rim}, .58)`);
  glow.addColorStop(.64, `rgba(${rim}, .58)`);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);
  const edge = Math.min(.4, padX * 1.5 / w);
  const fade = ctx.createLinearGradient(0, 0, w, 0);
  fade.addColorStop(0, 'transparent');
  fade.addColorStop(edge, 'white');
  fade.addColorStop(1 - edge, 'white');
  fade.addColorStop(1, 'transparent');
  ctx.globalCompositeOperation = 'destination-in';
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  ctx.font = LABEL_FONT;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  const textWidth = w - 2 * padX;
  for (const [width, alpha] of [[.22, .24], [.15, .44], [.10, 1]]) {
    ctx.lineWidth = fontPx * width;
    ctx.strokeStyle = `rgba(${rim}, ${alpha})`;
    ctx.strokeText(name, w / 2, baseline, textWidth);
  }
  ctx.fillStyle = '#fff';
  ctx.fillText(name, w / 2, baseline, textWidth);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 8;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Device name plate anchored to the chassis, sized by the shared layout.
 * CanvasTexture plane (cheap) with Roboto + SDF-like outline to match former Text look.
 */
export function DeviceNameLabel({
  alert,
  light,
  name,
  isSelected,
  isDimmed,
  fontSize,
  priority,
  cabinet,
  maxWidth = .68,
}: {
  name: string;
  isSelected: boolean;
  isDimmed: boolean;
  fontSize: number;
  priority: number;
  cabinet:string;
  maxWidth?: number;
  alert: boolean;
  light: boolean;
}) {
  const plateRef = useRef<THREE.Group>(null);
  const fill = light
    ? alert ? '#591684' : isSelected ? '#005a71' : '#102639'
    : alert ? '#e0a6ff' : isSelected ? '#a5f3fc' : '#e2ecf6';
  // System fonts are ready immediately; do not repaint every label merely
  // because FontFaceSet.load resolves to an empty array.
  const [fontGen, setFontGen] = useState(0);
  useEffect(() => {
    let active = true;
    const fonts = document.fonts;
    if (fonts?.load && !fonts.check(LABEL_FONT, name)) {
      void fonts.load(LABEL_FONT, name).then(() => {
        if (active) setFontGen(n => n + 1);
      }, () => { /* initial fallback metrics remain usable */ });
    }
    return () => { active = false; };
  }, [name]);

  const maskHeight = useNameplateMaskHeight();
  const metrics = useMemo(() => measureNameplate(name,maskHeight), [name,fontGen,maskHeight]);
  const material = useRef<THREE.ShaderMaterial>(null);
  const asset = useMemo(() => createDeferredNameplate<typeof metrics, THREE.CanvasTexture>(), []);
  const reveal = useCallback(() => {
    if (!material.current) return;
    // Rasterize and upload only after the shared layout has admitted the
    // label. The first visible frame still has its complete mask.
    material.current.uniforms.mask.value = asset.reveal(metrics, () => createNameplateTexture(name, metrics));
  }, [asset,name,metrics]);
  React.useLayoutEffect(() => () => { asset.clear(); }, [asset]);
  useNameplate(plateRef,metrics.w/metrics.h,maxWidth,Math.min(.09,fontSize*1.5),priority,cabinet,reveal);

  return (
    <group ref={plateRef}>
      <mesh
        geometry={NAMEPLATE_QUAD}
        renderOrder={1000+priority}
        frustumCulled={false}
        // Labels are visual only — do not steal raycasts from the chassis
        // (missed chassis + floor pointerUp was clearing selection / connect mode).
        raycast={() => null}
      >
        <shaderMaterial
          ref={material}
          uniforms={{
            mask: { value:asset.peek(metrics) }, ink:{ value:new THREE.Color(fill) },
            rim:{ value:new THREE.Color(light ? '#f6fbff' : '#050a12') },
            alpha:{ value:isDimmed ? .8 : .98 },
          }}
          vertexShader={`varying vec2 tex;
            void main(){
              tex=uv;
              vec4 center=modelViewMatrix[3];
              center.xy+=position.xy*vec2(length(modelViewMatrix[0].xyz),length(modelViewMatrix[1].xyz));
              gl_Position=projectionMatrix*center;
            }`}
          fragmentShader={`uniform sampler2D mask;
            uniform vec3 ink, rim;
            uniform float alpha;
            varying vec2 tex;
            void main(){
              vec4 m = texture2D(mask,tex);
              gl_FragColor=vec4(mix(rim,ink,smoothstep(.05,.82,m.r)),m.a*alpha);
              #include <colorspace_fragment>
            }`}
          transparent
          depthTest={false}
          depthWrite={false}
          toneMapped={false}
          side={THREE.DoubleSide}
          forceSinglePass
        />
      </mesh>
    </group>
  );
}
