import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useMemo, useEffect, type RefObject } from 'react';
import { packet, compressed, bodyOf, type Snack, type Pose } from '../../../../backend/src/utils/kuai';
import { useMap, texture } from './RoomSurfaces';

// Pillow pack with curved shoulders, vertical foil creases and heat-sealed ends.
function pillow() {
  const mesh = new THREE.CylinderGeometry(1,1,1,36,24,true);
  const pos = mesh.getAttribute('position'), uv = mesh.getAttribute('uv');
  for (let i=0;i<pos.count;i++) {
    const a = uv.getX(i)*Math.PI*2, h = uv.getY(i);
    const edge = Math.min(h,1-h);
    const bulge = Math.sqrt(THREE.MathUtils.smoothstep(edge,.07,.27));
    const wrinkle = .034*Math.cos(15*a+3*h)+.021*Math.sin(33*a-5*h);
    const depth = (.945*bulge+.04*Math.sin(Math.min(1,edge/.07)*Math.PI))*(1+wrinkle);
    const x = Math.sign(Math.sin(a))*Math.abs(Math.sin(a))**.78;
    pos.setXYZ(i, x*packet.width*.5*(1-.10*bulge),h*packet.height,
      Math.cos(a)*depth*packet.depth*.49);
    uv.setX(i,(x+1)/2);
  }
  pos.needsUpdate = true;
  mesh.computeVertexNormals();
  return mesh;
}

// The front artwork uses a 272 × 342 grid. Reserve the two narrow bands
// for the heat seals, and keep the white writing panel below the illustration.
function printBag(c: CanvasRenderingContext2D) {
  c.scale(c.canvas.width/272,c.canvas.height/342);
  c.textAlign='center';c.textBaseline='middle';c.lineJoin='round';
  const path=(d:string,fill:string,stroke='',w=1)=>{
    const p=new Path2D(d);
    c.fillStyle=fill;c.fill(p);
    if(stroke){c.strokeStyle=stroke;c.lineWidth=w;c.stroke(p)}
  };
  const disc=(x:number,y:number,r:number,fill:string,border='',w=1)=>{
    c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fillStyle=fill;c.fill();
    if(border){c.strokeStyle=border;c.lineWidth=w;c.stroke()}
  };
  const text=(s:string,x:number,y:number,size:number,fill:string,border='',w=1)=>{
    c.font='900 '+size+'px "Microsoft JhengHei",system-ui,sans-serif';
    if(border){ c.strokeStyle=border;c.lineWidth=w;c.strokeText(s,x,y) }
    c.fillStyle=fill;c.fillText(s,x,y);
  };
  const green=c.createLinearGradient(0,0,272,0);
  ['#438e39','#a1cc57','#c3dc67','#b1d253','#9aca43','#478a30'].forEach((v,i)=>green.addColorStop(i/5,v));
  c.fillStyle=green;c.fillRect(0,0,272,342);
  for(let side=0;side<2;side++){
    const y=side?324:0;
    c.fillStyle='#7eb637';c.fillRect(0,y,272,18);
    for(let k=0;k<5;k++){
      c.fillStyle=k%2?'#497a2c':'#badb62';c.fillRect(0,y+k*3,272,1.3);
    }
    for(let x=0;x<272;x+=3){
      c.fillStyle='#fff4';c.fillRect(x,y,1,18);
    }
  }
  for(let y=20;y<325;y+=19) for(let x=(y%2)*20;x<265;x+=58){
    text('Smooth',x,y,10,'#39772c35');disc(x+26,y,5,'#fff0','#40882738');
  }
  c.save();c.translate(136,0);c.scale(1.085,1);c.translate(-136,0);
  const red='#e72116', blue='#04368e', ink='#20101a', white='#fffef6',cream='#ffe0c0';
  disc(65,43,23,red,white,2);disc(65,43,21,'#fff0','#9f1929');
  text('乖乖',65,44,19,white,blue,2.4);text('SINCE 1968',65,59,4,white);
  text('造句包',123,43,19,'#f5c328','#24180d',4);
  path('M167 34h47q4 0 4 4v9q0 4-4 4h-47q-4 0-4-4v-9q0-4 4-4',white,red);
  text('非油炸物',190,43,11,red);
  // Deep blue silhouette, orange jacket and the green traffic lights.
  path('M81 93 Q110 80 122 95 C132 45 200 43 212 96 Q225 134 248 114 L256 136 Q213 172 154 163 L101 147Z',blue,ink,1.8);
  path('M106 146 L133 128 L166 119 L194 121 L202 152 L168 177 L136 171Z','#ff7721','#a21a09',2);
  path('M138 100 Q152 84 190 105 Q200 151 156 155 Q119 153 130 121 Q118 107 133 98Z',cream,ink,1.7);
  disc(150,114,3,ink);disc(175,117,3,ink);
  path('M144 123 Q156 130 177 125 C174 153 144 152 144 123',ink);
  path('M151 126 L167 127 L166 132 L151 131Z',white);
  path('M155 141 Q161 133 170 139 Q164 149 155 141','#df8464');
  path('M115 140 L102 133 Q97 124 102 120 Q107 118 111 130 L118 124 Q130 124 119 144Z',cream,ink,1.4);
  path('M151 172 L194 140 L198 148 L164 174Z','#008849','#ffce36',2);
  path('M186 55h29v60h-9v60h-7v-60h-13Z','#201c18','#eddd33');
  for(const y of [67,85,103])disc(200,y,7,'#b3cc11',white,1.6);
  disc(196,134,10,cream,ink);
  c.save();c.translate(81,93);c.rotate(-.31);
  path('M-44 -11Q-10 -7 41 -11L38 9Q12 6 -44 11Z',white,blue);
  text('法國進口非基因改造玉米',-2,0,6.9,'#17182a');c.restore();
  disc(80,141,28,white,'#077b42',3);disc(81,133,11,'#79512a');
  disc(81,131,9,white);path('M81 124q7-15 23-12q-13 12-23 12','#248640');
  text('奶油椰子',80,151,12,ink);
  path('M28 171 Q134 177 245 169 Q236 237 246 295 Q131 307 29 296 Q34 230 28 171','#fffefb');
  c.setLineDash([1,2]);path('M32 174 Q135 180 241 172 Q232 237 242 292 Q131 304 33 293 Q38 230 32 174','#fff0','#69923c');
  for(const y of [228,264])path('M42 '+y+' H230','#fff0','#222',1.45);
  c.setLineDash([]);
  for(const x of [42,56,70,213,227])disc(x,x<100?185:284,5.5,'#bccf0b','#647535');
  text('乖乖',136,212,24,'#ed1a11');text('你一句 我一句 造詞造句都會唷',136,282,6.5,blue);
  text('綠   色   金   順',136,313,10,'#198a45',white,2);
  c.restore();
  const sheen=c.createLinearGradient(0,0,272,0);
  for(const [at,color] of [[0,'#19340c77'],[.08,'#fefffe66'],[.16,'#fff0'],[.82,'#fff0'],[.93,'#f9ffe259'],[1,'#1736098c']] as const)
    sheen.addColorStop(at,color);
  c.fillStyle=sheen;c.fillRect(0,0,272,342);
}

