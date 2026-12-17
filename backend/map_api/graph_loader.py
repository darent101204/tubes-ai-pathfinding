"""Ekstraksi, penyaringan, parsing, dan caching graf jaringan jalan Kota Bandung.

Modul ini bertanggung jawab atas:
1. Mengunduh graf jaringan jalan berkendara (*drive*) Kota Bandung via OSMnx
   dan menyimpan *cache* lokal di ``backend/map_api/data/``.
2. Menyaring graf pada *Largest Strongly Connected Component* menggunakan
   ``nx.strongly_connected_components`` (tanpa fungsi *shortest-path* eksternal).
3. Mengonversi ``nx.MultiDiGraph`` ke struktur dictionary kontrak
   ``backend.ai_engine`` sembari menegakkan *admissibility guard* A*:
   ``cost >= distance >= haversine_distance(u, v)`` dan bebas *self-loop*.
4. Menyediakan *cache* JSON *atomic* agar waktu startup server ``< 3 detik``.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
import logging
import math
import os
from pathlib import Path
import tempfile
from typing import Any

import networkx as nx

from backend.ai_engine.heuristics import haversine_distance

from .config import MapApiSettings, settings as default_settings

logger = logging.getLogger(__name__)

EdgeDict = dict[str, float]
NodeDict = dict[str, Any]
GraphDict = dict[str, NodeDict]


@dataclass(frozen=True, slots=True)
class GraphMetadata:
    """Ringkasan metadata graf untuk endpoint ``/api/health`` dan ``/api/graph/info``."""

    node_count: int
    edge_count: int
    bbox: tuple[float, float, float, float]  # (min_lat, min_lon, max_lat, max_lon)

    def to_dict(self) -> dict[str, Any]:
        """Mengonversi metadata menjadi dictionary siap serialisasi JSON."""
        return {
            "node_count": self.node_count,
            "edge_count": self.edge_count,
            "bbox": list(self.bbox),
        }


def extract_largest_strongly_connected_component(
    graph_nx: nx.MultiDiGraph,
) -> nx.MultiDiGraph:
    """Menyaring graf hanya pada *Largest Strongly Connected Component* (SCC).

    Menjamin setiap simpul pada graf memiliki jalur masuk dan keluar yang valid
    sehingga menghindari simpul terisolasi (*dead island*). Menggunakan
    ``nx.strongly_connected_components`` (algoritma Tarjan, bukan fungsi
    *shortest-path*).

    Args:
        graph_nx: Graf berarah OSMnx/NetworkX.

    Returns:
        Salinan subgraf ``nx.MultiDiGraph`` dari komponen terhubung kuat terbesar.
    """
    if graph_nx.number_of_nodes() == 0:
        return graph_nx.copy()

    largest_component = max(nx.strongly_connected_components(graph_nx), key=len)
    return graph_nx.subgraph(largest_component).copy()


def _extract_node_coords(node_attrs: dict[str, Any], node_id: Any) -> tuple[float, float]:
    """Mengambil koordinat ``(lat, lon)`` dari atribut simpul OSMnx/NetworkX."""
    raw_lat = node_attrs.get("y", node_attrs.get("lat"))
    raw_lon = node_attrs.get("x", node_attrs.get("lon"))
    if raw_lat is None or raw_lon is None:
        raise ValueError(
            f"Simpul {node_id!r} tidak memiliki atribut koordinat ('y'/'x' atau 'lat'/'lon')."
        )
    lat = float(raw_lat)
    lon = float(raw_lon)
    if not (math.isfinite(lat) and math.isfinite(lon)):
        raise ValueError(f"Koordinat simpul {node_id!r} tidak valid: ({lat}, {lon}).")
    return lat, lon


def _parse_edge_length(raw_length: Any, fallback_haversine: float) -> float:
    """Mem-parse atribut ``length`` edge dengan fallback aman ke Haversine."""
    if raw_length is None:
        return fallback_haversine

    # Beberapa file GraphML atau atribut OSM dapat menyimpan list/string
    candidate = raw_length[0] if isinstance(raw_length, (list, tuple)) and raw_length else raw_length
    try:
        parsed = float(candidate)
    except (TypeError, ValueError):
        return fallback_haversine

    if not math.isfinite(parsed) or parsed < 0.0:
        return fallback_haversine
    return parsed


def parse_multidigraph_to_graph(
    graph_nx: nx.MultiDiGraph,
    *,
    largest_scc_only: bool = False,
) -> GraphDict:
    """Mengonversi ``nx.MultiDiGraph`` menjadi struktur graf kontrak ``ai_engine``.

    Aturan konversi:
    - Seluruh ``node_id`` dikonversi menjadi ``str``.
    - *Self-loop* (``u == v``) diabaikan.
    - *Parallel edges* dideduplikasi dengan memilih ``distance`` terkecil.
    - *Admissibility guard* A*: untuk setiap ruas ``(u, v)``,
      ``h = haversine_distance(lat_u, lon_u, lat_v, lon_v)``,
      ``distance = max(float(edge_length), h)``, dan ``cost = distance``
      tanpa pembulatan ke bawah.

    Args:
        graph_nx: Graf sumber bertipe ``nx.MultiDiGraph``.
        largest_scc_only: Jika ``True``, graf disaring terlebih dahulu ke
            *Largest Strongly Connected Component* sebelum dikonversi.

    Returns:
        Dictionary graf berformat kontrak ``backend.ai_engine``.
    """
    source_graph = (
        extract_largest_strongly_connected_component(graph_nx)
        if largest_scc_only
        else graph_nx
    )

    graph: GraphDict = {}
    for node_id, attrs in source_graph.nodes(data=True):
        node_key = str(node_id)
        lat, lon = _extract_node_coords(attrs, node_id)
        graph[node_key] = {
            "lat": lat,
            "lon": lon,
            "neighbors": {},
        }

    for u, v, edge_attrs in source_graph.edges(data=True):
        u_key = str(u)
        v_key = str(v)

        # Abaikan self-loop dan simpul yang tidak terdaftar
        if u_key == v_key or u_key not in graph or v_key not in graph:
            continue

        u_node = graph[u_key]
        v_node = graph[v_key]

        h_dist = haversine_distance(
            u_node["lat"],
            u_node["lon"],
            v_node["lat"],
            v_node["lon"],
        )
        raw_length = _parse_edge_length(edge_attrs.get("length"), h_dist)

        # Admissibility guard: cost >= distance >= haversine_distance(u, v)
        distance = raw_length if raw_length >= h_dist else h_dist
        cost = distance

        neighbors: dict[str, EdgeDict] = u_node["neighbors"]
        existing = neighbors.get(v_key)
        if existing is None or distance < existing["distance"]:
            neighbors[v_key] = {
                "distance": distance,
                "cost": cost,
            }

    return graph


def compute_graph_metadata(graph: GraphDict) -> GraphMetadata:
    """Menghitung ``node_count``, ``edge_count``, dan *bounding box* graf."""
    if not graph:
        return GraphMetadata(node_count=0, edge_count=0, bbox=(0.0, 0.0, 0.0, 0.0))

    min_lat = math.inf
    min_lon = math.inf
    max_lat = -math.inf
    max_lon = -math.inf
    edge_count = 0

    for node_data in graph.values():
        lat = float(node_data["lat"])
        lon = float(node_data["lon"])
        if lat < min_lat:
            min_lat = lat
        if lat > max_lat:
            max_lat = lat
        if lon < min_lon:
            min_lon = lon
        if lon > max_lon:
            max_lon = lon
        edge_count += len(node_data.get("neighbors", {}))

    return GraphMetadata(
        node_count=len(graph),
        edge_count=edge_count,
        bbox=(min_lat, min_lon, max_lat, max_lon),
    )


def audit_graph_admissibility(graph: GraphDict) -> dict[str, int]:
    """Mengaudit seluruh edge graf terhadap syarat *admissibility* dan *self-loop*.

    Returns:
        Dictionary berisi ``checked_edges``, ``self_loops``, dan
        ``admissibility_violations``.
    """
    checked_edges = 0
    self_loops = 0
    admissibility_violations = 0

    for u, node_data in graph.items():
        lat_u = float(node_data["lat"])
        lon_u = float(node_data["lon"])
        for v, edge in node_data.get("neighbors", {}).items():
            checked_edges += 1
            if u == v:
                self_loops += 1
                continue
            if v not in graph:
                admissibility_violations += 1
                continue
            h_dist = haversine_distance(
                lat_u,
                lon_u,
                float(graph[v]["lat"]),
                float(graph[v]["lon"]),
            )
            distance = float(edge["distance"])
            cost = float(edge["cost"])
            if distance < h_dist or cost < distance or distance < 0.0 or cost < 0.0:
                admissibility_violations += 1

    return {
        "checked_edges": checked_edges,
        "self_loops": self_loops,
        "admissibility_violations": admissibility_violations,
    }


def save_graph_json_atomic(graph: GraphDict, target_path: Path) -> Path:
    """Menyimpan graf ke file JSON secara *atomic* (write temp -> fsync -> replace)."""
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path: Path | None = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w",
            encoding="utf-8",
            dir=target_path.parent,
            prefix=f".{target_path.name}.",
            suffix=".tmp",
            delete=False,
        ) as tmp_file:
            tmp_path = Path(tmp_file.name)
            json.dump(graph, tmp_file, ensure_ascii=False, separators=(",", ":"))
            tmp_file.flush()
            os.fsync(tmp_file.fileno())
        os.replace(tmp_path, target_path)
    except Exception:
        if tmp_path is not None and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)
        raise
    return target_path


def load_graph_json(source_path: Path) -> GraphDict:
    """Memuat graf dictionary dari file *cache* JSON lokal."""
    with source_path.open("r", encoding="utf-8") as fp:
        data = json.load(fp)
    if not isinstance(data, dict) or not data:
        raise ValueError(f"File cache graf JSON tidak valid atau kosong: {source_path}")
    return data


def _save_graphml_atomic(graph_nx: nx.MultiDiGraph, target_path: Path) -> Path:
    """Menyimpan ``nx.MultiDiGraph`` ke GraphML secara *atomic*."""
    import osmnx as ox

    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_fd, tmp_name = tempfile.mkstemp(
        dir=target_path.parent,
        prefix=f".{target_path.name}.",
        suffix=".tmp",
    )
    os.close(tmp_fd)
    tmp_path = Path(tmp_name)
    try:
        ox.save_graphml(graph_nx, filepath=tmp_path)
        os.replace(tmp_path, target_path)
    except Exception:
        tmp_path.unlink(missing_ok=True)
        raise
    return target_path


def download_bandung_multidigraph(
    cfg: MapApiSettings | None = None,
) -> nx.MultiDiGraph:
    """Mengunduh graf jaringan jalan Kota Bandung dari OpenStreetMap via OSMnx.

    Mendukung *fallback* otomatis ke daftar mirror Overpass API apabila server
    utama sedang padat atau mengalami timeout (HTTP 429/502/504).
    """
    import osmnx as ox

    active_cfg = cfg or default_settings
    previous_url = ox.settings.overpass_url
    previous_timeout = ox.settings.requests_timeout
    previous_use_cache = ox.settings.use_cache
    last_error: Exception | None = None

    try:
        ox.settings.requests_timeout = active_cfg.overpass_timeout_s
        ox.settings.use_cache = False
        for endpoint in active_cfg.overpass_urls:
            ox.settings.overpass_url = endpoint
            logger.info(
                "Mengunduh graf OSMnx pusat=%s radius=%sm network_type=%s via %s...",
                active_cfg.bandung_center,
                active_cfg.bandung_radius_m,
                active_cfg.osm_network_type,
                endpoint,
            )
            try:
                return ox.graph_from_point(
                    active_cfg.bandung_center,
                    dist=active_cfg.bandung_radius_m,
                    dist_type="bbox",
                    network_type=active_cfg.osm_network_type,
                    simplify=True,
                )
            except Exception as exc:
                last_error = exc
                logger.warning(
                    "Gagal mengunduh dari %s (%s); mencoba mirror berikutnya...",
                    endpoint,
                    exc,
                )
    finally:
        ox.settings.overpass_url = previous_url
        ox.settings.requests_timeout = previous_timeout
        ox.settings.use_cache = previous_use_cache

    raise RuntimeError(
        "Seluruh endpoint Overpass API gagal mengunduh graf Bandung."
    ) from last_error


def load_or_build_bandung_graph(
    cfg: MapApiSettings | None = None,
    *,
    force_refresh: bool = False,
) -> GraphDict:
    """Memuat graf Bandung dari *cache* lokal atau membangunnya dari OSMnx.

    Urutan prioritas:
    1. Jika ``bandung_graph.json`` tersedia (dan ``force_refresh=False``), muat
       langsung dari JSON tanpa mengimpor OSMnx (*cold startup* cepat ``< 3 detik``).
    2. Jika belum ada namun ``bandung_drive.graphml`` tersedia, muat dari GraphML,
       saring ke *Largest Strongly Connected Component*, parse, lalu simpan JSON.
    3. Jika keduanya belum ada (atau ``force_refresh=True``), unduh dari OSMnx,
       simpan GraphML secara *atomic*, saring SCC, parse, lalu simpan JSON.

    Args:
        cfg: Objek konfigurasi ``MapApiSettings`` (default menggunakan ``settings``).
        force_refresh: Paksa unduh ulang dari OSMnx dan perbarui file *cache*.

    Returns:
        Dictionary graf jaringan jalan Kota Bandung sesuai kontrak ``ai_engine``.
    """
    active_cfg = cfg or default_settings
    json_path = active_cfg.graph_json_cache_path
    graphml_path = active_cfg.graphml_cache_path

    if not force_refresh and json_path.exists():
        logger.info("Memuat graf Bandung dari cache JSON: %s", json_path)
        return load_graph_json(json_path)

    if not force_refresh and graphml_path.exists():
        import osmnx as ox

        logger.info("Memuat graf Bandung dari cache GraphML: %s", graphml_path)
        raw_graph = ox.load_graphml(graphml_path)
    else:
        raw_graph = download_bandung_multidigraph(active_cfg)
        _save_graphml_atomic(raw_graph, graphml_path)
        logger.info("Cache GraphML tersimpan di: %s", graphml_path)

    scc_graph = extract_largest_strongly_connected_component(raw_graph)
    parsed_graph = parse_multidigraph_to_graph(scc_graph, largest_scc_only=False)
    save_graph_json_atomic(parsed_graph, json_path)
    logger.info(
        "Cache JSON tersimpan di %s (nodes=%d).",
        json_path,
        len(parsed_graph),
    )
    return parsed_graph

