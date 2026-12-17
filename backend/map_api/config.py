"""Konfigurasi terpusat untuk layanan Backend Map API (`backend/map_api/`).

Seluruh pengaturan utama (area Bandung, path cache lokal, batas radius
*nearest-node snapping*, CORS, dan perilaku default modifier graf) dapat
disesuaikan melalui environment variables berawalan ``MAP_API_``.
"""

from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path

# Direktori default modul & cache lokal
PACKAGE_DIR: Path = Path(__file__).resolve().parent
DEFAULT_DATA_DIR: Path = PACKAGE_DIR / "data"
DEFAULT_GRAPHML_FILENAME: str = "bandung_drive.graphml"
DEFAULT_GRAPH_JSON_FILENAME: str = "bandung_graph.json"

# Parameter jaringan jalan studi kasus Kota Bandung
BANDUNG_CENTER_LAT: float = -6.9080
BANDUNG_CENTER_LON: float = 107.6120
BANDUNG_CENTER: tuple[float, float] = (BANDUNG_CENTER_LAT, BANDUNG_CENTER_LON)
BANDUNG_RADIUS_M: float = 5000.0
OSM_NETWORK_TYPE: str = "drive"

# Batas toleransi nearest-node snapping (meter)
MAX_SNAP_DISTANCE_M: float = 2000.0

# Default arah penerapan traffic_overrides dan blocked_edges
DEFAULT_MODIFIER_BIDIRECTIONAL: bool = True

# Default CORS origins untuk pengembangan frontend React/Vite
DEFAULT_CORS_ORIGINS: tuple[str, ...] = (
    "http://localhost:5173",
    "http://localhost:3000",
    "http://127.0.0.1:5173",
    "http://127.0.0.1:3000",
)

# Daftar endpoint Overpass API (utama + mirror resmi untuk ketahanan download)
DEFAULT_OVERPASS_URLS: tuple[str, ...] = (
    "https://overpass-api.de/api",
    "https://overpass.kumi.systems/api",
    "https://overpass.private.coffee/api",
    "https://maps.mail.ru/osm/tools/overpass/api",
)


@dataclass(frozen=True, slots=True)
class PresetLocation:
    """Representasi lokasi landmark populer di Kota Bandung untuk frontend."""

    id: str
    name: str
    lat: float
    lon: float
    description: str

    def to_dict(self) -> dict[str, str | float]:
        """Mengonversi preset menjadi dictionary siap serialisasi JSON."""
        return {
            "id": self.id,
            "name": self.name,
            "lat": self.lat,
            "lon": self.lon,
            "description": self.description,
        }


BANDUNG_PRESETS: tuple[PresetLocation, ...] = (
    PresetLocation(
        id="itb",
        name="ITB Ganesha",
        lat=-6.8915,
        lon=107.6107,
        description="Institut Teknologi Bandung, Jl. Ganesha",
    ),
    PresetLocation(
        id="itenas",
        name="ITENAS Bandung",
        lat=-6.8975,
        lon=107.6365,
        description="Institut Teknologi Nasional Bandung, Jl. PHH Mustofa",
    ),
    PresetLocation(
        id="alun_alun",
        name="Alun-Alun Bandung",
        lat=-6.9218,
        lon=107.6071,
        description="Pusat Kota & Masjid Raya Bandung, Jl. Asia Afrika",
    ),
    PresetLocation(
        id="gedung_sate",
        name="Gedung Sate",
        lat=-6.9025,
        lon=107.6187,
        description="Kantor Gubernur Jawa Barat, Jl. Diponegoro",
    ),
    PresetLocation(
        id="stasiun_bandung",
        name="Stasiun Bandung",
        lat=-6.9126,
        lon=107.6025,
        description="Stasiun Kereta Api Hall Bandung, Jl. Kebon Kawung",
    ),
    PresetLocation(
        id="gasibu",
        name="Lapangan Gasibu",
        lat=-6.9003,
        lon=107.6187,
        description="Lapangan Gasibu, Jl. Diponegoro",
    ),
    PresetLocation(
        id="simpang_dago",
        name="Simpang Dago",
        lat=-6.8855,
        lon=107.6132,
        description="Persimpangan Jl. Ir. H. Juanda (Dago)",
    ),
    PresetLocation(
        id="braga",
        name="Jalan Braga",
        lat=-6.9155,
        lon=107.6092,
        description="Kawasan Heritage Jalan Braga",
    ),
    PresetLocation(
        id="cihampelas",
        name="Cihampelas",
        lat=-6.8935,
        lon=107.6035,
        description="Kawasan Wisata Belanja Jl. Cihampelas",
    ),
    PresetLocation(
        id="trans_studio",
        name="Trans Studio Bandung",
        lat=-6.9251,
        lon=107.6365,
        description="Kawasan Terpadu Trans Studio, Jl. Gatot Subroto",
    ),
)


