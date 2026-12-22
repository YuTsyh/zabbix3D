import { useEffect, useState } from 'react';
import { loadDeviceStatus } from '../api/inventory';
import type { OperationRow } from '../lib/operations';
import { withDeadline } from '../lib/request';

export function usePreviewDevice(row: OperationRow | undefined, enabled: boolean) {
  const id = enabled ? row?.device.id : undefined;
  const [result, setResult] = useState<Awaited<ReturnType<typeof loadDeviceStatus>> & { id: string }>();
  useEffect(() => {
    setResult(undefined);
    if (!id) return;
    const controller = new AbortController();
    void withDeadline(signal => loadDeviceStatus(id, signal), controller)
      .then(data => { if (!controller.signal.aborted) setResult({ ...data, id }); })
      .catch(() => { /* Preview can still use the visible summary. */ });
    return () => controller.abort();
  }, [id]);
  return row && result && id === result.id ? { ...row, device: { ...row.device, ...result } } : row;
}
