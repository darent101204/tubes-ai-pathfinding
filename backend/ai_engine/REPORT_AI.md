# Laporan Teknis Modul AI Pathfinding Engine (`backend/ai_engine`)

**Proyek:** Sistem Pencarian Rute Optimal Berbasis Web (`tubes-ai-pathfinding`)  
**Penanggung Jawab Modul:** Darent (Project Lead & AI Algorithm Engineer)  
**Cakupan Modul:** `heuristics.py`, `uninformed.py`, `informed.py`, `runner.py`, `test_algorithms.py`

---

## 1. Gambaran Umum & Prinsip Implementasi

Modul `backend/ai_engine/` mengimplementasikan lima algoritma pencarian jalur (*pathfinding*) secara murni ***from scratch*** menggunakan pustaka standar Python (`collections.deque`, `heapq`, `math`, dan `time`) tanpa memanggil fungsi *shortest-path* dari pustaka eksternal seperti `networkx` atau `scipy`.

### Representasi Graf Jaringan Jalan
Graf direpresentasikan sebagai *adjacency map* berarah dan berbobot:

$$G = (V, E), \quad \forall u \in V: (\phi_u, \lambda_u), \quad \forall (u, v) \in E: (d(u, v), c(u, v))$$

Di mana:
- $V$ adalah himpunan simpul persimpangan jalan dengan koordinat geografis lintang $\phi_u$ (`lat`) dan bujur $\lambda_u$ (`lon`).
- $E$ adalah himpunan ruas jalan dengan panjang fisik $d(u, v) \ge 0$ (`distance`, meter) dan bobot biaya $c(u, v) \ge 0$ (`cost`, misalnya jarak efektif berbobot faktor kemacetan atau waktu tempuh).

---

## 2. Penjelasan Mendalam & Pseudocode 5 Algoritma

### 2.1 Breadth-First Search (BFS) — `uninformed.py`
BFS adalah algoritma *Uninformed Search* yang mengeksplorasi graf secara melebar lapis demi lapis (*level-order traversal*) mulai dari simpul asal. Dengan memanfaatkan struktur data **FIFO Queue (`collections.deque`)**, simpul yang ditemukan lebih awal selalu diekspansi lebih dahulu. BFS menjamin rute dengan jumlah *edge* (hop) paling sedikit, namun **mengabaikan bobot jarak dan biaya kemacetan**.

```text
FUNCTION BFS_SEARCH(graph, start, goal):
    IF start NOT IN graph OR goal NOT IN graph:
        RETURN not_found_result()
    IF start == goal:
        RETURN trivial_found_result(start)

    queue <- DEQUE([start])
    visited <- {start}
    came_from <- {start: NULL}
    visited_edges <- []
    nodes_explored <- 0

    WHILE queue IS NOT EMPTY:
        current <- queue.POP_LEFT()
        nodes_explored <- nodes_explored + 1

        IF current == goal:
            path <- RECONSTRUCT_PATH(came_from, start, goal)
            RETURN build_result(found=TRUE, path, metrics(path), nodes_explored, visited_edges)

        FOR EACH neighbor IN graph[current].neighbors:
            IF neighbor IN graph AND neighbor NOT IN visited:
                visited.ADD(neighbor)
                came_from[neighbor] <- current
                visited_edges.APPEND([current, neighbor])
                queue.APPEND(neighbor)

    RETURN build_result(found=FALSE, [], 0, 0, nodes_explored, visited_edges)
```

---

### 2.2 Depth-First Search (DFS) — `uninformed.py`
DFS adalah algoritma *Uninformed Search* yang menelusuri satu cabang jalur sedalam mungkin sebelum melakukan *backtracking*. Implementasi dilakukan secara **iteratif menggunakan LIFO Stack (`list`)** guna mencegah risiko `RecursionError` pada jaringan jalan perkotaan yang memiliki ribuan simpul. Urutan tetangga dimasukkan secara terbalik (`reversed`) ke dalam stack agar urutan eksplorasi identik dengan DFS rekursif standar. DFS hemat memori pada graf berstruktur pohon, tetapi **tidak menjamin rute terpendek maupun biaya termurah**.

