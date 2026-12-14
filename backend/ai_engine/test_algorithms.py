"""Skrip pengujian komprehensif untuk modul AI Pathfinding Engine.

Dapat dijalankan langsung via:
    python -m backend.ai_engine.test_algorithms

Atau menggunakan pytest:
    pytest backend/ai_engine/test_algorithms.py -v

Menguji 3 skenario koordinat nyata Kota Bandung:
1. Skenario Normal (ITB Ganesha -> Alun-Alun Bandung): jalur lurus optimal vs memutar.
2. Skenario Jebakan Heuristik / Local Trap (Stasiun Bandung -> Gedung Sate):
   jalur lurus macet berat vs jalur alternatif lancar.
3. Skenario Jalan Ditutup / Disconnected (Dipatiukur -> Trans Studio Bandung):
   memastikan penanganan aman (`found: False`) tanpa crash.
"""

from __future__ import annotations

from typing import Any

from backend.ai_engine import (
    SUPPORTED_ALGORITHMS,
    astar_search,
    bfs_search,
    dfs_search,
    greedy_best_first_search,
    haversine_distance,
    run_pathfinding,
    time_heuristic,
    ucs_search,
)

REQUIRED_RESULT_KEYS = {
    "algorithm",
    "found",
    "execution_time_ms",
    "nodes_explored",
    "total_distance_m",
    "total_cost",
    "path_nodes",
    "visited_edges",
}


def _create_graph(coords: dict[str, tuple[float, float]]) -> dict[str, dict[str, Any]]:
    """Membuat kerangka graf dari peta koordinat (lat, lon)."""
    return {
        node_id: {"lat": lat, "lon": lon, "neighbors": {}}
        for node_id, (lat, lon) in coords.items()
    }


def _add_edge(
    graph: dict[str, dict[str, Any]],
    u: str,
    v: str,
    road_factor: float = 1.12,
    traffic_multiplier: float = 1.0,
    bidirectional: bool = True,
) -> None:
    """Menambahkan ruas jalan dengan jarak realistis >= jarak Haversine.

    Menjamin sifat admissibility & consistency heuristik Haversine:
        cost(u, v) >= distance(u, v) >= haversine_distance(u, v)
    """
    straight_m = haversine_distance(
        graph[u]["lat"],
        graph[u]["lon"],
        graph[v]["lat"],
        graph[v]["lon"],
    )
    distance_m = round(straight_m * road_factor, 1)
    cost = round(distance_m * traffic_multiplier, 1)

    graph[u]["neighbors"][v] = {"distance": distance_m, "cost": cost}
    if bidirectional:
        graph[v]["neighbors"][u] = {"distance": distance_m, "cost": cost}


def _assert_result_schema(result: dict[str, Any], expected_algo: str) -> None:
    """Memvalidasi kesesuaian kontrak JSON output algoritma."""
    assert set(result.keys()) == REQUIRED_RESULT_KEYS, (
        f"Kunci output tidak sesuai kontrak: {set(result.keys())}"
    )
    assert result["algorithm"] == expected_algo
    assert isinstance(result["found"], bool)
    assert isinstance(result["execution_time_ms"], float)
    assert result["execution_time_ms"] >= 0.0
    assert isinstance(result["nodes_explored"], int)
    assert result["nodes_explored"] >= 0
    assert isinstance(result["total_distance_m"], float)
    assert isinstance(result["total_cost"], float)
    assert isinstance(result["path_nodes"], list)
    assert isinstance(result["visited_edges"], list)
    for edge in result["visited_edges"]:
        assert isinstance(edge, list) and len(edge) == 2


def _assert_admissibility_invariant(graph: dict[str, dict[str, Any]]) -> None:
    """Memastikan setiap edge memenuhi cost >= distance >= haversine(u, v)."""
    for u, node_data in graph.items():
        for v, edge in node_data["neighbors"].items():
            hav = haversine_distance(
                node_data["lat"],
                node_data["lon"],
                graph[v]["lat"],
                graph[v]["lon"],
            )
            assert edge["distance"] + 1e-6 >= hav, (
                f"Edge {u}->{v}: distance ({edge['distance']}) < haversine ({hav})"
            )
            assert edge["cost"] + 1e-6 >= edge["distance"], (
                f"Edge {u}->{v}: cost ({edge['cost']}) < distance ({edge['distance']})"
            )


