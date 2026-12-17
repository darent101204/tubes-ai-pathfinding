"""Lapisan layanan bisnis (*service layer*) untuk Backend Map API.

Memisahkan logika orkestrasi (*nearest-node snapping* -> *copy-on-write*
modifikasi graf -> pemanggilan ``backend.ai_engine.run_pathfinding()`` ->
pembentukan ``node_coords``) dari definisi *route* FastAPI agar bersih dan
mudah diuji secara terisolasi.
"""

from __future__ import annotations

from backend.ai_engine import run_pathfinding

from .config import MapApiSettings, settings as default_settings
from .graph_loader import (
    GraphDict,
    GraphMetadata,
    compute_graph_metadata,
    load_or_build_bandung_graph,
)
from .graph_modifier import apply_graph_modifications
from .schemas import (
    AlgorithmResultSchema,
    GraphInfoResponse,
    HealthResponse,
    NearestNodeResponse,
    NeighborSchema,
    PresetLocationSchema,
    SolveRequest,
    SolveResponse,
)
from .spatial import SpatialIndex


class MapPathfindingService:
    """Orkestrator utama graf jaringan jalan Bandung dan AI Pathfinding Engine."""

    def __init__(
        self,
        graph: GraphDict,
        *,
        cfg: MapApiSettings | None = None,
        spatial_index: SpatialIndex | None = None,
        metadata: GraphMetadata | None = None,
    ) -> None:
        self.settings: MapApiSettings = cfg or default_settings
        self.graph: GraphDict = graph
        self.metadata: GraphMetadata = metadata or compute_graph_metadata(graph)
        self.spatial_index: SpatialIndex = spatial_index or SpatialIndex(
            graph,
            default_max_distance_m=self.settings.max_snap_distance_m,
        )

    @classmethod
    def from_settings(
        cls,
        cfg: MapApiSettings | None = None,
        *,
        force_refresh: bool = False,
    ) -> MapPathfindingService:
        """Memuat graf dari cache lokal/OSMnx lalu menginisialisasi layanan."""
        active_cfg = cfg or default_settings
        graph = load_or_build_bandung_graph(active_cfg, force_refresh=force_refresh)
        return cls(graph=graph, cfg=active_cfg)

    def get_health(self) -> HealthResponse:
        """Mengembalikan status kesehatan server dan statistik dasar graf."""
        return HealthResponse(
            status="ok",
            graph_loaded=True,
            node_count=self.metadata.node_count,
            edge_count=self.metadata.edge_count,
        )

    def get_graph_info(self) -> GraphInfoResponse:
        """Mengembalikan metadata graf (bbox, titik tengah default, dan preset Bandung)."""
        return GraphInfoResponse(
            node_count=self.metadata.node_count,
            edge_count=self.metadata.edge_count,
            bbox=list(self.metadata.bbox),
            default_center=[
                self.settings.bandung_center_lat,
                self.settings.bandung_center_lon,
            ],
            max_snap_distance_m=self.settings.max_snap_distance_m,
            presets=[
                PresetLocationSchema(
                    id=preset.id,
                    name=preset.name,
                    lat=preset.lat,
                    lon=preset.lon,
                    description=preset.description,
                )
                for preset in self.settings.presets
            ],
        )

    def get_nearest_node(self, lat: float, lon: float) -> NearestNodeResponse:
        """Memetakan koordinat ke simpul terdekat beserta daftar ruas tetangganya."""
        result = self.spatial_index.get_node_with_neighbors(self.graph, lat, lon)
        return NearestNodeResponse(
            node_id=result.node_id,
            lat=result.lat,
            lon=result.lon,
            snap_distance_m=round(result.snap_distance_m, 3),
            neighbors=[
                NeighborSchema(
                    node_id=nbr.node_id,
                    lat=nbr.lat,
                    lon=nbr.lon,
                    distance=round(nbr.distance, 3),
                    cost=round(nbr.cost, 3),
                )
                for nbr in result.neighbors
            ],
        )

    def solve(self, request: SolveRequest) -> SolveResponse:
        """Menjalankan alur lengkap pencarian rute melalui ``backend.ai_engine``."""
        start_snap = self.spatial_index.find_nearest_node(
            request.start.lat,
            request.start.lon,
        )
        goal_snap = self.spatial_index.find_nearest_node(
            request.goal.lat,
            request.goal.lon,
        )

        modification = apply_graph_modifications(
            self.graph,
            traffic_overrides=request.traffic_overrides,
            blocked_edges=request.blocked_edges,
            default_bidirectional_overrides=self.settings.default_modifier_bidirectional,
            bidirectional_blocks=request.bidirectional_blocks,
        )

        # Seluruh pencarian rute wajib didelegasikan ke backend.ai_engine.run_pathfinding()
        raw_results = run_pathfinding(
            graph=modification.graph,
            start_node=start_snap.node_id,
            goal_node=goal_snap.node_id,
            algorithms=request.algorithms,
        )

        # Kumpulkan koordinat unik seluruh simpul di path_nodes, visited_edges,
        # serta minimal start_node dan goal_node untuk rendering Leaflet.
        referenced_nodes: set[str] = {start_snap.node_id, goal_snap.node_id}
        for res in raw_results:
            referenced_nodes.update(res["path_nodes"])
            for edge in res["visited_edges"]:
                referenced_nodes.add(edge[0])
                referenced_nodes.add(edge[1])

        node_coords: dict[str, list[float]] = {
            nid: [self.graph[nid]["lat"], self.graph[nid]["lon"]]
            for nid in referenced_nodes
            if nid in self.graph
        }

        # Gunakan model_construct untuk output terpercaya dari ai_engine agar
        # tidak memvalidasi ulang puluhan ribu pasangan visited_edges di Python.
        return SolveResponse.model_construct(
            start_node=start_snap.node_id,
            goal_node=goal_snap.node_id,
            results=[AlgorithmResultSchema.model_construct(**res) for res in raw_results],
            node_coords=node_coords,
            warnings=modification.warnings,
        )
