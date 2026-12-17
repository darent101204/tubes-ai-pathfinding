"""Suite pengujian otomatis (unit + integration) untuk modul ``backend/map_api/``.

Dijalankan dari root repositori:
    python -m pytest backend/map_api/tests/test_map_api.py -v

Terdiri dari dua kelompok:
- Kelompok A (Offline): menggunakan fixture graf sintetik kecil tanpa internet
  maupun file cache peta Bandung.
- Kelompok B (Real Bandung Graph): otomatis dilewati jika file cache
  ``backend/map_api/data/bandung_graph.json`` belum tersedia.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
import networkx as nx
import pytest

from backend.ai_engine import SUPPORTED_ALGORITHMS
from backend.ai_engine.heuristics import haversine_distance
from backend.map_api.config import BANDUNG_PRESETS, MapApiSettings, settings
from backend.map_api.graph_loader import (
    GraphDict,
    audit_graph_admissibility,
    compute_graph_metadata,
    load_graph_json,
    parse_multidigraph_to_graph,
    save_graph_json_atomic,
)
from backend.map_api.graph_modifier import TrafficOverrideSpec, apply_graph_modifications
from backend.map_api.main import app as default_app, create_app
from backend.map_api.services import MapPathfindingService
from backend.map_api.spatial import CoordinateOutOfBoundsError, SpatialIndex

REQUIRED_RESULT_KEYS: set[str] = {
    "algorithm",
    "found",
    "execution_time_ms",
    "nodes_explored",
    "total_distance_m",
    "total_cost",
    "path_nodes",
    "visited_edges",
}


# ---------------------------------------------------------------------------
# Fixtures Graf Sintetik (Offline)
# ---------------------------------------------------------------------------


def _build_synthetic_bandung_graph() -> GraphDict:
    """Membangun graf mini Bandung terhubung kuat yang memenuhi admissibility A*."""
    coords: dict[str, tuple[float, float]] = {
        "ITB": (-6.8915, 107.6107),
        "Tamansari": (-6.8985, 107.6095),
        "Merdeka": (-6.9070, 107.6105),
        "Braga": (-6.9155, 107.6092),
        "AlunAlun": (-6.9218, 107.6071),
        "Gasibu": (-6.9003, 107.6187),
        "Kosambi": (-6.9205, 107.6220),
        "Pasteur": (-6.8950, 107.5860),
    }
    graph: GraphDict = {
        nid: {"lat": lat, "lon": lon, "neighbors": {}}
        for nid, (lat, lon) in coords.items()
    }

    def add_bi_edge(u: str, v: str, factor: float = 1.10) -> None:
        h = haversine_distance(
            graph[u]["lat"], graph[u]["lon"], graph[v]["lat"], graph[v]["lon"]
        )
        dist = h * factor
        graph[u]["neighbors"][v] = {"distance": dist, "cost": dist}
        graph[v]["neighbors"][u] = {"distance": dist, "cost": dist}

    # Jalur tengah lurus optimal: ITB -> Tamansari -> Merdeka -> Braga -> AlunAlun
    add_bi_edge("ITB", "Tamansari", 1.05)
    add_bi_edge("Tamansari", "Merdeka", 1.05)
    add_bi_edge("Merdeka", "Braga", 1.05)
    add_bi_edge("Braga", "AlunAlun", 1.05)

    # Jalur alternatif timur: ITB -> Gasibu -> Kosambi -> AlunAlun
    add_bi_edge("ITB", "Gasibu", 1.15)
    add_bi_edge("Gasibu", "Kosambi", 1.15)
    add_bi_edge("Kosambi", "AlunAlun", 1.15)

    # Jalur 2-hop barat memutar jauh (membedakan BFS vs A*/UCS): ITB -> Pasteur -> AlunAlun
    add_bi_edge("ITB", "Pasteur", 1.25)
    add_bi_edge("Pasteur", "AlunAlun", 1.25)

    return graph


@pytest.fixture()
def synthetic_graph() -> GraphDict:
    return _build_synthetic_bandung_graph()


@pytest.fixture()
def offline_service(synthetic_graph: GraphDict) -> MapPathfindingService:
    return MapPathfindingService(graph=synthetic_graph)


@pytest.fixture()
def offline_client(offline_service: MapPathfindingService) -> TestClient:
    test_app = create_app(service=offline_service)
    with TestClient(test_app) as client:
        yield client


# ===========================================================================
# KELOMPOK A — OFFLINE UNIT & INTEGRATION TESTS
# ===========================================================================


def test_parser_admissibility_parallel_self_loop_and_scc() -> None:
    """Memastikan parser menghapus self-loop, deduplikasi parallel edge, clamp admissibility, & filter SCC."""
    G = nx.MultiDiGraph()
    G.add_node(101, y=-6.8915, x=107.6107)
    G.add_node(102, y=-6.9025, x=107.6187)
    G.add_node(103, y=-6.9218, x=107.6071)
    G.add_node(999, y=-6.8500, x=107.5500)  # Dead island di luar Largest SCC

    h_102_103 = haversine_distance(-6.9025, 107.6187, -6.9218, 107.6071)
    h_103_101 = haversine_distance(-6.9218, 107.6071, -6.8915, 107.6107)

    G.add_edge(101, 101, length=5.0)       # Self-loop
    G.add_edge(101, 102, length=2400.0)    # Parallel edge lebih panjang
    G.add_edge(101, 102, length=1800.0)    # Parallel edge terpendek (harus dipilih)
    G.add_edge(102, 103, length=10.0)      # length < haversine -> clamp ke haversine
    G.add_edge(103, 101)                   # length hilang -> fallback haversine
    G.add_edge(101, 999, length=9000.0)    # Satu arah ke dead island

    parsed = parse_multidigraph_to_graph(G, largest_scc_only=True)

    assert set(parsed.keys()) == {"101", "102", "103"}
    assert "999" not in parsed
    assert "101" not in parsed["101"]["neighbors"]
    assert parsed["101"]["neighbors"]["102"] == {"distance": 1800.0, "cost": 1800.0}
    assert parsed["102"]["neighbors"]["103"] == {"distance": h_102_103, "cost": h_102_103}
    assert parsed["103"]["neighbors"]["101"] == {"distance": h_103_101, "cost": h_103_101}

    audit = audit_graph_admissibility(parsed)
    assert audit == {"checked_edges": 3, "self_loops": 0, "admissibility_violations": 0}


def test_atomic_json_cache_roundtrip_and_metadata(
    synthetic_graph: GraphDict,
    tmp_path: Path,
) -> None:
    """Memastikan penyimpanan JSON atomic, reload, dan perhitungan metadata akurat."""
    cache_file = tmp_path / "mini_bandung.json"
    save_graph_json_atomic(synthetic_graph, cache_file)
    assert cache_file.exists()

    reloaded = load_graph_json(cache_file)
    assert reloaded == synthetic_graph

    meta = compute_graph_metadata(reloaded)
    assert meta.node_count == 8
    assert meta.edge_count == 18
    assert len(meta.bbox) == 4
    assert meta.bbox[0] < meta.bbox[2] and meta.bbox[1] < meta.bbox[3]


def test_spatial_index_nearest_neighbors_and_out_of_bounds(
    synthetic_graph: GraphDict,
) -> None:
    """Memastikan SpatialIndex menemukan simpul tepat dan melempar CoordinateOutOfBoundsError."""
    sidx = SpatialIndex(synthetic_graph, default_max_distance_m=2000.0)

    # Titik sangat dekat ITB
    snap = sidx.find_nearest_node(-6.8916, 107.6108)
    assert snap.node_id == "ITB"
    expected_dist = haversine_distance(-6.8916, 107.6108, -6.8915, 107.6107)
    assert abs(snap.snap_distance_m - expected_dist) < 1e-9

    with_nbrs = sidx.get_node_with_neighbors(synthetic_graph, -6.8916, 107.6108)
    assert with_nbrs.node_id == "ITB"
    assert {n.node_id for n in with_nbrs.neighbors} == {"Tamansari", "Gasibu", "Pasteur"}

    # Koordinat jauh di luar Bandung (Monas Jakarta)
    with pytest.raises(CoordinateOutOfBoundsError) as exc_info:
        sidx.find_nearest_node(-6.1754, 106.8272)
    assert exc_info.value.distance_m > 100_000.0
    assert exc_info.value.max_distance_m == 2000.0
    assert exc_info.value.nearest_node_id is not None


def test_graph_modifier_cow_non_compounding_priority_and_validation(
    synthetic_graph: GraphDict,
) -> None:
    """Memastikan sifat stateless copy-on-write, prioritas blokir, validasi, & warnings."""
    orig_itb_tam = dict(synthetic_graph["ITB"]["neighbors"]["Tamansari"])
    orig_tam_itb = dict(synthetic_graph["Tamansari"]["neighbors"]["ITB"])

    # 1. Fast path O(1)
    fast = apply_graph_modifications(synthetic_graph, [], [])
    assert fast.graph is synthetic_graph
    assert fast.applied_overrides == 0 and fast.applied_blocks == 0 and fast.warnings == []

    # 2. COW + non-compounding duplikat override (2.0 lalu 5.0 -> cost = distance * 5.0)
    mod_ovr = apply_graph_modifications(
        synthetic_graph,
        traffic_overrides=[
            TrafficOverrideSpec(u="ITB", v="Tamansari", multiplier=2.0),
            {"u": "ITB", "v": "Tamansari", "multiplier": 5.0},
        ],
    )
    assert mod_ovr.graph is not synthetic_graph
    assert mod_ovr.graph["Kosambi"] is synthetic_graph["Kosambi"]  # COW shared ref
    assert mod_ovr.graph["ITB"]["neighbors"]["Tamansari"]["distance"] == orig_itb_tam["distance"]
    assert abs(mod_ovr.graph["ITB"]["neighbors"]["Tamansari"]["cost"] - orig_itb_tam["distance"] * 5.0) < 1e-9
    assert abs(mod_ovr.graph["Tamansari"]["neighbors"]["ITB"]["cost"] - orig_tam_itb["distance"] * 5.0) < 1e-9
    # Master graph tetap 100% utuh
    assert synthetic_graph["ITB"]["neighbors"]["Tamansari"] == orig_itb_tam
    assert synthetic_graph["Tamansari"]["neighbors"]["ITB"] == orig_tam_itb

    # 3. Bidirectional=False hanya memodifikasi satu arah
    mod_dir = apply_graph_modifications(
        synthetic_graph,
        traffic_overrides=[{"u": "ITB", "v": "Tamansari", "multiplier": 3.0, "bidirectional": False}],
    )
    assert abs(mod_dir.graph["ITB"]["neighbors"]["Tamansari"]["cost"] - orig_itb_tam["distance"] * 3.0) < 1e-9
    assert mod_dir.graph["Tamansari"]["neighbors"]["ITB"]["cost"] == orig_tam_itb["cost"]
    assert mod_dir.applied_overrides == 1

    # 4. Prioritas blocked_edges di atas traffic_overrides
    mod_prio = apply_graph_modifications(
        synthetic_graph,
        traffic_overrides=[{"u": "ITB", "v": "Tamansari", "multiplier": 4.0}],
        blocked_edges=[["ITB", "Tamansari"]],
        bidirectional_blocks=True,
    )
    assert "Tamansari" not in mod_prio.graph["ITB"]["neighbors"]
    assert "ITB" not in mod_prio.graph["Tamansari"]["neighbors"]
    assert "Tamansari" in synthetic_graph["ITB"]["neighbors"]

    # 5. Validasi multiplier < 1.0 / NaN / Inf
    for bad in (0.5, 0.0, -1.0, float("nan"), float("inf")):
        with pytest.raises(ValueError):
            apply_graph_modifications(
                synthetic_graph,
                traffic_overrides=[{"u": "ITB", "v": "Tamansari", "multiplier": bad}],
            )

    # 6. Graceful warnings untuk simpul fiktif
    mod_missing = apply_graph_modifications(
        synthetic_graph,
        traffic_overrides=[{"u": "FIKTIF_1", "v": "FIKTIF_2", "multiplier": 3.0}],
        blocked_edges=[["FIKTIF_3", "FIKTIF_4"]],
    )
    assert mod_missing.graph is synthetic_graph
    assert len(mod_missing.warnings) == 2


def test_solve_contract_and_all_five_algorithms(offline_client: TestClient) -> None:
    """Memverifikasi kontrak POST /api/solve sesuai README dan optimalitas A* == UCS."""
    payload = {
        "start": {"lat": -6.8915, "lon": 107.6107},
        "goal": {"lat": -6.9218, "lon": 107.6071},
        "algorithms": ["BFS", "dfs", "ucs", "greedy", "astar", "ASTAR"],
    }
    resp = offline_client.post("/api/solve", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["start_node"] == "ITB"
    assert data["goal_node"] == "AlunAlun"
    assert [r["algorithm"] for r in data["results"]] == list(SUPPORTED_ALGORITHMS)

    by_algo = {r["algorithm"]: r for r in data["results"]}
    for res in data["results"]:
        assert set(res.keys()) == REQUIRED_RESULT_KEYS
        assert res["found"] is True
        assert res["path_nodes"][0] == "ITB"
        assert res["path_nodes"][-1] == "AlunAlun"
        for nid in res["path_nodes"]:
            assert nid in data["node_coords"]
        for edge in res["visited_edges"]:
            assert len(edge) == 2
            assert edge[0] in data["node_coords"] and edge[1] in data["node_coords"]

    assert by_algo["bfs"]["path_nodes"] == ["ITB", "Pasteur", "AlunAlun"]
    assert by_algo["astar"]["path_nodes"] == ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"]
    assert by_algo["astar"]["total_cost"] == by_algo["ucs"]["total_cost"]


def test_solve_start_equals_goal(offline_client: TestClient) -> None:
    """Memverifikasi perilaku saat start dan goal ter-snap ke simpul yang sama."""
    resp = offline_client.post(
        "/api/solve",
        json={
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.89151, "lon": 107.61071},
            "algorithms": ["bfs", "astar"],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["start_node"] == "ITB"
    assert data["goal_node"] == "ITB"
    assert "ITB" in data["node_coords"]
    for res in data["results"]:
        assert res["found"] is True
        assert res["total_cost"] == 0.0
        assert res["path_nodes"] == ["ITB"]
        assert res["visited_edges"] == []


def test_solve_fully_blocked_disconnected(offline_client: TestClient) -> None:
    """Memverifikasi HTTP 200 dengan found=False saat semua jalur keluar terblokir."""
    resp = offline_client.post(
        "/api/solve",
        json={
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["bfs", "dfs", "ucs", "greedy", "astar"],
            "blocked_edges": [
                ["ITB", "Tamansari"],
                ["ITB", "Gasibu"],
                ["ITB", "Pasteur"],
            ],
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert "ITB" in data["node_coords"] and "AlunAlun" in data["node_coords"]
    for res in data["results"]:
        assert res["found"] is False
        assert res["path_nodes"] == []
        assert res["total_cost"] == 0.0
        assert res["total_distance_m"] == 0.0


def test_solve_traffic_overrides_reroute_and_stateless(offline_client: TestClient) -> None:
    """Memastikan traffic_overrides mengalihkan rute optimal dan master graph tetap stateless."""
    base_resp = offline_client.post(
        "/api/solve",
        json={
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["ucs", "astar"],
        },
    ).json()
    base_cost = base_resp["results"][1]["total_cost"]
    assert base_resp["results"][1]["path_nodes"] == ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"]

    # Buat ruas ITB -> Tamansari sangat macet agar A* & UCS pindah ke rute timur (Gasibu -> Kosambi)
    congested_resp = offline_client.post(
        "/api/solve",
        json={
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["ucs", "astar"],
            "traffic_overrides": [{"u": "ITB", "v": "Tamansari", "multiplier": 10.0}],
        },
    ).json()
    ucs_c, astar_c = congested_resp["results"][0], congested_resp["results"][1]
    assert astar_c["path_nodes"] == ["ITB", "Gasibu", "Kosambi", "AlunAlun"]
    assert ucs_c["path_nodes"] == astar_c["path_nodes"]
    assert astar_c["total_cost"] == ucs_c["total_cost"]
    assert astar_c["total_cost"] > base_cost

    # Request normal berikutnya wajib kembali identik ke rute & biaya awal
    after_resp = offline_client.post(
        "/api/solve",
        json={
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["astar"],
        },
    ).json()
    assert after_resp["results"][0]["path_nodes"] == ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"]
    assert after_resp["results"][0]["total_cost"] == base_cost


def test_solve_concurrent_requests_thread_safety(offline_service: MapPathfindingService) -> None:
    """Menguji eksekusi paralel request normal, macet, dan blokir secara bersamaan."""
    test_app = create_app(service=offline_service)
    with TestClient(test_app) as client:
        normal_payload = {
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["astar"],
        }
        blocked_payload = {
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["astar"],
            "blocked_edges": [["ITB", "Tamansari"], ["ITB", "Gasibu"], ["ITB", "Pasteur"]],
        }
        congested_payload = {
            "start": {"lat": -6.8915, "lon": 107.6107},
            "goal": {"lat": -6.9218, "lon": 107.6071},
            "algorithms": ["astar"],
            "traffic_overrides": [{"u": "ITB", "v": "Tamansari", "multiplier": 10.0}],
        }

        def run_case(idx: int) -> tuple[str, dict[str, Any]]:
            kind = idx % 3
            if kind == 0:
                return ("normal", client.post("/api/solve", json=normal_payload).json())
            if kind == 1:
                return ("blocked", client.post("/api/solve", json=blocked_payload).json())
            return ("congested", client.post("/api/solve", json=congested_payload).json())

        with ThreadPoolExecutor(max_workers=6) as pool:
            outcomes = list(pool.map(run_case, range(24)))

        for kind, payload in outcomes:
            res = payload["results"][0]
            if kind == "normal":
                assert res["found"] is True
                assert res["path_nodes"] == ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"]
            elif kind == "blocked":
                assert res["found"] is False
                assert res["path_nodes"] == []
            else:
                assert res["found"] is True
                assert res["path_nodes"] == ["ITB", "Gasibu", "Kosambi", "AlunAlun"]


def test_utility_endpoints_and_unloaded_503(offline_client: TestClient) -> None:
    """Memverifikasi /api/health, /api/graph/info, /api/nodes/nearest, dan status 503."""
    r_health = offline_client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json() == {
        "status": "ok",
        "graph_loaded": True,
        "node_count": 8,
        "edge_count": 18,
    }

    r_info = offline_client.get("/api/graph/info")
    assert r_info.status_code == 200
    info = r_info.json()
    assert info["node_count"] == 8
    assert info["edge_count"] == 18
    assert len(info["bbox"]) == 4
    assert any(p["id"] == "itenas" for p in info["presets"])

    r_near = offline_client.post("/api/nodes/nearest", json={"lat": -6.8915, "lon": 107.6107})
    assert r_near.status_code == 200
    assert r_near.json()["node_id"] == "ITB"
    assert len(r_near.json()["neighbors"]) == 3

    # Saat graf belum dimuat -> /api/health tetap 200 (degraded), endpoint lain 503
    unloaded_app = create_app(
        settings_override=MapApiSettings(load_graph_on_startup=False)
    )
    with TestClient(unloaded_app) as unloaded_client:
        h = unloaded_client.get("/api/health")
        assert h.status_code == 200
        assert h.json()["graph_loaded"] is False
        assert unloaded_client.get("/api/graph/info").status_code == 503
        assert unloaded_client.post(
            "/api/nodes/nearest", json={"lat": -6.8915, "lon": 107.6107}
        ).status_code == 503
        assert unloaded_client.post(
            "/api/solve",
            json={
                "start": {"lat": -6.8915, "lon": 107.6107},
                "goal": {"lat": -6.9218, "lon": 107.6071},
            },
        ).status_code == 503


@pytest.mark.parametrize(
    ("endpoint", "payload", "expected_status"),
    [
        # 400 Bad Request: koordinat di luar jangkauan Bandung
        ("/api/nodes/nearest", {"lat": -6.1754, "lon": 106.8272}, 400),
        (
            "/api/solve",
            {"start": {"lat": -6.1754, "lon": 106.8272}, "goal": {"lat": -6.9218, "lon": 107.6071}},
            400,
        ),
        # 422 Unprocessable Entity: validasi skema & domain
        (
            "/api/solve",
            {"start": {"lat": -6.8915, "lon": 107.6107}, "goal": {"lat": -6.9218, "lon": 107.6071}, "algorithms": []},
            422,
        ),
        (
            "/api/solve",
            {"start": {"lat": -6.8915, "lon": 107.6107}, "goal": {"lat": -6.9218, "lon": 107.6071}, "algorithms": ["dijkstra"]},
            422,
        ),
        (
            "/api/solve",
            {
                "start": {"lat": -6.8915, "lon": 107.6107},
                "goal": {"lat": -6.9218, "lon": 107.6071},
                "traffic_overrides": [{"u": "ITB", "v": "Tamansari", "multiplier": 0.8}],
            },
            422,
        ),
        (
            "/api/solve",
            {
                "start": {"lat": -6.8915, "lon": 107.6107},
                "goal": {"lat": -6.9218, "lon": 107.6071},
                "blocked_edges": [["ITB"]],
            },
            422,
        ),
        (
            "/api/solve",
            {
                "start": {"lat": -6.8915, "lon": 107.6107},
                "goal": {"lat": -6.9218, "lon": 107.6071},
                "blocked_edges": [["ITB", "Tamansari", "Merdeka"]],
            },
            422,
        ),
        (
            "/api/solve",
            {
                "start": {"lat": -6.8915, "lon": 107.6107},
                "goal": {"lat": -6.9218, "lon": 107.6071},
                "blocked_edges": ["ab"],
            },
            422,
        ),
        ("/api/nodes/nearest", {"lat": 95.0, "lon": 107.6107}, 422),
        ("/api/nodes/nearest", {"lat": -6.8915, "lon": 200.0}, 422),
    ],
)
def test_validation_errors_400_and_422(
    offline_client: TestClient,
    endpoint: str,
    payload: dict[str, Any],
    expected_status: int,
) -> None:
    """Memastikan seluruh kasus error mengembalikan status HTTP 400/422 yang tepat."""
    resp = offline_client.post(endpoint, json=payload)
    assert resp.status_code == expected_status


def test_cors_headers_for_frontend_origin(offline_client: TestClient) -> None:
    """Memastikan header CORS aktif untuk origin frontend React (Vite :5173)."""
    preflight = offline_client.options(
        "/api/solve",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers.get("access-control-allow-origin") == "http://localhost:5173"


# ===========================================================================
# KELOMPOK B — REAL BANDUNG GRAPH INTEGRATION TESTS
# ===========================================================================

_BANDUNG_CACHE_PRESENT = settings.graph_json_cache_path.exists()


@pytest.mark.skipif(
    not _BANDUNG_CACHE_PRESENT,
    reason="Bandung graph cache not present",
)
def test_real_bandung_lifespan_and_admissibility() -> None:
    """Memverifikasi startup lifespan nyata serta 0 pelanggaran admissibility pada graf Bandung."""
    with TestClient(default_app) as client:
        r_health = client.get("/api/health")
        assert r_health.status_code == 200
        health = r_health.json()
        assert health["graph_loaded"] is True
        assert health["node_count"] > 1000
        assert health["edge_count"] > 2000

        r_info = client.get("/api/graph/info")
        assert r_info.status_code == 200
        assert len(r_info.json()["presets"]) == len(BANDUNG_PRESETS)

        audit = audit_graph_admissibility(default_app.state.service.graph)
        assert audit["admissibility_violations"] == 0
        assert audit["self_loops"] == 0


@pytest.mark.skipif(
    not _BANDUNG_CACHE_PRESENT,
    reason="Bandung graph cache not present",
)
@pytest.mark.parametrize(
    ("origin_id", "dest_id"),
    [
        ("itb", "alun_alun"),
        ("itenas", "alun_alun"),
    ],
)
def test_real_bandung_routes_optimality(origin_id: str, dest_id: str) -> None:
    """Memverifikasi 5 algoritma pada rute nyata Bandung (ITB & ITENAS -> Alun-Alun)."""
    presets = {p.id: p for p in BANDUNG_PRESETS}
    start_p = presets[origin_id]
    goal_p = presets[dest_id]

    with TestClient(default_app) as client:
        resp = client.post(
            "/api/solve",
            json={
                "start": {"lat": start_p.lat, "lon": start_p.lon},
                "goal": {"lat": goal_p.lat, "lon": goal_p.lon},
                "algorithms": ["bfs", "dfs", "ucs", "greedy", "astar"],
            },
        )
        assert resp.status_code == 200
        data = resp.json()
        by_algo = {item["algorithm"]: item for item in data["results"]}

        assert len(by_algo) == 5
        assert all(item["found"] is True for item in by_algo.values())
        assert by_algo["astar"]["total_cost"] == by_algo["ucs"]["total_cost"]
        assert by_algo["astar"]["nodes_explored"] < by_algo["ucs"]["nodes_explored"]

