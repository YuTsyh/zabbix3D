import { test, expect } from 'vitest';
import { buildGraph, impact } from './connectionGraph';

function wire(sourceDeviceId: string, targetDeviceId: string, power = false) {
  return { sourceDeviceId, targetDeviceId, sourcePort: power ? 'Outlet 1' : 'Port 1',
    targetPort: power ? 'Power Input 1' : 'Port 2' };
}
test('shared supply failures propagate even with duplicate inputs, but independent feeds survive', () => {
  const graph = buildGraph([wire('ups','bar',true), wire('ups','bar2',true),
    wire('bar','db',true),wire('bar2','db',true),wire('bar','api',true),
    { ...wire('api','other'), sourcePort:'Power Input 2', targetPort:'Outlet 1' }]);
  expect(impact(graph,'ups').lost.sort()).toEqual(['bar','bar2','db']);
  expect(impact(graph,'ups').alternate).toEqual(['api']);
  expect(impact(graph,'db').lost).toEqual([]);
});
test('network cycles and redundant links merge into one segment, unrelated devices stay out', () => {
  const graph = buildGraph([wire('a','b'),wire('b','c'),wire('c','a'),wire('c','a'),wire('a','d'),wire('x','y')]);
  expect(impact(graph,'a').segments).toEqual([['b','c'],['d']]);
  expect(impact(graph,'z').segments).toEqual([]);
});
