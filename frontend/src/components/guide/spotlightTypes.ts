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
  titleZh: string,
  titleEn: string,
  bodyZh: string,
  bodyEn: string,
  pad = 6,
): SpotlightStep {
  const [name, ...path] = target.split(' ');
  const selector = ['[data-tour="' + name + '"]', ...path].join(' ');
  return { selector, titleZh, titleEn, bodyZh, bodyEn, pad };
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
    step('header-help', '使用說明', 'Help', '隨時從這裡回來，選擇要練習的功能。', 'Return here to practise a different task.'),
    step('header-theme', '切換配色', 'Change theme', '將頂端雙環燈的拉繩拉向任一角落後放開，或點一下吊燈。', 'Pull the twin rings’ cord towards any corner and release, or tap the lamp.'),
    step('toolbar-room select', '選擇機房', 'Choose a room', '這裡決定 3D 畫面顯示哪個機房。', 'Choose which room to display in 3D.'),
    step('toolbar-search input', '找到設備', 'Find a device', '輸入名稱後，從結果選取設備即可定位。', 'Type a name and select a result to locate it.'),
  ],
  operations: [
    step('ops-filters [data-filter="priority"]', '先看待處理事項', 'Review priorities', '先看告警與即將到期的合約。沒有項目時可切換到巡檢。', 'Start with alerts and expiring contracts. Switch to inspection for routine checks.'),
    step('ops-filters [data-filter="all"]', '依序巡檢', 'Inspect in order', '切到巡檢，依共用順序逐台查看。', 'Open the inspection queue to follow the shared order.'),
    step('operations button[data-device]', '打開一台設備', 'Inspect a device', '點設備名稱可定位到所在機房，再用左右箭頭切換上、下一台。', 'Select a device to locate it, then use the arrows to inspect its neighbours.'),
    step('handover', '交班摘要', 'Handover', '按這裡可預覽所有機房的摘要，確認後再複製。', 'Preview the summary for all rooms before copying.'),
  ],
  select: [
    step('guide-device', '點選設備', 'Select a device', '點框內的設備面板，查看這台設備的資料。', 'Click the highlighted face to see this device’s details.'),
    step('info-header h4', '核對設備名稱', 'Check the device', '選取後先核對名稱，再看下方的型號與監控資料。', 'Check the name, then the model and monitoring data below.'),
    step('ops-back', '返回清單', 'Return to the list', '按總覽可回到維運清單。也可以點 3D 空白地板取消選取。', 'Use List or click an empty part of the floor to clear the selection.'),
  ],
  hover: [
    step('guide-device', '移到設備上', 'Point to a device', '將游標停在框內，不用按滑鼠。下一步會示範浮出的資訊。', 'Rest the pointer on the device. The next step previews its tooltip.'),
    step('hover-info', '快速辨認設備', 'Identify a device', '在這裡確認名稱、型號與狀態。移開游標即可收起。', 'Read the name, model and status. Move away to dismiss.'),
  ],
  labels: [
    step('toolbar-labels label', '3D 名稱', '3D labels', '勾選後顯示設備名牌。', 'Toggle device nameplates.'),
  ],
  env: [
    step('toolbar-room select', '機房', 'Room', '切換要看的機房。', 'Switch room.'),
  ],
  search: [
    step('toolbar-search input', '輸入關鍵字', 'Search by name', '這裡已填入一台設備的名稱。也可以只輸入部分名稱。', 'The example uses a device name. A partial name works too.'),
    step('toolbar-search [role="option"]', '選擇搜尋結果', 'Pick a result', '核對機櫃與 U 位後點選，也可用方向鍵和 Enter 選取。', 'Check the location. Click the result or use the arrow keys and Enter.'),
    step('ops-locate', '重新定位', 'Locate again', '選取後鏡頭會靠近設備。移動視角後，按定位就能再找到它。', 'Selection moves the camera in. Use Locate to return after moving away.'),
  ],
  statusBar: [
    step('toolbar-status [data-health="CRITICAL"]', '依狀態篩選', 'Filter by status', '按嚴重數字查看所有機房的嚴重告警設備，數字為 0 時清單會是空的。', 'Select the critical count across rooms. Zero means an empty list.'),
    step('clear-status', '清除篩選', 'Clear the filter', '按這裡回到待處理清單，或直接按其他狀態切換。', 'Return to priorities here or choose another status.'),
  ],
  sync: [
    step('toolbar-sync button', '同步 Zabbix', 'Zabbix sync', '立刻向 Zabbix 拉狀態與監控。', 'Pull status and items now.'),
  ],
  lang: [
    step('header-lang', '語言', 'Language', '中／英介面切換。', 'Toggle Chinese / English.'),
  ],
  font: [
    step('header-font', '文字大小', 'Text size', '循環小／中／大。', 'Cycle S / M / L.'),
  ],
  help: [
    step('header-help', '說明', 'Help', '開啟本使用說明與導覽。', 'Open this guide and tours.'),
  ],
  panelBasic: [
    step('info-header h4', '名稱與型號', 'Name and model', '核對設備名稱。下方列出型號，已綁定的設備也會顯示監控狀態。', 'Check the name, model below and status for monitored devices.'),
    step('ops-location', '確認位置', 'Check the location', '查看機房、機櫃與起始 U 位，地板設備則顯示所在位置。', 'Read the room and rack slot or the floor location.'),
    step('ops-locate', '定位設備', 'Locate', '把 3D 鏡頭移到設備前方。', 'Bring the camera to the device.'),
    step('ops-fit', '回到全景', 'Fit the room', '保留設備資訊，拉遠查看整個機房。', 'Zoom out to see the room while keeping the details open.'),
    step('view-tools','收藏與分享','Save and share','在「視角」切換正面、背面或俯視。輸入名稱可收藏目前角度，複製連結可讓同仁登入後直接定位。','Use Views for Front, Rear or Top. Name the current view to save it, or copy a link for a signed-in colleague.'),
    step('view-presets','切換鏡頭','Switch cameras','從機櫃正面、背面或上方檢視。','Inspect the front, rear or top of the selected device or room.'),
    step('view-favorite','收藏目前角度','Save this angle','輸入名稱並按收藏。每間機房最多八組。','Enter a name and save up to eight views per room.'),
    step('view-settings summary','顯示時區','Time zone','選擇時區後會重新載入，趨勢、告警與登入紀錄會一併換算。','Changing time zone reloads the page and updates charts, alerts and sign-in times.'),
    step('rack-capacity','查看機櫃','Inspect rack','點這裡，或直接點 3D 機櫃的頂蓋、銘牌。側欄可切換機櫃、查看連續空位與剩餘埠，點告警或合約提醒可篩選設備。','Use this shortcut or select the rack roof or nameplate in 3D. Switch racks, check free space and ports, or filter by alerts and contracts in the sidebar.'),
  ],
  panelNotes: [
    step('info-notes summary', '展開備註', 'Open notes', '點這一列展開設備備註。', 'Select this row to open the notes.'),
    step('info-notes textarea', '填寫內容', 'Edit the note', '在這裡記錄維護事項。離開欄位時會自動儲存。', 'Record maintenance details here. Leaving the field saves the note.'),
    step('info-notes button', '確認儲存', 'Check the save', '內容有變更時也可按這裡儲存，並查看旁邊的儲存狀態。', 'After editing, use Save and check the status beside it.'),
  ],
  panelTelemetry: [
    step('info-header h4', '核對主機', 'Check the host', '先確認設備。綁定多台主機時，資源用量顯示主要主機的資料。', 'Check the device first. Usage shows the primary linked host.'),
    step('info-metrics [data-compact="false"] > :is(span,small)', '讀取資源用量', 'Read usage', '滑鼠移至數值可查看採集時間。◷ 代表讀值可能過期，點數值開啟趨勢。', 'Hover for sample time. ◷ flags delayed readings. Select a value for trends.'),
  ],
  panelPinned: [
    step('info-items', '打開監控項目', 'Open items', '按這裡列出可釘選的項目。', 'Open the list of metrics you can pin.'),
    step('metric-star', '釘選項目', 'Pin an item', '點空星號釘選到設備摘要，點實心星號可取消。示範會保留原設定。', 'Select an empty star to pin a metric or a filled one to unpin. This preview keeps your settings.'),
    step('metric-only', '檢查已釘選項目', 'Review pins', '按這裡只看已釘選的項目，再按一次顯示全部。', 'Show only pinned items. Press again to see all items.'),
  ],
  panelAlerts: [
    step('info-alerts button[data-level]', '篩選告警等級', 'Filter by severity', '按等級只看該類事件，再按一次取消篩選。只列出有事件的等級。', 'Choose a severity to isolate its events. Select it again to clear.'),
    step('info-alerts article', '查看事件', 'Read an event', '核對事件內容與時間。若來源是可點選的虛擬機，按名稱可直接展開。', 'Check the event and time. Select a linked VM name to open it.'),
  ],
  panelKeys: [
    step('info-items', '開啟監控清單', 'Open metrics', '按這裡查看這台設備的監控數值。', 'Open this device’s metric list.'),
    step('metric-search', '查找數值', 'Find a value', '可輸入項目名稱、Key 或數值，清單會即時篩選。', 'Filter instantly by name, key or value.'),
    step('metric-star', '保留常看數值', 'Keep a favourite', '按星號即可在設備摘要直接查看這個項目。', 'Star the item to see it in the device summary.'),
  ],
  panelVm: [
    step('info-vms button[aria-expanded]', '展開虛擬機', 'Show VMs', '按總數查看全部。若有告警，也可用旁邊的按鈕只看異常。', 'Open the full list. When available, Alerts shows only affected VMs.'),
    step('info-vms input', '搜尋虛擬機', 'Find a VM', '輸入名稱、ID 或告警內容縮小範圍。', 'Filter by name, ID or alarm.'),
    step('vm-row', '查看單台狀態', 'Inspect one VM', '點名稱旁的加號查看該台監控與告警，再點一次收合。', 'Select the row to see its metrics and alerts. Select again to collapse.'),
    step('vm-detail', '查看虛擬機監控', 'Inspect VM metrics', '查看告警與採集時間。編輯釘選後會與其他使用者共用，並納入管理員備份。', 'Check alerts and sample times. Edited pins are shared and included in admin backups.'),
  ],
  cabling: [
    step('info-cabling summary', '展開接線與連接埠', 'Open cables and ports', '點這一列查看已接線的孔位和對端設備。', 'Open this row to see connected ports and peers.'),
    step('cable-connection', '追蹤一條線', 'Trace a cable', '按這條接線可在 3D 畫面固定顯示，再按一次取消。', 'Select this connection to pin it in 3D. Select it again to release.'),
  ],
  topo: [
    step('info-topo button', '展開連接關係', 'Open topology', '點這裡列出供電與網路關係。', 'Open the power and network relationships.'),
    step('topo-peer', '追到對端設備', 'Follow a peer', '按對端名稱可跳到該設備，繼續追查供電或網路路徑。', 'Select a peer to continue tracing power or network connections.'),
    step('open-map','追查共同告警','Trace shared peers','開啟 2D 線路圖並按「影響預覽」。若多台告警設備連到相同插座設備或網路鄰居，會列出共同點。仍需確認實際路由和備援。','Open the map and select Impact preview to find shared power or network peers of alerting devices. Verify routing and failover separately.'),
  ],
  // ——— Admin ———
  adminEnter: [
    step('admin-toggle', '管理', 'Admin', '進入／離開編輯模式（需 admin）。', 'Enter / exit edit mode (admin).'),
  ],
  adminLayout: [
    step('admin-tab-rooms', '選擇管理項目', 'Choose a tab', '用左側分頁切換機房、機櫃、設備或型號。', 'Use these tabs to switch between rooms, racks, devices and models.'),
    step('admin-rooms-list button', '新增機房', 'New room', '以機房為例，按新增會準備一份空白表單。', 'For example, choose New to prepare a blank room form.'),
    step('admin-rooms-form input', '填寫名稱', 'Enter a name', '在右側輸入名稱，並確認下方的長寬高。', 'Enter a name on the right and check the dimensions below.'),
    step('admin-rooms-form button', '確認送出', 'Submit', '核對資料後再按這裡送出。導覽不會送出表單。', 'Review the form before submitting. This tour never submits it.'),
  ],
  rooms: [
    step('admin-rooms-list button', '新增機房', 'New room', '按新增開啟空白表單。修改既有機房時，請按該列的編輯鈕。', 'Start a new room here or use the edit icon on an existing row.'),
    step('admin-rooms-form input', '命名機房', 'Name the room', '輸入可辨識的機房名稱。', 'Enter a recognisable room name.'),
    step('admin-rooms-form input[type="number"]', '設定空間', 'Set dimensions', '從寬度開始，依序確認深度與高度。', 'Start with width and check depth and height.'),
    step('admin-rooms-form button', '儲存機房', 'Save room', '確認尺寸再送出。導覽不會寫入資料。', 'Check the dimensions before saving. This preview makes no changes.'),
  ],
  racks: [
    step('admin-racks-list button', '新增機櫃', 'New rack', '按新增建立機櫃，或選取現有機櫃修改。', 'Start a rack here or select an existing rack to edit.'),
    step('admin-racks-form select', '指定機房', 'Choose a room', '先確認機櫃所屬的機房，再填入名稱。', 'Choose the room, then give the rack a name.'),
    step('admin-racks-form input[type="number"]', '定位機櫃', 'Position the rack', '以 X、Y 座標決定地板位置，並確認機櫃高度與朝向。', 'Set the floor position with X and Y. Check the rack height and rotation.'),
    step('admin-racks-form button', '儲存機櫃', 'Save rack', '確認位置後再按這裡儲存。', 'Check the placement before saving.'),
  ],
  devices: [
    step('admin-devices-list button', '新增設備', 'New device', '按新增開始填寫設備資料。', 'Start a new device here.'),
    step('admin-devices-form select', '選擇型號', 'Select a model', '依型號帶入尺寸與埠數，再輸入設備名稱。', 'The model supplies dimensions and ports. Enter a device name next.'),
    step('device-placement', '決定擺放方式', 'Choose placement', '機櫃設備需指定機櫃與起始 U，地板設備使用座標。', 'Choose a rack and slot or floor coordinates.'),
    step('device-bind', '綁定監控', 'Link hosts', '按「選擇 Zabbix 主機」，確認已選清單與主要主機。', 'Browse Zabbix hosts and check the selection and primary host.'),
    step('device-submit', '儲存設備', 'Save device', '核對擺放位置與綁定後送出。', 'Check placement and host links before saving.'),
  ],
  elevation: [
    step('device-rack', '指定機櫃', 'Select a rack', '選擇目標機櫃後，左邊會顯示該櫃的 U 位。', 'Choose a rack to display its slots on the left.'),
    step('rack-empty', '選擇空槽', 'Pick a free slot', '點虛線空槽可帶入起始 U。若有多個 U，請確認上方有連續空間。', 'A dotted slot fills in the starting U. Check for enough free slots above it.'),
    step('device-slot', '確認起始 U', 'Check the starting U', '在這裡核對或調整位置，再儲存設備。', 'Check or adjust the starting slot before saving.'),
  ],
  models: [
    step('admin-models-list button', '新增型號', 'New model', '按新增定義一種設備規格。', 'Start a new equipment specification.'),
    step('admin-models-form select', '選擇類型', 'Choose the type', '填入名稱並選擇設備類型，再確認尺寸或 U 數。', 'Name the model, choose its type and verify the dimensions or rack height.'),
    step('model-network', '設定網路埠數', 'Network ports', '輸入實際埠數，沒有網路埠時填 0。', 'Enter the actual port count or zero for none.'),
    step('admin-models-ports input', '安排連接埠', 'Arrange ports', '依面板調整排列，這會影響 3D 孔位和接線位置。', 'Match the physical port layout to position 3D cable endpoints.'),
    step('model-submit', '儲存型號', 'Save model', '核對類型、尺寸與埠數後儲存。', 'Check type, dimensions and ports before saving.'),
  ],
  zabbixAdmin: [
    step('admin-zabbix-list input', '搜尋主機', 'Find a host', '輸入名稱或 ID，點選結果可在右側查到已綁定的設備。', 'Search by name or ID. Select a result to review linked devices.'),
    step('admin-zabbix-form button', '同步狀態', 'Sync monitoring', '需要最新狀態時按同步。導覽不會觸發同步。', 'Request fresh status here. The tour does not start a sync.'),
    step('api-settings', '展開 API 設定', 'Open API settings', '輸入 HTTPS 網址與唯讀權杖，按「驗證並儲存」套用。由伺服器管理時可調整同步參數。', 'Enter an HTTPS URL and read-only token, then verify and save. Server-managed connections allow sync tuning.'),
    step('api-test', '測試連線', 'Test connection', '確認主機讀取權限與回應時間。測試不會改動設備或觸發同步。', 'Check host access and latency without starting a sync.'),
    step('host-refresh', '更新主機清單', 'Refresh hosts', '新增主機後可重新載入清單，再用名稱搜尋。', 'Reload the list after adding a host, then search by name.'),
  ],
  importExport: [
    step('admin-export-json', '匯出 JSON', 'Export', '備份 v3.0，含設備、線路與非機密設定。', 'Back up inventory and portable settings (v3.0).'),
    step('admin-import-json', '匯入 JSON', 'Import', '覆蓋前先核對 v3.0 增刪與修改筆數。合併只更新資產。', 'Replace or merge restore.'),
  ],
  undo: [
    step('admin-undo', '復原', 'Undo', '還原上一步變更。', 'Undo last change.'),
    step('admin-redo', '重做', 'Redo', '重做已復原步驟。', 'Redo.'),
  ],
  drag3d: [
    step('admin-tab-devices', '進入設備管理', 'Open Devices', '管理模式下可直接調整設備位置。', 'Use admin mode to reposition devices.'),
    step('guide-device', '從設備面板拖曳', 'Drag the device', '按住設備上下拖曳調整 U 位，地板設備可沿地面移動。示範不會移動設備。', 'Drag vertically to change slots or along the floor for a floor device. This preview leaves it in place.'),
  ],
  context: [
    step('admin-breadcrumb button', '回到所屬機房', 'Open the room', '選取設備後，按路徑開頭的機房名稱可編輯機房。', 'After selecting a device, choose its room in the path to edit the room.'),
    step('admin-breadcrumb span:last-child > button', '查看型號', 'Open the model', '按路徑最後的型號可編輯共用規格。', 'Select the model at the end of the path to edit shared specifications.'),
  ],
};

export function hasSpotlightTour(id: string): id is SpotlightTourId {
  // The interactive cable walkthrough uses live ports and a 3D camera, not a static selector.
  if (id === 'cable3d' || id === 'nav3d') return true;
  return Array.isArray(SPOTLIGHT_TOURS[id as SpotlightTourId])
    && (SPOTLIGHT_TOURS[id as SpotlightTourId]?.length ?? 0) > 0;
}
