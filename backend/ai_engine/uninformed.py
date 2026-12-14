"""Implementasi algoritma Uninformed Search murni (*from scratch*).

Algoritma yang disediakan:
- Breadth-First Search (BFS) menggunakan ``collections.deque`` (FIFO Queue).
- Depth-First Search (DFS) menggunakan ``list`` sebagai LIFO Stack.
- Uniform Cost Search (UCS) menggunakan ``heapq`` (Min-Heap berdasarkan biaya g(n)).

Struktur graf input:
    graph = {
        node_id: {
            "lat": float,
            "lon": float,
            "neighbors": {
                neighbor_id: {
                    "distance": float,
                    "cost": float,
                }
            },
        }
    }
"""

from __future__ import annotations

from collections import deque
import heapq
import time
from typing import Any


def _reconstruct_path(
    came_from: dict[Any, Any],
    start_node: Any,
    goal_node: Any,
) -> list[Any]:
    """Merekonstruksi urutan simpul dari ``start_node`` ke ``goal_node``.

    Menelusuri peta parent ``came_from`` secara mundur dari tujuan ke asal,
    dilengkapi proteksi terhadap siklus atau jalur tidak lengkap.

    Args:
        came_from: Pemetaan ``{node: parent_node}`` hasil penelusuran graf.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.

    Returns:
        Daftar simpul terurut ``[start_node, ..., goal_node]``, atau list
        kosong apabila jalur tidak valid.
    """
    if start_node == goal_node:
        return [start_node]

    if goal_node not in came_from:
        return []

    path: list[Any] = []
    current: Any = goal_node
    seen: set[Any] = set()

    while current is not None:
        if current in seen:
            return []
        seen.add(current)
        path.append(current)
        if current == start_node:
            path.reverse()
            return path
        current = came_from.get(current)

    return []


def _calculate_metrics(
    graph: dict[Any, dict[str, Any]],
    path: list[Any],
) -> tuple[float, float]:
    """Menghitung total jarak (meter) dan total bobot biaya dari sebuah jalur.

    Args:
        graph: Graf jaringan jalan sesuai skema kontrak tim.
        path: Daftar simpul berurutan dari asal ke tujuan.

    Returns:
        Tuple ``(total_distance_m, total_cost)`` dibulatkan 3 desimal.
    """
    if len(path) < 2:
        return 0.0, 0.0

    total_distance = 0.0
    total_cost = 0.0

    for idx in range(len(path) - 1):
        u = path[idx]
        v = path[idx + 1]
        edge = graph[u]["neighbors"][v]
        total_distance += float(edge["distance"])
        total_cost += float(edge["cost"])

    return round(total_distance, 3), round(total_cost, 3)


def _build_result(
    algorithm: str,
    found: bool,
    start_time: float,
    nodes_explored: int,
    total_distance_m: float,
    total_cost: float,
    path_nodes: list[Any],
    visited_edges: list[list[Any]],
) -> dict[str, Any]:
    """Membentuk dictionary hasil pencarian sesuai kontrak JSON tim."""
    elapsed_ms = round((time.perf_counter() - start_time) * 1000.0, 3)
    return {
        "algorithm": algorithm,
        "found": found,
        "execution_time_ms": elapsed_ms,
        "nodes_explored": nodes_explored,
        "total_distance_m": float(total_distance_m),
        "total_cost": float(total_cost),
        "path_nodes": path_nodes,
        "visited_edges": visited_edges,
    }