def build_normal_bandung_graph() -> tuple[dict[str, dict[str, Any]], str, str]:
    """Skenario 1: ITB Ganesha -> Alun-Alun Bandung (Jalur Lurus vs Memutar)."""
    coords = {
        "ITB": (-6.8915, 107.6107),
        "SimpangDago": (-6.8855, 107.6132),
        "DagoAtas": (-6.8790, 107.6145),
        "Dipatiukur": (-6.8930, 107.6165),
        "Gasibu": (-6.9003, 107.6187),
        "Supratman": (-6.9045, 107.6295),
        "AhmadYani": (-6.9155, 107.6330),
        "Kosambi": (-6.9205, 107.6220),
        "Pasteur": (-6.8950, 107.5860),
        "Tamansari": (-6.8985, 107.6095),
        "Cihampelas": (-6.8935, 107.6035),
        "Pasirkaliki": (-6.9060, 107.5990),
        "KebonJati": (-6.9150, 107.5985),
        "Merdeka": (-6.9070, 107.6105),
        "Braga": (-6.9155, 107.6092),
        "AlunAlun": (-6.9218, 107.6071),
    }
    graph = _create_graph(coords)

    # Urutan neighbor dari ITB disusun agar:
    # - DFS langsung masuk ke jalur memutar timur (5 hop, panjang ~7 km)
    # - BFS menemukan jalur 2-hop via Pasteur (memutar barat, sangat jauh)
    # - UCS & A* menemukan jalur tengah optimal (4 hop, ~3.7 km)
    _add_edge(graph, "ITB", "Gasibu", road_factor=1.18)
    _add_edge(graph, "ITB", "Pasteur", road_factor=1.22)
    _add_edge(graph, "ITB", "SimpangDago", road_factor=1.10)
    _add_edge(graph, "ITB", "Dipatiukur", road_factor=1.12)
    _add_edge(graph, "ITB", "Tamansari", road_factor=1.08)

    # Jalur memutar timur (5 hop: ITB -> Gasibu -> Supratman -> AhmadYani -> Kosambi -> AlunAlun)
    _add_edge(graph, "Gasibu", "Supratman", road_factor=1.15)
    _add_edge(graph, "Supratman", "AhmadYani", road_factor=1.15)
    _add_edge(graph, "AhmadYani", "Kosambi", road_factor=1.15)
    _add_edge(graph, "Kosambi", "AlunAlun", road_factor=1.12)

    # Jalur 2-hop memutar jauh via Pasteur (ITB -> Pasteur -> AlunAlun)
    _add_edge(graph, "Pasteur", "AlunAlun", road_factor=1.24)

    # Cabang utara & timur laut (menguji perbedaan ekspansi UCS vs A*)
    _add_edge(graph, "SimpangDago", "DagoAtas", road_factor=1.10)
    _add_edge(graph, "SimpangDago", "Dipatiukur", road_factor=1.12)
    _add_edge(graph, "Dipatiukur", "Gasibu", road_factor=1.12)

    # Jalur tengah lurus optimal (4 hop: ITB -> Tamansari -> Merdeka -> Braga -> AlunAlun)
    _add_edge(graph, "Tamansari", "Merdeka", road_factor=1.08)
    _add_edge(graph, "Merdeka", "Braga", road_factor=1.08)
    _add_edge(graph, "Braga", "AlunAlun", road_factor=1.08)

    # Cabang barat menengah
    _add_edge(graph, "Tamansari", "Cihampelas", road_factor=1.14)
    _add_edge(graph, "Cihampelas", "Pasirkaliki", road_factor=1.16)
    _add_edge(graph, "Pasirkaliki", "KebonJati", road_factor=1.15)
    _add_edge(graph, "KebonJati", "AlunAlun", road_factor=1.15)

    return graph, "ITB", "AlunAlun"