```text
FUNCTION DFS_SEARCH(graph, start, goal):
    IF start NOT IN graph OR goal NOT IN graph:
        RETURN not_found_result()
    IF start == goal:
        RETURN trivial_found_result(start)

    stack <- [(start, NULL)]
    visited <- EMPTY_SET
    came_from <- EMPTY_MAP
    visited_edges <- []
    nodes_explored <- 0

    WHILE stack IS NOT EMPTY:
        (current, parent) <- stack.POP()
        IF current IN visited:
            CONTINUE

        visited.ADD(current)
        came_from[current] <- parent
        IF parent IS NOT NULL:
            visited_edges.APPEND([parent, current])
        nodes_explored <- nodes_explored + 1

        IF current == goal:
            path <- RECONSTRUCT_PATH(came_from, start, goal)
            RETURN build_result(found=TRUE, path, metrics(path), nodes_explored, visited_edges)

        FOR EACH neighbor IN REVERSED(graph[current].neighbors):
            IF neighbor IN graph AND neighbor NOT IN visited:
                stack.PUSH((neighbor, current))

    RETURN build_result(found=FALSE, [], 0, 0, nodes_explored, visited_edges)
```

---

### 2.3 Uniform Cost Search (UCS) — `uninformed.py`
UCS (setara dengan algoritma Dijkstra dengan target tunggal) menggunakan **Priority Queue / Min-Heap (`heapq`)** yang mengurutkan simpul berdasarkan akumulasi biaya nyata dari titik awal:

$$g(n) = \sum_{(u, v) \in \text{path}(s \to n)} c(u, v)$$

Pemeriksaan tujuan (`current == goal`) wajib dilakukan saat simpul **dikeluarkan (`heappop`)** dari *priority queue*, bukan saat dimasukkan, untuk menjamin tidak ada jalur berbiaya lebih murah yang masih menunggu di *frontier*. Selama seluruh bobot ruas memenuhi $c(u, v) \ge 0$, UCS dijamin **lengkap (*complete*) dan optimal**, tetapi tidak efisien karena menyebar ke segala arah tanpa mengetahui posisi tujuan.

```text
FUNCTION UCS_SEARCH(graph, start, goal):
    IF start NOT IN graph OR goal NOT IN graph:
        RETURN not_found_result()
    IF start == goal:
        RETURN trivial_found_result(start)

    pq <- MIN_HEAP([(0.0, 0, start)])   // (g_cost, tie_breaker, node)
    best_g <- {start: 0.0}
    came_from <- {start: NULL}
    closed_set <- EMPTY_SET
    visited_edges <- []
    nodes_explored <- 0

    WHILE pq IS NOT EMPTY:
        (current_g, _, current) <- HEAP_POP(pq)
        IF current IN closed_set:
            CONTINUE
        closed_set.ADD(current)
        nodes_explored <- nodes_explored + 1

        IF current == goal:
            path <- RECONSTRUCT_PATH(came_from, start, goal)
            RETURN build_result(found=TRUE, path, metrics(path), nodes_explored, visited_edges)

        FOR EACH (neighbor, edge) IN graph[current].neighbors:
            IF neighbor NOT IN graph OR neighbor IN closed_set:
                CONTINUE
            ASSERT edge.cost >= 0
            tentative_g <- current_g + edge.cost
            IF tentative_g < best_g.GET(neighbor, +INFINITY):
                best_g[neighbor] <- tentative_g
                came_from[neighbor] <- current
                visited_edges.APPEND([current, neighbor])
                HEAP_PUSH(pq, (tentative_g, ++counter, neighbor))

    RETURN build_result(found=FALSE, [], 0, 0, nodes_explored, visited_edges)
```

---

