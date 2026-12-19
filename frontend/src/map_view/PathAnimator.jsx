import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const VISITED_PANE_NAME = 'visited-edges-pane';
const OPTIMAL_PATH_PANE_NAME = 'optimal-path-pane';
const CAR_MODEL_URL = '/models/car.glb';
const SHIP_MODEL_URL = '/models/ship.glb';
const CAR_CANVAS_PX = 120;
const FALLBACK_CAR_SVG = `<svg width="30" height="30" viewBox="0 0 26 26" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 2px 4px rgba(15,23,42,0.35))"><rect x="4" y="8" width="18" height="10" rx="3" fill="#dc2626" stroke="#ffffff" stroke-width="1.5"/><rect x="14" y="9.5" width="4" height="7" rx="1" fill="#e2e8f0"/></svg>`;
const FALLBACK_SHIP_SVG = `<svg width="38" height="38" viewBox="0 0 36 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter:drop-shadow(0 3px 6px rgba(15,23,42,0.4))"><path d="M5 12H23L32 18L23 24H5C3.9 24 3 23.1 3 22V14C3 12.9 3.9 12 5 12Z" fill="#0284c7" stroke="#ffffff" stroke-width="1.8" stroke-linejoin="round"/><rect x="8" y="14.5" width="10" height="7" rx="1.2" fill="#f8fafc"/><rect x="19.5" y="15.5" width="3.5" height="5" rx="0.8" fill="#0f172a"/></svg>`;
const ALGO_PATH_COLORS = {
  astar: { light: '#2563eb', dark: '#60a5fa' },
  ucs: { light: '#059669', dark: '#34d399' },
  greedy: { light: '#d97706', dark: '#fbbf24' },
  bfs: { light: '#0891b2', dark: '#22d3ee' },
  dfs: { light: '#e11d48', dark: '#fb7185' },
};

/**
 * Memastikan custom Leaflet pane tersedia dengan z-index deterministik
 * dan pointer-events nonaktif agar tidak menghalangi interaksi peta di bawahnya.
 */
function ensureOverlayPane(map, paneName, zIndex) {
  let pane = map.getPane(paneName);
  if (!pane) {
    pane = map.createPane(paneName);
  }
  pane.style.zIndex = String(zIndex);
  pane.style.pointerEvents = 'none';
  return pane;
}

/**
 * Memeriksa apakah nilai berupa pasangan koordinat numerik `[lat, lon]`.
 */
function isCoordPair(value) {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    Number.isFinite(Number(value[0])) &&
    Number.isFinite(Number(value[1]))
  );
}

/**
 * Mengambil koordinat `[lat, lon]` dari node ID menggunakan peta `nodeCoords`.
 * Mendukung format `[lat, lon]` maupun `{ lat, lon }`.
 */
function resolveNodeCoord(nodeRef, nodeCoords) {
  if (isCoordPair(nodeRef)) {
    return [Number(nodeRef[0]), Number(nodeRef[1])];
  }
  if (!nodeCoords) return null;

  const entry = nodeCoords[String(nodeRef)] ?? nodeCoords[nodeRef];
  if (!entry) return null;

  if (isCoordPair(entry)) {
    return [Number(entry[0]), Number(entry[1])];
  }
  if (
    typeof entry === 'object' &&
    Number.isFinite(Number(entry.lat)) &&
    Number.isFinite(Number(entry.lon))
  ) {
    return [Number(entry.lat), Number(entry.lon)];
  }
  return null;
}

/**
 * Menormalisasi array `visited_edges` agar mendukung format:
 * 1. Koordinat langsung 2 titik atau polyline melengkung (>= 2 titik): `[[[lat1, lon1], ...], ...]`
 * 2. Format ID simpul dari `/api/solve`: `[["u", "v"], ...]` + `nodeCoords`
 */
