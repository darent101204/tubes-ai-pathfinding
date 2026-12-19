import {
  AlertTriangle,
  CircleDot,
  Construction,
  Gauge,
  Move,
  Navigation,
  Play,
  RotateCcw,
  Route,
  ShieldAlert,
} from 'lucide-react';
import MetricsTable from './MetricsTable';
import {
  ALGORITHM_COLORS,
  ALGORITHM_OPTIONS,
  MOCK_SCENARIOS,
} from './mockData';

function GmapsPinIcon({ className = 'w-3.5 h-3.5' }) {
  return (
    <svg className={className} viewBox="0 0 16 16" fill="none">
      <path
        d="M8 1.5C5.24 1.5 3 3.74 3 6.5C3 10.1 7.2 14.1 7.72 14.58C7.88 14.72 8.12 14.72 8.28 14.58C8.8 14.1 13 10.1 13 6.5C13 3.74 10.76 1.5 8 1.5Z"
        fill="#EA4335"
      />
      <circle cx="8" cy="6.5" r="2.1" fill="#ffffff" />
    </svg>
  );
}

const SCENARIO_TILES = [
  { id: 'short', label: 'Dekat', icon: Navigation },
  { id: 'long_obstacle', label: 'Berhalangan', icon: Route },
  { id: 'blocked_traffic', label: 'Blokir / Macet', icon: ShieldAlert },
];

const INTERACTION_TILES = [
  {
    id: 'normal',
    label: 'Geser',
    icon: Move,
    iconColorLight: 'text-slate-600',
    iconColorDark: 'text-zinc-300',
    activeLight: 'bg-indigo-50/80 border-indigo-300 text-indigo-700',
    activeDark: 'bg-indigo-950/70 border-indigo-700 text-indigo-300',
  },
  {
    id: 'start',
    label: 'Start',
    icon: CircleDot,
    iconColorLight: 'text-emerald-600',
    iconColorDark: 'text-emerald-400',
    activeLight: 'bg-emerald-50/80 border-emerald-300 text-emerald-700',
    activeDark: 'bg-emerald-950/70 border-emerald-700 text-emerald-300',
  },
  {
    id: 'goal',
    label: 'Goal',
    icon: GmapsPinIcon,
    iconColorLight: '',
    iconColorDark: '',
    activeLight: 'bg-rose-50/80 border-rose-300 text-rose-700',
    activeDark: 'bg-rose-950/70 border-rose-700 text-rose-300',
  },
  {
    id: 'traffic',
    label: 'Macet',
    icon: AlertTriangle,
    iconColorLight: 'text-amber-500',
    iconColorDark: 'text-amber-400',
    activeLight: 'bg-amber-50/80 border-amber-300 text-amber-700',
    activeDark: 'bg-amber-950/70 border-amber-700 text-amber-300',
  },
  {
    id: 'blocked',
    label: 'Blokir',
    icon: Construction,
    iconColorLight: 'text-red-500',
    iconColorDark: 'text-red-400',
    activeLight: 'bg-red-50/80 border-red-300 text-red-700',
    activeDark: 'bg-red-950/70 border-red-700 text-red-300',
  },
];

function formatNodeSummary(nodeRef, graphData) {
  if (!nodeRef) {
    return { title: 'Belum dipilih', sub: 'Klik jalan/persimpangan pada peta' };
  }

  // Dukungan titik snap presisi di ruas jalan ({ id, lat, lon, name, snapEdge })
  if (typeof nodeRef === 'object' && Number.isFinite(Number(nodeRef.lat))) {
    return {
      title: nodeRef.name || 'Titik Ruas Jalan',
      sub: `${Number(nodeRef.lat).toFixed(5)}, ${Number(nodeRef.lon).toFixed(5)}`,
    };
  }

  const id = String(nodeRef);
  const node = graphData?.nodes?.[id];
  if (!node) return { title: `Simpul #${id}`, sub: '-' };
  return {
    title: node.name ? `${node.name}` : `Simpul #${id}`,
    sub: `${Number(node.lat).toFixed(5)}, ${Number(node.lon).toFixed(5)}`,
  };
}

/**
 * Panel Kontrol Simulasi bergaya Kartu Modern di Sisi Kiri.
 * Mendukung tema Terang & Gelap (sinkron dengan basemap Peta).
 */
