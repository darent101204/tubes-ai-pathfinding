import {
  Ban,
  BarChart3,
  Crosshair,
  Flag,
  Gauge,
  Navigation,
  Play,
  RotateCcw,
  TrafficCone,
  Trash2,
} from 'lucide-react';
import { ALGORITHM_OPTIONS, MOCK_SCENARIOS } from './mockData';

const INTERACTION_MODES = [
  {
    id: 'normal',
    shortLabel: 'Geser',
    icon: Navigation,
    activeClass: 'bg-slate-900 text-white border-slate-900',
  },
  {
    id: 'start',
    shortLabel: 'Start',
    icon: Crosshair,
    activeClass: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    id: 'goal',
    shortLabel: 'Goal',
    icon: Flag,
    activeClass: 'bg-red-600 text-white border-red-600',
  },
  {
    id: 'traffic',
    shortLabel: 'Macet',
    icon: TrafficCone,
    activeClass: 'bg-amber-500 text-white border-amber-500',
  },
  {
    id: 'blocked',
    shortLabel: 'Blokir',
    icon: Ban,
    activeClass: 'bg-red-500 text-white border-red-500',
  },
];

const SCENARIO_SHORT_LABELS = {
  short: '1. Dekat',
  long_obstacle: '2. Berhalangan',
  blocked_traffic: '3. Blokir / Macet',
};

function formatNodeSummary(nodeId, graphData) {
  if (!nodeId) return { title: 'Belum dipilih', sub: 'Klik peta' };
  const id = String(nodeId);
  const node = graphData?.nodes?.[id];
  if (!node) return { title: `#${id}`, sub: '-' };
  return {
    title: node.name ? `${node.name}` : `Simpul #${id}`,
    sub: `${Number(node.lat).toFixed(4)}, ${Number(node.lon).toFixed(4)}`,
  };
}

/**
 * Panel kontrol ringkas bergaya Cartographic Clean / Tactical Interface.
 */
