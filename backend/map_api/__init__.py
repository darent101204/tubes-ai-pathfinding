"""Modul Backend Map API Service untuk proyek ``tubes-ai-pathfinding``.

Menyediakan ekstraksi dan caching graf jaringan jalan Kota Bandung (OSMnx),
pemetaan koordinat ke simpul terdekat (*nearest-node snapping*), pemodelan
kemacetan/penutupan jalan secara *stateless*, serta REST API FastAPI yang
terintegrasi dengan ``backend.ai_engine``.
"""

from .config import (
    BANDUNG_CENTER,
    BANDUNG_PRESETS,
    BANDUNG_RADIUS_M,
    MAX_SNAP_DISTANCE_M,
    MapApiSettings,
    PresetLocation,
    get_settings,
    settings,
)
from .graph_loader import (
    GraphDict,
    GraphMetadata,
    audit_graph_admissibility,
    compute_graph_metadata,
    extract_largest_strongly_connected_component,
    load_graph_json,
    load_or_build_bandung_graph,
    parse_multidigraph_to_graph,
    save_graph_json_atomic,
)
from .graph_modifier import (
    ModificationResult,
    TrafficOverrideSpec,
    apply_graph_modifications,
)
from .spatial import (
    CoordinateOutOfBoundsError,
    NearestNodeResult,
    NeighborInfo,
    NodeWithNeighborsResult,
    SpatialIndex,
)
from .services import MapPathfindingService
from .main import create_app

__version__ = "1.0.0"

__all__ = [
    "__version__",
    "BANDUNG_CENTER",
    "BANDUNG_PRESETS",
    "BANDUNG_RADIUS_M",
    "MAX_SNAP_DISTANCE_M",
    "MapApiSettings",
    "PresetLocation",
    "get_settings",
    "settings",
    "GraphDict",
    "GraphMetadata",
    "audit_graph_admissibility",
    "compute_graph_metadata",
    "extract_largest_strongly_connected_component",
    "load_graph_json",
    "load_or_build_bandung_graph",
    "parse_multidigraph_to_graph",
    "save_graph_json_atomic",
    "ModificationResult",
    "TrafficOverrideSpec",
    "apply_graph_modifications",
    "CoordinateOutOfBoundsError",
    "NearestNodeResult",
    "NeighborInfo",
    "NodeWithNeighborsResult",
    "SpatialIndex",
    "MapPathfindingService",
    "create_app",
]

