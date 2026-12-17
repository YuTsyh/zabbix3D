import * as THREE from 'three';
import { useMemo, useEffect } from 'react';
import { packet, type Pose } from '../../../../backend/src/utils/kuai';
import { useMap, texture } from './RoomSurfaces';

// Pillow pack with curved shoulders, vertical foil creases and heat-sealed ends.
function pillow() {
  const mesh = new THREE.CylinderGeometry(1,1,1,48,32,true);
  const pos = mesh.getAttribute('position'), uv = mesh.getAttribute('uv');
  for (let i=0;i<pos.count;i++) {
    const a = uv.getX(i)*Math.PI*2, h = uv.getY(i);
    const edge = Math.min(h,1-h);
    const bulge = Math.sqrt(THREE.MathUtils.smoothstep(edge,.07,.27));
    const wrinkle = .034*Math.cos(15*a+3*h)+.021*Math.sin(33*a-5*h);
    const depth = (.04+.91*bulge)*(1+wrinkle);
    const x = Math.sign(Math.sin(a))*Math.abs(Math.sin(a))**.78;
    pos.setXYZ(i, x*packet.width*.5*(1-.13*bulge),h*packet.height,
      Math.cos(a)*depth*packet.depth*.49);
    uv.setX(i,(x+1)/2);
  }
  pos.needsUpdate = true;
  mesh.computeVertexNormals();
  return mesh;
}

function printBag(c: CanvasRenderingContext2D) {
  const foil=c.createLinearGradient(0,0,512,0);
  ['#006e3e','#18b43e','#58cf37','#139e34','#006c38'].forEach((v,i)=>foil.addColorStop(i/4,v));
  c.fillStyle=foil; c.fillRect(0,0,512,704);
  for(const top of [0,650]) {
    c.fillStyle='#038635'; c.fillRect(0,top,512,54);
    for(let x=0;x<512;x+=7){ c.fillStyle='#a6ed5170'; c.fillRect(x,top,2,54); }
    c.fillStyle='#efe24e'; c.fillRect(0,top===0?51:650,512,5);
  }
  c.textAlign='center'; c.lineJoin='round';
  c.save(); c.translate(256,227); c.rotate(-.11);
  c.fillStyle='#ffe94c'; c.beginPath();
  for(let i=0;i<40;i++){
    const a=i*Math.PI/20,s=i%2 ? .84 : 1; c.lineTo(Math.cos(a)*239*s,Math.sin(a)*139*s);
  }
  c.closePath();c.fill();
  c.font='1000 177px "Microsoft JhengHei",sans-serif';
  c.lineWidth=30;c.strokeStyle='#a5240e';c.strokeText('乖乖',0,55,354);
  c.lineWidth=20;c.strokeStyle='#fffdf0';c.strokeText('乖乖',0,50,354);
  c.fillStyle='#ee2b22';c.fillText('乖乖',0,50,354);
  c.restore();
  c.font='bold italic 42px Arial'; c.fillStyle='#fff'; c.fillText('KUAI KUAI',256,378);
  c.fillStyle='#fff7ce';c.beginPath();c.ellipse(256,546,214,101,-.09,0,Math.PI*2);c.fill();
  for(const [x,y,a] of [[148,500,-.5],[264,479,.3],[348,530,-.8],[175,580,.45],[269,573,-.46]]) {
    c.save();c.translate(x,y);c.rotate(a);
    const puff=c.createLinearGradient(0,-29,0,30);
    puff.addColorStop(0,'#ffe697');puff.addColorStop(.35,'#fff6bc');puff.addColorStop(1,'#d68a30');
    c.fillStyle=puff;c.beginPath();c.roundRect(-55,-27,110,54,24);c.fill();c.strokeStyle='#ce903c';c.lineWidth=3;c.stroke();
    c.restore();
  }
  c.font='900 39px "Microsoft JhengHei",sans-serif';c.fillStyle='#065635';c.fillText('奶油椰子',256,633);
  c.lineWidth=4;c.strokeStyle='#fff6';c.strokeText('奶油椰子',256,633);
}

export function KuaiBag({ pose, preview }: { pose: Pose; preview?: boolean }) {
  const geometry=useMemo(pillow,[]);
  useEffect(()=>()=>geometry.dispose(),[geometry]);
  const map=useMap(()=>texture(512,704,printBag),'kuai');
  return <group position={[pose.x,pose.z,pose.y]} rotation={[0,pose.rotation*Math.PI/180,0]}>
    <mesh geometry={geometry} raycast={()=>null}>
      <meshStandardMaterial map={map} side={THREE.DoubleSide} roughness={.42}
        transparent={preview} opacity={preview ? .76 : 1} emissive="#0d5512" emissiveIntensity={preview ? .55 : .14}/>
    </mesh>
    {[-1,1].map(sign=><mesh key={sign} position={[0, sign===1?packet.height-.003:.003,0]} raycast={()=>null}>
      <boxGeometry args={[packet.width,.006,.004]}/><meshStandardMaterial color="#139237"/>
    </mesh>)}
    <mesh position={[0,.001,0]} rotation={[-Math.PI/2,0,0]} scale={[.092,.042,1]} raycast={()=>null}>
      <circleGeometry args={[1,24]}/><meshBasicMaterial transparent opacity={.32} color="#081413" depthWrite={false}/>
    </mesh>
  </group>;
}