def _parse_float_env(name: str, default: float) -> float:
    """Membaca environment variable bertipe float dengan fallback aman."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return float(raw.strip())


def _parse_bool_env(name: str, default: bool) -> bool:
    """Membaca environment variable bertipe boolean."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins_env(name: str, default: tuple[str, ...]) -> tuple[str, ...]:
    """Membaca daftar CORS origins dipisahkan koma dari environment variable."""
    raw = os.getenv(name)
    if raw is None or not raw.strip():
        return default
    origins = tuple(item.strip() for item in raw.split(",") if item.strip())
    return origins if origins else default


@dataclass(frozen=True, slots=True)
class MapApiSettings:
    """Konfigurasi runtime untuk FastAPI Map API & loader graf Bandung."""

    api_title: str = "Bandung AI Pathfinding Map API"
    api_version: str = "1.0.0"
    data_dir: Path = DEFAULT_DATA_DIR
    graphml_filename: str = DEFAULT_GRAPHML_FILENAME
    graph_json_filename: str = DEFAULT_GRAPH_JSON_FILENAME
    bandung_center_lat: float = BANDUNG_CENTER_LAT
    bandung_center_lon: float = BANDUNG_CENTER_LON
    bandung_radius_m: float = BANDUNG_RADIUS_M
    osm_network_type: str = OSM_NETWORK_TYPE
    max_snap_distance_m: float = MAX_SNAP_DISTANCE_M
    default_modifier_bidirectional: bool = DEFAULT_MODIFIER_BIDIRECTIONAL
    cors_origins: tuple[str, ...] = DEFAULT_CORS_ORIGINS
    overpass_urls: tuple[str, ...] = DEFAULT_OVERPASS_URLS
    overpass_timeout_s: int = 90
    load_graph_on_startup: bool = True
    presets: tuple[PresetLocation, ...] = BANDUNG_PRESETS

    @property
    def bandung_center(self) -> tuple[float, float]:
        """Koordinat titik pusat default Kota Bandung `(lat, lon)`."""
        return (self.bandung_center_lat, self.bandung_center_lon)

    @property
    def graphml_cache_path(self) -> Path:
        """Path file cache mentah GraphML dari OSMnx."""
        return self.data_dir / self.graphml_filename

    @property
    def graph_json_cache_path(self) -> Path:
        """Path file cache graf JSON siap pakai sesuai kontrak `ai_engine`."""
        return self.data_dir / self.graph_json_filename


def get_settings() -> MapApiSettings:
    """Membangun objek ``MapApiSettings`` dari environment variables aktif."""
    raw_data_dir = os.getenv("MAP_API_DATA_DIR")
    data_dir = Path(raw_data_dir).expanduser().resolve() if raw_data_dir else DEFAULT_DATA_DIR

    return MapApiSettings(
        data_dir=data_dir,
        graphml_filename=os.getenv("MAP_API_GRAPHML_FILENAME", DEFAULT_GRAPHML_FILENAME),
        graph_json_filename=os.getenv("MAP_API_GRAPH_JSON_FILENAME", DEFAULT_GRAPH_JSON_FILENAME),
        bandung_center_lat=_parse_float_env("MAP_API_BANDUNG_CENTER_LAT", BANDUNG_CENTER_LAT),
        bandung_center_lon=_parse_float_env("MAP_API_BANDUNG_CENTER_LON", BANDUNG_CENTER_LON),
        bandung_radius_m=_parse_float_env("MAP_API_BANDUNG_RADIUS_M", BANDUNG_RADIUS_M),
        osm_network_type=os.getenv("MAP_API_OSM_NETWORK_TYPE", OSM_NETWORK_TYPE),
        max_snap_distance_m=_parse_float_env("MAP_API_MAX_SNAP_DISTANCE_M", MAX_SNAP_DISTANCE_M),
        default_modifier_bidirectional=_parse_bool_env(
            "MAP_API_DEFAULT_BIDIRECTIONAL",
            DEFAULT_MODIFIER_BIDIRECTIONAL,
        ),
        cors_origins=_parse_origins_env("MAP_API_CORS_ORIGINS", DEFAULT_CORS_ORIGINS),
        overpass_urls=_parse_origins_env("MAP_API_OVERPASS_URLS", DEFAULT_OVERPASS_URLS),
        overpass_timeout_s=int(_parse_float_env("MAP_API_OVERPASS_TIMEOUT_S", 90.0)),
        load_graph_on_startup=_parse_bool_env("MAP_API_LOAD_GRAPH_ON_STARTUP", True),
        presets=BANDUNG_PRESETS,
    )


settings: MapApiSettings = get_settings()

