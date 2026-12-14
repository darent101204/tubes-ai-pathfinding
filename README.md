# Sistem Pencarian Rute Optimal Berbasis Web (`tubes-ai-pathfinding`)

Aplikasi web interaktif untuk memvisualisasikan dan membandingkan performa algoritma pencarian rute **Uninformed Search** (*BFS, DFS, UCS*) dan **Informed Search** (*Greedy Best-First Search, A\**) pada peta jaringan jalan nyata (studi kasus Kota Bandung).

Seluruh modul inti kecerdasan buatan pada `backend/ai_engine/` diimplementasikan murni ***from scratch*** menggunakan struktur data standar Python (`collections.deque` dan `heapq`) tanpa memanfaatkan fungsi *shortest-path* bawaan pustaka eksternal.

---

## 1. Arsitektur Sistem & Tech Stack

```mermaid
flowchart LR
    subgraph Frontend ["Frontend (React + Leaflet)"]
        UI["UI Dashboard (Deva)<br/>Kontrol Algoritma & Metrik"]
        MAP["Map View (El)<br/>Leaflet Interaktif & Animasi Eksplorasi"]
        UI <--> MAP
    end

    subgraph Backend ["Backend (FastAPI - Python)"]
        API["Map API Service (Faris)<br/>FastAPI + OSMnx / NetworkX Parser"]
        AI["AI Engine (Darent)<br/>Pure Python: BFS, DFS, UCS, Greedy, A*"]
        API -->|"graph dict + start + goal"| AI
        AI -->|"list[result dict]"| API
    end

    Frontend -->|"POST /api/solve (JSON)"| API
    API -->|"HTTP 200 JSON Response"| Frontend
```

| Lapisan | Teknologi | Peran Utama |
| :--- | :--- | :--- |
| **Frontend Map** | React + Leaflet | Peta interaktif, pemilihan titik asal/tujuan, animasi `visited_edges`, dan *rendering* rute akhir. |
| **Frontend Dashboard** | React | Panel konfigurasi algoritma/kemacetan, tabel perbandingan metrik, dan grafik performa. |
| **Backend API & Map Data** | FastAPI, Uvicorn, Pydantic, OSMnx, NetworkX | Pengambilan data jaringan jalan OpenStreetMap, pemodelan bobot macet/blokir, dan penyedia endpoint REST `/api/solve`. |
| **AI Pathfinding Engine** | Pure Python 3 (`deque`, `heapq`, `math`, `time`) | Implementasi murni algoritma BFS, DFS, UCS, Greedy Best-First, A*, serta heuristik Haversine & waktu tempuh. |
| **Testing** | `pytest` & Python CLI | Pengujian otomatis 3 skenario koordinat Bandung, validasi kontrak JSON, dan *edge cases*. |

---

## 2. Struktur Folder & Pembagian Tugas Tim

```text
tubes-ai-pathfinding/
├── backend/
│   ├── ai_engine/                  # [Darent] Modul Inti AI Pathfinding (Pure Python)
│   │   ├── __init__.py             # Export fungsi utama AI Engine
│   │   ├── heuristics.py           # Haversine distance & time_heuristic (admissible)
│   │   ├── uninformed.py           # BFS (deque), DFS (list stack), UCS (heapq)
│   │   ├── informed.py             # Greedy Best-First & A* (heapq + Haversine)
│   │   ├── runner.py               # Facade run_pathfinding() untuk FastAPI
│   │   ├── test_algorithms.py      # Pengujian 3 skenario Bandung & edge cases
│   │   └── REPORT_AI.md            # Laporan teknis & pembuktian matematis AI
│   ├── map_api/                    # [Faris] FastAPI server & ekstraksi graf OSMnx
│   │   └── data/.gitkeep           # Cache data graf peta (GraphML/JSON)
│   └── requirements.txt            # Dependensi Python Backend
├── frontend/
│   └── src/
│       ├── map_view/.gitkeep       # [El] Komponen peta Leaflet & animasi rute
│       └── ui_dashboard/.gitkeep   # [Deva] Panel kontrol & dashboard metrik
├── docs/.gitkeep                   # Dokumentasi tambahan, diagram, & laporan akhir
├── .gitignore
└── README.md
```

### Pembagian Tanggung Jawab Tim

| Anggota | Peran | Direktori Utama | Branch Git |
| :--- | :--- | :--- | :--- |
| **Darent** | Project Lead & AI Algorithm Engineer | `backend/ai_engine/`, root config, dokumentasi | `feat/ai-engine` |
| **Faris** | Backend & Map Data Engineer | `backend/map_api/` | `feat/backend-api` |
| **El** | Frontend Map Visualization Engineer | `frontend/src/map_view/` | `feat/frontend-map` |
| **Deva** | Frontend UI/UX & Dashboard Engineer | `frontend/src/ui_dashboard/` | `feat/frontend-ui` |

---

## 3. Kontrak Data API & Struktur Graf

### A. Kontrak Struktur Graf Internal (`map_api` -> `ai_engine`)

`backend/map_api` wajib mengonversi graf OSMnx/NetworkX menjadi struktur dictionary Python berikut sebelum memanggil `run_pathfinding(graph, start_node, goal_node, algorithms)`:

```python
graph = {
    node_id: {
        "lat": -6.8915,          # float (derajat lintang)
        "lon": 107.6107,         # float (derajat bujur)
        "neighbors": {
            neighbor_id: {
                "distance": 845.2,  # float (jarak ruas jalan dalam meter, >= Haversine)
                "cost": 845.2,      # float (bobot biaya non-negatif, mis. distance * traffic_factor)
            }
        }
    }
}
```