def build_local_trap_bandung_graph() -> tuple[dict[str, dict[str, Any]], str, str]:
    """Skenario 2: Stasiun Bandung -> Gedung Sate (Jebakan Heuristik / Macet Parah)."""
    coords = {
        "StasiunBandung": (-6.9126, 107.6025),
        "Wastukencana": (-6.9070, 107.6095),
        "TrunojoyoMacet": (-6.9042, 107.6148),
        "Pasirkaliki": (-6.9055, 107.5990),
        "Cihampelas": (-6.8965, 107.6042),
        "DagoBawah": (-6.8980, 107.6130),
        "Sudirman": (-6.9205, 107.5920),
        "KebonKalapa": (-6.9270, 107.6045),
        "GedungSate": (-6.9025, 107.6187),
    }
    graph = _create_graph(coords)

    # Jalur jebakan lurus ke tujuan: dekat secara Haversine, tapi macet ekstrem!
    _add_edge(graph, "StasiunBandung", "Wastukencana", road_factor=1.10, traffic_multiplier=1.0)
    _add_edge(graph, "Wastukencana", "TrunojoyoMacet", road_factor=1.12, traffic_multiplier=6.0)
    _add_edge(graph, "TrunojoyoMacet", "GedungSate", road_factor=1.15, traffic_multiplier=10.0)

    # Jalur alternatif lancar sedikit memutar (4 hop, total cost jauh lebih rendah)
    _add_edge(graph, "StasiunBandung", "Pasirkaliki", road_factor=1.10, traffic_multiplier=1.0)
    _add_edge(graph, "Pasirkaliki", "Cihampelas", road_factor=1.10, traffic_multiplier=1.0)
    _add_edge(graph, "Cihampelas", "DagoBawah", road_factor=1.08, traffic_multiplier=1.0)
    _add_edge(graph, "DagoBawah", "GedungSate", road_factor=1.10, traffic_multiplier=1.0)

    # Cabang selatan (menjauhi tujuan): dieksplorasi UCS, diabaikan A* berkat h(n)
    _add_edge(graph, "StasiunBandung", "Sudirman", road_factor=1.12, traffic_multiplier=1.0)
    _add_edge(graph, "StasiunBandung", "KebonKalapa", road_factor=1.12, traffic_multiplier=1.0)

    return graph, "StasiunBandung", "GedungSate"


def build_disconnected_bandung_graph() -> tuple[dict[str, dict[str, Any]], str, str]:
    """Skenario 3: Dipatiukur -> Trans Studio Bandung (Jalan Ditutup / Terisolasi)."""
    coords = {
        "Dipatiukur": (-6.8930, 107.6165),
        "Dago": (-6.8895, 107.6130),
        "Cikapayang": (-6.8980, 107.6120),
        "Gasibu": (-6.9003, 107.6187),
        "GatotSubroto": (-6.9255, 107.6305),
        "TransStudioBandung": (-6.9251, 107.6365),
    }
    graph = _create_graph(coords)

    # Komponen utara (terhubung di sekitar titik awal)
    _add_edge(graph, "Dipatiukur", "Dago", road_factor=1.10)
    _add_edge(graph, "Dago", "Cikapayang", road_factor=1.12)
    _add_edge(graph, "Cikapayang", "Gasibu", road_factor=1.10)
    _add_edge(graph, "Dipatiukur", "Gasibu", road_factor=1.12)

    # Komponen selatan (terisolasi — tidak ada ruas penghubung dari utara)
    _add_edge(graph, "GatotSubroto", "TransStudioBandung", road_factor=1.10)

    return graph, "Dipatiukur", "TransStudioBandung"


def test_heuristics() -> None:
    """Menguji akurasi dan batas validasi fungsi heuristik."""
    assert haversine_distance(-6.8915, 107.6107, -6.8915, 107.6107) == 0.0

    d_itb_alun = haversine_distance(-6.8915, 107.6107, -6.9218, 107.6071)
    d_alun_itb = haversine_distance(-6.9218, 107.6071, -6.8915, 107.6107)
    # Jarak garis lurus ITB -> Alun-Alun Bandung ~3.39 km
    assert 3300.0 < d_itb_alun < 3500.0
    assert abs(d_itb_alun - d_alun_itb) < 1e-9

    t_est = time_heuristic(-6.8915, 107.6107, -6.9218, 107.6071)
    assert abs(t_est - (d_itb_alun / 22.22)) < 1e-9

    try:
        time_heuristic(-6.8915, 107.6107, -6.9218, 107.6071, max_speed_mps=0.0)
        raise AssertionError("Seharusnya melempar ValueError untuk max_speed_mps <= 0")
    except ValueError:
        pass


