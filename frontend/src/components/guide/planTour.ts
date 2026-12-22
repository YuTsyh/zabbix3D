import { dashboardText } from '../../i18n/dashboard';
import { isPowerOutletPort } from '../../lib/cableGeometry';
import type { OperationRow, buildOperations } from '../../lib/operations';
import type { DeviceData } from '../../domain/device';
import type { RoomData } from '../scene/roomTypes';
import type { CableExample } from './cableExample';
import { SPOTLIGHT_TOURS, firstFreeSlot, tourNeedsDevice, type SpotlightTourId } from './spotlightTypes';

// Preview selection never mutates the user's current camera or inspection route.
export function planTour(tourId: SpotlightTourId, context: {
  language: string; rooms: RoomData[]; operations: ReturnType<typeof buildOperations>;
  selectedDevice: DeviceData | null; selectedRoom: RoomData | null;
  cableExample?: CableExample | null; cableNotice?: string | null; isFallback: boolean;
}) {
  const { language, rooms, operations, selectedDevice, selectedRoom, cableExample, cableNotice, isFallback } = context;
const steps = SPOTLIGHT_TOURS[tourId]?.slice();
if (!steps) return;
const { inventory, lists } = operations;
let row: OperationRow | undefined;
let notice: string | undefined;
if (tourNeedsDevice(tourId)) {
  row = (selectedDevice && operations.byId.get(selectedDevice.id))
    ?? lists.all.find(r => r.room.id === selectedRoom?.id) ?? lists.all[0] ?? inventory[0];
  if (tourId === 'panelVm') {
    row = lists.all.find(r => r.device.metrics?.virtualMachines?.length);
    if (!row) notice = dashboardText(language, 'dashboardView.noHostReportsVmsYetTryAgain');
  } else if (tourId === 'panelAlerts') {
    row = lists.all.find(r => r.device.metrics?.problems?.some(p => p.severity >= 2))
      ?? lists.all.find(r => r.device.metrics?.problems?.length);
    if (!row) notice = dashboardText(language, 'dashboardView.noActiveEventsSeverityFiltersAppearWhen');
  } else if (['panelKeys', 'panelPinned', 'panelTelemetry'].includes(tourId)) {
    row = lists.all.find(({ device }) => {
      if (tourId !== 'panelTelemetry') return !!(device.metrics?.items?.length || device.metrics?.itemsStored);
      const m = device.metrics?.linkedHosts?.[0]?.metrics ?? device.metrics;
      return m && ([m.cpu, m.memory, m.disk].some(v => v != null) ||
        (m.netIn != null && m.netInUnits) || (m.netOut != null && m.netOutUnits));
    });
    if (!row) notice = dashboardText(language, 'dashboardView.noMetricsAvailableCheckHostLinksAnd');
  } else if (tourId === 'cabling' || tourId === 'topo') {
    const wire = cableExample;
    row = wire ? operations.byId.get(isPowerOutletPort(wire.port) ? wire.peerId : wire.deviceId) : undefined;
    if (!row) notice = cableNotice || undefined;
  }
  if (!row) notice ??= dashboardText(language, 'dashboardView.addADeviceToStartThePreview');
}
if (tourId === 'panelBasic' && !row?.room.racks.length) steps.pop();
if (tourId === 'operations') {
  if (isFallback) steps.pop();
  if (!lists.all.length) steps.splice(2, 1);
}
if ((tourId === 'operations' || tourId === 'statusBar') && !rooms.length)
  notice = dashboardText(language, 'dashboardView.addARoomToViewTheQueue');
const slot = tourId === 'elevation' ? firstFreeSlot(rooms.flatMap(r => r.racks)) : undefined;
if (tourId === 'elevation' && !slot && rooms.some(r => r.racks.length))
  notice = dashboardText(language, 'dashboardView.noFreeRackSlotsCheckAvailableCapacity');
if (tourId === 'elevation' && !rooms.some(r => r.racks.length))
  notice = dashboardText(language, 'dashboardView.addARackToInspectSlots');
  return { steps, row, slot, notice };
}