function normalizeVisitedEdges(rawVisitedEdges, nodeCoords) {
  if (!Array.isArray(rawVisitedEdges) || rawVisitedEdges.length === 0) {
    return [];
  }

  const segments = [];
  for (let i = 0; i < rawVisitedEdges.length; i += 1) {
    const edge = rawVisitedEdges[i];
    if (!Array.isArray(edge) || edge.length < 2) continue;

    if (edge.length > 2 && edge.every(isCoordPair)) {
      segments.push(edge.map((pt) => [Number(pt[0]), Number(pt[1])]));
      continue;
    }

    const p1 = resolveNodeCoord(edge[0], nodeCoords);
    const p2 = resolveNodeCoord(edge[1], nodeCoords);
    if (p1 && p2) {
      segments.push([p1, p2]);
    }
  }
  return segments;
}

/**
 * Menormalisasi rute optimal dari `path_coords` (prioritas) atau `path_nodes`.
 */
function normalizePathCoords(result, nodeCoords) {
  if (!result) return [];

  if (Array.isArray(result.path_coords) && result.path_coords.length > 0) {
    const coords = [];
    for (let i = 0; i < result.path_coords.length; i += 1) {
      const pt = result.path_coords[i];
      if (isCoordPair(pt)) {
        coords.push([Number(pt[0]), Number(pt[1])]);
      }
    }
    if (coords.length > 0) return coords;
  }

  if (Array.isArray(result.path_nodes) && result.path_nodes.length > 0) {
    const coords = [];
    for (let i = 0; i < result.path_nodes.length; i += 1) {
      const pt = resolveNodeCoord(result.path_nodes[i], nodeCoords);
      if (pt) coords.push(pt);
    }
    return coords;
  }

  return [];
}

/**
 * Menghitung durasi target animasi eksplorasi (ms) berdasarkan jumlah ruas
 * dan nilai slider kecepatan (`1..100`, default `50`).
 */
function computeExplorationDurationMs(totalEdges, animationSpeed) {
  if (totalEdges <= 0) return 0;

  const rawSpeed = Number(animationSpeed);
  const speed = Number.isFinite(rawSpeed) ? Math.min(100, Math.max(1, rawSpeed)) : 50;

  const t = (speed - 1) / 99;
  const slowDuration = Math.min(Math.max(totalEdges * 110, 1800), 8500);
  const fastDuration = Math.min(Math.max(totalEdges * 4, 180), 420);

  const factor = Math.pow(fastDuration / slowDuration, Math.pow(t, 0.85));
  return slowDuration * factor;
}

/**
 * Menghitung durasi perjalanan mobil 3D (ms) berdasarkan panjang rute (meter)
 * dan nilai slider `animationSpeed` (`1..100`).
 */
function computeDriveDurationMs(totalLengthM, animationSpeed) {
  const rawSpeed = Number(animationSpeed);
  const speed = Number.isFinite(rawSpeed) ? Math.min(100, Math.max(1, rawSpeed)) : 50;

  const t = (speed - 1) / 99;
  const slowDuration = Math.min(Math.max(totalLengthM * 2.8, 4200), 14000);
  const fastDuration = Math.min(Math.max(totalLengthM * 0.35, 900), 2200);

  const factor = Math.pow(fastDuration / slowDuration, Math.pow(t, 0.85));
  return slowDuration * factor;
}

/**
 * Membangun tabel jarak kumulatif (meter) di sepanjang `pathCoords` untuk
 * interpolasi kecepatan konstan (arc-length) & perhitungan sudut hadap (yaw).
 */
function buildArcLengthTable(pathCoords) {
  if (!pathCoords || pathCoords.length < 2) {
    return { cumDist: [0], totalLengthM: 0 };
  }

  const cumDist = [0];
  let total = 0;

  for (let i = 0; i < pathCoords.length - 1; i += 1) {
    const [lat1, lon1] = pathCoords[i];
    const [lat2, lon2] = pathCoords[i + 1];
    const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
    const dx = (lon2 - lon1) * 111320 * cosLat;
    const dy = (lat2 - lat1) * 110540;
    total += Math.hypot(dx, dy);
    cumDist.push(total);
  }

  return { cumDist, totalLengthM: total };
}

