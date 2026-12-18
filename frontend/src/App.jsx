// @refresh reset
import { Component, useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import MapCanvas from './map_view/MapCanvas';
import ControlPanel from './ui_dashboard/ControlPanel';
import LandingPage from './ui_dashboard/LandingPage';
import MetricsTable from './ui_dashboard/MetricsTable';
import PerformanceCharts from './ui_dashboard/PerformanceCharts';
import {
  ALGORITHM_OPTIONS,
  MOCK_GRAPH,
  MOCK_SCENARIOS,
  MOCK_SOLVE_RESPONSE,
  solveMockGraph,
} from './ui_dashboard/mockData';

class MapErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="h-full w-full flex items-center justify-center bg-slate-100 p-6">
          <div className="max-w-md rounded-md border border-red-200 bg-white p-4 text-xs text-slate-700 shadow-sm">
            <div className="font-semibold text-red-600 mb-1">
              Gagal merender komponen peta
            </div>
            <pre className="whitespace-pre-wrap text-[11px] text-slate-600 bg-slate-50 p-2 rounded border border-slate-200">
              {String(this.state.error?.message || this.state.error)}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const DEFAULT_SCENARIO = MOCK_SCENARIOS[1]; // Skenario 2: Rute Jauh Berhalangan

function canonicalEdgeKey(edge) {
  if (!edge) return '';
  const u = String(Array.isArray(edge) ? edge[0] : edge.u);
  const v = String(Array.isArray(edge) ? edge[1] : edge.v);
  return u <= v ? `${u}::${v}` : `${v}::${u}`;
}

export default function App() {
  const [activeView, setActiveView] = useState(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('view');
      if (param === 'simulator') return 'simulator';
    }
    return 'landing';
  }); // 'landing' | 'simulator'
  const [graphData, setGraphData] = useState(MOCK_GRAPH);
  const [backendStatus, setBackendStatus] = useState('demo'); // 'demo' | 'live' | 'checking'
  const [statusNotice, setStatusNotice] = useState(null);

  const [activeScenarioId, setActiveScenarioId] = useState(DEFAULT_SCENARIO.id);
  const [startNode, setStartNode] = useState(DEFAULT_SCENARIO.startNode);
  const [goalNode, setGoalNode] = useState(DEFAULT_SCENARIO.goalNode);
  const [selectedAlgorithms, setSelectedAlgorithms] = useState(['astar']);
  const [interactionMode, setInteractionMode] = useState('start');
  const [trafficEdges, setTrafficEdges] = useState(DEFAULT_SCENARIO.trafficEdges);
  const [blockedEdges, setBlockedEdges] = useState(DEFAULT_SCENARIO.blockedEdges);
  const [animationSpeed, setAnimationSpeed] = useState(50);

  const [solveResults, setSolveResults] = useState(() => ({
    results: (MOCK_SOLVE_RESPONSE?.results || []).filter(
      (r) => r.algorithm === 'astar'
    ),
  }));
  const [activeAlgorithm, setActiveAlgorithm] = useState('astar');
  const [replayToken, setReplayToken] = useState(1);
  const [isSolving, setIsSolving] = useState(false);

  // Cek ketersediaan backend (/api/graph & /api/health) saat inisialisasi
  useEffect(() => {
    let cancelled = false;

    async function probeBackend() {
      setBackendStatus('checking');
      try {
        const graphRes = await fetch('/api/graph');
        if (!cancelled && graphRes.ok) {
          const payload = await graphRes.json();
          if (payload && (payload.nodes || Object.keys(payload).length > 0)) {
            setGraphData(payload);
            setBackendStatus('live');
            return;
          }
        }
      } catch {
        // Abaikan; cek /api/health sebagai fallback
      }

      try {
        const healthRes = await fetch('/api/health');
        if (!cancelled && healthRes.ok) {
          const health = await healthRes.json();
          if (health?.graph_loaded) {
            setBackendStatus('live');
            return;
          }
        }
      } catch {
        // Backend belum aktif, tetap gunakan mockData.js
      }

      if (!cancelled) {
        setBackendStatus('demo');
      }
    }

    probeBackend();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleToggleAlgorithm = useCallback((algoId) => {
    setSelectedAlgorithms([algoId]);
  }, []);

  const handleToggleTrafficEdge = useCallback((edge) => {
    const key = canonicalEdgeKey(edge);
    setActiveScenarioId(null);
    setTrafficEdges((prev) =>
      prev.some((e) => canonicalEdgeKey(e) === key)
        ? prev.filter((e) => canonicalEdgeKey(e) !== key)
        : [...prev, [String(edge[0]), String(edge[1])]]
    );
    // Pastikan tidak tumpang tindih dengan blockedEdges
    setBlockedEdges((prev) => prev.filter((e) => canonicalEdgeKey(e) !== key));
  }, []);

  const handleToggleBlockedEdge = useCallback((edge) => {
    const key = canonicalEdgeKey(edge);
    setActiveScenarioId(null);
    setBlockedEdges((prev) =>
      prev.some((e) => canonicalEdgeKey(e) === key)
        ? prev.filter((e) => canonicalEdgeKey(e) !== key)
        : [...prev, [String(edge[0]), String(edge[1])]]
    );
    // Pastikan tidak tumpang tindih dengan trafficEdges
    setTrafficEdges((prev) => prev.filter((e) => canonicalEdgeKey(e) !== key));
  }, []);

  const executeSolve = useCallback(
    async ({
      start = startNode,
      goal = goalNode,
      algorithms = selectedAlgorithms,
      traffic = trafficEdges,
      blocked = blockedEdges,
    }) => {
      if (!start || !goal || algorithms.length === 0) return;
      setIsSolving(true);
      setStatusNotice(null);

      const pickPreferredAlgo = (resultsList) => {
        if (!Array.isArray(resultsList) || resultsList.length === 0) return null;
        // Pertahankan algoritma yang dipilih pengguna (mis. saat "Bandingkan" semua)
        const chosen = selectedAlgorithms[0];
        if (chosen && resultsList.some((r) => r.algorithm === chosen)) return chosen;
        if (algorithms.includes('astar')) return 'astar';
        return resultsList[0].algorithm;
      };

      if (backendStatus === 'live') {
        try {
          const sCoord = graphData?.nodes?.[String(start)];
          const gCoord = graphData?.nodes?.[String(goal)];

          const primaryPayload =
            sCoord && gCoord
              ? {
                  start: { lat: sCoord.lat, lon: sCoord.lon },
                  goal: { lat: gCoord.lat, lon: gCoord.lon },
                  algorithms,
                  traffic_overrides: traffic.map(([u, v]) => ({
                    u: String(u),
                    v: String(v),
                    multiplier: 5.0,
                  })),
                  blocked_edges: blocked.map(([u, v]) => [String(u), String(v)]),
                }
              : {
                  start_node: Number(start) || start,
                  goal_node: Number(goal) || goal,
                  algorithms,
                  traffic_edges: traffic,
                  blocked_edges: blocked,
                };

          let res = await fetch('/api/solve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(primaryPayload),
          });

          // Fallback kompatibilitas jika endpoint backend memakai kontrak start_node/traffic_edges
          if (res.status === 422 && sCoord && gCoord) {
            res = await fetch('/api/solve', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                start_node: Number(start) || start,
                goal_node: Number(goal) || goal,
                algorithms,
                traffic_edges: traffic,
                blocked_edges: blocked,
              }),
            });
          }

          if (res.ok) {
            const data = await res.json();
            const list = Array.isArray(data) ? data : data?.results || [];
            setSolveResults(data);
            setActiveAlgorithm(pickPreferredAlgo(list));
            setReplayToken((t) => t + 1);
            setIsSolving(false);
            return;
          }

          throw new Error(`HTTP ${res.status}`);
        } catch (err) {
          setStatusNotice(
            `Backend gagal merespons (${err.message}); beralih ke simulasi lokal.`
          );
          setBackendStatus('demo');
        }
      }

      // Simulasi lokal dengan mockData.js
      const mockResponse = solveMockGraph({
        graph: graphData,
        startNode: start,
        goalNode: goal,
        algorithms,
        trafficEdges: traffic,
        blockedEdges: blocked,
      });

      setSolveResults(mockResponse);
      setActiveAlgorithm(pickPreferredAlgo(mockResponse.results));
      setReplayToken((t) => t + 1);
      setIsSolving(false);
    },
    [
      backendStatus,
      blockedEdges,
      graphData,
      goalNode,
      selectedAlgorithms,
      startNode,
      trafficEdges,
    ]
  );

  const handleSelectScenario = useCallback(
    (scenario) => {
      const targetAlgorithms =
        selectedAlgorithms.length > 0 ? [selectedAlgorithms[0]] : ['astar'];
      setActiveScenarioId(scenario.id);
      setStartNode(scenario.startNode);
      setGoalNode(scenario.goalNode);
      setTrafficEdges(scenario.trafficEdges);
      setBlockedEdges(scenario.blockedEdges);
      setSelectedAlgorithms(targetAlgorithms);
      executeSolve({
        start: scenario.startNode,
        goal: scenario.goalNode,
        algorithms: targetAlgorithms,
        traffic: scenario.trafficEdges,
        blocked: scenario.blockedEdges,
      });
    },
    [executeSolve, selectedAlgorithms]
  );

  // Jalankan kelima algoritma sekaligus; algoritma terpilih tetap menjadi yang dianimasikan
  const handleCompareAll = useCallback(() => {
    const allAlgos = ALGORITHM_OPTIONS.map((a) => a.id);
    executeSolve({ algorithms: allAlgos });
  }, [executeSolve]);

  const handleReset = useCallback(() => {
    setActiveScenarioId(null);
    setTrafficEdges([]);
    setBlockedEdges([]);
    setSolveResults([]);
    setActiveAlgorithm(null);
    setStatusNotice(null);
    setInteractionMode('start');
  }, []);

  const handleSelectResultRow = useCallback((algoId) => {
    setActiveAlgorithm(algoId);
    setReplayToken((t) => t + 1);
  }, []);

  const handleEnterSimulator = useCallback(() => {
    setActiveView('simulator');
    setReplayToken((t) => t + 1);
  }, []);

  const resultsList = Array.isArray(solveResults)
    ? solveResults
    : solveResults?.results || [];

  if (activeView === 'landing') {
    return (
      <LandingPage
        backendStatus={backendStatus}
        onEnterSimulator={handleEnterSimulator}
      />
    );
  }

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col lg:flex-row bg-slate-50 text-slate-900">
      {/* Sidebar Kiri: Kontrol & Tabel Perbandingan Metrik */}
      <aside className="w-full lg:w-[400px] xl:w-[430px] shrink-0 h-[46vh] lg:h-full border-b lg:border-b-0 lg:border-r border-slate-200 bg-white flex flex-col overflow-hidden z-20">
        <header className="px-3.5 py-2 border-b border-slate-200 flex items-center justify-between gap-2 shrink-0 bg-white">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('landing')}
              title="Kembali ke Halaman Beranda"
              className="w-7 h-7 rounded-md border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-900 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>

            <div className="w-7 h-7 rounded-md border border-slate-200 bg-slate-900 text-white flex items-center justify-center shrink-0">
              <svg className="w-4 h-4" viewBox="0 0 18 18" fill="none">
                <circle cx="4" cy="14" r="2" fill="#10b981" />
                <rect x="12" y="2.5" width="3.5" height="3.5" rx="0.8" fill="#ef4444" />
                <path
                  d="M5.5 12.5L8.5 8.5L11 9.5L13 5.5"
                  stroke="#ffffff"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </div>

            <div className="min-w-0">
              <h1 className="text-sm font-bold tracking-tight text-slate-900 truncate leading-none">
                <span style={{ fontFamily: "'Poppins', sans-serif" }}>path</span>
                <span
                  style={{ fontFamily: "'Symphony', cursive, serif" }}
                  className="font-normal text-blue-600 text-[1.18em] ml-0.5"
                >
                  finder
                </span>
              </h1>
              <p className="text-[10px] text-slate-500 truncate mt-0.5">
                Simulator Rute &amp; AI Search
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[10px] font-medium shrink-0 ${
              backendStatus === 'live'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                backendStatus === 'live'
                  ? 'bg-emerald-500'
                  : backendStatus === 'checking'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-400'
              }`}
            />
            <span>
              {backendStatus === 'live'
                ? 'Backend Live'
                : backendStatus === 'checking'
                ? 'Memeriksa API'
                : 'Mode Demo'}
            </span>
          </span>
        </header>

        {statusNotice && (
          <div className="px-3.5 py-1.5 bg-amber-50 border-b border-amber-200 text-[11px] text-amber-800 shrink-0">
            {statusNotice}
          </div>
        )}

        <div className="flex-1 overflow-y-auto tactical-scroll divide-y divide-slate-100">
          <ControlPanel
            graphData={graphData}
            startNode={startNode}
            goalNode={goalNode}
            selectedAlgorithms={selectedAlgorithms}
            onToggleAlgorithm={handleToggleAlgorithm}
            interactionMode={interactionMode}
            onChangeInteractionMode={setInteractionMode}
            trafficEdges={trafficEdges}
            blockedEdges={blockedEdges}
            onClearObstacles={() => {
              setActiveScenarioId(null);
              setTrafficEdges([]);
              setBlockedEdges([]);
            }}
            activeScenarioId={activeScenarioId}
            onSelectScenario={handleSelectScenario}
            animationSpeed={animationSpeed}
            onChangeAnimationSpeed={setAnimationSpeed}
            onRunSearch={() => executeSolve({})}
            onCompareAll={handleCompareAll}
            onReset={handleReset}
            isSolving={isSolving}
          />

          <MetricsTable
            results={resultsList}
            activeAlgorithm={activeAlgorithm}
            onSelectAlgorithm={handleSelectResultRow}
          />

          <PerformanceCharts
            results={resultsList}
            activeAlgorithm={activeAlgorithm}
            onSelectAlgorithm={handleSelectResultRow}
          />
        </div>
      </aside>

      {/* Viewport Peta Penuh */}
      <main className="flex-1 min-w-0 min-h-0 relative">
        <div className="absolute inset-0">
          <MapErrorBoundary>
            <MapCanvas
              graphData={graphData}
              startNode={startNode}
              goalNode={goalNode}
              onSelectStart={(nodeId) => {
                setActiveScenarioId(null);
                setStartNode(nodeId);
              }}
              onSelectGoal={(nodeId) => {
                setActiveScenarioId(null);
                setGoalNode(nodeId);
              }}
              interactionMode={interactionMode}
              trafficEdges={trafficEdges}
              blockedEdges={blockedEdges}
              onToggleTrafficEdge={handleToggleTrafficEdge}
              onToggleBlockedEdge={handleToggleBlockedEdge}
              solveResults={solveResults}
              activeAlgorithm={activeAlgorithm}
              animationSpeed={animationSpeed}
              replayToken={replayToken}
            />
          </MapErrorBoundary>
        </div>
      </main>
    </div>
  );
}
