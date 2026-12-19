import { RotateCw } from 'lucide-react';
import { ALGORITHM_COLORS, ALGORITHM_OPTIONS } from './mockData';

const ALGO_MAP = Object.fromEntries(
  ALGORITHM_OPTIONS.map((item) => [item.id, item])
);

function formatMetricNumber(val, decimals = 0) {
  if (!Number.isFinite(Number(val))) return '-';
  return Number(val).toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatDistanceSmart(meters, compact = false) {
  const m = Number(meters);
  if (!Number.isFinite(m)) return '-';
  if (m >= 1000) {
    const km = m / 1000;
    if (compact) {
      return `${formatMetricNumber(km, km >= 100 ? 0 : 1)} km`;
    }
    return `${formatMetricNumber(km, 1)} km`;
  }
  return `${formatMetricNumber(m, 0)} m`;
}

function formatCostSmart(cost, compact = false) {
  const c = Number(cost);
  if (!Number.isFinite(c)) return '-';
  if (compact && c >= 10000) {
    return `${formatMetricNumber(c / 1000, c >= 100000 ? 0 : 1)}k`;
  }
  return formatMetricNumber(c, 0);
}

/**
 * Kartu Metrik Kinerja & Perbandingan Seluruh Rute Algoritma di panel kiri.
 */
export default function MetricsTable({
  results = [],
  activeAlgorithm = null,
  onSelectAlgorithm,
  isDark = false,
}) {
  const activeRow =
    results.find(
      (r) =>
        activeAlgorithm &&
        String(r.algorithm || '').toLowerCase() === String(activeAlgorithm).toLowerCase()
    ) ||
    results[0] ||
    null;

  const algoId = String(activeRow?.algorithm || '').toLowerCase();
  const meta = ALGO_MAP[algoId];
  const colorMeta = ALGORITHM_COLORS[algoId] || ALGORITHM_COLORS.astar;
  const algoLabel = meta ? meta.shortLabel : algoId.toUpperCase();

  // Temukan metrik terbaik untuk penandaan ringkas
  const foundResults = results.filter((r) => r.found);
  const minTime = foundResults.length
    ? Math.min(...foundResults.map((r) => Number(r.execution_time_ms) || Infinity))
    : Infinity;
  const minCost = foundResults.length
    ? Math.min(...foundResults.map((r) => Number(r.total_cost) || Infinity))
    : Infinity;

  return (
    <section
      className={`rounded-2xl border p-3 space-y-3 shadow-2xs transition-colors ${
        isDark
          ? 'border-zinc-800 bg-zinc-900/95 text-zinc-100'
          : 'border-slate-200/90 bg-white text-slate-900'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3
          className={`text-[10px] font-semibold uppercase tracking-wider ${
            isDark ? 'text-zinc-400' : 'text-slate-400'
          }`}
        >
          Metrik Kinerja &amp; Rute
        </h3>
        {results.length > 0 && (
          <span
            className={`text-[10px] font-medium tabular-nums ${
              isDark ? 'text-zinc-400' : 'text-slate-500'
            }`}
          >
            {foundResults.length}/{results.length} rute ditemukan
          </span>
        )}
      </div>

      {!activeRow ? (
        <div
          className={`rounded-xl border border-dashed px-3 py-4 text-center text-[11px] ${
            isDark
              ? 'border-zinc-700 bg-zinc-950/60 text-zinc-400'
              : 'border-slate-200 bg-slate-50/70 text-slate-500'
          }`}
        >
          Tekan{' '}
          <span className={`font-semibold ${isDark ? 'text-zinc-200' : 'text-slate-700'}`}>
            Jalankan Pencarian
          </span>{' '}
          untuk membandingkan rute semua algoritma di peta.
        </div>
      ) : (
        <>
          {/* Kartu Detail Algoritma Aktif */}
          <div
            className={`rounded-xl border p-3 space-y-2 ${
              isDark
                ? 'border-zinc-800 bg-zinc-950/70'
                : 'border-slate-200/80 bg-slate-50/60'
            }`}
          >
            <div
              className={`flex items-center justify-between pb-2 border-b text-xs ${
                isDark ? 'border-zinc-800' : 'border-slate-200/70'
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{
                    backgroundColor: isDark ? colorMeta.strokeDark : colorMeta.stroke,
                  }}
                />
                <span className={isDark ? 'text-zinc-400' : 'text-slate-600'}>
                  <strong className={`font-bold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
                    {algoLabel}
                  </strong>{' '}
                  · Status
                </span>
              </div>
              {activeRow.found ? (
                <span className={`font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>
                  Found
                </span>
              ) : (
                <span className={`font-semibold ${isDark ? 'text-red-400' : 'text-red-600'}`}>
                  Not Found
                </span>
              )}
            </div>

            <div className="space-y-1.5 text-xs tabular-nums">
              <div className="flex items-center justify-between">
                <span className={isDark ? 'text-zinc-400' : 'text-slate-500'}>Waktu</span>
                <span className={`font-semibold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
                  {formatMetricNumber(activeRow.execution_time_ms, 2)} ms
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={isDark ? 'text-zinc-400' : 'text-slate-500'}>Simpul</span>
                <span className={`font-semibold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
                  {Number(activeRow.nodes_explored).toLocaleString('en-US')} nodes
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={isDark ? 'text-zinc-400' : 'text-slate-500'}>Jarak</span>
                <span className={`font-semibold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
                  {activeRow.found
                    ? formatDistanceSmart(activeRow.total_distance_m)
                    : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={isDark ? 'text-zinc-400' : 'text-slate-500'}>Cost</span>
                <span className={`font-semibold ${isDark ? 'text-zinc-100' : 'text-slate-900'}`}>
                  {activeRow.found
                    ? formatCostSmart(activeRow.total_cost)
                    : '-'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onSelectAlgorithm?.(algoId)}
              className={`w-full pt-2 border-t inline-flex items-center justify-center gap-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                isDark
                  ? 'border-zinc-800 text-zinc-400 hover:text-sky-400'
                  : 'border-slate-200/70 text-slate-600 hover:text-blue-600'
              }`}
            >
              <RotateCw className="w-3 h-3" />
              <span>Putar Ulang animasi {algoLabel}</span>
            </button>
          </div>

          {/* Daftar Rute Seluruh Algoritma (klik untuk sorot & animasikan) */}
          {results.length > 1 && (
            <div className="space-y-1">
              <div
                className={`text-[10px] font-semibold uppercase tracking-wider ${
                  isDark ? 'text-zinc-400' : 'text-slate-400'
                }`}
              >
                Semua Rute di Peta (Klik untuk Sorot)
              </div>
              <div
                className={`divide-y rounded-xl border overflow-hidden ${
                  isDark
                    ? 'divide-zinc-800 border-zinc-800 bg-zinc-950/70'
                    : 'divide-slate-100 border-slate-200/80 bg-white'
                }`}
              >
                {results.map((row) => {
                  const id = String(row.algorithm || '').toLowerCase();
                  const isActive = id === algoId;
                  const c = ALGORITHM_COLORS[id] || ALGORITHM_COLORS.astar;
                  const label = ALGO_MAP[id]?.shortLabel || id.toUpperCase();
                  const isBestCost =
                    row.found && Math.abs(Number(row.total_cost) - minCost) < 0.05;
                  const isBestTime =
                    row.found && Math.abs(Number(row.execution_time_ms) - minTime) < 0.005;

                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => onSelectAlgorithm?.(id)}
                      className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left text-[11px] transition-colors cursor-pointer ${
                        isActive
                          ? isDark
                            ? 'bg-blue-600 text-white'
                            : 'bg-slate-900 text-white'
                          : isDark
                          ? 'hover:bg-zinc-800/80 text-zinc-200'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-3 h-1 rounded-full shrink-0"
                          style={{
                            backgroundColor: isActive
                              ? '#ffffff'
                              : isDark
                              ? c.strokeDark
                              : c.stroke,
                          }}
                        />
                        <span className="font-semibold">{label}</span>
                        {isBestCost && (
                          <span
                            className={`px-1 py-0.2 rounded text-[9px] font-semibold ${
                              isActive
                                ? 'bg-emerald-500/20 text-emerald-200'
                                : isDark
                                ? 'bg-emerald-950 text-emerald-400'
                                : 'bg-emerald-50 text-emerald-700'
                            }`}
                          >
                            Optimal
                          </span>
                        )}
                        {!isBestCost && isBestTime && (
                          <span
                            className={`px-1 py-0.2 rounded text-[9px] font-semibold ${
                              isActive
                                ? 'bg-sky-500/20 text-sky-200'
                                : isDark
                                ? 'bg-sky-950 text-sky-400'
                                : 'bg-sky-50 text-sky-700'
                            }`}
                          >
                            Tercepat
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5 tabular-nums shrink-0">
                        {row.found ? (
                          <>
                            <span
                              className={
                                isActive
                                  ? 'text-slate-100'
                                  : isDark
                                  ? 'text-zinc-400'
                                  : 'text-slate-500'
                              }
                            >
                              {formatDistanceSmart(row.total_distance_m, true)}
                            </span>
                            <span className="font-semibold">
                              Cost {formatCostSmart(row.total_cost, true)}
                            </span>
                          </>
                        ) : (
                          <span
                            className={
                              isActive
                                ? 'text-red-200'
                                : isDark
                                ? 'text-red-400'
                                : 'text-red-600'
                            }
                          >
                            Not Found
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