/**
 * Menginterpolasi sudut rotasi terpendek (`[-PI, PI]`) agar belokan mobil mulus.
 */
function lerpAngle(current, target, alpha) {
  const diff = ((target - current + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  return current + diff * alpha;
}

/**
 * Menghitung sudut yaw Three.js (`atan2(dNorth, dEast)`) untuk model mobil
 * yang bagian depannya mengarah ke `+X`.
 */
function computeSegmentYaw(p1, p2) {
  const [lat1, lon1] = p1;
  const [lat2, lon2] = p2;
  const cosLat = Math.cos(((lat1 + lat2) * 0.5 * Math.PI) / 180);
  const dEast = (lon2 - lon1) * cosLat;
  const dNorth = lat2 - lat1;
  if (Math.hypot(dEast, dNorth) < 1e-11) return null;
  return Math.atan2(dNorth, dEast);
}

/**
 * Membuat tekstur radial lembut untuk bayangan kontak di bawah mobil 3D.
 */
function createContactShadowTexture() {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      size * 0.08,
      size / 2,
      size / 2,
      size * 0.48
    );
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.42)');
    grad.addColorStop(0.65, 'rgba(15, 23, 42, 0.16)');
    grad.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return new THREE.CanvasTexture(c);
}

/**
 * Komponen PathAnimator:
 * 1. Merender animasi step-by-step `visited_edges` berbasis `requestAnimationFrame`
 *    di atas Leaflet Canvas renderer (60fps tanpa memory leak).
 * 2. Menggambar rute optimal `path_coords` dengan efek dual-stroke casing.
 * 3. Menggerakkan model mobil 3D (`/models/car.glb`) melalui Three.js menyusuri
 *    rute optimal dan berbelok mengikuti arah jalan.
 */
