import type { Message } from '../../i18n/runtime';
import { commonText } from '../../i18n/common';
import { toursText } from '../../i18n/tours';
/** Spotlight tours linked from Help guide pages. Keep step copy short. */

import type { GuideFeatureId } from '../../data/userGuideContent';
import { deviceDimensions } from '../../lib/devicePorts';
import { deviceView, type OperationRow } from '../../lib/operations';
import type { CameraViewState } from '../scene/cameraTypes';
import type { AdminTab } from '../admin/adminTypes';

export type SpotlightTourId = GuideFeatureId;

export type SpotlightStep = {
  selector: string;
  title: Message;
  body: Message;
  pad?: number;
};

function step(
  target: string,
  title: Message,
  body: Message,
  pad = 6,
): SpotlightStep {
  const [name, ...path] = target.split(' ');
  const selector = ['[data-tour="' + name + '"]', ...path].join(' ');
  return { selector, title, body, pad };
}

export function firstFreeSlot(racks: NonNullable<OperationRow['rack']>[]) {
  for (const rack of racks) {
    for (let u = rack.heightU || 42; u > 0; u--) {
      const taken = rack.devices.some(d => d.uPosition != null &&
        d.uPosition <= u && d.uPosition + (d.assetModel.heightU || 1) > u);
      if (!taken) return { rackId: rack.id, u };
    }
  }
}

// Project the actual face, including rack rotation. The box centre sits behind the label.
export function deviceFace(row: OperationRow): CameraViewState['target'] {
  const { target, position } = deviceView(row);
  const dx = position[0] - target[0], dz = position[2] - target[2];
  const scale = deviceDimensions(row.device).depth / (2 * Math.hypot(dx, dz));
  return [target[0] + dx * scale, target[1], target[2] + dz * scale];
}

// Each pose starts from the saved view so Back never accumulates camera offsets.
export function navigationPose(view: CameraViewState, index: number): CameraViewState {
  const { position, target } = view;
  const dx = position[0] - target[0], dz = position[2] - target[2];
  const c = Math.cos(.48), s = Math.sin(.48);
  const x = dx * c + dz * s, z = dz * c - dx * s;
  const pan = index > 0 ? .1 : 0;
  const zoom = index > 1 ? .68 : 1;
  const pivot: CameraViewState['target'] = [target[0] + pan * z, target[1], target[2] - pan * x];
  return { target: pivot, position: [pivot[0] + zoom * x,
    pivot[1] + zoom * (position[1] - target[1]), pivot[2] + zoom * z] };
}

/** Admin tab to open before this tour (null = stay in view mode). */
export function tourAdminTab(id: SpotlightTourId): AdminTab | null {
  switch (id) {
    case 'adminEnter':
    case 'adminLayout':
    case 'importExport':
    case 'undo':
    case 'rooms':
      return 'rooms';
    case 'racks':
      return 'racks';
    case 'devices':
    case 'elevation':
    case 'context':
    case 'drag3d':
      return 'devices';
    case 'models':
      return 'models';
    case 'zabbixAdmin':
      return 'zabbix';
    default:
      return null;
  }
}

export function tourNeedsAdmin(id: SpotlightTourId): boolean {
  return tourAdminTab(id) !== null;
}

/** Select a device first (info panel tours). */
export function tourNeedsDevice(id: SpotlightTourId): boolean {
  return id.startsWith('panel') || ['cabling', 'topo', 'select', 'hover', 'search', 'drag3d', 'context'].includes(id);
}

