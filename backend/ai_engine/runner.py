"""Antarmuka utama (*facade*) untuk mengeksekusi algoritma pathfinding.

Modul ini dirancang agar Backend API (FastAPI) dapat memanggil satu atau
beberapa algoritma pencarian sekaligus secara seragam, aman, dan tervalidasi.
"""

from __future__ import annotations

from typing import Any, Callable

from .informed import HeuristicFn, astar_search, greedy_best_first_search
from .uninformed import bfs_search, dfs_search, ucs_search

SUPPORTED_ALGORITHMS: tuple[str, ...] = ("bfs", "dfs", "ucs", "greedy", "astar")

_INFORMED_ALGORITHMS: frozenset[str] = frozenset({"greedy", "astar"})

ALGORITHM_REGISTRY: dict[str, Callable[..., dict[str, Any]]] = {
    "bfs": bfs_search,
    "dfs": dfs_search,
    "ucs": ucs_search,
    "greedy": greedy_best_first_search,
    "astar": astar_search,
}


def run_pathfinding(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
    algorithms: list[str] | None = None,
    heuristic_fn: HeuristicFn | None = None,
) -> list[dict[str, Any]]:
    """Menjalankan satu atau beberapa algoritma pathfinding pada graf yang sama.

    Args:
        graph: Graf jaringan jalan sesuai kontrak struktur tim.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.
        algorithms: Daftar nama algoritma yang ingin dijalankan. Jika ``None``,
            seluruh 5 algoritma dijalankan secara berurutan:
            ``["bfs", "dfs", "ucs", "greedy", "astar"]``.
        heuristic_fn: Fungsi heuristik opsional (mis. ``time_heuristic``) yang
            diteruskan ke algoritma Informed Search (``greedy`` dan ``astar``).
            Jika ``None``, digunakan ``haversine_distance`` bawaan.

    Returns:
        Daftar dictionary hasil pencarian terurut sesuai daftar algoritma yang
        diminta (tanpa duplikasi).

    Raises:
        ValueError: Jika ``algorithms`` berupa list kosong, mengandung tipe
            non-string, atau mencantumkan nama algoritma yang tidak dikenal.
    """
    if algorithms is None:
        selected = list(SUPPORTED_ALGORITHMS)
    else:
        if len(algorithms) == 0:
            raise ValueError(
                "Parameter 'algorithms' tidak boleh kosong. "
                f"Pilihan tersedia: {', '.join(SUPPORTED_ALGORITHMS)}."
            )

        selected = []
        seen: set[str] = set()
        invalid: list[str] = []

        for item in algorithms:
            if not isinstance(item, str):
                raise ValueError(
                    f"Nama algoritma harus berupa string, diterima: {type(item).__name__}."
                )
            normalized = item.strip().lower()
            if normalized not in ALGORITHM_REGISTRY:
                invalid.append(item)
                continue
            if normalized not in seen:
                seen.add(normalized)
                selected.append(normalized)

        if invalid:
            raise ValueError(
                f"Algoritma tidak dikenal: {invalid}. "
                f"Algoritma yang didukung: {list(SUPPORTED_ALGORITHMS)}."
            )

    results: list[dict[str, Any]] = []
    for algo_name in selected:
        search_fn = ALGORITHM_REGISTRY[algo_name]
        if heuristic_fn is not None and algo_name in _INFORMED_ALGORITHMS:
            result = search_fn(graph, start_node, goal_node, heuristic_fn=heuristic_fn)
        else:
            result = search_fn(graph, start_node, goal_node)
        results.append(result)

    return results
