# Laporan Teknis Modul Frontend Map View (`frontend/src/map_view`)

**Proyek:** Sistem Pencarian Rute Optimal Berbasis Web (`tubes-ai-pathfinding`)  
**Modul:** Modul 3 — Visualisasi Peta & Animasi Eksplorasi Rute  
**Penanggung Jawab:** El (Frontend Map Visualization Engineer)  
**Komponen:** [`MapCanvas.jsx`](./MapCanvas.jsx) dan [`PathAnimator.jsx`](./PathAnimator.jsx)

---

## 1. Pemetaan Koordinat `[lat, lon]` ke Polyline React-Leaflet

### 1.1 Konvensi Koordinat Geografis
Leaflet dan `react-leaflet` menggunakan urutan koordinat **`[latitude, longitude]`** (`[lat, lon]`), berbeda dengan spesifikasi GeoJSON standar yang memakai `[lon, lat]`. Karena struktur graf internal `backend/map_api` maupun format *payload* `/api/solve` sudah memakai pasangan `[lat, lon]` (contoh: `[-6.908, 107.612]` untuk pusat Kota Bandung), seluruh simpul dapat dipetakan secara langsung ke `LatLngExpression` Leaflet tanpa transposisi sumbu.

### 1.2 Normalisasi Multi-Format Graf (`normalizeGraphData`)
Agar komponen peta bersifat agnostik terhadap sumber data (baik *response* API langsung dari FastAPI maupun data *dummy* lokal saat pengembangan terpisah), fungsi `normalizeGraphData()` pada [`MapCanvas.jsx`](./MapCanvas.jsx) mendukung beberapa skema masukan sekaligus:
1. **Format `{ nodes, edges }`**: `nodes` dapat berupa *object map* (`{ [id]: { lat, lon } }` atau `{ [id]: [lat, lon] }`) maupun array (`[{ id, lat, lon }]`), sedangkan `edges` dapat berupa pasangan `[u, v]` atau objek `{ u, v, distance, cost }`.
2. **Format *Raw GraphDict* (`backend/map_api`)**: Objek `{ [nodeId]: { lat, lon, neighbors: { [neighborId]: { distance, cost } } } }`, di mana daftar ruas diekstrak otomatis dari properti `neighbors`.

Setiap ruas jalan dideduplikasi untuk kebutuhan visualisasi menggunakan kunci kanonik tak-berarah:

$$\text{key}(u, v) = \min(u, v) \parallel \text{"::"} \parallel \max(u, v)$$

Tujuannya adalah mencegah dua garis dua arah (`u -> v` dan `v -> u`) saling menumpuk dan menggandakan opasitas *stroke* pada kanvas.

### 1.3 Arsitektur Layer (`Pane`) & Performa Canvas Renderer
Jaringan jalan Kota Bandung memiliki sekitar ~13.000 simpul dan ~29.000 ruas jalan. Merender puluhan ribu komponen `<Polyline>` berbasis SVG DOM secara individual akan membebani rekonsiliasi React dan memperlambat interaksi *pan/zoom*. Oleh karena itu, rendering dibagi ke dalam `Pane` dengan `z-index` deterministik sebagai berikut:

| Layer / Pane | `zIndex` | Teknologi Rendering | Fungsi Visual |
| :--- | :---: | :--- | :--- |
| `road-network-pane` | `410` | Satu `L.polyline` multi-segmen di `L.canvas()` | Jaringan jalan normal berwarna slate netral (+ titik simpul saat mode Start/Goal) |
| `visited-edges-pane` | `420` | Batch `L.polyline` bertahap di `L.canvas()` | Animasi eksplorasi `visited_edges` (cyan-slate transparan) |
| `traffic-blocked-pane` | `430` | `<Polyline>` React-Leaflet | Ruas macet ×5 (`#f59e0b`) dan ruas ditutup (`#ef4444`, garis putus-putus) |
| `comparison-routes-pane` | `436` | `<Polyline>` multi-algoritma interaktif | Rute pembanding untuk algoritma lain (`A*`, `UCS`, `Greedy`, `BFS`, `DFS`) |
| `hover-edge-pane` / `snap-preview-pane` | `440`–`445` | `<Polyline>` & pratinjau titik snap | *Highlight* ruas jalan maupun target *snap* akurat saat kursor melintas |
| `optimal-path-pane` | `450` | Dual-stroke `L.polyline` (casing + inti) | Rute aktif yang sedang difokuskan & diikuti mobil 3D |
| `markerPane` (bawaan) | `600` | `L.divIcon` SVG geometris custom | Penanda titik Start (lingkaran emerald) & Goal (bendera merah) |

Seluruh *pane* animasi (`410`, `420`, `450`) diberi `pointerEvents: 'none'` agar tidak menghalangi peristiwa klik maupun *hover* pada ruas jalan dan rute pembanding.

---