export const SPOTLIGHT_TOURS: Partial<Record<SpotlightTourId, SpotlightStep[]>> = {
  // ——— View ———
  overview: [
    step('header-help', toursText.message('spotlightTypes.help'), toursText.message('steps.overview.headerHelp')),
    step('header-theme', toursText.message('spotlightTypes.changeTheme'), toursText.message('steps.overview.headerTheme')),
    step('toolbar-room select', toursText.message('spotlightTypes.chooseARoom'), toursText.message('steps.overview.toolbarRoomSelect')),
    step('toolbar-search input', toursText.message('spotlightTypes.findADevice'), toursText.message('steps.overview.toolbarSearchInput')),
  ],
  operations: [
    step('ops-filters [data-filter="priority"]', toursText.message('spotlightTypes.reviewPriorities'), toursText.message('steps.operations.opsFiltersDataFilterPriority')),
    step('ops-filters [data-filter="all"]', toursText.message('spotlightTypes.inspectInOrder'), toursText.message('steps.operations.opsFiltersDataFilterAll')),
    step('operations button[data-device]', toursText.message('spotlightTypes.inspectADevice'), toursText.message('steps.operations.operationsButtonDataDevice')),
    step('handover', toursText.message('spotlightTypes.handover'), toursText.message('steps.operations.handover')),
  ],
  select: [
    step('guide-device', toursText.message('spotlightTypes.selectADevice'), toursText.message('steps.select.guideDevice')),
    step('info-header h4', toursText.message('spotlightTypes.checkTheDevice'), toursText.message('steps.select.infoHeaderH4')),
    step('ops-back', toursText.message('spotlightTypes.returnToTheList'), toursText.message('steps.select.opsBack')),
  ],
  hover: [
    step('guide-device', toursText.message('spotlightTypes.pointToADevice'), toursText.message('steps.hover.guideDevice')),
    step('hover-info', toursText.message('spotlightTypes.identifyADevice'), toursText.message('steps.hover.hoverInfo')),
  ],
  labels: [
    step('toolbar-labels label', commonText.message('show3DLabels'), toursText.message('steps.labels.toolbarLabelsLabel')),
  ],
  env: [
    step('toolbar-room select', commonText.message('environment'), toursText.message('steps.env.toolbarRoomSelect')),
  ],
  search: [
    step('toolbar-search input', toursText.message('spotlightTypes.searchByName'), toursText.message('steps.search.toolbarSearchInput')),
    step('toolbar-search [role="option"]', toursText.message('spotlightTypes.pickAResult'), toursText.message('steps.search.toolbarSearchRoleOption')),
    step('ops-locate', toursText.message('spotlightTypes.locateAgain'), toursText.message('steps.search.opsLocate')),
  ],
  statusBar: [
    step('toolbar-status [data-health="CRITICAL"]', toursText.message('spotlightTypes.filterByStatus'), toursText.message('steps.statusBar.toolbarStatusDataHealthCritical')),
    step('clear-status', toursText.message('spotlightTypes.clearTheFilter'), toursText.message('steps.statusBar.clearStatus')),
  ],
  sync: [
    step('toolbar-sync button', toursText.message('spotlightTypes.zabbixSync'), toursText.message('steps.sync.toolbarSyncButton')),
  ],
  lang: [
    step('header-lang', toursText.message('spotlightTypes.language'), toursText.message('steps.lang.headerLang')),
  ],
  font: [
    step('header-font', commonText.message('fontSize'), toursText.message('steps.font.headerFont')),
  ],
  help: [
    step('header-help', toursText.message('spotlightTypes.help2'), toursText.message('steps.help.headerHelp')),
  ],
  panelBasic: [
    step('info-header h4', toursText.message('spotlightTypes.nameAndModel'), toursText.message('steps.panelBasic.infoHeaderH4')),
    step('ops-location', toursText.message('spotlightTypes.checkTheLocation'), toursText.message('steps.panelBasic.opsLocation')),
    step('ops-locate', toursText.message('spotlightTypes.locate'), toursText.message('steps.panelBasic.opsLocate')),
    step('ops-fit', toursText.message('spotlightTypes.fitTheRoom'), toursText.message('steps.panelBasic.opsFit')),
    step('view-tools', toursText.message('spotlightTypes.saveAndShare'), toursText.message('steps.panelBasic.viewTools')),
    step('view-presets', toursText.message('spotlightTypes.switchCameras'), toursText.message('steps.panelBasic.viewPresets')),
    step('view-favorite', toursText.message('spotlightTypes.saveThisAngle'), toursText.message('steps.panelBasic.viewFavorite')),
    step('view-settings summary', toursText.message('spotlightTypes.timeZone'), toursText.message('steps.panelBasic.viewSettingsSummary')),
    step('rack-capacity', toursText.message('spotlightTypes.inspectRack'), toursText.message('steps.panelBasic.rackCapacity')),
  ],
  panelNotes: [
    step('info-notes summary', toursText.message('spotlightTypes.openNotes'), toursText.message('steps.panelNotes.infoNotesSummary')),
    step('info-notes textarea', toursText.message('spotlightTypes.editTheNote'), toursText.message('steps.panelNotes.infoNotesTextarea')),
    step('info-notes button', toursText.message('spotlightTypes.checkTheSave'), toursText.message('steps.panelNotes.infoNotesButton')),
  ],
  panelTelemetry: [
    step('info-header h4', toursText.message('spotlightTypes.checkTheHost'), toursText.message('steps.panelTelemetry.infoHeaderH4')),
    step('info-metrics [data-compact="false"] > :is(span,small)', toursText.message('spotlightTypes.readUsage'), toursText.message('steps.panelTelemetry.infoMetricsDataCompactFalseIsSpanSmall')),
  ],
  panelPinned: [
    step('info-items', toursText.message('spotlightTypes.openItems'), toursText.message('steps.panelPinned.infoItems')),
    step('metric-star', toursText.message('spotlightTypes.pinAnItem'), toursText.message('steps.panelPinned.metricStar')),
    step('metric-only', toursText.message('spotlightTypes.reviewPins'), toursText.message('steps.panelPinned.metricOnly')),
  ],
  panelAlerts: [
    step('info-alerts button[data-level]', toursText.message('spotlightTypes.filterBySeverity'), toursText.message('steps.panelAlerts.infoAlertsButtonDataLevel')),
    step('info-alerts article', toursText.message('spotlightTypes.readAnEvent'), toursText.message('steps.panelAlerts.infoAlertsArticle')),
  ],
  panelKeys: [
    step('info-items', toursText.message('spotlightTypes.openMetrics'), toursText.message('steps.panelKeys.infoItems')),
    step('metric-search', toursText.message('spotlightTypes.findAValue'), toursText.message('steps.panelKeys.metricSearch')),
    step('metric-star', toursText.message('spotlightTypes.keepAFavourite'), toursText.message('steps.panelKeys.metricStar')),
  ],
  panelVm: [
    step('info-vms button[aria-expanded]', toursText.message('spotlightTypes.showVms'), toursText.message('steps.panelVm.infoVmsButtonAriaExpanded')),
    step('info-vms input', toursText.message('spotlightTypes.findAVm'), toursText.message('steps.panelVm.infoVmsInput')),
    step('vm-row', toursText.message('spotlightTypes.inspectOneVm'), toursText.message('steps.panelVm.vmRow')),
    step('vm-detail', toursText.message('spotlightTypes.inspectVmMetrics'), toursText.message('steps.panelVm.vmDetail')),
  ],
  cabling: [
    step('info-cabling summary', toursText.message('spotlightTypes.openCablesAndPorts'), toursText.message('steps.cabling.infoCablingSummary')),
    step('cable-connection', toursText.message('spotlightTypes.traceACable'), toursText.message('steps.cabling.cableConnection')),
  ],
  topo: [
    step('info-topo button', toursText.message('spotlightTypes.openTopology'), toursText.message('steps.topo.infoTopoButton')),
    step('topo-peer', toursText.message('spotlightTypes.followAPeer'), toursText.message('steps.topo.topoPeer')),
    step('open-map', toursText.message('spotlightTypes.traceSharedPeers'), toursText.message('steps.topo.openMap')),
  ],
  // ——— Admin ———
  adminEnter: [
    step('admin-toggle', commonText.message('adminControl'), toursText.message('steps.adminEnter.adminToggle')),
  ],
  adminLayout: [
    step('admin-tab-rooms', toursText.message('spotlightTypes.chooseATab'), toursText.message('steps.adminLayout.adminTabRooms')),
    step('admin-rooms-list button', toursText.message('spotlightTypes.newRoom'), toursText.message('steps.adminLayout.adminRoomsListButton')),
    step('admin-rooms-form input', toursText.message('spotlightTypes.enterAName'), toursText.message('steps.adminLayout.adminRoomsFormInput')),
    step('admin-rooms-form button', toursText.message('spotlightTypes.submit'), toursText.message('steps.adminLayout.adminRoomsFormButton')),
  ],
  rooms: [
    step('admin-rooms-list button', toursText.message('spotlightTypes.newRoom'), toursText.message('steps.rooms.adminRoomsListButton')),
    step('admin-rooms-form input', toursText.message('spotlightTypes.nameTheRoom'), toursText.message('steps.rooms.adminRoomsFormInput')),
    step('admin-rooms-form input[type="number"]', toursText.message('spotlightTypes.setDimensions'), toursText.message('steps.rooms.adminRoomsFormInputTypeNumber')),
    step('admin-rooms-form button', toursText.message('spotlightTypes.saveRoom'), toursText.message('steps.rooms.adminRoomsFormButton')),
  ],
  racks: [
    step('admin-racks-list button', toursText.message('spotlightTypes.newRack'), toursText.message('steps.racks.adminRacksListButton')),
    step('admin-racks-form select', toursText.message('spotlightTypes.chooseARoom2'), toursText.message('steps.racks.adminRacksFormSelect')),
    step('admin-racks-form input[type="number"]', toursText.message('spotlightTypes.positionTheRack'), toursText.message('steps.racks.adminRacksFormInputTypeNumber')),
    step('admin-racks-form button', toursText.message('spotlightTypes.saveRack'), toursText.message('steps.racks.adminRacksFormButton')),
  ],
  devices: [
    step('admin-devices-list button', toursText.message('spotlightTypes.newDevice'), toursText.message('steps.devices.adminDevicesListButton')),
    step('admin-devices-form select', toursText.message('spotlightTypes.selectAModel'), toursText.message('steps.devices.adminDevicesFormSelect')),
    step('device-placement', toursText.message('spotlightTypes.choosePlacement'), toursText.message('steps.devices.devicePlacement')),
    step('device-bind', toursText.message('spotlightTypes.linkHosts'), toursText.message('steps.devices.deviceBind')),
    step('device-submit', toursText.message('spotlightTypes.saveDevice'), toursText.message('steps.devices.deviceSubmit')),
  ],
  elevation: [
    step('device-rack', toursText.message('spotlightTypes.selectARack'), toursText.message('steps.elevation.deviceRack')),
    step('rack-empty', toursText.message('spotlightTypes.pickAFreeSlot'), toursText.message('steps.elevation.rackEmpty')),
    step('device-slot', toursText.message('spotlightTypes.checkTheStartingU'), toursText.message('steps.elevation.deviceSlot')),
  ],
  models: [
    step('admin-models-list button', toursText.message('spotlightTypes.newModel'), toursText.message('steps.models.adminModelsListButton')),
    step('admin-models-form select', toursText.message('spotlightTypes.chooseTheType'), toursText.message('steps.models.adminModelsFormSelect')),
    step('model-network', toursText.message('spotlightTypes.networkPorts'), toursText.message('steps.models.modelNetwork')),
    step('admin-models-ports input', toursText.message('spotlightTypes.arrangePorts'), toursText.message('steps.models.adminModelsPortsInput')),
    step('model-submit', toursText.message('spotlightTypes.saveModel'), toursText.message('steps.models.modelSubmit')),
  ],
  zabbixAdmin: [
    step('admin-zabbix-list input', toursText.message('spotlightTypes.findAHost'), toursText.message('steps.zabbixAdmin.adminZabbixListInput')),
    step('admin-zabbix-form button', toursText.message('spotlightTypes.syncMonitoring'), toursText.message('steps.zabbixAdmin.adminZabbixFormButton')),
    step('api-settings', toursText.message('spotlightTypes.openApiSettings'), toursText.message('steps.zabbixAdmin.apiSettings')),
    step('api-test', toursText.message('spotlightTypes.testConnection'), toursText.message('steps.zabbixAdmin.apiTest')),
    step('host-refresh', toursText.message('spotlightTypes.refreshHosts'), toursText.message('steps.zabbixAdmin.hostRefresh')),
  ],
  importExport: [
    step('admin-export-json', toursText.message('spotlightTypes.export'), toursText.message('steps.importExport.adminExportJson')),
    step('admin-import-json', toursText.message('spotlightTypes.import'), toursText.message('steps.importExport.adminImportJson')),
  ],
  undo: [
    step('admin-undo', toursText.message('spotlightTypes.undo'), toursText.message('steps.undo.adminUndo')),
    step('admin-redo', toursText.message('spotlightTypes.redo'), toursText.message('steps.undo.adminRedo')),
  ],
  drag3d: [
    step('admin-tab-devices', toursText.message('spotlightTypes.openDevices'), toursText.message('steps.drag3d.adminTabDevices')),
    step('guide-device', toursText.message('spotlightTypes.dragTheDevice'), toursText.message('steps.drag3d.guideDevice')),
  ],
  context: [
    step('admin-breadcrumb button', toursText.message('spotlightTypes.openTheRoom'), toursText.message('steps.context.adminBreadcrumbButton')),
    step('admin-breadcrumb span:last-child > button', toursText.message('spotlightTypes.openTheModel'), toursText.message('steps.context.adminBreadcrumbSpanLastChildButton')),
  ],
};

export function hasSpotlightTour(id: string): id is SpotlightTourId {
  // The interactive cable walkthrough uses live ports and a 3D camera, not a static selector.
  if (id === 'cable3d' || id === 'nav3d') return true;
  return Array.isArray(SPOTLIGHT_TOURS[id as SpotlightTourId])
    && (SPOTLIGHT_TOURS[id as SpotlightTourId]?.length ?? 0) > 0;
}
