"""Modul AI Pathfinding Engine (*pure Python from scratch*).

Mengekspor fungsi heuristik, algoritma Uninformed & Informed Search, serta
antarmuka ``run_pathfinding`` untuk diintegrasikan dengan FastAPI Backend.
"""

from .heuristics import (
    DEFAULT_MAX_SPEED_MPS,
    EARTH_RADIUS_M,
    haversine_distance,
    time_heuristic,
)
from .informed import astar_search, greedy_best_first_search
from .runner import ALGORITHM_REGISTRY, SUPPORTED_ALGORITHMS, run_pathfinding
from .uninformed import bfs_search, dfs_search, ucs_search

__all__ = [
    "EARTH_RADIUS_M",
    "DEFAULT_MAX_SPEED_MPS",
    "haversine_distance",
    "time_heuristic",
    "bfs_search",
    "dfs_search",
    "ucs_search",
    "greedy_best_first_search",
    "astar_search",
    "ALGORITHM_REGISTRY",
    "SUPPORTED_ALGORITHMS",
    "run_pathfinding",
]
