import { RotateCw } from 'lucide-react';
import { ALGORITHM_OPTIONS } from './mockData';

const ALGO_MAP = Object.fromEntries(
  ALGORITHM_OPTIONS.map((item) => [item.id, item])
);

function formatNumber(val, decimals = 1) {
  if (!Number.isFinite(Number(val))) return '-';
  return Number(val).toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

/**
 * Tabel ringkasan & perbandingan kinerja algoritma pencarian rute.
 * Klik baris untuk memutar ulang animasi eksplorasi & mobil 3D di peta.
 */
export default function MetricsTable({
  results = [],
  activeAlgorithm = null,
  onSelectAlgorithm,
}) {
  const foundResults = results.filter((r) => r.found);

  const minTime = foundResults.length
    ? Math.min(...foundResults.map((r) => Number(r.execution_time_ms)))
    : null;
  const minNodes = foundResults.length
    ? Math.min(...foundResults.map((r) => Number(r.nodes_explored)))
    : null;
  const minCost = foundResults.length
    ? Math.min(...foundResults.map((r) => Number(r.total_cost)))
    : null;

  return (
    <section className="px-3.5 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Hasil &amp; Metrik Kinerja
        </h2>
        {results.length > 0 && (
          <span className="text-[10px] text-slate-400">
            Klik baris untuk putar ulang
          </span>
        )}
      </div>

      {results.length === 0 ? (
        <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-3 py-4 text-center text-[11px] text-slate-500">
          Pilih algoritma lalu klik{' '}
          <span className="font-semibold text-slate-700">Jalankan Pencarian</span>{' '}
          untuk melihat metrik &amp; rute di peta.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-md border border-slate-200 bg-white">
          <table className="w-full border-collapse text-left text-[11px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-1.5 pl-2.5 pr-1.5">Algo</th>
                <th className="py-1.5 px-1.5">Status</th>
                <th className="py-1.5 px-1.5 text-right">Time</th>
                <th className="py-1.5 px-1.5 text-right">Nodes</th>
                <th className="py-1.5 px-1.5 text-right">Jarak</th>
                <th className="py-1.5 pl-1.5 pr-2.5 text-right">Cost</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {results.map((row) => {
                const algoId = String(row.algorithm || '').toLowerCase();
                const meta = ALGO_MAP[algoId];
                const isActive =
                  activeAlgorithm &&
                  String(activeAlgorithm).toLowerCase() === algoId;

                const isFastest =
                  row.found &&
                  minTime !== null &&
                  Number(row.execution_time_ms) === minTime;
                const isFewestNodes =
                  row.found &&
                  minNodes !== null &&
                  Number(row.nodes_explored) === minNodes;
                const isLowestCost =
                  row.found &&
                  minCost !== null &&
                  Math.abs(Number(row.total_cost) - minCost) < 0.05;

                return (
                  <tr
                    key={algoId}
                    onClick={() => onSelectAlgorithm?.(algoId)}
                    title="Klik untuk memutar ulang animasi di peta"
                    className={`cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-blue-50/80 text-slate-900'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <td className="py-2 pl-2.5 pr-1.5 whitespace-nowrap">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`w-1 h-3.5 rounded-full shrink-0 ${
                            isActive ? 'bg-blue-600' : 'bg-transparent'
                          }`}
                        />
                        <span className="font-semibold text-slate-900">
                          {meta ? meta.shortLabel : algoId.toUpperCase()}
                        </span>
                        {isActive && (
                          <RotateCw className="w-2.5 h-2.5 text-blue-600 shrink-0" />
                        )}
                      </div>
                    </td>

                    <td className="py-2 px-1.5 whitespace-nowrap">
                      {row.found ? (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[10px] font-medium">
                          Found
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-red-50 text-red-700 border border-red-200/80 text-[10px] font-medium">
                          Not Found
                        </span>
                      )}
                    </td>

                    <td
                      className={`py-2 px-1.5 text-right whitespace-nowrap ${
                        isFastest
                          ? 'font-semibold text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {formatNumber(row.execution_time_ms, 2)} ms
                    </td>

                    <td
                      className={`py-2 px-1.5 text-right whitespace-nowrap ${
                        isFewestNodes
                          ? 'font-semibold text-emerald-700'
                          : 'text-slate-600'
                      }`}
                    >
                      {Number(row.nodes_explored).toLocaleString('id-ID')}
                    </td>

                    <td className="py-2 px-1.5 text-right whitespace-nowrap text-slate-600">
                      {row.found ? `${formatNumber(row.total_distance_m, 0)} m` : '-'}
                    </td>

                    <td
                      className={`py-2 pl-1.5 pr-2.5 text-right whitespace-nowrap ${
                        isLowestCost
                          ? 'font-semibold text-blue-700'
                          : 'text-slate-700'
                      }`}
                    >
                      {row.found ? formatNumber(row.total_cost, 0) : '-'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