### 2.4 Greedy Best-First Search (GBFS) — `informed.py`
Greedy Best-First Search adalah algoritma *Informed Search* yang menggunakan **Min-Heap (`heapq`)** dengan prioritas tunggal berupa nilai fungsi heuristik $f(n) = h(n)$, yaitu estimasi jarak Haversine langsung dari simpul $n$ ke tujuan. Karena sepenuhnya mengabaikan biaya nyata $g(n)$ yang telah ditempuh, Greedy bergerak sangat agresif menuju tujuan dengan jumlah ekspansi simpul sangat kecil, namun **tidak optimal** dan rentan terjebak pada ***local trap*** (jalur tampak dekat secara geometris tetapi sangat macet atau berbiaya tinggi).

```text
FUNCTION GREEDY_BEST_FIRST_SEARCH(graph, start, goal, h):
    IF start NOT IN graph OR goal NOT IN graph:
        RETURN not_found_result()
    IF start == goal:
        RETURN trivial_found_result(start)

    pq <- MIN_HEAP([(h(start, goal), 0, start)])   // (h_score, tie_breaker, node)
    visited <- {start}
    came_from <- {start: NULL}
    visited_edges <- []
    nodes_explored <- 0

    WHILE pq IS NOT EMPTY:
        (_, _, current) <- HEAP_POP(pq)
        nodes_explored <- nodes_explored + 1

        IF current == goal:
            path <- RECONSTRUCT_PATH(came_from, start, goal)
            RETURN build_result(found=TRUE, path, metrics(path), nodes_explored, visited_edges)

        FOR EACH neighbor IN graph[current].neighbors:
            IF neighbor IN graph AND neighbor NOT IN visited:
                visited.ADD(neighbor)
                came_from[neighbor] <- current
                visited_edges.APPEND([current, neighbor])
                HEAP_PUSH(pq, (h(neighbor, goal), ++counter, neighbor))

    RETURN build_result(found=FALSE, [], 0, 0, nodes_explored, visited_edges)
```

---

### 2.5 A\* Search — `informed.py`
A\* menggabungkan keunggulan optimalitas UCS dan efisiensi terarah Greedy dengan mengevaluasi setiap simpul menggunakan fungsi evaluasi total:

$$f(n) = g(n) + h(n)$$

Di mana $g(n)$ adalah biaya nyata terpendek yang telah diketahui dari `start` ke $n$, dan $h(n)$ adalah estimasi biaya sisa menuju `goal` (menggunakan `haversine_distance`). Implementasi menggunakan **Min-Heap (`heapq`)** dengan *tie-breaking* berdasarkan nilai $h(n)$ terkecil (simpul yang lebih dekat ke tujuan diprioritaskan saat nilai $f(n)$ identik) serta validasi entri *stale* (`current_g > best_g[current]`).

```text
FUNCTION ASTAR_SEARCH(graph, start, goal, h):
    IF start NOT IN graph OR goal NOT IN graph:
        RETURN not_found_result()
    IF start == goal:
        RETURN trivial_found_result(start)

    start_h <- h(start, goal)
    pq <- MIN_HEAP([(start_h, start_h, 0, 0.0, start)])  // (f, h, tie, g, node)
    best_g <- {start: 0.0}
    came_from <- {start: NULL}
    visited_edges <- []
    nodes_explored <- 0

    WHILE pq IS NOT EMPTY:
        (_, _, _, current_g, current) <- HEAP_POP(pq)
        IF current_g > best_g.GET(current, +INFINITY):
            CONTINUE

        nodes_explored <- nodes_explored + 1

        IF current == goal:
            path <- RECONSTRUCT_PATH(came_from, start, goal)
            RETURN build_result(found=TRUE, path, metrics(path), nodes_explored, visited_edges)

        FOR EACH (neighbor, edge) IN graph[current].neighbors:
            IF neighbor NOT IN graph:
                CONTINUE
            ASSERT edge.cost >= 0
            tentative_g <- current_g + edge.cost
            IF tentative_g < best_g.GET(neighbor, +INFINITY):
                best_g[neighbor] <- tentative_g
                came_from[neighbor] <- current
                visited_edges.APPEND([current, neighbor])
                neighbor_h <- h(neighbor, goal)
                f_score <- tentative_g + neighbor_h
                HEAP_PUSH(pq, (f_score, neighbor_h, ++counter, tentative_g, neighbor))

    RETURN build_result(found=FALSE, [], 0, 0, nodes_explored, visited_edges)
```

