import { render, screen, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import ForecastCards, { type Forecast } from './ForecastCards';

const hour = 3_600_000;
const start = Date.parse('2026-01-01T00:00:00Z');
const disk: Forecast = {
  metric:'disk', demo:true, quality:'ready', samples:49, observedAt:start + 48 * hour,
  current:96, baseline:96, slopePerDay:2, criticalHours:0, fullHours:48, anomaly:false,
  points:Array.from({length:49}, (_,i) => [start + i * hour, 92 + i / 12]),
};

test('shows observed threshold separately from estimated disk exhaustion', () => {
  render(<ForecastCards lang="zh" rows={[disk]} />);
  expect(screen.getByText('示範資料')).toBeVisible();
  const card = within(screen.getByRole('article',{name:'磁碟'}));
  expect(card.getByRole('img')).toHaveAccessibleName(/最低 92%，最高 96%/);
  expect(card.getByText('+2 個百分點')).toBeVisible();
  expect(card.getByText('已達門檻')).toBeVisible();
  expect(card.getByText('約 2 天')).toBeVisible();
  expect(screen.getByText(/最多推估 30 天/)).toBeVisible();
});

test('shows an unusual reading with its expected level but no future estimate for a noisy series', () => {
  const cpu: Forecast = {
    ...disk, metric:'cpu', demo:false, quality:'noisy', current:80, baseline:25,
    slopePerDay:null, criticalHours:null, fullHours:null, anomaly:true,
    points:disk.points.map(([at],i) => [at,i === 48 ? 80 : 25]),
  };
  render(<ForecastCards lang="en" rows={[cpu]} />);
  expect(screen.getByText('Unusually high usage')).toBeVisible();
  expect(screen.getByText('25%')).toBeVisible();
  expect(screen.getByText('80%')).toBeVisible();
  expect(screen.getByText(/varies too much/)).toBeVisible();
  expect(screen.queryByText('To 95%')).not.toBeInTheDocument();
  expect(screen.queryByText('Demo data')).not.toBeInTheDocument();
});

test('distinguishes zero, missing readings, and gaps without connecting missing hours', () => {
  const memory: Forecast = {
    ...disk, metric:'memory', quality:'gap', samples:2, current:0, baseline:null, slopePerDay:null,
    criticalHours:null, fullHours:null, points:[[start,42],[start+48*hour,0]],
  };
  const missing: Forecast = {...memory,metric:'cpu',quality:'missing',current:null,samples:0,observedAt:null,points:[]};
  render(<ForecastCards lang="en" rows={[memory,missing]} />);
  const cpu = within(screen.getByRole('article',{name:'CPU'}));
  expect(cpu.getByText('No usable reading.')).toBeVisible();
  expect(cpu.getByText('—')).toBeVisible();
  expect(cpu.queryByRole('img')).not.toBeInTheDocument();
  const ram = within(screen.getByRole('article',{name:'Memory'}));
  expect(ram.getByText('0%')).toBeVisible();
  expect(ram.getByRole('img')).toHaveAccessibleName(/Low 0%, high 42%.*missing hours/);
  expect(ram.getByText(/Missing hours prevent/)).toBeVisible();
});

test('rounding never implies disk full before it has reached 100 percent', () => {
  render(<ForecastCards lang="en" rows={[{...disk,current:99.98,fullHours:1}]} />);
  expect(screen.getByText('<100%')).toBeVisible();
  expect(screen.getByText('~1 h')).toBeVisible();
});
