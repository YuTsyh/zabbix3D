import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DeviceInfoPanel from './DeviceInfoPanel';
import { indexDeviceConnections } from '../../lib/connectionIndex';

vi.mock('./DeviceVMList', () => ({ default: () => null }));
vi.mock('./DeviceCablingPanel', () => ({ default: () => null }));
vi.mock('../UpstreamTopology', () => ({ default: () => null }));

const device = {
  id: 'device-123',
  name: 'Server 01',
  status: 'OK',
  assetModel: { name: 'Server', type: 'SERVER', heightU: 1 },
  rackId: 'rack-1',
  uPosition: 1,
  contractEndDate: '2027-12-31',
};

function renderPanel(overrides = {}, canManageReminder = false) {
  return render(
    <DeviceInfoPanel
      canManageReminder={canManageReminder}
      selectedDevice={{ ...device, ...overrides } as any}
      language="zh"
      t={(key) => key}
      rooms={[]}
      selectedRoom={null}
      pinnedKeys={[]}
      allConnections={[]}
      connectionIndex={indexDeviceConnections([])}
      handleSelectDeviceById={() => {}}
      expandedVMs={{}}
      setExpandedVMs={() => {}}
      setShowKeysModal={() => {}}
      getStatusColor={() => ''}
      pairingSource={null}
      setPairingSource={() => {}}
      onCreateConnection={async () => true}
      onDeleteConnection={async () => true}
      pinnedCableId={null}
      onPinnedCableChange={() => {}}
    />,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('DeviceInfoPanel contract', () => {
  it('opens a due contract on selection and saves the site-wide window for admins', async () => {
    vi.stubGlobal('fetch', vi.fn(async (_url, options) => ({ ok: true, json: async () => JSON.parse(options.body) })));
    const end = new Date(Date.now() + (8 + 10 * 24) * 3600000).toISOString().slice(0, 10);
    renderPanel({ contractEndDate: end }, true);
    expect(screen.getByText('剩 10 天到期')).toBeVisible();
    expect(screen.getByLabelText('合約結束')).toHaveValue(end);
    const windowSelect = screen.getByLabelText('全站合約提醒天數');
    fireEvent.change(windowSelect, { target: { value: '7' } });
    await waitFor(() => expect(screen.queryByText('剩 10 天到期')).toBeNull());
    fireEvent.change(windowSelect, { target: { value: '30' } });
    await waitFor(() => expect(screen.getByText('剩 10 天到期')).toBeVisible());
  });
  it('收合時預設顯示合約到期日', () => {
    renderPanel();

    expect(screen.getByText('合約到期：2027-12-31')).toBeInTheDocument();
    expect(screen.queryByLabelText('合約結束')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    expect(screen.getByLabelText('合約結束')).toHaveValue('2027-12-31');
  });

  it('儲存合約時呼叫選取設備的 PATCH endpoint', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        purchaseDate: null,
        contractStartDate: null,
        contractEndDate: '2028-01-31',
        serviceMethod: null,
        contractNotes: null,
      }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    fireEvent.change(screen.getByLabelText('合約結束'), { target: { value: '2028-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存合約' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/devices/device-123/contract',
      expect.objectContaining({ method: 'PATCH', credentials: 'include' }),
    );
  });

  it('同設備伺服器合約欄位更新時會同步 clean draft', () => {
    const { rerender } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    expect(screen.getByLabelText('合約結束')).toHaveValue('2027-12-31');

    rerender(
      <DeviceInfoPanel
        selectedDevice={{ ...device, contractEndDate: '2028-06-30' } as any}
        language="zh"
        t={(key) => key}
        rooms={[]}
        selectedRoom={null}
        pinnedKeys={[]}
        allConnections={[]}
        connectionIndex={indexDeviceConnections([])}
        handleSelectDeviceById={() => {}}
        expandedVMs={{}}
        setExpandedVMs={() => {}}
        setShowKeysModal={() => {}}
        getStatusColor={() => ''}
        pairingSource={null}
        setPairingSource={() => {}}
        onCreateConnection={async () => true}
        onDeleteConnection={async () => true}
        pinnedCableId={null}
        onPinnedCableChange={() => {}}
      />,
    );

    expect(screen.getByLabelText('合約結束')).toHaveValue('2028-06-30');
  });

  it('dirty draft 不會被同設備伺服器刷新覆寫', () => {
    const { rerender } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    fireEvent.change(screen.getByLabelText('合約結束'), { target: { value: '2029-01-31' } });

    rerender(
      <DeviceInfoPanel
        selectedDevice={{ ...device, contractEndDate: '2028-06-30' } as any}
        language="zh"
        t={(key) => key}
        rooms={[]}
        selectedRoom={null}
        pinnedKeys={[]}
        allConnections={[]}
        connectionIndex={indexDeviceConnections([])}
        handleSelectDeviceById={() => {}}
        expandedVMs={{}}
        setExpandedVMs={() => {}}
        setShowKeysModal={() => {}}
        getStatusColor={() => ''}
        pairingSource={null}
        setPairingSource={() => {}}
        onCreateConnection={async () => true}
        onDeleteConnection={async () => true}
        pinnedCableId={null}
        onPinnedCableChange={() => {}}
      />,
    );

    expect(screen.getByLabelText('合約結束')).toHaveValue('2029-01-31');
  });

  it('saving 期間不可編輯且伺服器刷新不會覆寫送出的 draft', async () => {
    let resolveSave!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      resolveSave = resolve;
    })));
    const { rerender } = renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    const contractEnd = screen.getByLabelText('合約結束');
    fireEvent.change(contractEnd, { target: { value: '2029-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存合約' }));

    expect(contractEnd).toBeDisabled();

    rerender(
      <DeviceInfoPanel
        selectedDevice={{ ...device, contractEndDate: '2028-06-30' } as any}
        language="zh"
        t={(key) => key}
        rooms={[]}
        selectedRoom={null}
        pinnedKeys={[]}
        allConnections={[]}
        connectionIndex={indexDeviceConnections([])}
        handleSelectDeviceById={() => {}}
        expandedVMs={{}}
        setExpandedVMs={() => {}}
        setShowKeysModal={() => {}}
        getStatusColor={() => ''}
        pairingSource={null}
        setPairingSource={() => {}}
        onCreateConnection={async () => true}
        onDeleteConnection={async () => true}
        pinnedCableId={null}
        onPinnedCableChange={() => {}}
      />,
    );

    expect(screen.getByLabelText('合約結束')).toHaveValue('2029-01-31');

    resolveSave({
      ok: true,
      status: 200,
      json: async () => ({
        purchaseDate: null,
        contractStartDate: null,
        contractEndDate: '2029-01-31',
        serviceMethod: null,
        contractNotes: null,
      }),
    } as Response);
    await waitFor(() => expect(screen.getByLabelText('合約結束')).not.toBeDisabled());
  });

  it('設備不存在時顯示設備錯誤而非 API 錯誤', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({ error: 'Device not found' }),
    }));
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    fireEvent.change(screen.getByLabelText('服務方式'), { target: { value: 'onsite' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存合約' }));

    expect(await screen.findByText('找不到此設備（可能是示範資料，尚未寫入資料庫）')).toBeInTheDocument();
  });

  it('後端缺少合約 route 時顯示部署提示', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      json: async () => ({
        error: 'Not Found',
        message: 'Route PATCH:/api/devices/device-123/contract not found',
      }),
    }));
    renderPanel();

    fireEvent.click(screen.getByRole('button', { name: /合約資訊/ }));
    fireEvent.change(screen.getByLabelText('服務方式'), { target: { value: 'onsite' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存合約' }));

    expect(await screen.findByText('合約 API 不存在，請重建並重啟後端 (npm run build)')).toBeInTheDocument();
  });
});