---

## 3. Struktur Data & Analisis Kompleksitas Waktu dan Ruang

Notasi:
- $V = |V|$: jumlah simpul (*nodes*), $E = |E|$: jumlah ruas (*edges*).
- $b$: *branching factor* rata-rata, $d$: kedalaman solusi paling dangkal, $m$: kedalaman maksimum ruang pencarian.
- $C^*$: total biaya jalur optimal, $\epsilon > 0$: biaya minimum antar simpul.

| Algoritma | Kategori | Struktur Data Frontier | Kompleksitas Waktu (Tree / Graph) | Kompleksitas Ruang (Tree / Graph) | Complete? | Optimal? |
| :--- | :--- | :--- | :--- | :--- | :---: | :---: |
| **BFS** | Uninformed | `collections.deque` (FIFO Queue) | $O(b^d)$ / $O(V + E)$ | $O(b^d)$ / $O(V)$ | Ya | Hanya jika bobot seragam |
| **DFS** | Uninformed | `list` (LIFO Stack) | $O(b^m)$ / $O(V + E)$ | $O(b \cdot m)$ / $O(V)$ | Ya (pada graf hingga + `visited`) | Tidak |
| **UCS** | Uninformed | `heapq` (Min-Heap oleh $g(n)$) | $O\!\left(b^{1 + \lfloor C^*/\epsilon \rfloor}\right)$ / $O((V + E)\log V)$ | $O\!\left(b^{1 + \lfloor C^*/\epsilon \rfloor}\right)$ / $O(V)$ | Ya (jika $c \ge \epsilon > 0$) | **Ya** |
| **Greedy** | Informed | `heapq` (Min-Heap oleh $h(n)$) | $O(b^m)$ / $O((V + E)\log V)$ | $O(b^m)$ / $O(V)$ | Ya (pada graf hingga + `visited`) | Tidak |
| **A\*** | Informed | `heapq` (Min-Heap oleh $f(n)=g(n)+h(n)$) | $O(b^d)$ (kasus terburuk) / $O((V + E)\log V)$ | $O(b^d)$ / $O(V)$ | Ya | **Ya** (jika $h$ *admissible*) |

### Analisis Praktis pada Jaringan Jalan Perkotaan
1. Pada peta jalan nyata (graf *planar-like* yang renggang dengan rata-rata derajat $b \approx 2{,}5\text{--}4$), jumlah *edge* sebanding dengan jumlah simpul ($E \approx O(V)$), sehingga operasi *heap* pada UCS, Greedy, dan A\* berjalan efektif pada $O(V \log V)$.
2. Meskipun batas asimtotik terburuk A\* sama dengan UCS ($O((V + E)\log V)$), panduan heuristik $h(n)$ memangkas wilayah eksplorasi dari lingkaran penuh berjari-jari $C^*$ (pada UCS) menjadi elips sempit yang memanjang searah tujuan, mengurangi `nodes_explored` secara drastis di lapangan.
3. Penggunaan *lazy deletion* pada `heapq` (menyisipkan entri baru saat relaksasi berhasil dan mengabaikan entri *stale* saat `heappop`) menjaga implementasi tetap sederhana tanpa memerlukan operasi `decrease-key` khusus, dengan total operasi heap dibatasi oleh $O(E \log V)$.

---

## 4. Penurunan Rumus Haversine & Pembuktian Matematis Heuristik

### 4.1 Penurunan Rumus Haversine
Untuk dua titik pada permukaan bola bumi berjari-jari rata-rata $R = 6.371.000{,}0\text{ m}$ dengan koordinat radian $(\phi_1, \lambda_1)$ dan $(\phi_2, \lambda_2)$, sudut pusat $\theta$ di antara kedua vektor posisi memenuhi **Hukum Kosinus Bola (*Spherical Law of Cosines*)**:

