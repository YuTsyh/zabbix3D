import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Scene, Vector3 } from 'three';
import { ThemeProvider } from '../src/context/ThemeContext';
import ThreeCanvas from '../src/components/ThreeCanvas';
import { useDeviceConnections } from '../src/hooks/useDeviceConnections';
import { sceneWires } from './scene-wires.mjs';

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
const wiring = params.has('wiring');
const wires = wiring ? [] : sceneWires(devices);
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
function deviceNumber(obj) {
  const [x,y,z] = obj.matrixWorld.elements.slice(12,15);
  return Math.round((front-z)/2)*200 + Math.round(x-1.5)*20 + Math.round(y*10-.5);
}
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
  const peersChanged = wiring && !stats.solid?.includes(Number(stats.peer));
  const expected = wiring && stats.focused ? 5 : devices + (drag ? 1 : 0);
  if (peersChanged || chassis.length !== expected) {
    chassis.length = 0;
    this.traverse(obj => {
      if (obj.material?.isMeshStandardMaterial && obj.material.metalness === .28 && obj.material.roughness === .65) chassis.push(obj);
    });
  }
  // A frame can slip in before React has committed the requested hover.
  const highlighted = chassis.find(obj => obj.material.emissiveIntensity === .05);
  stats.visible = highlighted ? String(deviceNumber(highlighted)) : undefined;
  stats.devices = chassis.length;
  if (wiring) {
    stats.solid = chassis.map(deviceNumber).sort((a,b) => a-b);
    stats.warning = chassis.some(obj => obj.material.emissiveIntensity === .14);
  }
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
function WiringFixture() {
  const [version, setVersion] = useState('v0');
  const [warning, setWarning] = useState(false);
  const [selected, setSelected] = useState(null);
  const { connectionIndex, allConnections, connectionsReady, connectionError } =
    useDeviceConnections({ roomsVersion: version, language: 'en', pushAction: () => {} });
  const { incident } = connectionIndex.forDevice(selected?.id);
  React.useLayoutEffect(() => {
    window.telemetry = setWarning;
    window.wiringRevision = setVersion;
    stats.failed = connectionError;
    stats.wires = allConnections.length;
    stats.focused = !!selected;
    if (!connectionsReady) return;
    window.graph = connectionIndex.getGraph();
    stats.peer = window.graph.get('70')?.find(edge => edge.local === 'Port 1')?.id;
  }, [connectionIndex, allConnections, connectionsReady, connectionError, selected]);
  return <>
    <button type="button" style={{position:'absolute',zIndex:1}}
      onClick={() => setSelected(room.racks[3].devices[10])}>Server 70</button>
    <ThreeCanvas room={room} selectedDevice={selected} showLabel devicesStatus={{90: warning ? 'WARNING' : 'OK'}}
      onSelectDevice={setSelected} allConnections={allConnections} deviceConnections={incident}
      pinnedCableId="c70" extraRelatedDeviceIds={related}/>
  </>;
}
createRoot(document.querySelector('main')).render(<ThemeProvider>{wiring ? <WiringFixture/> : <Fixture/>}</ThemeProvider>);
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
