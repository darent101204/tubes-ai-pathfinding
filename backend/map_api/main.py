"""Aplikasi FastAPI utama untuk layanan Backend Map API (`backend/map_api/`).

Menyediakan factory ``create_app()`` dan instance default ``app`` yang siap
dijalankan via::

    uvicorn backend.map_api.main:app --reload

Endpoints:
- ``GET  /api/health``
- ``GET  /api/graph/info``
- ``POST /api/nodes/nearest``
- ``POST /api/solve``
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
import logging

from fastapi import FastAPI, HTTPException, Request, Response, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from .config import MapApiSettings, get_settings
from .schemas import (
    GraphInfoResponse,
    HealthResponse,
    NearestNodeRequest,
    NearestNodeResponse,
    SolveRequest,
    SolveResponse,
)
from .services import MapPathfindingService
from .spatial import CoordinateOutOfBoundsError

logger = logging.getLogger(__name__)


def _require_service(request: Request) -> MapPathfindingService:
    """Mengambil instance ``MapPathfindingService`` atau melempar HTTP 503."""
    service: MapPathfindingService | None = getattr(request.app.state, "service", None)
    if service is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Graf jaringan jalan Kota Bandung belum dimuat atau tidak tersedia.",
        )
    return service


def create_app(
    *,
    service: MapPathfindingService | None = None,
    settings_override: MapApiSettings | None = None,
) -> FastAPI:
    """Membuat dan mengonfigurasi instance aplikasi FastAPI Map API.

    Args:
        service: Instance ``MapPathfindingService`` opsional (sangat berguna
            untuk injeksi fixture graf pada pengujian otomatis tanpa menyentuh
            file *cache* disk).
        settings_override: Konfigurasi ``MapApiSettings`` opsional.

    Returns:
        Aplikasi ``FastAPI`` siap pakai dengan ``lifespan`` dan CORS aktif.
    """
    active_settings = settings_override or get_settings()

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        if service is not None:
            application.state.service = service
        elif active_settings.load_graph_on_startup:
            logger.info("Memuat graf Kota Bandung dan membangun SpatialIndex...")
            application.state.service = MapPathfindingService.from_settings(active_settings)
            meta = application.state.service.metadata
            logger.info(
                "Map API siap melayani request (nodes=%d, edges=%d).",
                meta.node_count,
                meta.edge_count,
            )
        else:
            application.state.service = None
        try:
            yield
        finally:
            if service is None:
                application.state.service = None

    application = FastAPI(
        title=active_settings.api_title,
        version=active_settings.api_version,
        lifespan=lifespan,
    )
    application.state.service = service
    application.state.settings = active_settings

    application.add_middleware(
        CORSMiddleware,
        allow_origins=list(active_settings.cors_origins),
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.exception_handler(CoordinateOutOfBoundsError)
    async def _handle_coordinate_out_of_bounds(
        _request: Request,
        exc: CoordinateOutOfBoundsError,
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_400_BAD_REQUEST,
            content={
                "detail": str(exc),
                "distance_m": round(exc.distance_m, 3),
                "max_distance_m": exc.max_distance_m,
                "nearest_node_id": exc.nearest_node_id,
            },
        )

    @application.get("/api/health", response_model=HealthResponse, tags=["health"])
    def get_health(request: Request) -> HealthResponse:
        """Memeriksa status layanan dan keterisian graf jaringan jalan."""
        active_service: MapPathfindingService | None = getattr(
            request.app.state, "service", None
        )
        if active_service is None:
            return HealthResponse(
                status="degraded",
                graph_loaded=False,
                node_count=0,
                edge_count=0,
            )
        return active_service.get_health()

    @application.get("/api/graph/info", response_model=GraphInfoResponse, tags=["graph"])
    def get_graph_info(request: Request) -> GraphInfoResponse:
        """Mengembalikan metadata graf (bbox, pusat default, dan preset Bandung)."""
        return _require_service(request).get_graph_info()

    @application.post(
        "/api/nodes/nearest",
        response_model=NearestNodeResponse,
        tags=["graph"],
    )
    def post_nearest_node(
        payload: NearestNodeRequest,
        request: Request,
    ) -> NearestNodeResponse:
        """Memetakan koordinat peta ke simpul terdekat beserta daftar tetangganya."""
        return _require_service(request).get_nearest_node(payload.lat, payload.lon)

    @application.post("/api/solve", response_model=SolveResponse, tags=["pathfinding"])
    def post_solve(payload: SolveRequest, request: Request) -> Response:
        """Menjalankan perbandingan algoritma pathfinding pada jaringan jalan Bandung."""
        result = _require_service(request).solve(payload)
        return Response(
            content=result.model_dump_json(),
            media_type="application/json",
        )

    return application


app: FastAPI = create_app()
