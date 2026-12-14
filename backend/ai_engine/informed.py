"""Implementasi algoritma Informed Search murni (*from scratch*).

Algoritma yang disediakan:
- Greedy Best-First Search (``greedy``): Prioritas antrean berdasarkan $h(n)$.
- A* Search (``astar``): Prioritas antrean berdasarkan $f(n) = g(n) + h(n)$.

Menggunakan ``heapq`` sebagai Min-Heap dan fungsi heuristik default
``haversine_distance`` dari modul ``heuristics``.
"""

from __future__ import annotations

import heapq
import time
from typing import Any, Callable

from .heuristics import haversine_distance
from .uninformed import _build_result, _calculate_metrics, _reconstruct_path

HeuristicFn = Callable[[float, float, float, float], float]


def greedy_best_first_search(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
    heuristic_fn: HeuristicFn = haversine_distance,
) -> dict[str, Any]:
    """Mencari rute dengan Greedy Best-First Search berdasarkan nilai $h(n)$.

    Greedy Best-First selalu mengekspansi simpul yang secara heuristik paling
    dekat dengan tujuan tanpa memperhitungkan biaya tempuh yang sudah dilalui
    ($g(n)$). Algoritma ini sangat cepat namun tidak menjamin optimalitas dan
    rentan terjebak pada *local trap* (jalur lurus tetapi sangat macet).

    Args:
        graph: Graf jaringan jalan dengan atribut ``lat``, ``lon``, ``neighbors``.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.
        heuristic_fn: Fungsi heuristik ``(lat1, lon1, lat2, lon2) -> float``.
            Default menggunakan ``haversine_distance``.

    Returns:
        Dictionary hasil pencarian sesuai kontrak JSON tim.
    """
    start_time = time.perf_counter()

    if start_node not in graph or goal_node not in graph:
        return _build_result("greedy", False, start_time, 0, 0.0, 0.0, [], [])

    if start_node == goal_node:
        return _build_result("greedy", True, start_time, 1, 0.0, 0.0, [start_node], [])

    goal_lat = float(graph[goal_node]["lat"])
    goal_lon = float(graph[goal_node]["lon"])
    start_h = heuristic_fn(
        float(graph[start_node]["lat"]),
        float(graph[start_node]["lon"]),
        goal_lat,
        goal_lon,
    )

    # Elemen heap: (h_score, tie_breaker, node_id)
    priority_queue: list[tuple[float, int, Any]] = [(start_h, 0, start_node)]
    counter = 1
    visited: set[Any] = {start_node}
    came_from: dict[Any, Any] = {start_node: None}
    visited_edges: list[list[Any]] = []
    nodes_explored = 0

    while priority_queue:
        _, _, current = heapq.heappop(priority_queue)
        nodes_explored += 1

        if current == goal_node:
            path = _reconstruct_path(came_from, start_node, goal_node)
            total_distance, total_cost = _calculate_metrics(graph, path)
            return _build_result(
                "greedy",
                True,
                start_time,
                nodes_explored,
                total_distance,
                total_cost,
                path,
                visited_edges,
            )

        neighbors = graph[current].get("neighbors", {})
        for neighbor in neighbors:
            if neighbor not in graph or neighbor in visited:
                continue

            visited.add(neighbor)
            came_from[neighbor] = current
            visited_edges.append([current, neighbor])

            neighbor_h = heuristic_fn(
                float(graph[neighbor]["lat"]),
                float(graph[neighbor]["lon"]),
                goal_lat,
                goal_lon,
            )
            heapq.heappush(priority_queue, (neighbor_h, counter, neighbor))
            counter += 1

    return _build_result(
        "greedy", False, start_time, nodes_explored, 0.0, 0.0, [], visited_edges
    )


def astar_search(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
    heuristic_fn: HeuristicFn = haversine_distance,
) -> dict[str, Any]:
    """Mencari rute optimal dengan algoritma A* berdasarkan $f(n) = g(n) + h(n)$.

    Menggabungkan akumulasi biaya nyata $g(n)$ dari asal dan estimasi heuristik
    $h(n)$ ke tujuan. Selama $h(n)$ bersifat *admissible* ($h(n) <= h*(n)$) dan
    bobot edge non-negatif, A* dijamin menemukan jalur dengan total biaya paling
    minimum serta jauh lebih hemat ekspansi simpul dibanding UCS.

    Args:
        graph: Graf jaringan jalan dengan bobot ``cost >= 0``.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.
        heuristic_fn: Fungsi heuristik ``(lat1, lon1, lat2, lon2) -> float``.
            Default menggunakan ``haversine_distance``.

    Returns:
        Dictionary hasil pencarian sesuai kontrak JSON tim.

    Raises:
        ValueError: Jika ditemukan bobot edge bernilai negatif.
    """
    start_time = time.perf_counter()

    if start_node not in graph or goal_node not in graph:
        return _build_result("astar", False, start_time, 0, 0.0, 0.0, [], [])

    if start_node == goal_node:
        return _build_result("astar", True, start_time, 1, 0.0, 0.0, [start_node], [])

    goal_lat = float(graph[goal_node]["lat"])
    goal_lon = float(graph[goal_node]["lon"])
    start_h = heuristic_fn(
        float(graph[start_node]["lat"]),
        float(graph[start_node]["lon"]),
        goal_lat,
        goal_lon,
    )

    # Elemen heap: (f_score, h_score, tie_breaker, g_score, node_id)
    # Tie-breaking oleh h_score yang lebih kecil mempercepat konvergensi ke tujuan.
    priority_queue: list[tuple[float, float, int, float, Any]] = [
        (start_h, start_h, 0, 0.0, start_node)
    ]
    counter = 1
    best_g: dict[Any, float] = {start_node: 0.0}
    came_from: dict[Any, Any] = {start_node: None}
    visited_edges: list[list[Any]] = []
    nodes_explored = 0

    while priority_queue:
        _, _, _, current_g, current = heapq.heappop(priority_queue)

        # Lewati entri lama (stale) di heap jika jalur lebih murah sudah ditemukan
        if current_g > best_g.get(current, float("inf")):
            continue

        nodes_explored += 1

        if current == goal_node:
            path = _reconstruct_path(came_from, start_node, goal_node)
            total_distance, total_cost = _calculate_metrics(graph, path)
            return _build_result(
                "astar",
                True,
                start_time,
                nodes_explored,
                total_distance,
                total_cost,
                path,
                visited_edges,
            )

        neighbors = graph[current].get("neighbors", {})
        for neighbor, edge_data in neighbors.items():
            if neighbor not in graph:
                continue

            step_cost = float(edge_data["cost"])
            if step_cost < 0.0:
                raise ValueError(
                    f"Bobot edge negatif ({step_cost}) pada ({current} -> {neighbor}) "
                    "tidak didukung oleh A*."
                )

            tentative_g = current_g + step_cost
            if tentative_g < best_g.get(neighbor, float("inf")):
                best_g[neighbor] = tentative_g
                came_from[neighbor] = current
                visited_edges.append([current, neighbor])

                neighbor_h = heuristic_fn(
                    float(graph[neighbor]["lat"]),
                    float(graph[neighbor]["lon"]),
                    goal_lat,
                    goal_lon,
                )
                f_score = tentative_g + neighbor_h
                heapq.heappush(
                    priority_queue,
                    (f_score, neighbor_h, counter, tentative_g, neighbor),
                )
                counter += 1

    return _build_result(
        "astar", False, start_time, nodes_explored, 0.0, 0.0, [], visited_edges
    )
