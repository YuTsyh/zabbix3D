export type DeviceTransformPatch = {
  x?: number;
  y?: number;
  z?: number;
  uPosition?: number;
};

export interface DeviceAssetModel {
  name: string;
  type: string;
  heightU: number;
  glbPath: string | null;
  width?: number;
  depth?: number;
  height?: number;
  powerInputs?: number;
  powerOutlets?: number;
  networkPorts?: number;
  /** JSON string describing face + rows for each port group */
  portLayout?: string | null;
}

type InterfaceRate = { key: string; units: string; value: number };

type SummarySource = {
  key: string; mode: 'raw' | 'percent' | 'inverse' | 'load' | 'ratio' | 'available';
  units?: string; rawValue?: number; total?: number; capacityUnit?: string; label?: string;
};

export interface DeviceData {
  inspectionRank?: number | null;
  id: string;
  name: string;
  uPosition: number | null;
  zabbixHostId: string | null;
  zabbixHostName: string | null;
  assetModel: DeviceAssetModel;
  rackId?: string | null;
  roomId?: string | null;
  x?: number | null;
  y?: number | null;
  z?: number | null;
  rotation?: number | null;
  width?: number | null;
  depth?: number | null;
  height?: number | null;
  notes?: string | null;
  purchaseDate?: string | null;
  contractStartDate?: string | null;
  contractEndDate?: string | null;
  serviceMethod?: string | null;
  contractNotes?: string | null;
  /** JSON string or string[] of pinned Zabbix item keys (常用監控) */
  vmPins?: Record<string, string[]>;
  pinnedMetricKeys?: string | string[] | null;
  status?: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
  metrics?: {
    tables?: import('../components/dashboard/tableReadings').Snapshot[];
    custom?: number | null;
    unavailable?: string[];
    networkTotal?: { ports: number; inbound: number; outbound: number; netIn: number; netOut: number };
    interfaces?: { label: string; speed?: number; netIn?: InterfaceRate; netOut?: InterfaceRate }[];
    volumes?: (SummarySource & { label: string; value: number; datastoreId?: string })[];
    sources?: Partial<Record<'cpu' | 'memory' | 'disk' | 'netIn' | 'netOut' | 'custom', SummarySource>>;
    cpu: number | null;
    memory: number | null;
    disk: number | null;
    netInUnits?: string;
    netOutUnits?: string;
    netIn: number | null;
    netOut: number | null;
    problems?: Array<{
      acknowledged?: boolean; suppressed?: boolean; maintenance?: boolean;
      name: string;
      severity: number;
      clock: number;
      eventid?: string; objectid?: string;
      _hostName?: string;
      _hostId?: string;
    }> | null;
    items?: Array<{
      lastclock?: number; delay?: string;
      numeric?: boolean;
      name: string;
      key: string;
      value: string;
      units: string;
    }> | null;
    monitoringIssue?: string | null;
    itemsTotal?: number;
    itemsUsable?: number;
    itemsStored?: number;
    itemsSkipped?: number;
    hostCount?: number;
    peakCpu?: number | null;
    peakMemory?: number | null;
    peakDisk?: number | null;
    linkedHosts?: Array<{
      hostId: string;
      cachedAt?: number;
      hostName?: string;
      originalHostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      isPrimary?: boolean;
      metrics: any;
    }> | null;
    virtualMachines?: Array<{
      hostId: string;
      hostName?: string;
      originalHostName?: string;
      status: 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN';
      metrics: any;
    }> | null;
  } | null;
}
