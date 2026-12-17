"""Indeks spasial cepat (*nearest-node snapping*) berbasis vektorisasi NumPy.

Memetakan koordinat geografis ``(lat, lon)`` ke simpul graf jaringan jalan
terdekat dalam waktu ``< 1 ms`` pada graf Bandung (~13.000 simpul) tanpa
memerlukan dependensi ``scipy``. Jarak final dihitung ulang menggunakan
``backend.ai_engine.heuristics.haversine_distance`` demi konsistensi 100%.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Any

import numpy as np

from backend.ai_engine.heuristics import haversine_distance

from .config import settings as default_settings
from .graph_loader import GraphDict


class CoordinateOutOfBoundsError(ValueError):
    """Dilempar saat koordinat terlalu jauh dari jaringan jalan graf."""

    def __init__(
        self,
        *,
        lat: float,
        lon: float,
        distance_m: float,
        max_distance_m: float,
        nearest_node_id: str | None = None,
    ) -> None:
        self.lat = lat
        self.lon = lon
        self.distance_m = distance_m
        self.max_distance_m = max_distance_m
        self.nearest_node_id = nearest_node_id
        super().__init__(
            f"Koordinat ({lat:.6f}, {lon:.6f}) berada di luar jangkauan peta Bandung: "
            f"jarak ke simpul terdekat {distance_m:.1f} m melebihi batas maksimum "
            f"{max_distance_m:.1f} m."
        )


@dataclass(frozen=True, slots=True)
class NearestNodeResult:
    """Hasil pemetaan koordinat ke simpul terdekat pada graf."""

    node_id: str
    lat: float
    lon: float
    snap_distance_m: float

    def to_dict(self) -> dict[str, Any]:
        """Mengonversi hasil menjadi dictionary siap serialisasi JSON."""
        return {
            "node_id": self.node_id,
            "lat": self.lat,
            "lon": self.lon,
            "snap_distance_m": round(self.snap_distance_m, 3),
        }


@dataclass(frozen=True, slots=True)
class NeighborInfo:
    """Informasi simpul tetangga beserta bobot ruas untuk pemilihan edge di frontend."""

    node_id: str
    lat: float
    lon: float
    distance: float
    cost: float

    def to_dict(self) -> dict[str, Any]:
        """Mengonversi informasi tetangga menjadi dictionary siap serialisasi JSON."""
        return {
            "node_id": self.node_id,
            "lat": self.lat,
            "lon": self.lon,
            "distance": round(self.distance, 3),
            "cost": round(self.cost, 3),
        }


@dataclass(frozen=True, slots=True)
class NodeWithNeighborsResult:
    """Hasil pencarian simpul terdekat lengkap dengan daftar tetangganya."""

    node_id: str
    lat: float
    lon: float
    snap_distance_m: float
    neighbors: list[NeighborInfo]

    def to_dict(self) -> dict[str, Any]:
        """Mengonversi hasil lengkap menjadi dictionary siap serialisasi JSON."""
        return {
            "node_id": self.node_id,
            "lat": self.lat,
            "lon": self.lon,
            "snap_distance_m": round(self.snap_distance_m, 3),
            "neighbors": [neighbor.to_dict() for neighbor in self.neighbors],
        }


class SpatialIndex:
    """Indeks *nearest-node* berbasis vektorisasi NumPy Haversine.

    Mem-pra-komputasi array ``lats_rad``, ``lons_rad``, dan ``cos_lats`` satu
    kali saat inisialisasi agar setiap query *lookup* berjalan dalam orde
    sub-milidetik tanpa alokasi objek besar.
    """

    def __init__(
        self,
        graph: GraphDict,
        *,
        default_max_distance_m: float | None = None,
    ) -> None:
        self._default_max_distance_m: float = (
            default_settings.max_snap_distance_m
            if default_max_distance_m is None
            else float(default_max_distance_m)
        )

        node_ids = list(graph.keys())
        self._node_ids: tuple[str, ...] = tuple(node_ids)

        if not node_ids:
            empty = np.empty(0, dtype=np.float64)
            self._lats_deg = empty
            self._lons_deg = empty
            self._lats_rad = empty
            self._lons_rad = empty
            self._cos_lats = empty
            return

        lats_deg = np.fromiter(
            (float(graph[nid]["lat"]) for nid in node_ids),
            dtype=np.float64,
            count=len(node_ids),
        )
        lons_deg = np.fromiter(
            (float(graph[nid]["lon"]) for nid in node_ids),
            dtype=np.float64,
            count=len(node_ids),
        )
        lats_rad = np.radians(lats_deg)
        lons_rad = np.radians(lons_deg)

        self._lats_deg = lats_deg
        self._lons_deg = lons_deg
        self._lats_rad = lats_rad
        self._lons_rad = lons_rad
        self._cos_lats = np.cos(lats_rad)

    @property
    def size(self) -> int:
        """Jumlah simpul yang terindeks."""
        return len(self._node_ids)

    @property
    def default_max_distance_m(self) -> float:
        """Batas maksimum jarak *snap* default dalam meter."""
        return self._default_max_distance_m

    def find_nearest_node(
        self,
        lat: float,
        lon: float,
        max_distance_m: float | None = None,
    ) -> NearestNodeResult:
        """Mencari simpul graf terdekat untuk koordinat ``(lat, lon)``.

        Menggunakan nilai tengah Haversine ``a = sin²(Δφ/2) + cos(φ1)cos(φ2)sin²(Δλ/2)``
        yang bersifat monoton naik terhadap jarak permukaan bola, sehingga
        ``argmin(a)`` identik secara matematis dengan pencarian jarak Haversine
        minimum tanpa menghitung ``sqrt`` dan ``atan2`` pada seluruh simpul.

        Args:
            lat: Lintang dalam derajat desimal (``[-90, 90]``).
            lon: Bujur dalam derajat desimal (``[-180, 180]``).
            max_distance_m: Batas radius *snap* dalam meter. Jika ``None``,
                menggunakan ``default_max_distance_m`` (default 2000 m).

        Returns:
            ``NearestNodeResult`` berisi ``node_id``, koordinat simpul, dan
            ``snap_distance_m`` hasil ``haversine_distance``.

        Raises:
            ValueError: Jika indeks kosong atau koordinat tidak valid.
            CoordinateOutOfBoundsError: Jika jarak simpul terdekat melebihi batas.
        """
        if not self._node_ids:
            raise ValueError("SpatialIndex kosong: graf belum memiliki simpul.")

        lat_f = float(lat)
        lon_f = float(lon)
        if not (math.isfinite(lat_f) and math.isfinite(lon_f)):
            raise ValueError(f"Koordinat tidak valid (non-finite): ({lat}, {lon}).")
        if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lon_f <= 180.0):
            raise ValueError(
                f"Koordinat di luar rentang geografis valid: lat={lat_f}, lon={lon_f}."
            )

        lat_rad = math.radians(lat_f)
        lon_rad = math.radians(lon_f)

        sin_half_dlat = np.sin((self._lats_rad - lat_rad) * 0.5)
        sin_half_dlon = np.sin((self._lons_rad - lon_rad) * 0.5)

        a = (
            sin_half_dlat * sin_half_dlat
            + (math.cos(lat_rad) * self._cos_lats) * (sin_half_dlon * sin_half_dlon)
        )
        nearest_idx = int(np.argmin(a))

        nearest_node_id = self._node_ids[nearest_idx]
        nearest_lat = float(self._lats_deg[nearest_idx])
        nearest_lon = float(self._lons_deg[nearest_idx])

        # Hitung ulang jarak final dengan fungsi Haversine resmi ai_engine
        snap_distance_m = haversine_distance(lat_f, lon_f, nearest_lat, nearest_lon)

        limit = self._default_max_distance_m if max_distance_m is None else float(max_distance_m)
        if limit >= 0.0 and snap_distance_m > limit:
            raise CoordinateOutOfBoundsError(
                lat=lat_f,
                lon=lon_f,
                distance_m=snap_distance_m,
                max_distance_m=limit,
                nearest_node_id=nearest_node_id,
            )

        return NearestNodeResult(
            node_id=nearest_node_id,
            lat=nearest_lat,
            lon=nearest_lon,
            snap_distance_m=snap_distance_m,
        )

    def get_node_with_neighbors(
        self,
        graph: GraphDict,
        lat: float,
        lon: float,
        max_distance_m: float | None = None,
    ) -> NodeWithNeighborsResult:
        """Mencari simpul terdekat beserta daftar ruas tetangganya pada ``graph``.

        Digunakan oleh endpoint ``POST /api/nodes/nearest`` agar frontend Leaflet
        dapat memilih ruas jalan ``(u, v)`` secara interaktif untuk simulasi
        kemacetan atau penutupan jalan.
        """
        nearest = self.find_nearest_node(lat, lon, max_distance_m=max_distance_m)
        node_data = graph.get(nearest.node_id)
        if node_data is None:
            raise KeyError(
                f"Simpul {nearest.node_id!r} ditemukan di SpatialIndex tetapi tidak ada di graph."
            )

        neighbors: list[NeighborInfo] = []
        for nbr_id, edge in node_data.get("neighbors", {}).items():
            nbr_node = graph.get(nbr_id)
            if nbr_node is None:
                continue
            neighbors.append(
                NeighborInfo(
                    node_id=str(nbr_id),
                    lat=float(nbr_node["lat"]),
                    lon=float(nbr_node["lon"]),
                    distance=float(edge["distance"]),
                    cost=float(edge["cost"]),
                )
            )

        neighbors.sort(key=lambda item: item.distance)

        return NodeWithNeighborsResult(
            node_id=nearest.node_id,
            lat=nearest.lat,
            lon=nearest.lon,
            snap_distance_m=nearest.snap_distance_m,
            neighbors=neighbors,
        )