$$\cos\theta = \sin\phi_1 \sin\phi_2 + \cos\phi_1 \cos\phi_2 \cos(\Delta\lambda), \quad \Delta\lambda = \lambda_2 - \lambda_1$$

Pada jarak antar-persimpangan dalam kota (ratusan meter), nilai $\theta$ sangat kecil sehingga $\cos\theta \approx 1$, yang rentan kehilangan presisi *floating-point*. Untuk mengatasinya, substitusikan identitas trigonometri fungsi *haversine* $\operatorname{hav}(x) = \sin^2(x/2) = \frac{1 - \cos x}{2}$ serta $\cos x = 1 - 2\sin^2(x/2)$:

$$1 - 2\sin^2\!\left(\frac{\theta}{2}\right) = \sin\phi_1 \sin\phi_2 + \cos\phi_1 \cos\phi_2 \left[1 - 2\sin^2\!\left(\frac{\Delta\lambda}{2}\right)\right]$$

Mengingat $\sin\phi_1 \sin\phi_2 + \cos\phi_1 \cos\phi_2 = \cos(\phi_2 - \phi_1) = \cos(\Delta\phi) = 1 - 2\sin^2(\Delta\phi/2)$:

$$1 - 2\sin^2\!\left(\frac{\theta}{2}\right) = 1 - 2\sin^2\!\left(\frac{\Delta\phi}{2}\right) - 2\cos\phi_1 \cos\phi_2 \sin^2\!\left(\frac{\Delta\lambda}{2}\right)$$

Dengan menyederhanakan kedua ruas, diperoleh parameter $a = \sin^2(\theta/2)$:

$$a = \sin^2\!\left(\frac{\Delta\phi}{2}\right) + \cos\phi_1 \cos\phi_2 \sin^2\!\left(\frac{\Delta\lambda}{2}\right)$$

Sudut pusat $\theta$ dan jarak permukaan bumi $d_{\text{hav}}$ menjadi:

$$\theta = 2 \operatorname{atan2}\!\left(\sqrt{a},\ \sqrt{1 - a}\right), \qquad d_{\text{hav}} = R \cdot \theta$$

Penggunaan `atan2(sqrt(a), sqrt(1 - a))` secara numerik lebih stabil dibandingkan `asin(sqrt(a))` saat $a \to 1$ (titik antipodal).

### 4.2 Variasi Heuristik Waktu Tempuh (`time_heuristic`)
Apabila bobot edge $c(u, v)$ pada graf merepresentasikan **waktu tempuh (detik)** dan batas kecepatan maksimum di seluruh jaringan jalan adalah $v_{\max}$ (default $v_{\max} = 22{,}22\text{ m/s} \approx 80\text{ km/jam}$), maka didefinisikan:

$$h_{\text{time}}(n) = \frac{d_{\text{hav}}(n, \text{goal})}{v_{\max}}$$

### 4.3 Pembuktian Matematis Sifat *Consistency* (Monotonicity) dan *Admissibility*

#### A. Definisi
Misalkan $h^*(n)$ adalah biaya aktual minimum dari simpul $n$ menuju `goal`.
1. **Admissibility:** $\forall n \in V,\ 0 \le h(n) \le h^*(n)$ (heuristik tidak pernah melebih-lebihkan biaya sisa sebenarnya).
2. **Consistency (Monotonicity):** $h(\text{goal}) = 0$ dan untuk setiap ruas $(u, v) \in E$:
   $$h(u) \le c(u, v) + h(v)$$