> **Catatan Admissibility:** Agar algoritma **A\*** menjamin solusi optimal dengan heuristik default `haversine_distance`, setiap ruas jalan wajib memenuhi `cost >= distance >= haversine_distance(u, v)`. Jika `cost` merepresentasikan waktu tempuh (detik), teruskan `heuristic_fn=time_heuristic` ke `run_pathfinding()`.

### B. Kontrak Endpoint `POST /api/solve`

#### Request Body (JSON)
```json
{
  "start": { "lat": -6.8915, "lon": 107.6107 },
  "goal": { "lat": -6.9218, "lon": 107.6071 },
  "algorithms": ["bfs", "dfs", "ucs", "greedy", "astar"],
  "traffic_overrides": [
    { "u": "Wastukencana", "v": "TrunojoyoMacet", "multiplier": 6.0 }
  ],
  "blocked_edges": [
    ["Gasibu", "GatotSubroto"]
  ]
}
```

#### Response Body (HTTP 200 JSON)
Setiap objek di dalam `results` dihasilkan langsung oleh `backend.ai_engine.run_pathfinding()` dengan kontrak baku berikut:

```json
{
  "start_node": "ITB",
  "goal_node": "AlunAlun",
  "results": [
    {
      "algorithm": "astar",
      "found": true,
      "execution_time_ms": 0.046,
      "nodes_explored": 5,
      "total_distance_m": 3709.8,
      "total_cost": 3709.8,
      "path_nodes": ["ITB", "Tamansari", "Merdeka", "Braga", "AlunAlun"],
      "visited_edges": [
        ["ITB", "Gasibu"],
        ["ITB", "Pasteur"],
        ["ITB", "SimpangDago"],
        ["ITB", "Dipatiukur"],
        ["ITB", "Tamansari"],
        ["Tamansari", "Merdeka"],
        ["Merdeka", "Braga"],
        ["Braga", "AlunAlun"]
      ]
    }
  ]
}
```

#### Contoh Pemanggilan dari FastAPI (`backend/map_api`)
```python
from backend.ai_engine import run_pathfinding

results = run_pathfinding(
    graph=bandung_graph,
    start_node=start_id,
    goal_node=goal_id,
    algorithms=["bfs", "dfs", "ucs", "greedy", "astar"],
)
```

---

## 4. Panduan Instalasi & Menjalankan Pengujian AI Engine

### Prasyarat
- Python **3.10+** (direkomendasikan 3.11–3.13)
- Git
- Node.js 18+ (untuk pengembangan modul `frontend/`)

### Langkah Instalasi Backend
```bash
# 1. Buat dan aktifkan virtual environment
python -m venv .venv

# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
source .venv/bin/activate

# 2. Instal seluruh dependensi backend
pip install -r backend/requirements.txt
```

### Menjalankan Pengujian Modul AI Engine
Karena modul `backend/ai_engine/` murni menggunakan pustaka standar Python, pengujian dapat langsung dijalankan bahkan sebelum instalasi paket eksternal:

```bash
# Menjalankan skrip pengujian + mencetak tabel ringkasan 3 skenario Bandung
python -m backend.ai_engine.test_algorithms

# Menjalankan via pytest (setelah pip install -r backend/requirements.txt)
pytest backend/ai_engine/test_algorithms.py -v
```

Untuk dokumentasi teknis mendalam (pseudocode, kompleksitas, penurunan rumus Haversine, pembuktian matematis *admissibility* & *consistency*, serta analisis hasil uji), lihat [`backend/ai_engine/REPORT_AI.md`](backend/ai_engine/REPORT_AI.md).

---

## 5. Aturan Branching Git & Alur Kolaborasi

| Branch | Deskripsi & Aturan |
| :--- | :--- |
| `main` | Branch stabil siap demo & rilis. **Dilarang push langsung** untuk fitur baru; seluruh perubahan wajib melalui Pull Request (PR) yang telah lulus pengujian. |
| `feat/ai-engine` | Pengembangan modul `backend/ai_engine/` oleh **Darent**. |
| `feat/backend-api` | Pengembangan server FastAPI & graf OSMnx `backend/map_api/` oleh **Faris**. |
| `feat/frontend-map` | Pengembangan peta Leaflet & animasi `frontend/src/map_view/` oleh **El**. |
| `feat/frontend-ui` | Pengembangan kontrol & dashboard metrik `frontend/src/ui_dashboard/` oleh **Deva**. |

### Konvensi Pesan Commit (Conventional Commits)
- `chore: ...` — inisialisasi proyek, konfigurasi, `.gitignore`, dependensi.
- `feat(ai): ...` — penambahan algoritma, heuristik, atau fitur baru pada modul AI.
- `feat(api): ...` — penambahan endpoint FastAPI atau loader OSMnx.
- `feat(map): ...` — penambahan fitur peta Leaflet.
- `feat(ui): ...` — penambahan komponen dashboard UI.
- `test(ai): ...` — penambahan atau pembaruan unit test.
- `docs: ...` — pembaruan `README.md` atau `REPORT_AI.md`.

### Alur Kerja Harian Anggota Tim
1. Sinkronkan branch lokal dari `main`: `git checkout main && git pull origin main`
2. Buat atau pindah ke branch fitur masing-masing: `git checkout -b feat/<nama-modul>`
3. Kerjakan perubahan hanya di folder tanggung jawab masing-masing untuk mencegah *merge conflict*.
4. Pastikan pengujian lulus (`python -m backend.ai_engine.test_algorithms` / `pytest`), lalu *commit*, *push*, dan buka **Pull Request** ke `main` untuk direview oleh Project Lead.
