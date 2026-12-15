import { useTheme } from '../../context/ThemeContext';

// Shared finishes for generated hardware. Keep monitors, ports and selection
// independent from the metal colours so their meaning survives a theme change.
const graphite = {
  name: 'graphite', body: '#293749', hover: '#43596c', selected: '#39667c',
  edge: '#475c70', hoverEdge: '#abd3e6', selection: '#67ddfa',
  panel: '#293a4c', lip: '#52667a', insert: '#35485b', recess: '#111e2b', vent: '#142130',
  legend: '#a5b7c7', label: '#192a3b', labelText: '#e0ebf3', accent: '#609eaf',
  rail: '#293847', tick: '#465868', engraving: '#758697',
  plug: '#59dca9', contract: '#c084fc',
};

const silver: typeof graphite = {
  name: 'silver', body: '#94a9ba', hover: '#b5c9d6', selected: '#80b4c9',
  edge: '#627d92', hoverEdge: '#366b86', selection: '#007799',
  panel: '#a4b6c5', lip: '#d2dfe7', insert: '#bbcbd7', recess: '#455c70', vent: '#617688',
  legend: '#354f64', label: '#496276', labelText: '#f1f7fc', accent: '#8fc6d3',
  rail: '#8da1b2', tick: '#788d9f', engraving: '#516577',
  plug: '#32d499', contract: '#8738bc',
};

export type Hardware = typeof graphite;
export const useHardware = () => useTheme().light ? silver : graphite;
