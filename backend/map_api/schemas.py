"""Skema request dan response Pydantic v2 untuk Backend Map API (`backend/map_api/`).

Seluruh kontrak ``POST /api/solve`` dijaga 100% kompatibel dengan ``README.md``
dan ``backend/map_api/MAP_API.md``.
"""

from __future__ import annotations

import math
from typing import Any

from pydantic import BaseModel, Field, field_validator

from backend.ai_engine import SUPPORTED_ALGORITHMS

_SUPPORTED_ALGO_SET: frozenset[str] = frozenset(SUPPORTED_ALGORITHMS)


class Coordinate(BaseModel):
    """Koordinat geografis lintang dan bujur (derajat desimal)."""

    lat: float = Field(..., ge=-90.0, le=90.0, description="Lintang dalam derajat desimal [-90, 90].")
    lon: float = Field(..., ge=-180.0, le=180.0, description="Bujur dalam derajat desimal [-180, 180].")

    @field_validator("lat", "lon")
    @classmethod
    def _validate_finite(cls, value: float) -> float:
        if not math.isfinite(value):
            raise ValueError("Koordinat harus berupa angka finite (bukan NaN atau Infinity).")
        return value


class TrafficOverrideItem(BaseModel):
    """Perubahan faktor kemacetan pada satu ruas jalan ``(u, v)``."""

    u: str = Field(..., min_length=1, description="ID simpul asal ruas.")
    v: str = Field(..., min_length=1, description="ID simpul tujuan ruas.")
    multiplier: float = Field(
        ...,
        ge=1.0,
        description="Faktor pengali biaya kemacetan (>= 1.0 agar A* tetap admissible).",
    )
    bidirectional: bool | None = Field(
        default=None,
        description=(
            "Jika True, terapkan juga ke ruas balik (v, u) apabila ada. "
            "Jika None, mengikuti default konfigurasi server (True)."
        ),
    )

    @field_validator("u", "v")
    @classmethod
    def _validate_node_id(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("ID simpul 'u' dan 'v' tidak boleh kosong.")
        return cleaned

    @field_validator("multiplier")
    @classmethod
    def _validate_multiplier(cls, value: float) -> float:
        if not math.isfinite(value) or value < 1.0:
            raise ValueError("multiplier harus finite dan bernilai >= 1.0.")
        return value


class SolveRequest(BaseModel):
    """Request body untuk endpoint utama ``POST /api/solve``."""

    start: Coordinate = Field(..., description="Koordinat titik asal.")
    goal: Coordinate = Field(..., description="Koordinat titik tujuan.")
    algorithms: list[str] = Field(
        default_factory=lambda: list(SUPPORTED_ALGORITHMS),
        description="Daftar algoritma pathfinding yang dijalankan.",
    )
    traffic_overrides: list[TrafficOverrideItem] = Field(
        default_factory=list,
        description="Daftar ruas jalan dengan faktor kemacetan tambahan.",
    )
    blocked_edges: list[tuple[str, str]] = Field(
        default_factory=list,
        description="Daftar ruas jalan yang ditutup/diblokir dalam format [[u, v], ...].",
    )
    bidirectional_blocks: bool | None = Field(
        default=None,
        description=(
            "Jika True, blokir juga ruas balik (v, u) apabila ada. "
            "Jika None, mengikuti default konfigurasi server (True)."
        ),
    )

    @field_validator("algorithms")
    @classmethod
    def _validate_algorithms(cls, value: list[str]) -> list[str]:
        if not value:
            raise ValueError(
                "Parameter 'algorithms' tidak boleh kosong. "
                f"Pilihan tersedia: {list(SUPPORTED_ALGORITHMS)}."
            )

        normalized_list: list[str] = []
        seen: set[str] = set()
        invalid: list[str] = []

        for item in value:
            norm = item.strip().lower()
            if norm not in _SUPPORTED_ALGO_SET:
                invalid.append(item)
                continue
            if norm not in seen:
                seen.add(norm)
                normalized_list.append(norm)

        if invalid:
            raise ValueError(
                f"Algoritma tidak dikenal: {invalid}. "
                f"Algoritma yang didukung: {list(SUPPORTED_ALGORITHMS)}."
            )

        return normalized_list

    @field_validator("blocked_edges", mode="before")
    @classmethod
    def _validate_blocked_edges(cls, value: Any) -> Any:
        if value is None:
            return []
        if not isinstance(value, (list, tuple)):
            raise ValueError("Parameter 'blocked_edges' harus berupa list pasangan [u, v].")

        validated: list[tuple[str, str]] = []
        for idx, edge in enumerate(value):
            if isinstance(edge, (str, bytes)) or not isinstance(edge, (list, tuple)) or len(edge) != 2:
                raise ValueError(
                    f"blocked_edges[{idx}] harus berupa pasangan tepat 2 ID simpul [u, v]."
                )
            u_raw, v_raw = edge[0], edge[1]
            if not isinstance(u_raw, str) or not isinstance(v_raw, str):
                raise ValueError(
                    f"blocked_edges[{idx}] harus berisi pasangan string ID simpul [u, v]."
                )
            u_clean = u_raw.strip()
            v_clean = v_raw.strip()
            if not u_clean or not v_clean:
                raise ValueError(
                    f"blocked_edges[{idx}] tidak boleh berisi ID simpul kosong."
                )
            validated.append((u_clean, v_clean))

        return validated


class AlgorithmResultSchema(BaseModel):
    """Hasil eksekusi satu algoritma — persis 8 field kontrak ``backend.ai_engine``."""

    algorithm: str
    found: bool
    execution_time_ms: float
    nodes_explored: int
    total_distance_m: float
    total_cost: float
    path_nodes: list[str]
    visited_edges: list[list[str]]


class SolveResponse(BaseModel):
    """Response body untuk endpoint utama ``POST /api/solve``."""

    start_node: str
    goal_node: str
    results: list[AlgorithmResultSchema]
    node_coords: dict[str, list[float]]
    warnings: list[str] = Field(default_factory=list)


class HealthResponse(BaseModel):
    """Response body untuk endpoint ``GET /api/health``."""

    status: str
    graph_loaded: bool
    node_count: int
    edge_count: int


class PresetLocationSchema(BaseModel):
    """Item lokasi preset landmark populer Kota Bandung."""

    id: str
    name: str
    lat: float
    lon: float
    description: str


class GraphInfoResponse(BaseModel):
    """Response body untuk endpoint ``GET /api/graph/info``."""

    node_count: int
    edge_count: int
    bbox: list[float]
    default_center: list[float]
    max_snap_distance_m: float
    presets: list[PresetLocationSchema]


class NearestNodeRequest(Coordinate):
    """Request body untuk endpoint ``POST /api/nodes/nearest``."""


class NeighborSchema(BaseModel):
    """Detail satu simpul tetangga dari simpul yang dipilih."""

    node_id: str
    lat: float
    lon: float
    distance: float
    cost: float


class NearestNodeResponse(BaseModel):
    """Response body untuk endpoint ``POST /api/nodes/nearest``."""

    node_id: str
    lat: float
    lon: float
    snap_distance_m: float
    neighbors: list[NeighborSchema]

