export function sceneWires(devices) {
  return Array.from({length: devices * 2}, (_, i) => ({
    id: 'c' + i, sourceDeviceId: String(i % devices),
    targetDeviceId: String((i + (i < devices ? 1 : 20)) % devices),
    sourcePort: i < devices ? 'Port 1' : 'Port 3', targetPort: i < devices ? 'Port 2' : 'Port 4',
  }));
}