#### B. Pembuktian *Consistency* untuk $h(n) = d_{\text{hav}}(n, \text{goal})$
1. **Kondisi batas di tujuan:** Jika $u = \text{goal}$, maka $\Delta\phi = 0, \Delta\lambda = 0 \implies a = 0 \implies h(\text{goal}) = 0$.
2. **Batas bawah ruas fisik & bobot kemacetan:** Untuk setiap ruas jalan $(u, v) \in E$, lintasan jalan raya nyata di permukaan bumi tidak pernah lebih pendek daripada busur lingkaran besar (*geodesic*) antara $u$ dan $v$, sehingga $d_{\text{road}}(u, v) \ge d_{\text{hav}}(u, v)$. Karena bobot kemacetan didefinisikan dengan faktor penalti $\alpha_{uv} \ge 1$:
   $$c(u, v) = \alpha_{uv} \cdot d_{\text{road}}(u, v) \ge d_{\text{road}}(u, v) \ge d_{\text{hav}}(u, v)$$
3. **Ketaksamaan Segitiga Bola (*Spherical Triangle Inequality*):** Karena jarak geodesik $d_{\text{hav}}$ merupakan sebuah fungsi metrik pada permukaan bola $S^2$, untuk sebarang tiga titik $u, v, \text{goal} \in S^2$ berlaku:
   $$d_{\text{hav}}(u, \text{goal}) \le d_{\text{hav}}(u, v) + d_{\text{hav}}(v, \text{goal})$$
4. **Substitusi (2) ke (3):**
   $$h(u) = d_{\text{hav}}(u, \text{goal}) \le d_{\text{hav}}(u, v) + h(v) \le c(u, v) + h(v)$$
   $\blacksquare$ **Terbukti bahwa $h(n) = d_{\text{hav}}(n, \text{goal})$ bersifat *consistent* (*monotone*).**

#### C. Pembuktian *Admissibility* (Teorema: *Consistent* $\implies$ *Admissible*)
Misalkan jalur optimal dari $n$ ke $\text{goal}$ adalah $P^* = (n = v_0, v_1, \dots, v_k = \text{goal})$ dengan total biaya $h^*(n) = \sum_{i=0}^{k-1} c(v_i, v_{i+1})$. Dengan menerapkan ketaksamaan konsistensi secara induktif sepanjang $P^*$:

$$h(v_0) \le c(v_0, v_1) + h(v_1) \le c(v_0, v_1) + c(v_1, v_2) + h(v_2) \le \dots \le \sum_{i=0}^{k-1} c(v_i, v_{i+1}) + \underbrace{h(v_k)}_{= 0} = h^*(n)$$

$\blacksquare$ **Terbukti $h(n) \le h^*(n)$ (*admissible*).**

> **Catatan untuk `time_heuristic`:** Jika setiap ruas memiliki kecepatan aktual $v_{uv} \le v_{\max}$, maka waktu tempuh aktual tiap ruas adalah $c_{\text{time}}(u, v) = \frac{d_{\text{road}}(u, v)}{v_{uv}} \ge \frac{d_{\text{hav}}(u, v)}{v_{\max}}$. Membagi ketaksamaan segitiga bola dengan $v_{\max} > 0$ menghasilkan $h_{\text{time}}(u) \le c_{\text{time}}(u, v) + h_{\text{time}}(v)$, sehingga `time_heuristic` juga **consistent** sekaligus **admissible**.

#### D. Implikasi terhadap Optimalitas A\*
Karena $h(n)$ *admissible*, ketika `goal` dikeluarkan dari *Min-Heap* dengan nilai $f(\text{goal}) = g(\text{goal}) + 0 = g(\text{goal})$, setiap simpul $n$ lain yang masih berada di *frontier* memenuhi $g(\text{goal}) \le f(n) = g(n) + h(n) \le g(n) + h^*(n)$. Artinya tidak mungkin ada jalur lain melalui simpul mana pun di *frontier* yang memiliki biaya akhir lebih kecil daripada $g(\text{goal})$. Selain itu, sifat *consistent* menjamin nilai $f(n)$ tidak pernah menurun sepanjang jalur sehingga setiap simpul cukup diekspansi paling banyak satu kali.

---

## 5. Hasil Pengujian Aktual & Analisis Perbandingan