def bfs_search(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
) -> dict[str, Any]:
    """Mencari rute dengan Breadth-First Search (FIFO Queue / ``deque``).

    BFS menjamin jumlah langkah (hop/edge) paling sedikit, namun tidak
    mempertimbangkan bobot jarak maupun biaya kemacetan pada tiap ruas jalan.

    Args:
        graph: Graf jaringan jalan.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.

    Returns:
        Dictionary hasil pencarian sesuai kontrak JSON tim.
    """
    start_time = time.perf_counter()

    if start_node not in graph or goal_node not in graph:
        return _build_result("bfs", False, start_time, 0, 0.0, 0.0, [], [])

    if start_node == goal_node:
        return _build_result("bfs", True, start_time, 1, 0.0, 0.0, [start_node], [])

    queue: deque[Any] = deque([start_node])
    visited: set[Any] = {start_node}
    came_from: dict[Any, Any] = {start_node: None}
    visited_edges: list[list[Any]] = []
    nodes_explored = 0

    while queue:
        current = queue.popleft()
        nodes_explored += 1

        if current == goal_node:
            path = _reconstruct_path(came_from, start_node, goal_node)
            total_distance, total_cost = _calculate_metrics(graph, path)
            return _build_result(
                "bfs",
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
            queue.append(neighbor)

    return _build_result(
        "bfs", False, start_time, nodes_explored, 0.0, 0.0, [], visited_edges
    )


def dfs_search(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
) -> dict[str, Any]:
    """Mencari rute dengan Depth-First Search iteratif (LIFO Stack / ``list``).

    Implementasi iteratif mencegah ``RecursionError`` pada graf jaringan jalan
    berskala besar. DFS menelusuri satu cabang sedalam mungkin terlebih dahulu
    sehingga rute yang ditemukan sangat bergantung pada urutan tetangga dan
    tidak menjamin optimalitas jarak maupun biaya.

    Args:
        graph: Graf jaringan jalan.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.

    Returns:
        Dictionary hasil pencarian sesuai kontrak JSON tim.
    """
    start_time = time.perf_counter()

    if start_node not in graph or goal_node not in graph:
        return _build_result("dfs", False, start_time, 0, 0.0, 0.0, [], [])

    if start_node == goal_node:
        return _build_result("dfs", True, start_time, 1, 0.0, 0.0, [start_node], [])

    # Menyimpan tuple (simpul, parent) agar urutan visited_edges dan came_from
    # persis mengikuti urutan penelusuran depth-first aktual.
    stack: list[tuple[Any, Any]] = [(start_node, None)]
    visited: set[Any] = set()
    came_from: dict[Any, Any] = {}
    visited_edges: list[list[Any]] = []
    nodes_explored = 0

    while stack:
        current, parent = stack.pop()
        if current in visited:
            continue

        visited.add(current)
        came_from[current] = parent
        if parent is not None:
            visited_edges.append([parent, current])
        nodes_explored += 1

        if current == goal_node:
            path = _reconstruct_path(came_from, start_node, goal_node)
            total_distance, total_cost = _calculate_metrics(graph, path)
            return _build_result(
                "dfs",
                True,
                start_time,
                nodes_explored,
                total_distance,
                total_cost,
                path,
                visited_edges,
            )

        neighbors = list(graph[current].get("neighbors", {}).keys())
        # Push secara terbalik agar tetangga pertama diekspansi lebih dulu
        for neighbor in reversed(neighbors):
            if neighbor in graph and neighbor not in visited:
                stack.append((neighbor, current))

    return _build_result(
        "dfs", False, start_time, nodes_explored, 0.0, 0.0, [], visited_edges
    )


def ucs_search(
    graph: dict[Any, dict[str, Any]],
    start_node: Any,
    goal_node: Any,
) -> dict[str, Any]:
    """Mencari rute optimal dengan Uniform Cost Search (Min-Heap / ``heapq``).

    UCS mengekspansi simpul dengan akumulasi biaya nyata $g(n)$ paling kecil
    terlebih dahulu. Menjamin solusi optimal selama seluruh bobot edge non-negatif,
    namun melakukan ekspansi menyebar ke segala arah tanpa panduan heuristik.

    Args:
        graph: Graf jaringan jalan dengan bobot ``cost >= 0``.
        start_node: ID simpul asal.
        goal_node: ID simpul tujuan.

    Returns:
        Dictionary hasil pencarian sesuai kontrak JSON tim.

    Raises:
        ValueError: Jika ditemukan bobot edge bernilai negatif.
    """
    start_time = time.perf_counter()

    if start_node not in graph or goal_node not in graph:
        return _build_result("ucs", False, start_time, 0, 0.0, 0.0, [], [])

    if start_node == goal_node:
        return _build_result("ucs", True, start_time, 1, 0.0, 0.0, [start_node], [])

    # Elemen heap: (g_cost, tie_breaker, node_id)
    priority_queue: list[tuple[float, int, Any]] = [(0.0, 0, start_node)]
    counter = 1
    best_g: dict[Any, float] = {start_node: 0.0}
    came_from: dict[Any, Any] = {start_node: None}
    closed_set: set[Any] = set()
    visited_edges: list[list[Any]] = []
    nodes_explored = 0

    while priority_queue:
        current_g, _, current = heapq.heappop(priority_queue)

        if current in closed_set:
            continue
        closed_set.add(current)
        nodes_explored += 1

        if current == goal_node:
            path = _reconstruct_path(came_from, start_node, goal_node)
            total_distance, total_cost = _calculate_metrics(graph, path)
            return _build_result(
                "ucs",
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
            if neighbor not in graph or neighbor in closed_set:
                continue

            step_cost = float(edge_data["cost"])
            if step_cost < 0.0:
                raise ValueError(
                    f"Bobot edge negatif ({step_cost}) pada ({current} -> {neighbor}) "
                    "tidak didukung oleh UCS."
                )

            tentative_g = current_g + step_cost
            if tentative_g < best_g.get(neighbor, float("inf")):
                best_g[neighbor] = tentative_g
                came_from[neighbor] = current
                visited_edges.append([current, neighbor])
                heapq.heappush(priority_queue, (tentative_g, counter, neighbor))
                counter += 1

    return _build_result(
        "ucs", False, start_time, nodes_explored, 0.0, 0.0, [], visited_edges
    )