// A shared mesh and packaging texture per room. The selected bag uses a transient
// group so pointer movement never causes a re-render of the room.
export function setBagPose(group: THREE.Group, pose: Pose, lift=0, lean=0) {
  group.position.set(pose.x,pose.z+lift,pose.y);
  group.rotation.set(pose.flat ? -Math.PI/2 : 0,pose.rotation*Math.PI/180,lean,'YXZ');
  group.scale.z=pose.flat ? compressed.height/packet.depth : 1;
  if(pose.flat) {
    group.position.y+=compressed.height*.5;
    group.translateY(-packet.height*.5);
  }
}

export function SnackLayer({bags,selected,preview,project}:{
  bags: Snack[]; selected:string|null; preview:RefObject<THREE.Group|null>;
  project:RefObject<((camera:THREE.Camera)=>void)|null>;
}) {
  const geometry=useMemo(pillow,[]);
  useEffect(()=>()=>geometry.dispose(),[geometry]);
  const map=useMap(()=>texture(544,684,printBag),'kuai');
  useFrame(({camera})=>project.current?.(camera));
  const bag=(ghost:boolean)=><mesh geometry={geometry} raycast={()=>null}>
    <meshStandardMaterial map={map} side={THREE.DoubleSide} roughness={.47}
      transparent={ghost} opacity={ghost ? .83 : 1} emissive="#57922e" emissiveIntensity={ghost ? .4 : .045}/>
  </mesh>;
  return <>
    {bags.map(item=>{
      const shape=bodyOf(item);
      return <group key={item.id} visible={item.id!==selected}
        position={[item.x,item.z,item.y]} rotation={[0,item.rotation*Math.PI/180,0]}>
        <group position={item.flat ? [0,shape.height/2,packet.height/2] : [0,0,0]}
          rotation={[item.flat ? -Math.PI/2 : 0,0,0]}
          scale={[1,1,item.flat ? shape.height/packet.depth : 1]}>
          {bag(false)}
        </group>
        {item.flat ? <mesh position={[0,-.0015,0]} raycast={()=>null}>
          <boxGeometry args={[shape.width,.003,shape.depth]}/><meshStandardMaterial color="#364758"/>
        </mesh> : <mesh position={[0,.001,0]} rotation={[-Math.PI/2,0,0]} scale={[.092,.042,1]} raycast={()=>null}>
          <circleGeometry args={[1,24]}/><meshBasicMaterial transparent opacity={.32} color="#081413" depthWrite={false}/>
        </mesh>}
      </group>
    })}
    <group ref={preview} visible={false}>{bag(true)}</group>
  </>;
}