def test_scenario_1_normal() -> list[dict[str, Any]]:
    """Skenario 1: Membuktikan perbedaan BFS, DFS, UCS, Greedy, dan A*."""
    graph, start, goal = build_normal_bandung_graph()
    _assert_admissibility_invariant(graph)

    results = run_pathfinding(graph, start, goal)
    by_algo = {res["algorithm"]: res for res in results}

    for algo in SUPPORTED_ALGORITHMS:
        _assert_result_schema(by_algo[algo], algo)
        assert by_algo[algo]["found"] is True
        assert by_algo[algo]["path_nodes"][0] == start
        assert by_algo[algo]["path_nodes"][-1] == goal

    optimal_path = ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"]

    # BFS memilih jumlah hop terkecil (2 hop via Pasteur), bukan biaya terkecil
    assert by_algo["bfs"]["path_nodes"] == ["ITB", "Pasteur", "AlunAlun"]
    assert by_algo["bfs"]["total_cost"] > by_algo["astar"]["total_cost"]

    # DFS menelusuri cabang pertama (jalur timur memutar) secara non-optimal
    assert by_algo["dfs"]["path_nodes"] == [
        "ITB",
        "Gasibu",
        "Supratman",
        "AhmadYani",
        "Kosambi",
        "AlunAlun",
    ]
    assert by_algo["dfs"]["total_cost"] > by_algo["astar"]["total_cost"]

    # UCS dan A* sama-sama menemukan rute optimal
    assert by_algo["ucs"]["path_nodes"] == optimal_path
    assert by_algo["astar"]["path_nodes"] == optimal_path
    assert by_algo["ucs"]["total_cost"] == by_algo["astar"]["total_cost"]

    # A* jauh lebih efisien (mengekspansi simpul lebih sedikit daripada UCS)
    assert by_algo["astar"]["nodes_explored"] < by_algo["ucs"]["nodes_explored"]

    # Greedy bergerak cepat langsung ke tujuan dengan ekspansi minimal
    assert by_algo["greedy"]["nodes_explored"] <= by_algo["astar"]["nodes_explored"]

    return results


def test_scenario_2_local_trap() -> list[dict[str, Any]]:
    """Skenario 2: A* & UCS optimal, sementara Greedy terjebak macet (local trap)."""
    graph, start, goal = build_local_trap_bandung_graph()
    _assert_admissibility_invariant(graph)

    results = run_pathfinding(graph, start, goal)
    by_algo = {res["algorithm"]: res for res in results}

    for algo in SUPPORTED_ALGORITHMS:
        _assert_result_schema(by_algo[algo], algo)
        assert by_algo[algo]["found"] is True

    trap_path = ["StasiunBandung", "Wastukencana", "TrunojoyoMacet", "GedungSate"]
    smooth_path = [
        "StasiunBandung",
        "Pasirkaliki",
        "Cihampelas",
        "DagoBawah",
        "GedungSate",
    ]

    # Greedy terjebak memilih rute lurus yang mahal akibat bobot kemacetan besar
    assert by_algo["greedy"]["path_nodes"] == trap_path
    # BFS juga terkena jebakan karena hanya melihat jumlah hop (3 hop < 4 hop)
    assert by_algo["bfs"]["path_nodes"] == trap_path

    # UCS dan A* tetap menemukan jalur alternatif lancar yang jauh lebih murah
    assert by_algo["ucs"]["path_nodes"] == smooth_path
    assert by_algo["astar"]["path_nodes"] == smooth_path
    assert by_algo["astar"]["total_cost"] == by_algo["ucs"]["total_cost"]
    assert by_algo["astar"]["total_cost"] < by_algo["greedy"]["total_cost"]
    assert by_algo["astar"]["nodes_explored"] < by_algo["ucs"]["nodes_explored"]

    return results


def test_scenario_3_disconnected() -> list[dict[str, Any]]:
    """Skenario 3: Semua algoritma mengembalikan found=False tanpa crash."""
    graph, start, goal = build_disconnected_bandung_graph()
    results = run_pathfinding(graph, start, goal)
    by_algo = {res["algorithm"]: res for res in results}

    for algo in SUPPORTED_ALGORITHMS:
        res = by_algo[algo]
        _assert_result_schema(res, algo)
        assert res["found"] is False
        assert res["path_nodes"] == []
        assert res["total_distance_m"] == 0.0
        assert res["total_cost"] == 0.0
        assert res["nodes_explored"] == 4

    return results


