"""Fungsi heuristik geografis untuk algoritma Informed Search (Greedy & A*).

Seluruh perhitungan ditulis murni menggunakan pustaka standar Python (`math`)
tanpa dependensi eksternal.
"""

from __future__ import annotations

import math

EARTH_RADIUS_M: float = 6371000.0
DEFAULT_MAX_SPEED_MPS: float = 22.22  # ~80 km/jam


def haversine_distance(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
) -> float:
    """Menghitung jarak garis lurus (*great-circle distance*) dalam meter.

    Menggunakan rumus Haversine dengan jari-jari rata-rata bumi
    ``R = 6371000.0`` meter. Karena jarak garis lurus di permukaan bola selalu
    kurang dari atau sama dengan panjang jalur jalan nyata (dan bobot jalan
    berbobot kemacetan dengan faktor >= 1.0), fungsi ini memenuhi sifat
    *admissible* ($h(n) <= h*(n)$) dan *consistent* untuk A*.

    Args:
        lat1: Lintang titik asal dalam derajat desimal.
        lon1: Bujur titik asal dalam derajat desimal.
        lat2: Lintang titik tujuan dalam derajat desimal.
        lon2: Bujur titik tujuan dalam derajat desimal.

    Returns:
        Jarak permukaan bumi antara dua titik dalam satuan meter.
    """
    if lat1 == lat2 and lon1 == lon2:
        return 0.0

    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    delta_phi = math.radians(lat2 - lat1)
    delta_lambda = math.radians(lon2 - lon1)

    sin_half_dphi = math.sin(delta_phi / 2.0)
    sin_half_dlambda = math.sin(delta_lambda / 2.0)

    a = (
        sin_half_dphi * sin_half_dphi
        + math.cos(phi1) * math.cos(phi2) * sin_half_dlambda * sin_half_dlambda
    )
    # Penjagaan presisi floating-point agar nilai tetap berada di rentang [0, 1]
    a = min(1.0, max(0.0, a))
    central_angle = 2.0 * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))

    return EARTH_RADIUS_M * central_angle


def time_heuristic(
    lat1: float,
    lon1: float,
    lat2: float,
    lon2: float,
    max_speed_mps: float = DEFAULT_MAX_SPEED_MPS,
) -> float:
    """Menghitung estimasi batas bawah waktu tempuh (detik) antar dua koordinat.

    Digunakan apabila bobot ``cost`` pada graf merepresentasikan waktu tempuh
    dalam detik. Dengan membagi jarak Haversine terhadap kecepatan maksimum
    jalan (default ``22.22`` m/s atau ~80 km/jam), estimasi waktu tempuh tidak
    pernah melebihi waktu tempuh aktual sehingga sifat *admissible*
    ($h(n) <= h*(n)$) tetap terjaga selama tidak ada segmen jalan yang
    melebihi ``max_speed_mps``.

    Args:
        lat1: Lintang titik asal dalam derajat desimal.
        lon1: Bujur titik asal dalam derajat desimal.
        lat2: Lintang titik tujuan dalam derajat desimal.
        lon2: Bujur titik tujuan dalam derajat desimal.
        max_speed_mps: Kecepatan maksimum acuan dalam meter per detik (> 0).

    Returns:
        Estimasi waktu tempuh minimum dalam satuan detik.

    Raises:
        ValueError: Jika ``max_speed_mps`` bernilai kurang dari atau sama dengan 0.
    """
    if max_speed_mps <= 0:
        raise ValueError("max_speed_mps harus bernilai positif (> 0).")

    return haversine_distance(lat1, lon1, lat2, lon2) / max_speed_mps
