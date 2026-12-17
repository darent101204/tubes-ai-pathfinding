# Backend Map API Service (`backend/map_api/`)

Layanan REST API berbasis **FastAPI** untuk menyajikan graf jaringan jalan nyata Kota Bandung (OpenStreetMap via OSMnx), *nearest-node snapping* cepat berbasis vektorisasi NumPy, pemodelan kemacetan & penutupan jalan secara *stateless* (*copy-on-write*), serta orkestrasi pencarian rute melalui `backend.ai_engine.run_pathfinding()`.

---

## 1. Menjalankan Server Lokal

Jalankan perintah berikut dari **direktori root repositori** (`tubes-ai-pathfinding/`):

```bash
# Aktifkan virtual environment (macOS / Linux)
source .venv/bin/activate

# Jalankan server FastAPI dengan auto-reload
uvicorn backend.map_api.main:app --reload --port 8000
```

- Dokumentasi interaktif Swagger UI tersedia di `http://localhost:8000/docs`.
- **Perilaku *Auto-Cache* Graf Bandung:**
  - Saat server pertama kali dijalankan dan `backend/map_api/data/bandung_graph.json` belum ada, server otomatis mengunduh jaringan jalan berkendara (`network_type="drive"`) dalam radius `5000 m` dari pusat Kota Bandung (`-6.9080, 107.6120`) dengan *fallback* mirror Overpass API, menyaring *Largest Strongly Connected Component*, menegakkan *admissibility guard* A* (`cost >= distance >= haversine_distance(u, v)`), lalu menyimpannya ke `bandung_drive.graphml` dan `bandung_graph.json`.
  - Pada startup berikutnya, graf dimuat langsung dari `bandung_graph.json` dalam waktu `< 0.3 detik` tanpa koneksi internet.

### Konfigurasi Opsional (Environment Variables)
| Variabel | Default | Fungsi |
| :--- | :--- | :--- |
| `MAP_API_CORS_ORIGINS` | `http://localhost:5173,http://localhost:3000,...` | Daftar origin CORS dipisahkan koma |
| `MAP_API_MAX_SNAP_DISTANCE_M` | `2000.0` | Batas jarak maksimum *nearest-node snapping* (meter) |
| `MAP_API_DEFAULT_BIDIRECTIONAL` | `true` | Default arah penerapan `traffic_overrides` & `blocked_edges` |
| `MAP_API_BANDUNG_RADIUS_M` | `5000.0` | Radius cakupan graf Bandung dari titik pusat |

---

## 2. Daftar Endpoint REST API

### A. `GET /api/health`
Memeriksa kesiapan server dan status graf.
```json
{
  "status": "ok",
  "graph_loaded": true,
  "node_count": 13026,
  "edge_count": 29065
}
```

### B. `GET /api/graph/info`
Mengembalikan *bounding box*, titik pusat default Bandung, batas radius snap, dan 10 *preset* landmark Bandung (ITB Ganesha, ITENAS Bandung, Alun-Alun, Gedung Sate, Stasiun Bandung, Gasibu, Simpang Dago, Braga, Cihampelas, Trans Studio Bandung).

### C. `POST /api/nodes/nearest`
Memetakan koordinat klik peta Leaflet ke simpul terdekat beserta daftar ruas tetangganya agar pengguna dapat memilih ruas `(u, v)` untuk simulasi kemacetan/blokir.

**Request:**
```json
{ "lat": -6.8975, "lon": 107.6365 }
```
**Response (`200 OK`):**
```json
{
  "node_id": "5292855488",
  "lat": -6.89785,
  "lon": 107.63588,
  "snap_distance_m": 78.29,
  "neighbors": [
    {
      "node_id": "5292855490",
      "lat": -6.89812,
      "lon": 107.63541,
      "distance": 61.4,
      "cost": 61.4
    }
  ]
}
```

### D. `POST /api/solve`
Endpoint utama perbandingan algoritma `bfs`, `dfs`, `ucs`, `greedy`, dan `astar`.

**Request:**
```json
{
  "start": { "lat": -6.8915, "lon": 107.6107 },
  "goal": { "lat": -6.9218, "lon": 107.6071 },
  "algorithms": ["bfs", "dfs", "ucs", "greedy", "astar"],
  "traffic_overrides": [
    { "u": "node_a", "v": "node_b", "multiplier": 6.0 }
  ],
  "blocked_edges": [
    ["node_c", "node_d"]
  ]
}
```
> **Field opsional:** `bidirectional` pada item `traffic_overrides` dan `bidirectional_blocks` di level root (keduanya default `true`, sehingga tetap 100% kompatibel dengan kontrak `README.md`).

**Response (`200 OK`):**
```json
{
  "start_node": "32524043",
  "goal_node": "5852700917",
  "results": [
    {
      "algorithm": "astar",
      "found": true,
      "execution_time_ms": 4.215,
      "nodes_explored": 640,
      "total_distance_m": 4008.623,
      "total_cost": 4008.623,
      "path_nodes": ["32524043", "..."],
      "visited_edges": [["32524043", "..."]]
    }
  ],
  "node_coords": {
    "32524043": [-6.8932243, 107.6102808],
    "5852700917": [-6.9212321, 107.6074512]
  },
  "warnings": []
}
```

### Kode Status & Error
| Status | Kondisi |
| :--- | :--- |
| `200 OK` | Request berhasil diproses (termasuk bila rute terblokir penuh → `found: false` di dalam `results`). |
| `400 Bad Request` | Koordinat berada di luar jangkauan graf Bandung (`> max_snap_distance_m`). Response menyertakan `detail`, `distance_m`, `max_distance_m`, dan `nearest_node_id`. |
| `422 Unprocessable Entity` | Payload tidak valid (`algorithms` kosong/tak dikenal, `multiplier < 1.0`, `blocked_edges` bukan pasangan 2 string, atau `lat`/`lon` di luar rentang). |
| `503 Service Unavailable` | Graf jaringan jalan belum siap dimuat di server. |

---

## 3. Menjalankan Pengujian Otomatis

Jalankan dari **direktori root repositori** menggunakan `python -m pytest`:

```bash
# Menjalankan seluruh test Map API (offline fixtures + integrasi Bandung jika cache ada)
python -m pytest backend/map_api/tests/test_map_api.py -v

# Menjalankan gabungan test AI Engine + Map API
python -m pytest backend/ai_engine/test_algorithms.py backend/map_api/tests/test_map_api.py -v
```