Pengujian dilakukan menggunakan skrip `python -m backend.ai_engine.test_algorithms` pada tiga skenario graf koordinat nyata Kota Bandung (Python 3.13.7). Seluruh 5 kelompok pengujian (3 skenario + pengujian fungsi heuristik + *edge cases* `start == goal`, simpul tidak valid, `time_heuristic`, dan validasi `runner`) **LULUS 100%**.

### 5.1 Skenario 1 (Normal): ITB Ganesha $\to$ Alun-Alun Bandung
Menguji perbandingan jalur lurus optimal tengah (4 hop) terhadap jalur memutar barat (2 hop via Pasteur) dan jalur memutar timur (5 hop via Gasibu–Ahmad Yani), dilengkapi cabang utara (Simpang Dago–Dago Atas) untuk mengamati pola ekspansi.

| Algoritma | Found | Nodes Explored | Total Jarak (m) | Total Cost | Waktu (ms) | Rute yang Dipilih |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **BFS** | `True` | 8 | 8050.2 | 8050.2 | 0.044 | `ITB -> Pasteur -> AlunAlun` |
| **DFS** | `True` | 6 | 7888.0 | 7888.0 | 0.032 | `ITB -> Gasibu -> Supratman -> AhmadYani -> Kosambi -> AlunAlun` |
| **UCS** | `True` | 13 | **3709.8** | **3709.8** | 0.054 | `ITB -> Tamansari -> Merdeka -> Braga -> AlunAlun` |
| **GREEDY** | `True` | **5** | **3709.8** | **3709.8** | 0.040 | `ITB -> Tamansari -> Merdeka -> Braga -> AlunAlun` |
| **ASTAR** | `True` | **5** | **3709.8** | **3709.8** | 0.046 | `ITB -> Tamansari -> Merdeka -> Braga -> AlunAlun` |

**Analisis Skenario 1:**
- **BFS** memilih rute `ITB -> Pasteur -> AlunAlun` karena hanya terdiri dari **2 hop**, padahal jaraknya **8.050,2 m** (**2,17× lebih jauh** dari rute optimal). Ini membuktikan BFS tidak cocok untuk graf jalan berbobot.
- **DFS** mengikuti cabang tetangga pertama dan memutar ke timur sejauh **7.888,0 m** (5 hop), membuktikan ketidakoptimalan DFS.
- **UCS** berhasil menemukan rute optimal (**3.709,8 m**), namun harus mengekspansi **13 simpul** karena mencari secara merata ke utara, timur, dan barat.
- **A\*** menemukan rute optimal yang **100% identik dengan UCS (3.709,8 m)** sambil memangkas jumlah ekspansi simpul sebesar **61,5%** (hanya **5 simpul** dibanding 13 simpul pada UCS).

---

### 5.2 Skenario 2 (Jebakan Heuristik / *Local Trap*): Stasiun Bandung $\to$ Gedung Sate
Menguji jalur lurus via Wastukencana–Trunojoyo yang sangat dekat ke Gedung Sate secara Haversine namun mengalami kemacetan parah (pengali bobot `6x` dan `10x`), dibanding jalur alternatif sedikit memutar via Pasirkaliki–Cihampelas–Dago Bawah yang lancar (`1x`), disertai cabang selatan (Sudirman & Kebon Kalapa).

| Algoritma | Found | Nodes Explored | Total Jarak (m) | Total Cost | Waktu (ms) | Rute yang Dipilih |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **BFS** | `True` | 8 | 2374.6 | 10952.4 | 0.022 | `StasiunBandung -> Wastukencana -> TrunojoyoMacet -> GedungSate` |
| **DFS** | `True` | 4 | 2374.6 | 10952.4 | 0.014 | `StasiunBandung -> Wastukencana -> TrunojoyoMacet -> GedungSate` |
| **UCS** | `True` | 8 | 4184.7 | **4184.7** | 0.026 | `StasiunBandung -> Pasirkaliki -> Cihampelas -> DagoBawah -> GedungSate` |
| **GREEDY** | `True` | 4 | 2374.6 | 10952.4 | 0.026 | `StasiunBandung -> Wastukencana -> TrunojoyoMacet -> GedungSate` |
| **ASTAR** | `True` | **6** | 4184.7 | **4184.7** | 0.041 | `StasiunBandung -> Pasirkaliki -> Cihampelas -> DagoBawah -> GedungSate` |