export default function PathAnimator({
  result = null,
  nodeCoords = null,
  animationSpeed = 50,
  isDark = false,
  replayToken = 0,
  onAnimationStateChange,
}) {
  const map = useMap();
  const progressCallbackRef = useRef(onAnimationStateChange);
  const vehicleCtrlRef = useRef(null);

  useEffect(() => {
    progressCallbackRef.current = onAnimationStateChange;
  }, [onAnimationStateChange]);

  // Inisialisasi renderer Three.js & preload /models/car.glb sekali saat peta siap
  useEffect(() => {
    if (!map) return undefined;

    const wrapper = document.createElement('div');
    wrapper.style.width = `${CAR_CANVAS_PX}px`;
    wrapper.style.height = `${CAR_CANVAS_PX}px`;
    wrapper.style.position = 'relative';
    wrapper.style.pointerEvents = 'none';

    const fallbackSvg = document.createElement('div');
    fallbackSvg.style.position = 'absolute';
    fallbackSvg.style.inset = '0';
    fallbackSvg.style.display = 'flex';
    fallbackSvg.style.alignItems = 'center';
    fallbackSvg.style.justifyContent = 'center';
    fallbackSvg.style.pointerEvents = 'none';
    fallbackSvg.innerHTML = FALLBACK_CAR_SVG;

    const canvas = document.createElement('canvas');
    canvas.style.width = `${CAR_CANVAS_PX}px`;
    canvas.style.height = `${CAR_CANVAS_PX}px`;
    canvas.style.display = 'block';
    canvas.style.pointerEvents = 'none';

    wrapper.appendChild(fallbackSvg);
    wrapper.appendChild(canvas);

    const carIcon = L.divIcon({
      className: 'carto-car-marker',
      html: wrapper,
      iconSize: [CAR_CANVAS_PX, CAR_CANVAS_PX],
      iconAnchor: [CAR_CANVAS_PX / 2, CAR_CANVAS_PX / 2],
    });

    const carMarker = L.marker([0, 0], {
      icon: carIcon,
      interactive: false,
      zIndexOffset: 900,
    });

    let renderer = null;
    let scene = null;
    let camera = null;
    let shadowTexture = null;
    let isDisposed = false;
    let carLoaded = false;
    let shipLoaded = false;
    let activeVehicleMode = 'land';
    let isVisible = false;
    let lastYaw = 0;

    const carPivot = new THREE.Group();
    const shipPivot = new THREE.Group();
    shipPivot.visible = false;

    const syncActiveDisplay = () => {
      const useShip = activeVehicleMode === 'sea';
      const has3D = useShip ? shipLoaded : carLoaded;
      carPivot.visible = !useShip && carLoaded;
      shipPivot.visible = useShip && shipLoaded;

      if (has3D && renderer) {
        canvas.style.display = 'block';
        fallbackSvg.style.display = 'none';
        carPivot.rotation.y = lastYaw;
        shipPivot.rotation.y = lastYaw;
        if (isVisible && scene && camera) {
          renderer.render(scene, camera);
        }
      } else {
        canvas.style.display = 'none';
        fallbackSvg.style.display = 'flex';
        const nextSvg = useShip ? FALLBACK_SHIP_SVG : FALLBACK_CAR_SVG;
        if (fallbackSvg.dataset.mode !== activeVehicleMode) {
          fallbackSvg.innerHTML = nextSvg;
          fallbackSvg.dataset.mode = activeVehicleMode;
        }
        const deg = (-lastYaw * 180) / Math.PI;
        fallbackSvg.style.transform = `rotate(${deg}deg)`;
      }
    };

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(CAR_CANVAS_PX, CAR_CANVAS_PX, false);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;

      scene = new THREE.Scene();
      camera = new THREE.PerspectiveCamera(36, 1, 0.1, 100);
      // Sudut pandang 3/4 taktis (~63 deg) agar bentuk 3D mobil & kapal terlihat jelas
      camera.position.set(0, 6.2, 3.1);
      camera.lookAt(0, 0.45, 0);

      const hemiLight = new THREE.HemisphereLight(0xffffff, 0x334155, 1.45);
      scene.add(hemiLight);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.85);
      keyLight.position.set(4.5, 10, 5.5);
      scene.add(keyLight);

      const fillLight = new THREE.DirectionalLight(0xe2e8f0, 0.75);
      fillLight.position.set(-5, 4.5, -4);
      scene.add(fillLight);

      shadowTexture = createContactShadowTexture();
      const shadowMat = new THREE.MeshBasicMaterial({
        map: shadowTexture,
        transparent: true,
        depthWrite: false,
      });

      const carShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 1.9), shadowMat);
      carShadow.rotation.x = -Math.PI / 2;
      carShadow.position.y = 0.02;
      carPivot.add(carShadow);

      const shipShadow = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 1.7), shadowMat);
      shipShadow.rotation.x = -Math.PI / 2;
      shipShadow.position.y = 0.02;
      shipPivot.add(shipShadow);

      scene.add(carPivot);
      scene.add(shipPivot);

      const loader = new GLTFLoader();

      const normalizeAndAttachModel = (model, pivot, targetLength = 3.15, autoOrientX = false) => {
        const toRemove = [];
        model.traverse((obj) => {
          const n = (obj.name || '').toLowerCase();
          if (n === 'floor' || n === 'water' || n === 'ground') {
            toRemove.push(obj);
          }
        });
        toRemove.forEach((obj) => obj.removeFromParent());

        model.updateMatrixWorld(true);
        let box = new THREE.Box3().setFromObject(model);
        let size = new THREE.Vector3();
        box.getSize(size);

        // Jika sumbu panjang model berada di Z (Bow menghadap -Z), putar -90 deg agar menghadap +X
        if (autoOrientX && size.z > size.x * 1.15) {
          model.rotation.y = -Math.PI / 2;
          model.updateMatrixWorld(true);
          box = new THREE.Box3().setFromObject(model);
          box.getSize(size);
        }

        const center = new THREE.Vector3();
        box.getCenter(center);

        const maxDim = Math.max(size.x, size.z, 0.001);
        const normScale = targetLength / maxDim;
        model.scale.setScalar(normScale);
        model.position.set(
          -center.x * normScale,
          -box.min.y * normScale + 0.04,
          -center.z * normScale
        );
        pivot.add(model);
      };

      loader.load(
        CAR_MODEL_URL,
        (gltf) => {
          if (isDisposed) return;
          normalizeAndAttachModel(gltf.scene, carPivot, 3.15, false);
          carLoaded = true;
          syncActiveDisplay();
        },
        undefined,
        () => {
          carLoaded = false;
        }
      );

      loader.load(
        SHIP_MODEL_URL,
        (gltf) => {
          if (isDisposed) return;
          normalizeAndAttachModel(gltf.scene, shipPivot, 3.45, true);
          shipLoaded = true;
          syncActiveDisplay();
        },
        undefined,
        () => {
          shipLoaded = false;
        }
      );
    } catch {
      renderer = null;
    }

    vehicleCtrlRef.current = {
      showAt(lat, lon, yaw, mode = 'land') {
        if (isDisposed) return;
        lastYaw = yaw;
        activeVehicleMode = mode === 'sea' ? 'sea' : 'land';
        carMarker.setLatLng([lat, lon]);
        if (!isVisible) {
          carMarker.addTo(map);
          isVisible = true;
        }
        syncActiveDisplay();
      },
      hide() {
        if (isDisposed) return;
        if (isVisible) {
          map.removeLayer(carMarker);
          isVisible = false;
        }
      },
    };

    return () => {
      isDisposed = true;
      vehicleCtrlRef.current = null;
      if (isVisible) {
        map.removeLayer(carMarker);
      }
      if (scene) {
        scene.traverse((obj) => {
          if (obj.geometry) obj.geometry.dispose();
          if (obj.material) {
            const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
            mats.forEach((m) => {
              if (m.map) m.map.dispose();
              m.dispose();
            });
          }
        });
      }
      if (shadowTexture) shadowTexture.dispose();
      if (renderer) renderer.dispose();
    };
  }, [map]);

  const visitedSegments = useMemo(
    () => normalizeVisitedEdges(result?.visited_edges, nodeCoords),
    [result, nodeCoords]
  );

  const pathCoords = useMemo(
    () => (result?.found ? normalizePathCoords(result, nodeCoords) : []),
    [result, nodeCoords]
  );

  useEffect(() => {
    if (!map) return undefined;

    ensureOverlayPane(map, VISITED_PANE_NAME, 420);
    ensureOverlayPane(map, OPTIMAL_PATH_PANE_NAME, 450);

    const visitedRenderer = L.canvas({
      pane: VISITED_PANE_NAME,
      padding: 0.5,
    });

    const visitedLayerGroup = L.layerGroup().addTo(map);
    const pathLayerGroup = L.layerGroup().addTo(map);

    let rafId = null;
    let isDisposed = false;

    const notify = (state) => {
      progressCallbackRef.current?.(state);
    };

    vehicleCtrlRef.current?.hide();

    if (!result) {
      notify({
        phase: 'idle',
        visitedShown: 0,
        visitedTotal: 0,
        found: null,
        algorithm: null,
        carProgress: 0,
      });
      return () => {
        isDisposed = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
        vehicleCtrlRef.current?.hide();
        visitedLayerGroup.clearLayers();
        pathLayerGroup.clearLayers();
        map.removeLayer(visitedLayerGroup);
        map.removeLayer(pathLayerGroup);
        if (map.hasLayer(visitedRenderer)) {
          map.removeLayer(visitedRenderer);
        }
      };
    }

    const totalVisited = visitedSegments.length;
    const isFound = Boolean(result.found);
    const algorithm = result.algorithm || '';

    const visitedStyle = {
      pane: VISITED_PANE_NAME,
      renderer: visitedRenderer,
      color: isDark ? '#38bdf8' : '#0284c7',
      weight: 2.25,
      opacity: isDark ? 0.34 : 0.32,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
    };

    const startCarDrive = () => {
      if (isDisposed || pathCoords.length < 2) {
        notify({
          phase: 'complete',
          visitedShown: totalVisited,
          visitedTotal: totalVisited,
          found: true,
          algorithm,
          carProgress: 100,
        });
        return;
      }

      const { cumDist, totalLengthM } = buildArcLengthTable(pathCoords);
      if (totalLengthM <= 0.1) {
        const [lat0, lon0] = pathCoords[0];
        vehicleCtrlRef.current?.showAt(lat0, lon0, 0);
        notify({
          phase: 'complete',
          visitedShown: totalVisited,
          visitedTotal: totalVisited,
          found: true,
          algorithm,
          carProgress: 100,
        });
        return;
      }

      const segmentModes = Array.isArray(result.path_segment_modes)
        ? result.path_segment_modes
        : [];
      const driveDurationMs = computeDriveDurationMs(totalLengthM, animationSpeed);
      let driveStartTs = null;
      let lastHudTs = 0;
      let segIdx = 0;
      let currentYaw = computeSegmentYaw(pathCoords[0], pathCoords[1]) ?? 0;
      const initialMode = segmentModes[0] || 'land';

      vehicleCtrlRef.current?.showAt(
        pathCoords[0][0],
        pathCoords[0][1],
        currentYaw,
        initialMode
      );
      notify({
        phase: 'driving',
        visitedShown: totalVisited,
        visitedTotal: totalVisited,
        found: true,
        algorithm,
        carProgress: 0,
        vehicleMode: initialMode,
      });

      const stepDrive = (ts) => {
        if (isDisposed) return;
        if (driveStartTs === null) driveStartTs = ts;

        const progress = Math.min(1, (ts - driveStartTs) / driveDurationMs);
        const targetDist = progress * totalLengthM;

        while (
          segIdx < cumDist.length - 2 &&
          cumDist[segIdx + 1] < targetDist
        ) {
          segIdx += 1;
        }

        const segStartDist = cumDist[segIdx];
        const segEndDist = cumDist[segIdx + 1];
        const segLen = segEndDist - segStartDist;
        const localT = segLen > 1e-6 ? (targetDist - segStartDist) / segLen : 0;

        const p1 = pathCoords[segIdx];
        const p2 = pathCoords[segIdx + 1];
        const lat = p1[0] + (p2[0] - p1[0]) * localT;
        const lon = p1[1] + (p2[1] - p1[1]) * localT;

        const targetYaw = computeSegmentYaw(p1, p2);
        if (targetYaw !== null) {
          currentYaw = lerpAngle(currentYaw, targetYaw, 0.24);
        }

        const currentSegMode = segmentModes[segIdx] || 'land';
        vehicleCtrlRef.current?.showAt(lat, lon, currentYaw, currentSegMode);

        if (ts - lastHudTs >= 75 || progress >= 1) {
          lastHudTs = ts;
          notify({
            phase: progress < 1 ? 'driving' : 'complete',
            visitedShown: totalVisited,
            visitedTotal: totalVisited,
            found: true,
            algorithm,
            carProgress: Math.round(progress * 100),
            vehicleMode: currentSegMode,
          });
        }

        if (progress < 1) {
          rafId = requestAnimationFrame(stepDrive);
        } else {
          const lastPt = pathCoords[pathCoords.length - 1];
          const prevPt = pathCoords[pathCoords.length - 2];
          const finalYaw = computeSegmentYaw(prevPt, lastPt) ?? currentYaw;
          const lastMode = segmentModes[segmentModes.length - 1] || 'land';
          vehicleCtrlRef.current?.showAt(lastPt[0], lastPt[1], finalYaw, lastMode);
        }
      };

      rafId = requestAnimationFrame(stepDrive);
    };

    const drawOptimalPath = () => {
      if (isDisposed) return;

      if (!isFound || pathCoords.length < 2) {
        notify({
          phase: isFound ? 'complete' : 'not_found',
          visitedShown: totalVisited,
          visitedTotal: totalVisited,
          found: isFound,
          algorithm,
          carProgress: 0,
        });
        return;
      }

      const casingLine = L.polyline([], {
        pane: OPTIMAL_PATH_PANE_NAME,
        color: isDark ? '#09090b' : '#ffffff',
        weight: 8.5,
        opacity: 0.96,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(pathLayerGroup);

      const algoColorPair =
        ALGO_PATH_COLORS[String(algorithm || '').toLowerCase()] || ALGO_PATH_COLORS.astar;
      const coreLine = L.polyline([], {
        pane: OPTIMAL_PATH_PANE_NAME,
        color: isDark ? algoColorPair.dark : algoColorPair.light,
        weight: 5,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
        interactive: false,
      }).addTo(pathLayerGroup);

      const speedVal = Number.isFinite(Number(animationSpeed)) ? Number(animationSpeed) : 50;
      const pathRevealMs = speedVal >= 90 ? 120 : 320;
      let pathStartTs = null;

      notify({
        phase: 'drawing_path',
        visitedShown: totalVisited,
        visitedTotal: totalVisited,
        found: true,
        algorithm,
        carProgress: 0,
      });

      const stepPath = (ts) => {
        if (isDisposed) return;
        if (pathStartTs === null) pathStartTs = ts;

        const progress = Math.min(1, (ts - pathStartTs) / pathRevealMs);
        const pointCount = Math.max(2, Math.ceil(progress * pathCoords.length));
        const slice = pathCoords.slice(0, pointCount);

        casingLine.setLatLngs(slice);
        coreLine.setLatLngs(slice);

        if (progress < 1) {
          rafId = requestAnimationFrame(stepPath);
        } else {
          casingLine.setLatLngs(pathCoords);
          coreLine.setLatLngs(pathCoords);
          startCarDrive();
        }
      };

      rafId = requestAnimationFrame(stepPath);
    };

    if (totalVisited === 0) {
      drawOptimalPath();
    } else {
      const durationMs = computeExplorationDurationMs(totalVisited, animationSpeed);
      let startTs = null;
      let drawnIndex = 0;
      let lastHudUpdateTs = 0;

      notify({
        phase: 'exploring',
        visitedShown: 0,
        visitedTotal: totalVisited,
        found: isFound,
        algorithm,
        carProgress: 0,
      });

      const stepVisited = (ts) => {
        if (isDisposed) return;
        if (startTs === null) startTs = ts;

        const elapsed = ts - startTs;
        const progress = durationMs <= 0 ? 1 : Math.min(1, elapsed / durationMs);
        const targetIndex = Math.min(totalVisited, Math.ceil(progress * totalVisited));

        if (targetIndex > drawnIndex) {
          const batch = visitedSegments.slice(drawnIndex, targetIndex);
          L.polyline(batch, visitedStyle).addTo(visitedLayerGroup);
          drawnIndex = targetIndex;
        }

        if (ts - lastHudUpdateTs >= 75 || drawnIndex === totalVisited) {
          lastHudUpdateTs = ts;
          notify({
            phase: 'exploring',
            visitedShown: drawnIndex,
            visitedTotal: totalVisited,
            found: isFound,
            algorithm,
            carProgress: 0,
          });
        }

        if (drawnIndex < totalVisited) {
          rafId = requestAnimationFrame(stepVisited);
        } else {
          drawOptimalPath();
        }
      };

      rafId = requestAnimationFrame(stepVisited);
    }

    return () => {
      isDisposed = true;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      vehicleCtrlRef.current?.hide();
      visitedLayerGroup.clearLayers();
      pathLayerGroup.clearLayers();
      map.removeLayer(visitedLayerGroup);
      map.removeLayer(pathLayerGroup);
      if (map.hasLayer(visitedRenderer)) {
        map.removeLayer(visitedRenderer);
      }
    };
  }, [map, result, visitedSegments, pathCoords, animationSpeed, isDark, replayToken]);

  return null;
}
