/** Allowed device yaw values (matches backend schema enum). */
export const normalizeDeviceRotation = (raw: unknown): 0 | 90 | 180 | 270 => {
  const n = Number(raw);
  if (n === 90 || n === 180 || n === 270) return n;
  return 0;
};

/**
 * Placement undo body for rack↔rack / floor↔rack.
 * Root cause of "rotation must be equal to one of the allowed values":
 * rack undo used to send rotation:null while schema enum was only [0,90,180,270].
 * Rack placement: omit rotation (API forces null when rackId set).
 * Floor placement: send a valid enum integer only.
 */
export const buildDeviceUndoBody = (before: any) => {
  const modelId = before.assetModelId || before.assetModel?.id;
  if (before.rackId) {
    return {
      rackId: before.rackId,
      roomId: before.roomId ?? null,
      uPosition: before.uPosition ?? 1,
      assetModelId: modelId,
      name: before.name,
      zabbixHostId: before.zabbixHostId ?? null,
      zabbixHostName: before.zabbixHostName ?? null,
      // Do not send rotation/x/y/z — backend clears them for rack devices
      width: before.width ?? null,
      depth: before.depth ?? null,
      height: before.height ?? null,
      notes: before.notes ?? null,
    };
  }
  return {
    rackId: null,
    roomId: before.roomId,
    uPosition: null,
    assetModelId: modelId,
    name: before.name,
    zabbixHostId: before.zabbixHostId ?? null,
    zabbixHostName: before.zabbixHostName ?? null,
    x: before.x ?? 0,
    y: before.y ?? 0,
    z: before.z ?? 0,
    rotation: normalizeDeviceRotation(before.rotation),
    width: before.width ?? null,
    depth: before.depth ?? null,
    height: before.height ?? null,
    notes: before.notes ?? null,
  };
};
