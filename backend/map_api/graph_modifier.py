"""Modifier graf *stateless* berbasis *copy-on-write* untuk simulasi lalu lintas.

Menerapkan ``traffic_overrides`` (faktor kemacetan ``multiplier >= 1.0``) dan
``blocked_edges`` (penutupan ruas jalan) per *request* tanpa pernah memutasi
``master_graph`` di memori dan tanpa melakukan ``copy.deepcopy(master_graph)``.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
import math
from typing import Any

from .config import settings as default_settings
from .graph_loader import EdgeDict, GraphDict


@dataclass(frozen=True, slots=True)
class TrafficOverrideSpec:
    """Spesifikasi perubahan bobot kemacetan pada satu ruas jalan ``(u, v)``."""

    u: str
    v: str
    multiplier: float
    bidirectional: bool | None = None


@dataclass(frozen=True, slots=True)
class ModificationResult:
    """Hasil penerapan modifikasi *copy-on-write* pada graf.

    Attributes:
        graph: Graf kerja hasil modifikasi (identik dengan ``master_graph`` pada
            *fast path* ketika tidak ada perubahan yang diterapkan).
        applied_overrides: Jumlah ruas berarah yang bobot biayanya berhasil diubah.
        applied_blocks: Jumlah ruas berarah yang berhasil dihapus/diblokir.
        warnings: Daftar pesan peringatan untuk ID simpul/ruas yang tidak ditemukan.
    """

    graph: GraphDict
    applied_overrides: int = 0
    applied_blocks: int = 0
    warnings: list[str] = field(default_factory=list)


def _extract_override_fields(
    item: TrafficOverrideSpec | Mapping[str, Any] | Any,
    default_bidirectional: bool,
) -> tuple[str, str, float, bool]:
    """Mengekstrak dan memvalidasi field satu item ``traffic_overrides``."""
    if isinstance(item, Mapping):
        if "u" not in item or "v" not in item or "multiplier" not in item:
            raise ValueError(
                "Setiap item traffic_overrides wajib memiliki field 'u', 'v', dan 'multiplier'."
            )
        raw_u = item["u"]
        raw_v = item["v"]
        raw_mult = item["multiplier"]
        raw_bi = item.get("bidirectional")
    else:
        raw_u = getattr(item, "u")
        raw_v = getattr(item, "v")
        raw_mult = getattr(item, "multiplier")
        raw_bi = getattr(item, "bidirectional", None)

    u = str(raw_u)
    v = str(raw_v)

    try:
        multiplier = float(raw_mult)
    except (TypeError, ValueError) as exc:
        raise ValueError(
            f"Nilai multiplier tidak valid untuk ruas ({u} -> {v}): {raw_mult!r}."
        ) from exc

    if not math.isfinite(multiplier) or multiplier < 1.0:
        raise ValueError(
            f"Nilai multiplier untuk ruas ({u} -> {v}) harus finite dan >= 1.0 "
            f"(diterima: {multiplier}) agar syarat admissibility A* tetap terjaga."
        )

    bidirectional = default_bidirectional if raw_bi is None else bool(raw_bi)
    return u, v, multiplier, bidirectional


def _extract_block_fields(item: Sequence[Any]) -> tuple[str, str]:
    """Mengekstrak dan memvalidasi pasangan simpul ``[u, v]`` pada ``blocked_edges``."""
    if isinstance(item, (str, bytes)) or len(item) != 2:
        raise ValueError(
            f"Setiap item blocked_edges harus berupa pasangan tepat 2 node [u, v], diterima: {item!r}."
        )
    return str(item[0]), str(item[1])


def apply_graph_modifications(
    master_graph: GraphDict,
    traffic_overrides: Sequence[TrafficOverrideSpec | Mapping[str, Any] | Any] | None = None,
    blocked_edges: Sequence[Sequence[str]] | None = None,
    *,
    default_bidirectional_overrides: bool | None = None,
    bidirectional_blocks: bool | None = None,
) -> ModificationResult:
    """Menerapkan ``traffic_overrides`` dan ``blocked_edges`` secara *copy-on-write*.

    Jaminan utama:
    - **Stateless & Thread-Safe:** ``master_graph`` tidak pernah dimutasi.
    - **Fast Path ``O(1)``:** Jika tidak ada override maupun blokir, langsung
      mengembalikan referensi ``master_graph``.
    - **Admissibility Guard:** Menolak ``multiplier < 1.0``, ``NaN``, atau ``Inf``
      dengan ``ValueError``.
    - **Non-Compounding:** Override berulang pada ruas yang sama selalu dihitung
      dari ``distance`` asli (``cost = distance * multiplier``), bukan mengalikan
      ``cost`` sebelumnya.
    - **Prioritas Blokir:** ``traffic_overrides`` diterapkan lebih dulu, lalu
      ``blocked_edges`` agar ruas yang diblokir tetap terhapus.
    - **Graceful Missing Targets:** Simpul/ruas yang tidak ada di graf dicatat
      ke ``warnings`` tanpa memicu *crash*.
    """
    overrides_seq = list(traffic_overrides) if traffic_overrides else []
    blocks_seq = list(blocked_edges) if blocked_edges else []

    # Fast path O(1): tidak ada modifikasi sama sekali
    if not overrides_seq and not blocks_seq:
        return ModificationResult(
            graph=master_graph,
            applied_overrides=0,
            applied_blocks=0,
            warnings=[],
        )

    default_bi_ovr = (
        default_settings.default_modifier_bidirectional
        if default_bidirectional_overrides is None
        else bool(default_bidirectional_overrides)
    )
    bi_blocks = (
        default_settings.default_modifier_bidirectional
        if bidirectional_blocks is None
        else bool(bidirectional_blocks)
    )

    # Validasi seluruh input terlebih dahulu agar kesalahan nilai (mis. multiplier < 1.0)
    # selalu terdeteksi bahkan jika node tidak ditemukan pada graf.
    parsed_overrides = [
        _extract_override_fields(item, default_bi_ovr) for item in overrides_seq
    ]
    parsed_blocks = [_extract_block_fields(item) for item in blocks_seq]

    working_graph: GraphDict = master_graph
    copied_nodes: set[str] = set()
    warnings: list[str] = []
    applied_overrides = 0
    applied_blocks = 0

    def _ensure_mutable_neighbors(node_id: str) -> dict[str, EdgeDict]:
        nonlocal working_graph
        if working_graph is master_graph:
            working_graph = dict(master_graph)
        if node_id not in copied_nodes:
            orig_node = master_graph[node_id]
            working_graph[node_id] = {
                "lat": orig_node["lat"],
                "lon": orig_node["lon"],
                "neighbors": dict(orig_node["neighbors"]),
            }
            copied_nodes.add(node_id)
        return working_graph[node_id]["neighbors"]

    # 1. Terapkan traffic_overrides terlebih dahulu
    for u, v, multiplier, is_bidirectional in parsed_overrides:
        directions = [(u, v)]
        if is_bidirectional and u != v:
            directions.append((v, u))

        matched_any = False
        for src, dst in directions:
            src_master = master_graph.get(src)
            if src_master is None:
                continue
            orig_edge = src_master["neighbors"].get(dst)
            if orig_edge is None:
                continue

            orig_distance = float(orig_edge["distance"])
            new_cost = orig_distance * multiplier
            neighbors = _ensure_mutable_neighbors(src)
            # Buat dict edge baru agar dict pada master_graph tidak pernah termutasi
            neighbors[dst] = {
                "distance": orig_distance,
                "cost": new_cost,
            }
            applied_overrides += 1
            matched_any = True

        if not matched_any:
            warnings.append(
                f"traffic_override diabaikan: ruas ({u} -> {v}) tidak ditemukan pada graf."
            )

    # 2. Terapkan blocked_edges setelah override (blokir selalu diprioritaskan)
    for u, v in parsed_blocks:
        directions = [(u, v)]
        if bi_blocks and u != v:
            directions.append((v, u))

        matched_any = False
        for src, dst in directions:
            if src not in working_graph:
                continue
            if dst not in working_graph[src]["neighbors"]:
                continue

            neighbors = _ensure_mutable_neighbors(src)
            neighbors.pop(dst, None)
            applied_blocks += 1
            matched_any = True

        if not matched_any:
            # Bedakan apakah ruas memang tidak ada di graf vs sudah diblokir sebelumnya
            existed_in_master = any(
                src in master_graph and dst in master_graph[src]["neighbors"]
                for src, dst in directions
            )
            if not existed_in_master:
                warnings.append(
                    f"blocked_edge diabaikan: ruas ({u} -> {v}) tidak ditemukan pada graf."
                )

    return ModificationResult(
        graph=working_graph,
        applied_overrides=applied_overrides,
        applied_blocks=applied_blocks,
        warnings=warnings,
    )