## 2. Mekanisme Pencarian Simpul & Ruas Terdekat (*Snapping*)

### 2.1 *Accurate Road & Intersection Snapping* (Mode `'start'` dan `'goal'`)
Ketika pengguna menggerakkan kursor atau mengklik area peta pada mode `'start'` atau `'goal'`, sistem menjalankan `findAccurateSnapTarget()` dengan logika presisi dua tingkat:
1. **Kunci ke Simpul Persimpangan Terdekat** apabila jarak klik $\le 38\text{ m}$ dari simpul nyata graf melalui `findNearestNode()`.
2. **Proyeksi Ortogonal Tepat ke Kurva Ruas Jalan** (`displayEdges`) apabila pengguna mengklik di tengah koridor jalan panjang ($\le 280\text{ m}$), sehingga menghasilkan titik proyeksi persis pada garis tengah jalan (`snapEdge`) beserta pratinjau garis bantu dan tooltip live sebelum diklik. Pada simulasi lokal (`solveMockGraph`), ruas yang diklik dipecah sementara menjadi dua segmen ber-bobot Haversine eksak agar rute dimulai dan berakhir tepat di pin pengguna.

1. **Penyaringan Cepat Equirectangular Lokal**  
   Untuk menghindari ribuan panggilan fungsi trigonometri `sin`/`cos`/`atan2` pada setiap klik, skor jarak kuadrat dihitung pada proyeksi bidang datar lokal sekitar garis lintang klik:
   $$\text{score}(i) = (\phi_i - \phi_c)^2 + \left((\lambda_i - \lambda_c) \cdot \cos(\phi_c)\right)^2$$
   Di sekitar ekuator ($\phi \approx -6.9^\circ$ di Bandung), pemeringkatan equirectangular identik dengan jarak geodesik dalam skala puluhan kilometer dan berjalan dalam $< 1\text{ ms}$ untuk belasan ribu simpul.
2. **Verifikasi Jarak Haversine Eksak**  
   Setelah simpul kandidat terbaik ditemukan, jarak metrik sesungguhnya dihitung sekali menggunakan rumus Haversine dengan jari-jari bumi $R = 6.371.000\text{ m}$:
   $$a = \sin^2\left(\frac{\Delta\phi}{2}\right) + \cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right), \quad d = 2R \cdot \operatorname{atan2}(\sqrt{a}, \sqrt{1-a})$$
   Hasil jarak ditampilkan pada HUD peta dengan format angka `tabular-nums`, disertai peringatan jika jarak *snap* melebihi radius ideal `2000 m` (selaras dengan `MAX_SNAP_DISTANCE_M` pada backend).

### 2.2 *Nearest-Edge Snapping* (Mode `'traffic'` dan `'blocked'`)
Untuk mengubah status kemacetan atau penutupan jalan pada ribuan segmen tanpa memicu ratusan *event listener* DOM, `MapCanvas.jsx` menggunakan *hit-testing* geometri titik-ke-segmen (`findNearestEdge()`):
1. **Toleransi Adaptif Terhadap Zoom Level**  
   Resolusi meter per piksel pada *zoom* $z$ dihitung dengan $\text{mpp} = \frac{40.075.016{,}686 \cdot \cos(\phi_c)}{2^{z + 8}}$, lalu radius toleransi klik ditetapkan sebesar $16\text{ px}$ (dibatasi pada rentang $[18\text{ m}, 220\text{ m}]$).
2. **Pre-filter *Bounding Box* (AABB)**  
   Setiap ruas menyimpan batas `[minLat, maxLat, minLon, maxLon]`. Ruas yang *bounding box*-nya di luar padding toleransi langsung dilewati dalam $O(1)$.
3. **Proyeksi Titik ke Segmen Garis $\overline{AB}$**  
   Koordinat kursor $P$ dan kedua ujung ruas $A, B$ diproyeksikan ke koordinat meter lokal $(x, y)$, kemudian parameter proyeksi $t$ dihitung dan dijepit ke $[0, 1]$:
   $$t = \operatorname{clamp}\left(\frac{(P - A) \cdot (B - A)}{\|B - A\|^2},\; 0,\; 1\right), \quad C = A + t(B - A)$$
   Ruas dengan jarak Euclidean $\|P - C\|$ terkecil di bawah toleransi dipilih sebagai target *hover* (dibatasi laju pembaruannya menggunakan `requestAnimationFrame`) dan *toggle* saat diklik.

---

## 3. Logika Frame Animasi Step-by-Step (`visited_edges` & `path_coords`)

Komponen [`PathAnimator.jsx`](./PathAnimator.jsx) memvisualisasikan proses pencarian jalur dalam dua fase berurutan menggunakan loop **`requestAnimationFrame`**.

