import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Operations } from '../lib/operations';
import type { PanelFilter } from '../lib/daily';

type InspectionRoute = { ids: string[]; contracts: boolean; rackId?: string };
type FocusTarget = 'device' | 'locate' | 'queue' | 'capacity';
type CapacitySearch = { roomId: string; rackId: string; units: string; network: string };

export function useInspectionNavigation(operations: Operations) {
  const [queueFilter, setQueueFilter] = useState<PanelFilter>('priority');
  const [route, setRoute] = useState<InspectionRoute>();
  const lastOpened = useRef<string | null>(null);
  const queueFocusRequest = useRef<FocusTarget | null>(null);
  const capacitySearch = useRef<CapacitySearch | null>(null);
  const sidebar = useRef<HTMLElement>(null);
  const defaultInspectionRoute = useMemo(() => ({
    ids: operations.lists.all.map(row => row.id), contracts: false,
  }), [operations.lists.all]);
  const visibleRows = useMemo(() => route ? route.ids.flatMap(id => {
    const row = operations.byId.get(id);
    if (!row) return [];
    const include = route.rackId ? row.rack?.id === route.rackId
      : row.monitored || route.contracts && row.remaining !== null;
    return include ? [row] : [];
  }) : operations.lists.all, [route, operations.byId, operations.lists.all]);

  useLayoutEffect(() => {
    const root = sidebar.current;
    const requested = queueFocusRequest.current;
    if (!root || !requested) return;
    queueFocusRequest.current = null;
    if (requested === 'device' || requested === 'locate') {
      const heading = requested === 'locate' ? root.querySelector<HTMLElement>('[data-tour="info-header"] h4') : null;
      (heading ?? root.querySelector<HTMLButtonElement>('[data-tour="ops-back"]'))?.focus({ preventScroll: true });
      return;
    }
    const row = requested === 'capacity'
      ? Array.from(root.querySelectorAll<HTMLButtonElement>('[data-capacity-rack]'))
          .find(el => el.dataset.capacityRack === capacitySearch.current?.rackId)
          ?? root.querySelector<HTMLButtonElement>('[data-capacity-toggle]')
      : Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-device]'))
          .find(el => el.dataset.device === lastOpened.current);
    const target = row ?? root.querySelector<HTMLButtonElement>('[data-daily-filter][aria-pressed="true"], [data-tour="ops-filters"] button[aria-pressed="true"]')
      ?? root.querySelector<HTMLButtonElement>('[data-tour="clear-status"]')
      ?? root.querySelector<HTMLButtonElement>('[data-tour="ops-filters"] button');
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: 'nearest' });
    capacitySearch.current = null;
  });

  function resetInspection() {
    capacitySearch.current = null;
    lastOpened.current = null;
    queueFocusRequest.current = null;
    setRoute(undefined);
  }
  return { queueFilter, setQueueFilter, route, setRoute, visibleRows, defaultInspectionRoute,
    lastOpened, queueFocusRequest, sidebar, capacitySearch, resetInspection };
}