**Analisis Skenario 2:**
- **Greedy Best-First** (serta BFS dan DFS) **terjebak *Local Trap***: karena `Wastukencana` dan `TrunojoyoMacet` memiliki nilai $h(n)$ paling kecil menuju Gedung Sate, Greedy langsung menerobos ruas macet ekstrem dan menghasilkan total biaya **10.952,4** (**2,62× lebih mahal** daripada biaya optimal!).
- **A\*** menimbang $f(n) = g(n) + h(n)$ sehingga segera meninggalkan jalur macet begitu melihat biaya $g$ melonjak, lalu beralih ke jalur alternatif lancar via Pasirkaliki–Cihampelas–Dago Bawah dengan biaya optimal **4.184,7** (**hemat 61,8% biaya** dibanding Greedy).
- Pada skenario yang sama, **A\*** juga tetap **25% lebih hemat ekspansi simpul dibanding UCS** (**6 simpul** vs **8 simpul**) karena heuristik Haversine mencegah A\* mengeksplorasi cabang selatan (`Sudirman` dan `KebonKalapa`) yang menjauhi Gedung Sate.

---

### 5.3 Skenario 3 (Jalan Ditutup / *Disconnected*): Dipatiukur $\to$ Trans Studio Bandung
Menguji kondisi graf terputus (komponen utara berisi 4 simpul di sekitar Dipatiukur terisolasi total dari komponen selatan tempat Trans Studio Bandung berada).

| Algoritma | Found | Nodes Explored | Total Jarak (m) | Total Cost | Waktu (ms) | Rute yang Dipilih |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **BFS** | `False` | 4 | 0.0 | 0.0 | 0.006 | `(tidak ditemukan)` |
| **DFS** | `False` | 4 | 0.0 | 0.0 | 0.006 | `(tidak ditemukan)` |
| **UCS** | `False` | 4 | 0.0 | 0.0 | 0.008 | `(tidak ditemukan)` |
| **GREEDY** | `False` | 4 | 0.0 | 0.0 | 0.012 | `(tidak ditemukan)` |
| **ASTAR** | `False` | 4 | 0.0 | 0.0 | 0.022 | `(tidak ditemukan)` |

**Analisis Skenario 3:**
- Seluruh 5 algoritma berhenti dengan aman (*graceful termination*) tepat setelah mengekspansi keempat simpul yang dapat dijangkau (`nodes_explored = 4`), tanpa *crash*, tanpa *infinite loop*, dan mengembalikan `found: False` serta nilai metrik nol sesuai kontrak JSON tim.

---

## 6. Kesimpulan

1. **A\* Search** merupakan algoritma paling unggul untuk sistem pencarian rute optimal berbasis peta karena menggabungkan **jaminan optimalitas mutlak** (setara UCS, terbukti kebal terhadap *local trap* kemacetan) dengan **efisiensi ekspansi tinggi** berkat sifat *admissible* dan *consistent* dari heuristik **Haversine** (penghematan 25%–61,5% jumlah simpul tereksplorasi dibanding UCS pada skenario uji).
2. **UCS** cocok dijadikan pembanding (*baseline* optimal tanpa heuristik), sementara **Greedy Best-First**, **BFS**, dan **DFS** secara visual memperlihatkan *trade-off* antara kecepatan/kesederhanaan dengan hilangnya jaminan optimalitas pada jaringan jalan berbobot.
3. Antarmuka terpadu `run_pathfinding()` di `backend/ai_engine/runner.py` telah tervalidasi penuh dan siap langsung diintegrasikan dengan FastAPI (`backend/map_api/`).
