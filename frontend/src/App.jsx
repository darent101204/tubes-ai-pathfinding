// @refresh reset
import { Component, useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import MapCanvas from './map_view/MapCanvas';
import ControlPanel from './ui_dashboard/ControlPanel';
import LandingPage from './ui_dashboard/LandingPage';
import {
  ALGORITHM_OPTIONS,
  MOCK_GRAPH,
  MOCK_SCENARIOS,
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
const ALL_SOLVE_ALGORITHMS = ['bfs', 'dfs', 'ucs', 'greedy', 'astar'];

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

  const [solveResults, setSolveResults] = useState([]);
  const [activeAlgorithm, setActiveAlgorithm] = useState(null);
  const [replayToken, setReplayToken] = useState(0);
  const [isSolving, setIsSolving] = useState(false);
  const [theme, setTheme] = useState(() => {
    if (typeof window !== 'undefined') {
      const param = new URLSearchParams(window.location.search).get('theme');
      if (param === 'dark') return 'dark';
    }
    return 'light';
  }); // 'light' | 'dark'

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

  const handleToggleAlgorithm = useCallback(
    (algoId) => {
      setSelectedAlgorithms([algoId]);
      const list = Array.isArray(solveResults)
        ? solveResults
        : solveResults?.results || [];
      if (list.some((r) => String(r.algorithm || '').toLowerCase() === algoId)) {
        setActiveAlgorithm(algoId);
        setReplayToken((t) => t + 1);
      }
    },
    [solveResults]
  );

  const handleToggleTrafficEdge = useCallback((edge) => {
    const key = canonicalEdgeKey(edge);
    setActiveScenarioId(null);
    setSolveResults([]);
    setActiveAlgorithm(null);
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
    setSolveResults([]);
    setActiveAlgorithm(null);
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
      focusedAlgorithm = selectedAlgorithms[0] || 'astar',
      traffic = trafficEdges,
      blocked = blockedEdges,
    }) => {
      if (!start || !goal) return;
      setIsSolving(true);
      setStatusNotice(null);

      const pickPreferredAlgo = (resultsList) => {
        if (!Array.isArray(resultsList) || resultsList.length === 0) return null;
        if (
          focusedAlgorithm &&
          resultsList.some(
            (r) => String(r.algorithm || '').toLowerCase() === focusedAlgorithm
          )
        ) {
          return focusedAlgorithm;
        }
        if (resultsList.some((r) => r.algorithm === 'astar')) return 'astar';
        return resultsList[0].algorithm;
      };

      const resolveCoord = (nodeRef) => {
        if (
          typeof nodeRef === 'object' &&
          Number.isFinite(Number(nodeRef?.lat)) &&
          Number.isFinite(Number(nodeRef?.lon))
        ) {
          return { lat: Number(nodeRef.lat), lon: Number(nodeRef.lon) };
        }
        return graphData?.nodes?.[String(nodeRef)] || null;
      };

      const resolveRawId = (nodeRef) =>
        typeof nodeRef === 'object'
          ? String(nodeRef.id ?? nodeRef.node_id ?? '')
          : nodeRef;

      if (backendStatus === 'live') {
        try {
          const sCoord = resolveCoord(start);
          const gCoord = resolveCoord(goal);

          const primaryPayload =
            sCoord && gCoord
              ? {
                  start: { lat: sCoord.lat, lon: sCoord.lon },
                  goal: { lat: gCoord.lat, lon: gCoord.lon },
                  algorithms: ALL_SOLVE_ALGORITHMS,
                  traffic_overrides: traffic.map(([u, v]) => ({
                    u: String(u),
                    v: String(v),
                    multiplier: 5.0,
                  })),
                  blocked_edges: blocked.map(([u, v]) => [String(u), String(v)]),
                }
              : {
                  start_node: Number(resolveRawId(start)) || resolveRawId(start),
                  goal_node: Number(resolveRawId(goal)) || resolveRawId(goal),
                  algorithms: ALL_SOLVE_ALGORITHMS,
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
                start_node: Number(resolveRawId(start)) || resolveRawId(start),
                goal_node: Number(resolveRawId(goal)) || resolveRawId(goal),
                algorithms: ALL_SOLVE_ALGORITHMS,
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

      // Simulasi lokal dengan mockData.js untuk ke-5 algoritma sekaligus
      const mockResponse = solveMockGraph({
        graph: graphData,
        startNode: start,
        goalNode: goal,
        algorithms: ALL_SOLVE_ALGORITHMS,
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
      const targetFocused = selectedAlgorithms[0] || 'astar';
      setActiveScenarioId(scenario.id);
      setStartNode(scenario.startNode);
      setGoalNode(scenario.goalNode);
      setTrafficEdges(scenario.trafficEdges);
      setBlockedEdges(scenario.blockedEdges);
      setSelectedAlgorithms([targetFocused]);
      setSolveResults([]);
      setActiveAlgorithm(null);
      setStatusNotice(null);
    },
    [selectedAlgorithms]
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
    setSelectedAlgorithms([algoId]);
    setActiveAlgorithm(algoId);
    setReplayToken((t) => t + 1);
  }, []);

  const handleEnterSimulator = useCallback(() => {
    setActiveView('simulator');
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

  const isDark = theme === 'dark';

  return (
    <div
      className={`h-screen w-screen overflow-hidden flex flex-col lg:flex-row transition-colors ${
        isDark ? 'bg-zinc-950 text-zinc-100' : 'bg-slate-100 text-slate-900'
      }`}
    >
      {/* Sidebar Kiri: Kontrol Simulasi & Metrik Perbandingan (UI Kartu Baru) */}
      <aside
        className={`w-full lg:w-[376px] xl:w-[396px] shrink-0 h-[48vh] lg:h-full border-b lg:border-b-0 lg:border-r flex flex-col overflow-hidden z-20 transition-colors ${
          isDark
            ? 'border-zinc-800 bg-zinc-950'
            : 'border-slate-200 bg-slate-50/95'
        }`}
      >
        <header
          className={`px-3.5 py-2.5 border-b flex items-center justify-between gap-2 shrink-0 transition-colors ${
            isDark
              ? 'border-zinc-800 bg-zinc-900/95'
              : 'border-slate-200/80 bg-white'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setActiveView('landing')}
              title="Kembali ke Halaman Beranda"
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                isDark
                  ? 'border-zinc-700 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white'
                  : 'border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 hover:text-slate-900'
              }`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>

            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                isDark ? 'bg-zinc-800 border border-zinc-700 text-white' : 'bg-slate-900 text-white'
              }`}
            >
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
              <h1
                className={`text-sm font-bold tracking-tight truncate leading-none ${
                  isDark ? 'text-white' : 'text-slate-900'
                }`}
              >
                <span style={{ fontFamily: "'Poppins', sans-serif" }}>path</span>
                <span
                  style={{ fontFamily: "'Symphony', cursive, serif" }}
                  className={`font-normal text-[1.18em] ml-0.5 ${
                    isDark ? 'text-sky-400' : 'text-blue-600'
                  }`}
                >
                  finder
                </span>
              </h1>
              <p
                className={`text-[10px] truncate mt-0.5 ${
                  isDark ? 'text-zinc-400' : 'text-slate-400'
                }`}
              >
                Inspektor Simulasi Rute
              </p>
            </div>
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[10px] font-medium shrink-0 ${
              backendStatus === 'live'
                ? isDark
                  ? 'bg-emerald-950/70 text-emerald-300 border-emerald-800'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : isDark
                ? 'bg-zinc-800 text-zinc-300 border-zinc-700'
                : 'bg-slate-100 text-slate-600 border-slate-200'
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                backendStatus === 'live'
                  ? 'bg-emerald-500'
                  : backendStatus === 'checking'
                  ? 'bg-amber-400 animate-pulse'
                  : isDark
                  ? 'bg-zinc-400'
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
          <div
            className={`px-3.5 py-1.5 border-b text-[11px] shrink-0 ${
              isDark
                ? 'bg-amber-950/60 border-amber-900 text-amber-300'
                : 'bg-amber-50 border-amber-200 text-amber-800'
            }`}
          >
            {statusNotice}
          </div>
        )}

        <div
          className={`flex-1 overflow-y-auto tactical-scroll ${
            isDark ? 'tactical-scroll-dark' : ''
          }`}
        >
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
            results={resultsList}
            activeAlgorithm={activeAlgorithm}
            onSelectResultRow={handleSelectResultRow}
            isDark={isDark}
          />

          <PerformanceCharts
            results={resultsList}
            activeAlgorithm={activeAlgorithm}
            onSelectAlgorithm={handleSelectResultRow}
          />
        </div>
      </aside>

      {/* Viewport Peta Kanan */}
      <main className="flex-1 min-w-0 min-h-0 relative">
        <div className="absolute inset-0">
          <MapErrorBoundary>
            <MapCanvas
              graphData={graphData}
              startNode={startNode}
              goalNode={goalNode}
              onSelectStart={(nodeSelection) => {
                setActiveScenarioId(null);
                setStartNode(nodeSelection);
                setSolveResults([]);
                setActiveAlgorithm(null);
              }}
              onSelectGoal={(nodeSelection) => {
                setActiveScenarioId(null);
                setGoalNode(nodeSelection);
                setSolveResults([]);
                setActiveAlgorithm(null);
              }}
              interactionMode={interactionMode}
              trafficEdges={trafficEdges}
              blockedEdges={blockedEdges}
              onToggleTrafficEdge={handleToggleTrafficEdge}
              onToggleBlockedEdge={handleToggleBlockedEdge}
              solveResults={solveResults}
              activeAlgorithm={activeAlgorithm}
              onSelectAlgorithm={handleSelectResultRow}
              animationSpeed={animationSpeed}
              replayToken={replayToken}
              hudTopLeftOffset={12}
              hudRightInset={12}
              hudBottomLeftOffset={12}
              defaultLegendExpanded={true}
              theme={theme}
              onChangeTheme={setTheme}
            />
          </MapErrorBoundary>
        </div>
      </main>
    </div>
  );
}
