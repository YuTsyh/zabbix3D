import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { buildOperations } from '../../lib/operations';
import SceneAnalysis from './SceneAnalysis';

const session = vi.hoisted(() => ({ expireSession: vi.fn() }));
vi.mock('../../context/AuthContext', () => ({ useAuth: () => session }));

const replay = {
  deviceIds: [], intervalSec: 300, unavailable: false,
  frames: [1,2,3].map(n => ({ at: n * 300000, states: '' })),
};
const heat = { asOf: 10000, rows: [] };
let hidden = false;
function visibility(value: boolean) {
  hidden = value;
  fireEvent(document, new Event('visibilitychange'));
}
function open() {
  return render(<SceneAnalysis lang="en" room={{id:'r', name:'room'}} data={buildOperations([],0,30,{})}
    wiringError={false} publish={vi.fn()} close={vi.fn()} locate={vi.fn()} />);
}
beforeEach(() => {
  hidden = false;
  vi.useFakeTimers();
  vi.spyOn(document,'hidden','get').mockImplementation(() => hidden);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('heatmap cancels a pending read and makes a single fresh read on foregrounding', async () => {
  let release!: (response: Response) => void;
  const request = vi.fn().mockReturnValueOnce(new Promise<Response>(done => { release = done; }))
    .mockImplementation(() => Promise.resolve(Response.json(heat)));
  vi.stubGlobal('fetch',request);
  visibility(true);
  const view = open();
  expect(request).not.toHaveBeenCalled();
  visibility(false);
  visibility(true);
  expect(request.mock.calls[0][1].signal.aborted).toBe(true);
  await act(() => vi.advanceTimersByTimeAsync(120000));
  expect(request).toHaveBeenCalledTimes(1);
  visibility(false);
  visibility(false);
  await act(async () => { release(new Response(null,{status:401})); });
  expect(request).toHaveBeenCalledTimes(2);
  expect(session.expireSession).not.toHaveBeenCalled();
  expect(screen.getByText('Readings 0 / 0')).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(request).toHaveBeenCalledTimes(3);
  view.unmount();
  visibility(true);
  visibility(false);
  await act(() => vi.advanceTimersByTimeAsync(60000));
  expect(request).toHaveBeenCalledTimes(3);
});

test('replay keeps its timeline and frame while hidden and respects manual seeks', async () => {
  const request = vi.fn().mockResolvedValueOnce(Response.json(heat)).mockResolvedValueOnce(Response.json(replay));
  vi.stubGlobal('fetch',request);
  open();
  fireEvent.click(screen.getByRole('button',{name:'Replay'}));
  await act(async () => {});
  const slider = screen.getByRole('slider');
  fireEvent.click(screen.getByRole('button',{name:'Play'}));
  await act(() => vi.advanceTimersByTimeAsync(1200));
  expect(slider).toHaveValue('1');
  visibility(true);
  await act(() => vi.advanceTimersByTimeAsync(90000));
  expect(slider).toHaveValue('1');
  visibility(false);
  await act(() => vi.advanceTimersByTimeAsync(1199));
  expect(slider).toHaveValue('1');
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(slider).toHaveValue('2');
  fireEvent.click(screen.getByRole('button',{name:'Play'}));
  fireEvent.change(slider,{target:{value:'1'}});
  visibility(true);
  visibility(false);
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(slider).toHaveValue('1');
  expect(request).toHaveBeenCalledTimes(2);
});

test('rapid mode changes discard late responses and leave only the current heatmap polling', async () => {
  let release!: (response: Response) => void;
  const request = vi.fn().mockResolvedValueOnce(Response.json(heat))
    .mockReturnValueOnce(new Promise<Response>(done => { release = done; }))
    .mockImplementation(() => Promise.resolve(Response.json(heat)));
  vi.stubGlobal('fetch',request);
  open();
  fireEvent.click(screen.getByRole('button',{name:'Replay'}));
  fireEvent.click(screen.getByRole('button',{name:'Simulate'}));
  fireEvent.click(screen.getByRole('button',{name:'Heatmap'}));
  expect(request.mock.calls[1][1].signal.aborted).toBe(true);
  await act(async () => { release(new Response(null,{status:500})); });
  expect(screen.queryByRole('alert')).toBeNull();
  await act(() => vi.advanceTimersByTimeAsync(30000));
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    '/api/operations/inspections','/api/operations/replay?roomId=r',
    '/api/operations/inspections','/api/operations/inspections',
  ]);
});