export default function ControlPanel({
  graphData,
  startNode,
  goalNode,
  selectedAlgorithms,
  onToggleAlgorithm,
  interactionMode,
  onChangeInteractionMode,
  trafficEdges = [],
  blockedEdges = [],
  onClearObstacles,
  activeScenarioId,
  onSelectScenario,
  animationSpeed,
  onChangeAnimationSpeed,
  onRunSearch,
  onCompareAll,
  onReset,
  isSolving = false,
}) {
  const startInfo = formatNodeSummary(startNode, graphData);
  const goalInfo = formatNodeSummary(goalNode, graphData);
  const activeAlgoId = selectedAlgorithms[0] || 'astar';
  const activeAlgoMeta = ALGORITHM_OPTIONS.find((a) => a.id === activeAlgoId);
  const activeScenario = MOCK_SCENARIOS.find((s) => s.id === activeScenarioId);
  const canRun = Boolean(startNode && goalNode && selectedAlgorithms.length > 0 && !isSolving);

  return (
    <div className="divide-y divide-slate-100 text-xs">
      {/* 1. Preset Skenario Uji Cepat */}
      <section className="px-3.5 py-2.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Skenario Uji Cepat
          </h2>
          {activeScenario && (
            <span className="text-[10px] font-medium text-slate-500 truncate max-w-[200px]">
              {activeScenario.subtitle}
            </span>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 bg-slate-100 p-0.5 rounded-md border border-slate-200/80">
          {MOCK_SCENARIOS.map((sc) => {
            const isActive = activeScenarioId === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                title={sc.subtitle}
                onClick={() => onSelectScenario(sc)}
                className={`px-2 py-1.5 rounded text-[11px] font-medium transition-all cursor-pointer truncate ${
                  isActive
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {SCENARIO_SHORT_LABELS[sc.id] || sc.title}
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Mode Interaksi Peta & Ringkasan Titik */}
      <section className="px-3.5 py-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Mode Interaksi Peta
          </h2>
          {(trafficEdges.length > 0 || blockedEdges.length > 0) && (
            <button
              type="button"
              onClick={onClearObstacles}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500 hover:text-red-600 cursor-pointer transition-colors"
            >
              <Trash2 className="w-3 h-3" />
              <span className="tabular-nums">
                Hapus ({trafficEdges.length} macet, {blockedEdges.length} blokir)
              </span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-5 gap-1">
          {INTERACTION_MODES.map((mode) => {
            const Icon = mode.icon;
            const isActive = interactionMode === mode.id;
            const badge =
              mode.id === 'traffic'
                ? trafficEdges.length
                : mode.id === 'blocked'
                ? blockedEdges.length
                : 0;

            return (
              <button
                key={mode.id}
                type="button"
                onClick={() => onChangeInteractionMode(mode.id)}
                className={`relative flex flex-col items-center justify-center gap-1 py-1.5 px-1 rounded-md border text-[10px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? mode.activeClass
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{mode.shortLabel}</span>
                {badge > 0 && (
                  <span
                    className={`absolute -top-1 -right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums ${
                      isActive
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-800 text-white'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span>Start</span>
            </div>
            <div className="mt-0.5 text-[11px] font-semibold text-slate-800 truncate">
              {startInfo.title}
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums truncate">
              {startInfo.sub}
            </div>
          </div>

          <div className="rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 min-w-0">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-red-700">
              <span className="w-1.5 h-1.5 rounded-[2px] bg-red-600 shrink-0" />
              <span>Goal</span>
            </div>
            <div className="mt-0.5 text-[11px] font-semibold text-slate-800 truncate">
              {goalInfo.title}
            </div>
            <div className="text-[10px] text-slate-500 tabular-nums truncate">
              {goalInfo.sub}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Pilihan Algoritma (Single-Select) */}
      <section className="px-3.5 py-2.5 space-y-1.5">
        <div className="flex items-center justify-between">
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Algoritma Search
          </h2>
          <span className="text-[10px] font-medium text-slate-500">
            {activeAlgoMeta?.category || 'Search'} · Pilih 1
          </span>
        </div>

        <div
          className="grid grid-cols-5 gap-1"
          role="radiogroup"
          aria-label="Pilih 1 algoritma search"
        >
          {ALGORITHM_OPTIONS.map((algo) => {
            const checked = activeAlgoId === algo.id;
            return (
              <button
                key={algo.id}
                type="button"
                role="radio"
                aria-checked={checked}
                title={algo.hint}
                onClick={() => onToggleAlgorithm(algo.id)}
                className={`py-1.5 px-1 rounded-md border text-[11px] font-semibold transition-colors cursor-pointer text-center truncate ${
                  checked
                    ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                {algo.shortLabel}
              </button>
            );
          })}
        </div>

        {activeAlgoMeta && (
          <p className="text-[11px] text-slate-500 leading-snug">
            <span className="font-semibold text-slate-700">{activeAlgoMeta.label}:</span>{' '}
            {activeAlgoMeta.hint}
          </p>
        )}
      </section>

      {/* 4. Kecepatan Animasi & Tombol Aksi */}
      <section className="px-3.5 py-2.5 space-y-2.5">
        <div className="flex items-center gap-3">
          <label
            htmlFor="animation-speed-slider"
            className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 shrink-0"
          >
            <Gauge className="w-3.5 h-3.5 text-slate-400" />
            <span>Kecepatan</span>
          </label>
          <input
            id="animation-speed-slider"
            type="range"
            min={1}
            max={100}
            value={animationSpeed}
            onChange={(e) => onChangeAnimationSpeed(Number(e.target.value))}
            className="flex-1 h-1.5 bg-slate-200 rounded-lg appearance-none cursor-pointer accent-blue-600"
          />
          <span className="text-[11px] font-semibold text-slate-700 tabular-nums w-8 text-right">
            {animationSpeed}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!canRun}
            onClick={onRunSearch}
            className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold transition-colors ${
              canRun
                ? 'bg-blue-600 text-white hover:bg-blue-700 cursor-pointer shadow-xs'
                : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isSolving ? 'Memproses...' : 'Jalankan Pencarian'}</span>
          </button>

          <button
            type="button"
            disabled={!canRun || !onCompareAll}
            onClick={onCompareAll}
            title="Jalankan kelima algoritma sekaligus untuk dibandingkan"
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border text-xs font-medium transition-colors ${
              canRun && onCompareAll
                ? 'border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 cursor-pointer'
                : 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>Bandingkan</span>
          </button>

          <button
            type="button"
            onClick={onReset}
            title="Reset hasil dan kembalikan ke kondisi awal"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-medium cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </section>
    </div>
  );
}