### 3.1 Normalisasi Data Eksplorasi & Jalur
`PathAnimator.jsx` mendukung dua kontrak data hasil `/api/solve`:
- **Format koordinat langsung**: `visited_edges` berisi pasangan koordinat `[[[lat1, lon1], [lat2, lon2]], ...]` dan `path_coords` berisi `[[lat, lon], ...]`.
- **Format ID simpul (kontrak FastAPI `SolveResponse`)**: `visited_edges` berisi `[["u", "v"], ...]` dan `path_nodes` berisi `["n1", "n2", ...]`, yang otomatis diresolusi menggunakan peta `nodeCoords`.

### 3.2 Penjadwalan Kecepatan Adaptif & *Delta-Batching* 60fps
1. **Perhitungan Durasi Target (`computeExplorationDurationMs`)**  
   Slider `animationSpeed` (`1..100`, default `50`) dipetakan secara eksponensial terhadap total ruas `N = visitedSegments.length`:
   - Pada kecepatan rendah (`1`), durasi disesuaikan di rentang `1.8 s – 8.5 s` agar tiap ekspansi simpul mudah diamati.
   - Pada kecepatan tinggi (`100`), durasi dipadatkan menjadi `180 ms – 420 ms` agar tetap terasa responsif meski BFS mengeksplorasi ribuan ruas.
2. **Teknik *Delta-Batching* pada Canvas**  
   Pada setiap frame *timestamp* `ts`, progres $p = \min(1, \frac{\text{ts} - t_0}{\text{durationMs}})$ menentukan indeks target `targetIndex = ceil(p * N)`. Alih-alih menggambar ulang seluruh `0..targetIndex` ruas setiap frame (yang berpotensi $O(N^2)$), komponen hanya menambahkan irisan baru `visitedSegments.slice(drawnIndex, targetIndex)` sebagai satu `L.polyline` ke `visitedLayerGroup`. Pendekatan ini menjaga kompleksitas render total tetap **$O(N)$** dan stabil di **60fps**, serta hanya memperbarui status teks HUD dengan *throttle* tiap `75 ms`.

### 3.3 Fase *Draw-In* Rute Optimal & *Cleanup*
1. **Dual-Stroke Casing Rute Optimal (`drawOptimalPath`)**  
   Setelah seluruh `visited_edges` selesai digambar dan `result.found === true`, dua `L.polyline` dibuat di `optimal-path-pane`:
   - **Casing luar**: lebar `8.5 px` berwarna kontras (`#ffffff` pada tema terang, `#09090b` pada tema gelap) agar garis rute terpisah tegas dari persimpangan di bawahnya.
   - **Inti rute**: lebar `4.5 px` berwarna biru elektrik (`#2563eb` / `#3b82f6`) yang dianimasikan bertambah titik demi titik selama `~320 ms` (`120 ms` pada kecepatan $\ge 90$).
   - Jika `result.found === false`, fase rute optimal dilewati dan HUD melaporkan status rute tidak ditemukan.
2. **Pembersihan Memori (*Cleanup*)**  
   Fungsi *cleanup* `useEffect` selalu dipanggil saat `result`, `animationSpeed`, tema basemap, atau komponen di-*unmount*. Pada tahap ini:
   - Flag `isDisposed = true` menghentikan eksekusi *callback* lanjutan.
   - `cancelAnimationFrame(rafId)` membatalkan frame animasi aktif.
   - `visitedLayerGroup.clearLayers()`, `pathLayerGroup.clearLayers()`, `map.removeLayer(...)`, serta pembersihan `visitedRenderer` memastikan tidak ada *layer* yatim maupun kebocoran memori (*memory leak*) saat pengguna berpindah-pindah antar algoritma (`BFS`, `DFS`, `UCS`, `Greedy`, `A*`).

---

## 4. Kontrak Integrasi Props dari `App.jsx`

```jsx
<MapCanvas
  graphData={graphData}                  // { nodes, edges } atau GraphDict dari backend
  startNode={startNodeId}                // string ID simpul asal
  goalNode={goalNodeId}                  // string ID simpul tujuan
  onSelectStart={(nodeId) => ...}        // dipanggil saat klik peta di mode 'start'
  onSelectGoal={(nodeId) => ...}         // dipanggil saat klik peta di mode 'goal'
  interactionMode={interactionMode}      // 'normal' | 'start' | 'goal' | 'traffic' | 'blocked'
  trafficEdges={trafficEdges}            // array [[u, v], ...] bobot macet x5
  blockedEdges={blockedEdges}            // array [[u, v], ...] jalan ditutup
  onToggleTrafficEdge={(edge) => ...}    // dipanggil saat klik ruas di mode 'traffic'
  onToggleBlockedEdge={(edge) => ...}    // dipanggil saat klik ruas di mode 'blocked'
  solveResults={solveResults}            // array results atau objek respons /api/solve
  activeAlgorithm={activeAlgorithm}      // 'bfs' | 'dfs' | 'ucs' | 'greedy' | 'astar'
  animationSpeed={animationSpeed}        // number 1..100 (default: 50)
/>
```
