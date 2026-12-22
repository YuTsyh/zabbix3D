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
  titleZh: string;
  titleEn: string;
  bodyZh: string;
  bodyEn: string;
  pad?: number;
};

function step(
  target: string,
  title: { zh: string; en: string },
  body: { zh: string; en: string },
  pad = 6,
): SpotlightStep {
  const [name, ...path] = target.split(' ');
  const selector = ['[data-tour="' + name + '"]', ...path].join(' ');
  return { selector, titleZh: title.zh, titleEn: title.en, bodyZh: body.zh, bodyEn: body.en, pad };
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
    step('header-help', toursText.pair('spotlightTypes.help'), toursText.pair('steps.overview.headerHelp')),
    step('header-theme', toursText.pair('spotlightTypes.changeTheme'), toursText.pair('steps.overview.headerTheme')),
    step('toolbar-room select', toursText.pair('spotlightTypes.chooseARoom'), toursText.pair('steps.overview.toolbarRoomSelect')),
    step('toolbar-search input', toursText.pair('spotlightTypes.findADevice'), toursText.pair('steps.overview.toolbarSearchInput')),
  ],
  operations: [
    step('ops-filters [data-filter="priority"]', toursText.pair('spotlightTypes.reviewPriorities'), toursText.pair('steps.operations.opsFiltersDataFilterPriority')),
    step('ops-filters [data-filter="all"]', toursText.pair('spotlightTypes.inspectInOrder'), toursText.pair('steps.operations.opsFiltersDataFilterAll')),
    step('operations button[data-device]', toursText.pair('spotlightTypes.inspectADevice'), toursText.pair('steps.operations.operationsButtonDataDevice')),
    step('handover', toursText.pair('spotlightTypes.handover'), toursText.pair('steps.operations.handover')),
  ],
  select: [
    step('guide-device', toursText.pair('spotlightTypes.selectADevice'), toursText.pair('steps.select.guideDevice')),
    step('info-header h4', toursText.pair('spotlightTypes.checkTheDevice'), toursText.pair('steps.select.infoHeaderH4')),
    step('ops-back', toursText.pair('spotlightTypes.returnToTheList'), toursText.pair('steps.select.opsBack')),
  ],
  hover: [
    step('guide-device', toursText.pair('spotlightTypes.pointToADevice'), toursText.pair('steps.hover.guideDevice')),
    step('hover-info', toursText.pair('spotlightTypes.identifyADevice'), toursText.pair('steps.hover.hoverInfo')),
  ],
  labels: [
    step('toolbar-labels label', commonText.pair('show3DLabels'), toursText.pair('steps.labels.toolbarLabelsLabel')),
  ],
  env: [
    step('toolbar-room select', commonText.pair('environment'), toursText.pair('steps.env.toolbarRoomSelect')),
  ],
  search: [
    step('toolbar-search input', toursText.pair('spotlightTypes.searchByName'), toursText.pair('steps.search.toolbarSearchInput')),
    step('toolbar-search [role="option"]', toursText.pair('spotlightTypes.pickAResult'), toursText.pair('steps.search.toolbarSearchRoleOption')),
    step('ops-locate', toursText.pair('spotlightTypes.locateAgain'), toursText.pair('steps.search.opsLocate')),
  ],
  statusBar: [
    step('toolbar-status [data-health="CRITICAL"]', toursText.pair('spotlightTypes.filterByStatus'), toursText.pair('steps.statusBar.toolbarStatusDataHealthCritical')),
    step('clear-status', toursText.pair('spotlightTypes.clearTheFilter'), toursText.pair('steps.statusBar.clearStatus')),
  ],
  sync: [
    step('toolbar-sync button', toursText.pair('spotlightTypes.zabbixSync'), toursText.pair('steps.sync.toolbarSyncButton')),
  ],
  lang: [
    step('header-lang', toursText.pair('spotlightTypes.language'), toursText.pair('steps.lang.headerLang')),
  ],
  font: [
    step('header-font', commonText.pair('fontSize'), toursText.pair('steps.font.headerFont')),
  ],
  help: [
    step('header-help', toursText.pair('spotlightTypes.help2'), toursText.pair('steps.help.headerHelp')),
  ],
  panelBasic: [
    step('info-header h4', toursText.pair('spotlightTypes.nameAndModel'), toursText.pair('steps.panelBasic.infoHeaderH4')),
    step('ops-location', toursText.pair('spotlightTypes.checkTheLocation'), toursText.pair('steps.panelBasic.opsLocation')),
    step('ops-locate', toursText.pair('spotlightTypes.locate'), toursText.pair('steps.panelBasic.opsLocate')),
    step('ops-fit', toursText.pair('spotlightTypes.fitTheRoom'), toursText.pair('steps.panelBasic.opsFit')),
    step('view-tools', toursText.pair('spotlightTypes.saveAndShare'), toursText.pair('steps.panelBasic.viewTools')),
    step('view-presets', toursText.pair('spotlightTypes.switchCameras'), toursText.pair('steps.panelBasic.viewPresets')),
    step('view-favorite', toursText.pair('spotlightTypes.saveThisAngle'), toursText.pair('steps.panelBasic.viewFavorite')),
    step('view-settings summary', toursText.pair('spotlightTypes.timeZone'), toursText.pair('steps.panelBasic.viewSettingsSummary')),
    step('rack-capacity', toursText.pair('spotlightTypes.inspectRack'), toursText.pair('steps.panelBasic.rackCapacity')),
  ],
  panelNotes: [
    step('info-notes summary', toursText.pair('spotlightTypes.openNotes'), toursText.pair('steps.panelNotes.infoNotesSummary')),
    step('info-notes textarea', toursText.pair('spotlightTypes.editTheNote'), toursText.pair('steps.panelNotes.infoNotesTextarea')),
    step('info-notes button', toursText.pair('spotlightTypes.checkTheSave'), toursText.pair('steps.panelNotes.infoNotesButton')),
  ],
  panelTelemetry: [
    step('info-header h4', toursText.pair('spotlightTypes.checkTheHost'), toursText.pair('steps.panelTelemetry.infoHeaderH4')),
    step('info-metrics [data-compact="false"] > :is(span,small)', toursText.pair('spotlightTypes.readUsage'), toursText.pair('steps.panelTelemetry.infoMetricsDataCompactFalseIsSpanSmall')),
  ],
  panelPinned: [
    step('info-items', toursText.pair('spotlightTypes.openItems'), toursText.pair('steps.panelPinned.infoItems')),
    step('metric-star', toursText.pair('spotlightTypes.pinAnItem'), toursText.pair('steps.panelPinned.metricStar')),
    step('metric-only', toursText.pair('spotlightTypes.reviewPins'), toursText.pair('steps.panelPinned.metricOnly')),
  ],
  panelAlerts: [
    step('info-alerts button[data-level]', toursText.pair('spotlightTypes.filterBySeverity'), toursText.pair('steps.panelAlerts.infoAlertsButtonDataLevel')),
    step('info-alerts article', toursText.pair('spotlightTypes.readAnEvent'), toursText.pair('steps.panelAlerts.infoAlertsArticle')),
  ],
  panelKeys: [
    step('info-items', toursText.pair('spotlightTypes.openMetrics'), toursText.pair('steps.panelKeys.infoItems')),
    step('metric-search', toursText.pair('spotlightTypes.findAValue'), toursText.pair('steps.panelKeys.metricSearch')),
    step('metric-star', toursText.pair('spotlightTypes.keepAFavourite'), toursText.pair('steps.panelKeys.metricStar')),
  ],
  panelVm: [
    step('info-vms button[aria-expanded]', toursText.pair('spotlightTypes.showVms'), toursText.pair('steps.panelVm.infoVmsButtonAriaExpanded')),
    step('info-vms input', toursText.pair('spotlightTypes.findAVm'), toursText.pair('steps.panelVm.infoVmsInput')),
    step('vm-row', toursText.pair('spotlightTypes.inspectOneVm'), toursText.pair('steps.panelVm.vmRow')),
    step('vm-detail', toursText.pair('spotlightTypes.inspectVmMetrics'), toursText.pair('steps.panelVm.vmDetail')),
  ],
  cabling: [
    step('info-cabling summary', toursText.pair('spotlightTypes.openCablesAndPorts'), toursText.pair('steps.cabling.infoCablingSummary')),
    step('cable-connection', toursText.pair('spotlightTypes.traceACable'), toursText.pair('steps.cabling.cableConnection')),
  ],
  topo: [
    step('info-topo button', toursText.pair('spotlightTypes.openTopology'), toursText.pair('steps.topo.infoTopoButton')),
    step('topo-peer', toursText.pair('spotlightTypes.followAPeer'), toursText.pair('steps.topo.topoPeer')),
    step('open-map', toursText.pair('spotlightTypes.traceSharedPeers'), toursText.pair('steps.topo.openMap')),
  ],
  // ——— Admin ———
  adminEnter: [
    step('admin-toggle', commonText.pair('adminControl'), toursText.pair('steps.adminEnter.adminToggle')),
  ],
  adminLayout: [
    step('admin-tab-rooms', toursText.pair('spotlightTypes.chooseATab'), toursText.pair('steps.adminLayout.adminTabRooms')),
    step('admin-rooms-list button', toursText.pair('spotlightTypes.newRoom'), toursText.pair('steps.adminLayout.adminRoomsListButton')),
    step('admin-rooms-form input', toursText.pair('spotlightTypes.enterAName'), toursText.pair('steps.adminLayout.adminRoomsFormInput')),
    step('admin-rooms-form button', toursText.pair('spotlightTypes.submit'), toursText.pair('steps.adminLayout.adminRoomsFormButton')),
  ],
  rooms: [
    step('admin-rooms-list button', toursText.pair('spotlightTypes.newRoom'), toursText.pair('steps.rooms.adminRoomsListButton')),
    step('admin-rooms-form input', toursText.pair('spotlightTypes.nameTheRoom'), toursText.pair('steps.rooms.adminRoomsFormInput')),
    step('admin-rooms-form input[type="number"]', toursText.pair('spotlightTypes.setDimensions'), toursText.pair('steps.rooms.adminRoomsFormInputTypeNumber')),
    step('admin-rooms-form button', toursText.pair('spotlightTypes.saveRoom'), toursText.pair('steps.rooms.adminRoomsFormButton')),
  ],
  racks: [
    step('admin-racks-list button', toursText.pair('spotlightTypes.newRack'), toursText.pair('steps.racks.adminRacksListButton')),
    step('admin-racks-form select', toursText.pair('spotlightTypes.chooseARoom2'), toursText.pair('steps.racks.adminRacksFormSelect')),
    step('admin-racks-form input[type="number"]', toursText.pair('spotlightTypes.positionTheRack'), toursText.pair('steps.racks.adminRacksFormInputTypeNumber')),
    step('admin-racks-form button', toursText.pair('spotlightTypes.saveRack'), toursText.pair('steps.racks.adminRacksFormButton')),
  ],
  devices: [
    step('admin-devices-list button', toursText.pair('spotlightTypes.newDevice'), toursText.pair('steps.devices.adminDevicesListButton')),
    step('admin-devices-form select', toursText.pair('spotlightTypes.selectAModel'), toursText.pair('steps.devices.adminDevicesFormSelect')),
    step('device-placement', toursText.pair('spotlightTypes.choosePlacement'), toursText.pair('steps.devices.devicePlacement')),
    step('device-bind', toursText.pair('spotlightTypes.linkHosts'), toursText.pair('steps.devices.deviceBind')),
    step('device-submit', toursText.pair('spotlightTypes.saveDevice'), toursText.pair('steps.devices.deviceSubmit')),
  ],
  elevation: [
    step('device-rack', toursText.pair('spotlightTypes.selectARack'), toursText.pair('steps.elevation.deviceRack')),
    step('rack-empty', toursText.pair('spotlightTypes.pickAFreeSlot'), toursText.pair('steps.elevation.rackEmpty')),
    step('device-slot', toursText.pair('spotlightTypes.checkTheStartingU'), toursText.pair('steps.elevation.deviceSlot')),
  ],
  models: [
    step('admin-models-list button', toursText.pair('spotlightTypes.newModel'), toursText.pair('steps.models.adminModelsListButton')),
    step('admin-models-form select', toursText.pair('spotlightTypes.chooseTheType'), toursText.pair('steps.models.adminModelsFormSelect')),
    step('model-network', toursText.pair('spotlightTypes.networkPorts'), toursText.pair('steps.models.modelNetwork')),
    step('admin-models-ports input', toursText.pair('spotlightTypes.arrangePorts'), toursText.pair('steps.models.adminModelsPortsInput')),
    step('model-submit', toursText.pair('spotlightTypes.saveModel'), toursText.pair('steps.models.modelSubmit')),
  ],
  zabbixAdmin: [
    step('admin-zabbix-list input', toursText.pair('spotlightTypes.findAHost'), toursText.pair('steps.zabbixAdmin.adminZabbixListInput')),
    step('admin-zabbix-form button', toursText.pair('spotlightTypes.syncMonitoring'), toursText.pair('steps.zabbixAdmin.adminZabbixFormButton')),
    step('api-settings', toursText.pair('spotlightTypes.openApiSettings'), toursText.pair('steps.zabbixAdmin.apiSettings')),
    step('api-test', toursText.pair('spotlightTypes.testConnection'), toursText.pair('steps.zabbixAdmin.apiTest')),
    step('host-refresh', toursText.pair('spotlightTypes.refreshHosts'), toursText.pair('steps.zabbixAdmin.hostRefresh')),
  ],
  importExport: [
    step('admin-export-json', toursText.pair('spotlightTypes.export'), toursText.pair('steps.importExport.adminExportJson')),
    step('admin-import-json', toursText.pair('spotlightTypes.import'), toursText.pair('steps.importExport.adminImportJson')),
  ],
  undo: [
    step('admin-undo', toursText.pair('spotlightTypes.undo'), toursText.pair('steps.undo.adminUndo')),
    step('admin-redo', toursText.pair('spotlightTypes.redo'), toursText.pair('steps.undo.adminRedo')),
  ],
  drag3d: [
    step('admin-tab-devices', toursText.pair('spotlightTypes.openDevices'), toursText.pair('steps.drag3d.adminTabDevices')),
    step('guide-device', toursText.pair('spotlightTypes.dragTheDevice'), toursText.pair('steps.drag3d.guideDevice')),
  ],
  context: [
    step('admin-breadcrumb button', toursText.pair('spotlightTypes.openTheRoom'), toursText.pair('steps.context.adminBreadcrumbButton')),
    step('admin-breadcrumb span:last-child > button', toursText.pair('spotlightTypes.openTheModel'), toursText.pair('steps.context.adminBreadcrumbSpanLastChildButton')),
  ],
};

export function hasSpotlightTour(id: string): id is SpotlightTourId {
  // The interactive cable walkthrough uses live ports and a 3D camera, not a static selector.
  if (id === 'cable3d' || id === 'nav3d') return true;
  return Array.isArray(SPOTLIGHT_TOURS[id as SpotlightTourId])
    && (SPOTLIGHT_TOURS[id as SpotlightTourId]?.length ?? 0) > 0;
}
