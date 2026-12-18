import { useState } from 'react';
import { ALGORITHM_OPTIONS } from './mockData';

const ALGO_MAP = Object.fromEntries(ALGORITHM_OPTIONS.map((a) => [a.id, a]));

const METRICS = [
  {
    id: 'time',
    label: 'Waktu',
    unit: 'ms',
    accessor: (r) => Number(r.execution_time_ms),
    decimals: 2,
    note: 'Waktu eksekusi algoritma (lebih kecil lebih baik)',
  },
  {
    id: 'nodes',
    label: 'Simpul',
    unit: '',
    accessor: (r) => Number(r.nodes_explored),
    decimals: 0,
    note: 'Jumlah simpul yang dieksplorasi (lebih kecil lebih baik)',
  },
  {
    id: 'cost',
    label: 'Cost',
    unit: '',
    accessor: (r) => Number(r.total_cost),
    decimals: 0,
    note: 'Total biaya rute, termasuk macet (lebih kecil lebih baik)',
    onlyFound: true,
  },
];

function fmt(value, decimals) {
  return Number(value).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Grafik batang horizontal perbandingan kinerja antar algoritma.
 * Dibangun dengan HTML/CSS murni (tanpa pustaka chart tambahan).
 * Batang terbaik (nilai terkecil) ditandai dengan warna biru; lainnya abu-abu.
 */
export default function PerformanceCharts({
  results = [],
  activeAlgorithm = null,
  onSelectAlgorithm,
}) {
  const [metricId, setMetricId] = useState('time');
  const metric = METRICS.find((m) => m.id === metricId) || METRICS[0];

  // Grafik hanya bermakna bila ada >= 2 algoritma untuk dibandingkan
  if (!Array.isArray(results) || results.length < 2) return null;

  const rows = results
    .filter((r) => (metric.onlyFound ? r.found : true))
    .map((r) => ({
      id: String(r.algorithm || '').toLowerCase(),
      value: metric.accessor(r),
    }))
    .filter((r) => Number.isFinite(r.value));

  const max = rows.length ? Math.max(...rows.map((r) => r.value)) : 0;
  const min = rows.length ? Math.min(...rows.map((r) => r.value)) : 0;
  const skipped = results.length - rows.length;

  return (
    <section className="px-3.5 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Grafik Perbandingan
        </h2>

        <div
          className="inline-flex bg-slate-100 p-0.5 rounded-md border border-slate-200/80"
          role="tablist"
          aria-label="Pilih metrik grafik"
        >
          {METRICS.map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={m.id === metricId}
              onClick={() => setMetricId(m.id)}
              className={`px-2 py-0.5 rounded text-[10px] font-medium cursor-pointer transition-all ${
                m.id === metricId
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      <ul className="space-y-1" aria-label={metric.note}>
        {rows.map((row) => {
          const meta = ALGO_MAP[row.id];
          const isBest = row.value === min;
          const isActive =
            activeAlgorithm && String(activeAlgorithm).toLowerCase() === row.id;
          // Lebar minimum 2% agar nilai 0 / sangat kecil tetap terlihat
          const pct = max > 0 ? Math.max((row.value / max) * 100, 2) : 2;

          return (
            <li key={row.id}>
              <button
                type="button"
                onClick={() => onSelectAlgorithm?.(row.id)}
                title="Klik untuk memutar ulang animasi di peta"
                className={`w-full flex items-center gap-2 rounded px-1 py-0.5 cursor-pointer transition-colors ${
                  isActive ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                }`}
              >
                <span className="w-11 shrink-0 text-left text-[11px] font-semibold text-slate-800">
                  {meta ? meta.shortLabel : row.id.toUpperCase()}
                </span>
                <span className="flex-1 h-3 rounded-sm bg-slate-100 overflow-hidden">
                  <span
                    className={`block h-full rounded-sm transition-[width] duration-500 ${
                      isBest ? 'bg-blue-600' : 'bg-slate-400'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </span>
                <span
                  className={`w-[72px] shrink-0 text-right text-[11px] tabular-nums ${
                    isBest ? 'font-semibold text-blue-700' : 'text-slate-600'
                  }`}
                >
                  {fmt(row.value, metric.decimals)}
                  {metric.unit ? ` ${metric.unit}` : ''}
                </span>
              </button>
            </li>
          );
        })}
      </ul>

      <p className="text-[10px] text-slate-400 leading-snug">
        {metric.note}. Batang biru = terbaik.
        {skipped > 0 && ` ${skipped} algoritma tidak menemukan rute dan tidak ditampilkan.`}
      </p>
    </section>
  );
}