def test_edge_cases_and_runner() -> None:
    """Menguji edge case (start==goal, node tidak ada, validasi runner)."""
    graph, start, _ = build_normal_bandung_graph()

    # 1. start_node == goal_node
    for fn, algo in [
        (bfs_search, "bfs"),
        (dfs_search, "dfs"),
        (ucs_search, "ucs"),
        (greedy_best_first_search, "greedy"),
        (astar_search, "astar"),
    ]:
        res = fn(graph, start, start)
        _assert_result_schema(res, algo)
        assert res["found"] is True
        assert res["nodes_explored"] == 1
        assert res["total_distance_m"] == 0.0
        assert res["total_cost"] == 0.0
        assert res["path_nodes"] == [start]
        assert res["visited_edges"] == []

    # 2. Simpul tidak ditemukan pada graf
    missing_results = run_pathfinding(graph, "TIDAK_ADA", "AlunAlun")
    for res in missing_results:
        assert res["found"] is False
        assert res["nodes_explored"] == 0
        assert res["path_nodes"] == []

    # 3. Runner subset, case-insensitive & deduplikasi
    subset = run_pathfinding(graph, "ITB", "AlunAlun", algorithms=["ASTAR", "ucs", "astar"])
    assert [r["algorithm"] for r in subset] == ["astar", "ucs"]

    # 4. Pengujian opsional time_heuristic pada graf berbobot waktu (detik)
    time_graph = {
        node: {
            "lat": data["lat"],
            "lon": data["lon"],
            "neighbors": {
                nbr: {
                    "distance": edge["distance"],
                    "cost": round(edge["distance"] / 11.11, 3),  # ~40 km/jam (< 80 km/jam)
                }
                for nbr, edge in data["neighbors"].items()
            },
        }
        for node, data in graph.items()
    }
    time_res = run_pathfinding(
        time_graph, "ITB", "AlunAlun", algorithms=["ucs", "astar"], heuristic_fn=time_heuristic
    )
    assert time_res[0]["path_nodes"] == time_res[1]["path_nodes"]
    assert time_res[0]["total_cost"] == time_res[1]["total_cost"]

    # 5. Validasi nama algoritma tidak valid & list kosong
    for bad_input in ([], ["dijkstra"], [123]):
        try:
            run_pathfinding(graph, "ITB", "AlunAlun", algorithms=bad_input)  # type: ignore[arg-type]
            raise AssertionError(f"Seharusnya melempar ValueError untuk {bad_input}")
        except ValueError:
            pass


def _print_scenario_table(title: str, results: list[dict[str, Any]]) -> None:
    """Mencetak tabel ringkasan hasil pengujian ke terminal."""
    print(f"\n{'=' * 96}")
    print(f" {title}")
    print(f"{'=' * 96}")
    header = (
        f"{'Algoritma':<10} | {'Found':<6} | {'Nodes':>6} | "
        f"{'Jarak (m)':>10} | {'Cost':>10} | {'Waktu (ms)':>10} | Rute"
    )
    print(header)
    print("-" * 96)
    for res in results:
        route_str = " -> ".join(res["path_nodes"]) if res["path_nodes"] else "(tidak ditemukan)"
        print(
            f"{res['algorithm'].upper():<10} | "
            f"{str(res['found']):<6} | "
            f"{res['nodes_explored']:>6} | "
            f"{res['total_distance_m']:>10.1f} | "
            f"{res['total_cost']:>10.1f} | "
            f"{res['execution_time_ms']:>10.3f} | "
            f"{route_str}"
        )


def run_all_tests() -> None:
    """Menjalankan seluruh unit test dan mencetak tabel ringkasan 3 skenario."""
    test_heuristics()
    res_1 = test_scenario_1_normal()
    res_2 = test_scenario_2_local_trap()
    res_3 = test_scenario_3_disconnected()
    test_edge_cases_and_runner()

    _print_scenario_table(
        "SKENARIO 1 (NORMAL): ITB Ganesha -> Alun-Alun Bandung", res_1
    )
    _print_scenario_table(
        "SKENARIO 2 (LOCAL TRAP / MACET): Stasiun Bandung -> Gedung Sate", res_2
    )
    _print_scenario_table(
        "SKENARIO 3 (DISCONNECTED / BLOKIR): Dipatiukur -> Trans Studio Bandung", res_3
    )

    print(f"\n{'=' * 96}")
    print(" [PASS] Seluruh 5 pengujian (3 Skenario Bandung + Heuristik + Edge Cases) LULUS!")
    print(f"{'=' * 96}\n")


if __name__ == "__main__":
    run_all_tests()
