# Laporan Teknis Modul Frontend UI Dashboard (`frontend/src/ui_dashboard`)

**Proyek:** Sistem Pencarian Rute Optimal Berbasis Web (`tubes-ai-pathfinding`)  
**Modul:** Antarmuka Kontrol, Tabel Metrik Perbandingan & Data Simulasi  
**Komponen:** [`ControlPanel.jsx`](./ControlPanel.jsx), [`MetricsTable.jsx`](./MetricsTable.jsx), [`mockData.js`](./mockData.js), dan [`App.jsx`](../App.jsx)

---

## 1. Alur Pengalaman Pengguna (*UX Flow*)

Antarmuka dirancang dengan prinsip **Cartographic Clean / Minimalist Tactical Interface** agar pengguna dapat langsung membaca jaringan jalan, mengeksekusi perbandingan 5 algoritma, dan membedah metriknya tanpa distraksi visual:

1. **Inisialisasi & Deteksi Sumber Data Otomatis**  
   Saat aplikasi dibuka di [`App.jsx`](../App.jsx), frontend mencoba memuat graf dari `GET /api/graph` (dengan fallback `GET /api/health` untuk mengecek ketersediaan backend FastAPI). Jika backend belum aktif, sistem langsung berjalan pada mode simulasi lokal menggunakan `MOCK_GRAPH` dari [`mockData.js`](./mockData.js) serta menampilkannya secara transparan melalui indikator status (`Mode Demo` vs `Backend Live`).
2. **Konfigurasi Rute & Simulasi Gangguan Jalan**  
   Pengguna dapat memilih salah satu dari **3 Preset Skenario Uji Cepat** (`Dekat`, `Berhalangan`, `Blokir / Macet`) pada panel kiri atau mengonfigurasi rute secara manual melalui grid **Interaksi Peta**:
   - **`Geser`, `Start` & `Goal`**: Mode `Geser` membebaskan navigasi peta tanpa klik simpul, sedangkan `Start` / `Goal` menampilkan titik persimpangan dan pratinjau *snap* akurat sepanjang kurva jalan (`findAccurateSnapTarget`); kartu ringkasan **Titik Rute** langsung memperbarui nama jalan serta koordinat `tabular-nums`.
   - **`Macet` (`×5`) & `Blokir`**: Klik langsung ruas jalan di peta untuk menandai/melepas bobot kemacetan (`×5`) atau penutupan jalan secara interaktif (disertai badge jumlah pada ikon).
   - **Seleksi Algoritma Fokus (Single-Select) & Perbandingan Semua Rute**: Pengguna memilih 1 algoritma fokus (`BFS`, `DFS`, `UCS`, `Greedy`, atau `A*`) untuk dianimasikan bersama kecepatan animasi (`5–100%`).
3. **Eksekusi & Inspeksi Seluruh Rute Algoritma**  
   Menekan **`Jalankan Pencarian`** mengirimkan seluruh 5 algoritma ke `POST /api/solve` (atau menjalankan `solveMockGraph()` di mode demo). Seluruh rute yang ditemukan digambar bersamaan pada peta dengan warna berbeda (bisa ditoggle lewat tombol **`Semua Rute`** di peta), sementara kartu **Metrik Kinerja & Rute** menampilkan detail algoritma aktif sekaligus daftar 5 algoritma yang dapat diklik untuk memindahkan sorotan animasi dan mobil 3D (`/models/car.glb`).

4. **Perbandingan Lintas Algoritma & Grafik Performa**
   Tombol **`Bandingkan`** menjalankan kelima algoritma sekaligus. Hasilnya tampil di tabel dan di [`PerformanceCharts.jsx`](./PerformanceCharts.jsx): grafik batang horizontal (HTML/CSS murni, tanpa pustaka tambahan) dengan tab metrik *Waktu*, *Simpul*, dan *Cost*; batang biru menandai nilai terbaik. Klik batang memutar ulang animasi algoritma tersebut di peta.

---

## 2. Arsitektur Tata Letak & Desain Antarmuka

- **Split Layout Kiri-Kanan dengan Kartu UI Modern (`h-screen w-screen overflow-hidden`)**:
  - **Panel Kontrol Kiri (`376px–396px` pada desktop)**: Memuat header status (`← pathfinder`, `Mode Demo`/`Backend Live`) serta kartu-kartu bersih (`rounded-2xl`, batas `1px solid` netral) untuk [`ControlPanel.jsx`](./ControlPanel.jsx) dan [`MetricsTable.jsx`](./MetricsTable.jsx).
  - **Viewport Peta Penuh (Kanan)**: [`MapCanvas.jsx`](../map_view/MapCanvas.jsx) mengisi sisa layar agar rute seluruh algoritma dan animasi kendaraan 3D terlihat jelas.
- **Tipografi & Hierarki Visual**:
  - Seluruh nilai numerik (koordinat, `execution_time_ms`, `nodes_explored`, `total_distance_m`, `total_cost`) memakai `tabular-nums` agar kolom angka sejajar vertikal.
  - Konsistensi kode warna semantik antara kontrol UI dan elemen peta: Hijau Emerald (`Start`), Merah Tua (`Goal`), Amber `#f59e0b` (`Macet ×5`), Merah Putus-putus `#ef4444` (`Tutup Jalan`), dan Biru Elektrik `#2563eb` (`Rute Optimal`).

---

## 3. Rancangan Pengujian 3 Skenario Wajib

Setiap skenario tersedia sebagai tombol cepat di `ControlPanel.jsx` dan didefinisikan pada `MOCK_SCENARIOS` di [`mockData.js`](./mockData.js):

| Skenario | Titik Asal → Tujuan | Kondisi Ruas Jalan | Tujuan Pengujian & Perilaku yang Diharapkan |
| :--- | :--- | :--- | :--- |
| **1. Rute Jarak Dekat** | `1029384` (ITENAS / PHH Mustofa) → `1029390` (Lapangan Gasibu) | Jalan normal tanpa macet dan tanpa blokir | Menguji fungsionalitas dasar *pathfinding* jarak pendek (~1.9 km). **A\*** harus mengeksplorasi lebih sedikit simpul dibanding **BFS**/**UCS** sambil menemukan *cost* optimal yang sama. |
| **2. Rute Jauh Berhalangan** | `1029384` (ITENAS) → `5847392` (Alun-Alun Bandung) | 2 ruas macet `×5` (`1029388–1029390`, `1029397–1029401`) + 1 ruas ditutup (`1029393–1029397`) | Menguji kepekaan terhadap bobot biaya. **UCS** dan **A\*** wajib memutar menghindari ruas macet `×5` untuk menekan `total_cost`, sedangkan **BFS** (yang mengabaikan bobot) dan **DFS** akan menghasilkan `total_cost` jauh lebih besar. |
| **3. Simulasi Ditutup / Macet** | `1029384` (ITENAS) → `1029393` (Gedung Sate) | 3 ruas koridor utara ditutup + 2 ruas alternatif selatan macet `×5` | Menguji ketangguhan graf saat koridor utama terputus. Seluruh algoritma yang terhubung wajib menemukan jalur memutar melalui koridor selatan; jika pengguna menutup sisa jalur penghubung di peta, sistem harus menampilkan status **`Not Found`** (`found: false`) tanpa error UI. |