describe('DeviceInfoPanel notes', () => {
  it('切換設備後忽略前一台設備的 stale 儲存結果', async () => {
    let resolveSave!: (value: Response) => void;
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => {
      resolveSave = resolve;
    })));
    const { rerender } = renderPanel({ notes: 'A note' });

    fireEvent.click(screen.getByText('設備備註', { selector: 'summary' }));
    const textarea = screen.getByPlaceholderText('可填寫設備說明…（失焦或按儲存）');
    fireEvent.change(textarea, { target: { value: 'A updated' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存備註' }));

    rerender(
      <DeviceInfoPanel
        selectedDevice={{ ...device, id: 'device-456', name: 'Server 02', notes: 'B note' } as any}
        language="zh"
        t={(key) => key}
        rooms={[]}
        selectedRoom={null}
        pinnedKeys={[]}
        allConnections={[]}
        connectionIndex={indexDeviceConnections([])}
        handleSelectDeviceById={() => {}}
        expandedVMs={{}}
        setExpandedVMs={() => {}}
        setShowKeysModal={() => {}}
        getStatusColor={() => ''}
        pairingSource={null}
        setPairingSource={() => {}}
        onCreateConnection={async () => true}
        onDeleteConnection={async () => true}
        pinnedCableId={null}
        onPinnedCableChange={() => {}}
      />,
    );

    expect(screen.getByPlaceholderText('可填寫設備說明…（失焦或按儲存）')).toHaveValue('B note');

    resolveSave({ ok: false, status: 500, json: async () => ({ error: 'A failed' }) } as Response);

    await waitFor(() => {
      expect(screen.queryByText('A failed')).not.toBeInTheDocument();
      expect(screen.getByPlaceholderText('可填寫設備說明…（失焦或按儲存）')).toHaveValue('B note');
    });
  });

  it('saving 期間鎖定備註且 blur 不會送出第二個 PATCH', async () => {
    let resolveSave!: (value: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((resolve) => {
      resolveSave = resolve;
    }));
    vi.stubGlobal('fetch', fetchMock);
    renderPanel({ notes: 'old note' });

    fireEvent.click(screen.getByText('設備備註', { selector: 'summary' }));
    const textarea = screen.getByPlaceholderText('可填寫設備說明…（失焦或按儲存）');
    fireEvent.change(textarea, { target: { value: 'new note' } });
    fireEvent.click(screen.getByRole('button', { name: '儲存備註' }));

    expect(textarea).toBeDisabled();
    expect(screen.getByRole('button', { name: '儲存備註' })).toBeDisabled();
    fireEvent.blur(textarea);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveSave({ ok: true, status: 200, json: async () => ({}) } as Response);
    await waitFor(() => expect(screen.getByText('已儲存')).toBeInTheDocument());
  });
});
