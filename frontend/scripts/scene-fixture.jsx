import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Scene, Vector3 } from 'three';
import { ThemeProvider } from '../src/context/ThemeContext';
import ThreeCanvas from '../src/components/ThreeCanvas';

const params = new URLSearchParams(location.search);
const devices = Number(params.get('devices'));
const rows = devices / 200;
const front = 4 + (rows - 1) * 2;
const room = { id: 'lab', name: 'Lab', width: 12, depth: front + 4, height: 4,
  racks: Array.from({length: devices / 20}, (_, i) => ({
    id: 'rack'+i, name: 'Rack '+i, x: 1.5+i%10, y: front-Math.floor(i/10)*2, rotation: 0, width: .6, depth: 1, heightU: 42,
    devices: Array.from({length: 20}, (_, j) => ({
      id: String(20*i+j), name: 'Server '+(20*i+j), uPosition: 1+2*j,
      assetModel: { name: 'Host', type: 'SERVER', heightU: 2, glbPath: null, networkPorts: 4 },
    }))
  })) };
const wires = Array.from({length: devices*2}, (_, i) => ({
  id: 'c'+i, sourceDeviceId: String(i%devices), targetDeviceId: String((i+(i<devices?1:20))%devices),
  sourcePort: i<devices?'Port 1':'Port 3', targetPort: i<devices?'Port 2':'Port 4',
}));
const drag = params.has('drag');
if (drag) room.devices = [{
  id:'floor',name:'Floor',uPosition:null,x:5,y:6,z:.1,rotation:30,width:1,height:1,depth:1,
  assetModel:room.racks[0].devices[0].assetModel,
}];
const related = [];
const stats = window.stats = {frames:0, losses:0};
document.addEventListener('webglcontextlost', () => stats.losses++, true);
let camera, started;
const chassis = [];
window.trackChassis = (x,y,z) => {
  const point = new Vector3(x,y,z);
  const position = obj => new Vector3().setFromMatrixPosition(obj.matrixWorld);
  const body = chassis.find(obj => position(obj).distanceTo(point) < .001);
  if (!body) throw Error('Missing device at '+point.toArray());
  window.atPosition = coords => position(body).distanceTo(new Vector3(...coords)) < .001;
  window.intensity = () => body.material.emissiveIntensity;
};
Scene.prototype.onBeforeRender = function() { started = performance.now(); };
Scene.prototype.onAfterRender = function(renderer, scene, cam) {
  const submitted = performance.now();
  camera = cam;
  if (chassis.length !== devices + (drag ? 1 : 0)) {
    chassis.length = 0;
    this.traverse(obj => {
      if (obj.material?.isMeshStandardMaterial && obj.material.metalness === .28 && obj.material.roughness === .65) chassis.push(obj);
    });
  }
  // A frame can slip in before React has committed the requested hover.
  const highlighted = chassis.find(obj => obj.material.emissiveIntensity === .05);
  if (highlighted) {
    const [, , , , , , , , , , , , x, y, z] = highlighted.matrixWorld.elements;
    stats.visible = String(Math.round((front-z)/2)*200 + Math.round(x-1.5)*20 + Math.round(y*10-.5));
  } else stats.visible = undefined;
  stats.devices = chassis.length;
  stats.geometries = renderer.info.memory.geometries;
  stats.textures = renderer.info.memory.textures;
  stats.draws = renderer.info.render.calls;
  stats.triangles = renderer.info.render.triangles;
  stats.frames++;
  stats.submitted = submitted;
  stats.render = submitted - started;
};
const hover = d => { stats.hover = d?.id; };
const select = d => { stats.pick = d?.id; };
function Fixture() {
  const [, setParent] = useState('');
  const [layout, setLayout] = useState(room);
  const [statuses, setStatuses] = useState({});
  React.useEffect(() => { window.alertDevice = id => setStatuses({[id]:'CRITICAL'}); }, []);
  const save = React.useCallback(async (id, patch) => {
    if (stats.rejectNext) {
      stats.rejectNext = false;
      return new Promise((_, reject) => {
        window.rejectPlacement = () => reject(Error('Simulated placement conflict'));
      });
    }
    stats.saved = {id, ...patch};
    const move = d => d.id === id ? {...d, ...patch} : d;
    setLayout(current => id === 'floor'
      ? {...current, devices:current.devices.map(move)}
      : {...current, racks:current.racks.map(r => ({...r, devices:r.devices.map(move)}))});
  }, []);
  const onHover = React.useCallback(d => { hover(d); setParent(d?.id); }, []);
  return <ThreeCanvas room={layout} devicesStatus={statuses} selectedDevice={null} showLabel
    allowManipulate={drag} onDeviceTransform={save}
    onSelectDevice={select} onHoverDevice={onHover} allConnections={wires}
    deviceConnections={wires} extraRelatedDeviceIds={related}/>;
}
createRoot(document.querySelector('main')).render(<ThemeProvider><Fixture/></ThemeProvider>);
window.project = (x,y,z) => {
  const p = new Vector3(x,y,z).project(camera);
  return [(1+p.x)*innerWidth/2, (1-p.y)*innerHeight/2];
};
window.move = (i, type='pointermove') => {
  const p = new Vector3(room.racks[i].x, 1.05, front+.45).project(camera);
  const canvas = document.querySelector('canvas');
  const start = performance.now();
  canvas.dispatchEvent(new PointerEvent(type, {bubbles:true, pointerId:1, pointerType:'mouse',
    clientX:(1+p.x)*innerWidth/2, clientY:(1-p.y)*innerHeight/2}));
  return performance.now()-start;
};