export default function ControlPanel({
  graphData,
  startNode,
  goalNode,
  selectedAlgorithms = ['astar'],
  onToggleAlgorithm,
  interactionMode,
  onChangeInteractionMode,
  trafficEdges = [],
  blockedEdges = [],
  onClearObstacles,
  activeScenarioId,
  onSelectScenario,
  animationSpeed = 50,
  onChangeAnimationSpeed,
  onRunSearch,
  onCompareAll,
  onReset,
  isSolving = false,
  results = [],
  activeAlgorithm = null,
  onSelectResultRow,
  isDark = false,
}) {
  const startInfo = formatNodeSummary(startNode, graphData);
  const goalInfo = formatNodeSummary(goalNode, graphData);
  const currentAlgo = selectedAlgorithms[0] || activeAlgorithm || 'astar';

  const cardClass = isDark
    ? 'border-zinc-800 bg-zinc-900/95 text-zinc-100'
    : 'border-slate-200/90 bg-white text-slate-900';
  const headingClass = isDark ? 'text-zinc-400' : 'text-slate-400';

  return (
    <div className="p-3 space-y-3 text-xs">
      {/* 1. Skenario Uji Cepat */}
      <section className={`rounded-2xl border p-3 space-y-2 shadow-2xs transition-colors ${cardClass}`}>
        <h3 className={`text-[10px] font-semibold uppercase tracking-wider ${headingClass}`}>
          Skenario Uji Cepat
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {SCENARIO_TILES.map((tile) => {
            const Icon = tile.icon;
            const scenarioObj = MOCK_SCENARIOS.find((s) => s.id === tile.id);
            const isActive = activeScenarioId === tile.id;
            return (
              <button
                key={tile.id}
                type="button"
                title={scenarioObj?.subtitle}
                onClick={() => scenarioObj && onSelectScenario(scenarioObj)}
                className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-1.5 rounded-xl border text-[11px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? isDark
                      ? 'bg-blue-950/70 border-blue-700 text-blue-300 font-semibold'
                      : 'bg-indigo-50/80 border-indigo-300 text-indigo-700 font-semibold'
                    : isDark
                    ? 'bg-zinc-950/60 border-zinc-800 text-zinc-300 hover:bg-zinc-800 hover:border-zinc-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-full">{tile.label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 2. Interaksi Peta */}
      <section className={`rounded-2xl border p-3 space-y-2 shadow-2xs transition-colors ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={`text-[10px] font-semibold uppercase tracking-wider ${headingClass}`}>
            Interaksi Peta
          </h3>
          {(trafficEdges.length > 0 || blockedEdges.length > 0) && (
            <button
              type="button"
              onClick={onClearObstacles}
              className={`text-[10px] font-medium cursor-pointer transition-colors tabular-nums ${
                isDark
                  ? 'text-zinc-400 hover:text-red-400'
                  : 'text-slate-500 hover:text-red-600'
              }`}
            >
              Hapus ({trafficEdges.length} macet, {blockedEdges.length} blokir)
            </button>
          )}
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          {INTERACTION_TILES.map((tile) => {
            const Icon = tile.icon;
            const isActive = interactionMode === tile.id;
            const badge =
              tile.id === 'traffic'
                ? trafficEdges.length
                : tile.id === 'blocked'
                ? blockedEdges.length
                : 0;

            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => onChangeInteractionMode(tile.id)}
                className={`relative flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-[10px] font-medium transition-colors cursor-pointer ${
                  isActive
                    ? isDark
                      ? tile.activeDark
                      : tile.activeLight
                    : isDark
                    ? 'bg-zinc-950/60 border-zinc-800 text-zinc-300 hover:bg-zinc-800 hover:border-zinc-700'
                    : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50 hover:border-slate-300'
                }`}
              >
                <Icon
                  className={`w-3.5 h-3.5 ${
                    isActive ? '' : isDark ? tile.iconColorDark : tile.iconColorLight
                  }`}
                />
                <span>{tile.label}</span>
                {badge > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold flex items-center justify-center tabular-nums shadow-xs ${
                      isDark ? 'bg-zinc-200 text-zinc-950' : 'bg-slate-800 text-white'
                    }`}
                  >
                    {badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. Titik Rute */}
      <section className={`rounded-2xl border p-3 space-y-2 shadow-2xs transition-colors ${cardClass}`}>
        <h3 className={`text-[10px] font-semibold uppercase tracking-wider ${headingClass}`}>
          Titik Rute
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2">
          <div
            className={`rounded-xl border px-3 py-2 ${
              isDark
                ? 'border-zinc-800 bg-zinc-950/70'
                : 'border-slate-200/80 bg-slate-50/60'
            }`}
          >
            <div
              className={`flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider ${
                isDark ? 'text-emerald-400' : 'text-emerald-700'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              <span>Start</span>
            </div>
            <div
              className={`mt-0.5 text-xs font-semibold truncate ${
                isDark ? 'text-zinc-100' : 'text-slate-900'
              }`}
            >
              {startInfo.title}
            </div>
            <div
              className={`text-[11px] tabular-nums mt-0.5 ${
                isDark ? 'text-zinc-400' : 'text-slate-400'
              }`}
            >
              {startInfo.sub}
            </div>
          </div>

          <div
            className={`rounded-xl border px-3 py-2 ${
              isDark
                ? 'border-zinc-800 bg-zinc-950/70'
                : 'border-slate-200/80 bg-slate-50/60'
            }`}
          >
            <div
              className={`flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider ${
                isDark ? 'text-rose-400' : 'text-rose-700'
              }`}
            >
              <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
              <span>Goal</span>
            </div>
            <div
              className={`mt-0.5 text-xs font-semibold truncate ${
                isDark ? 'text-zinc-100' : 'text-slate-900'
              }`}
            >
              {goalInfo.title}
            </div>
            <div
              className={`text-[11px] tabular-nums mt-0.5 ${
                isDark ? 'text-zinc-400' : 'text-slate-400'
              }`}
            >
              {goalInfo.sub}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Algoritma & Eksekusi */}
      <section className={`rounded-2xl border p-3 space-y-3 shadow-2xs transition-colors ${cardClass}`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={`text-[10px] font-semibold uppercase tracking-wider ${headingClass}`}>
            Algoritma Fokus (Animasi)
          </h3>
          <span className={`text-[10px] font-medium ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
            Semua rute tampil di peta
          </span>
        </div>

        <div
          className={`grid grid-cols-5 gap-1 rounded-xl p-1 ${
            isDark ? 'bg-zinc-950/80 border border-zinc-800' : 'bg-slate-100/90'
          }`}
        >
          {ALGORITHM_OPTIONS.map((algo) => {
            const active = currentAlgo === algo.id;
            const c = ALGORITHM_COLORS[algo.id] || ALGORITHM_COLORS.astar;
            return (
              <button
                key={algo.id}
                type="button"
                title={`${algo.label} — ${algo.hint}`}
                onClick={() => onToggleAlgorithm?.(algo.id)}
                className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer flex items-center justify-center gap-1 ${
                  active
                    ? isDark
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-slate-900 text-white shadow-xs'
                    : isDark
                    ? 'text-zinc-300 hover:text-white hover:bg-zinc-800'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: active
                      ? '#ffffff'
                      : isDark
                      ? c.strokeDark
                      : c.stroke,
                  }}
                />
                <span>{algo.shortLabel}</span>
              </button>
            );
          })}
        </div>

        <div
          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-xl border ${
            isDark
              ? 'border-zinc-800 bg-zinc-950/70'
              : 'border-slate-200/80 bg-slate-50/70'
          }`}
        >
          <Gauge className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-zinc-400' : 'text-slate-400'}`} />
          <span className={`text-[11px] shrink-0 ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
            Kecepatan
          </span>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={animationSpeed}
            onChange={(e) => onChangeAnimationSpeed?.(Number(e.target.value))}
            aria-label="Kecepatan animasi"
            className={`flex-1 cursor-pointer h-1.5 ${
              isDark ? 'accent-blue-500' : 'accent-slate-900'
            }`}
          />
          <span
            className={`text-[11px] font-semibold tabular-nums w-8 text-right ${
              isDark ? 'text-zinc-200' : 'text-slate-700'
            }`}
          >
            {animationSpeed}%
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRunSearch}
            disabled={isSolving || !startNode || !goalNode}
            className={`flex-1 flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-white text-xs font-semibold transition-colors cursor-pointer disabled:cursor-not-allowed shadow-xs ${
              isDark
                ? 'bg-blue-600 hover:bg-blue-500 disabled:bg-zinc-800 disabled:text-zinc-500'
                : 'bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isSolving ? 'Menghitung Rute...' : 'Jalankan Pencarian'}</span>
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
            className={`px-3.5 py-2.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
              isDark
                ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-200'
                : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
            }`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>
        </div>
      </section>

      {/* 5. Metrik Kinerja & Perbandingan Semua Rute */}
      <MetricsTable
        results={results}
        activeAlgorithm={activeAlgorithm}
        onSelectAlgorithm={onSelectResultRow}
        isDark={isDark}
      />
    </div>
  );
}
