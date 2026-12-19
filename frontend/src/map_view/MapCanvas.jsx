import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  MapContainer,
  Marker,
  Pane,
  Polyline,
  TileLayer,
  Tooltip,
  ZoomControl,
  useMap,
  useMapEvents,
} from 'react-leaflet';
import PathAnimator from './PathAnimator';

const DEFAULT_CENTER = [-2.2, 117.5]; // Pusat Kepulauan Indonesia
const DEFAULT_ZOOM = 5;
const EARTH_RADIUS_M = 6371000;
const MAX_RECOMMENDED_SNAP_M = 160000;

const BASEMAPS = {
  light: {
    id: 'light',
    label: 'Positron',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    fallbackUrl: 'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  dark: {
    id: 'dark',
    label: 'Dark Matter',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    fallbackUrl: 'https://a.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
};

const MODE_META = {
  normal: {
    label: 'Navigasi Peta',
    hint: 'Geser & perbesar peta untuk inspeksi jaringan jalan',
    accentLight: 'text-slate-700 bg-slate-100 border-slate-200',
    accentDark: 'text-zinc-200 bg-zinc-800 border-zinc-700',
  },
  start: {
    label: 'Pilih Titik Asal',
    hint: 'Klik area peta untuk snap ke simpul jalan terdekat',
    accentLight: 'text-emerald-700 bg-emerald-50 border-emerald-200',
    accentDark: 'text-emerald-300 bg-emerald-950/80 border-emerald-800',
  },
  goal: {
    label: 'Pilih Titik Tujuan',
    hint: 'Klik area peta untuk snap ke simpul jalan terdekat',
    accentLight: 'text-rose-700 bg-rose-50 border-rose-200',
    accentDark: 'text-rose-300 bg-rose-950/80 border-rose-800',
  },
  traffic: {
    label: 'Tandai Macet (×5)',
    hint: 'Klik ruas jalan untuk menambah atau melepas penalti macet',
    accentLight: 'text-amber-700 bg-amber-50 border-amber-200',
    accentDark: 'text-amber-300 bg-amber-950/80 border-amber-800',
  },
  blocked: {
    label: 'Tutup Jalan (Blokir)',
    hint: 'Klik ruas jalan untuk memblokir atau membuka akses',
    accentLight: 'text-red-700 bg-red-50 border-red-200',
    accentDark: 'text-red-300 bg-red-950/80 border-red-800',
  },
};

const ALGO_LABELS = {
  bfs: 'BFS',
  dfs: 'DFS',
  ucs: 'UCS',
  greedy: 'Greedy',
  astar: 'A*',
};

const ALGO_ROUTE_STYLES = {
  astar: { label: 'A*', color: '#2563eb', darkColor: '#60a5fa', dashArray: null, weight: 4.5 },
  ucs: { label: 'UCS', color: '#059669', darkColor: '#34d399', dashArray: '10 5', weight: 3.8 },
  greedy: { label: 'Greedy', color: '#d97706', darkColor: '#fbbf24', dashArray: '7 6', weight: 3.6 },
  bfs: { label: 'BFS', color: '#0891b2', darkColor: '#22d3ee', dashArray: '4 5', weight: 3.6 },
  dfs: { label: 'DFS', color: '#e11d48', darkColor: '#fb7185', dashArray: '10 4 2 4', weight: 3.4 },
};

/**
 * Menghitung jarak permukaan bumi (meter) menggunakan rumus Haversine.
 */
function haversineDistanceM(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const rLat1 = lat1 * toRad;
  const rLat2 = lat2 * toRad;

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const a =
    sinDLat * sinDLat +
    Math.cos(rLat1) * Math.cos(rLat2) * sinDLon * sinDLon;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_M * c;
}

/**
 * Membuat kunci kanonik tak-berarah untuk pasangan simpul `[u, v]`.
 */
function makeEdgeKey(u, v) {
  const su = String(u);
  const sv = String(v);
  return su <= sv ? `${su}::${sv}` : `${sv}::${su}`;
}

/**
 * Mengekstrak ID simpul dari prop `startNode`/`goalNode` (string atau objek).
 */
function extractNodeId(nodeProp) {
  if (nodeProp === null || nodeProp === undefined) return null;
  if (typeof nodeProp === 'string' || typeof nodeProp === 'number') {
    return String(nodeProp);
  }
  if (typeof nodeProp === 'object') {
    const id = nodeProp.id ?? nodeProp.node_id ?? nodeProp.nodeId;
    return id !== undefined && id !== null ? String(id) : null;
  }
  return null;
}

/**
 * Mengekstrak pasangan `[u, v]` dari item edge pada `trafficEdges` / `blockedEdges`.
 */
function extractEdgePair(edge) {
  if (!edge) return null;
  if (Array.isArray(edge) && edge.length >= 2) {
    return [String(edge[0]), String(edge[1])];
  }
  if (typeof edge === 'object') {
    const u = edge.u ?? edge.source ?? edge.from;
    const v = edge.v ?? edge.target ?? edge.to;
    if (u !== undefined && v !== undefined) {
      return [String(u), String(v)];
    }
  }
  return null;
}

/**
 * Menormalisasi berbagai bentuk `graphData` (format `{ nodes, edges }` maupun
 * raw GraphDict `{ [id]: { lat, lon, neighbors } }`) menjadi struktur seragam
 * siap render & pencarian spasial.
 */
function normalizeGraphData(graphData) {
  const nodesList = [];
  const nodesById = Object.create(null);
  const coordsById = Object.create(null);
  const edgesByKey = Object.create(null);
  const displayEdges = [];

  if (!graphData || typeof graphData !== 'object') {
    return { nodesList, nodesById, coordsById, edgesByKey, displayEdges };
  }

  const addNode = (rawId, rawNode) => {
    if (rawId === undefined || rawId === null || !rawNode) return;
    const id = String(rawId);
    const lat = Array.isArray(rawNode) ? Number(rawNode[0]) : Number(rawNode.lat);
    const lon = Array.isArray(rawNode) ? Number(rawNode[1]) : Number(rawNode.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return;

    if (!nodesById[id]) {
      const nodeObj = {
        id,
        lat,
        lon,
        name: (!Array.isArray(rawNode) && rawNode.name) || '',
      };
      nodesById[id] = nodeObj;
      coordsById[id] = [lat, lon];
      nodesList.push(nodeObj);
    }
  };

  const addEdge = (rawU, rawV, rawDistance, rawCost, rawGeometry = null, rawName = '') => {
    const u = String(rawU);
    const v = String(rawV);
    if (u === v) return;
    const nU = nodesById[u];
    const nV = nodesById[v];
    if (!nU || !nV) return;

    const key = makeEdgeKey(u, v);
    if (edgesByKey[key]) return;

    const coords =
      Array.isArray(rawGeometry) && rawGeometry.length >= 2
        ? rawGeometry
            .filter(
              (pt) =>
                Array.isArray(pt) &&
                pt.length >= 2 &&
                Number.isFinite(Number(pt[0])) &&
                Number.isFinite(Number(pt[1]))
            )
            .map((pt) => [Number(pt[0]), Number(pt[1])])
        : [
            [nU.lat, nU.lon],
            [nV.lat, nV.lon],
          ];

    if (coords.length < 2) return;

    let minLat = Infinity;
    let maxLat = -Infinity;
    let minLon = Infinity;
    let maxLon = -Infinity;
    for (let i = 0; i < coords.length; i += 1) {
      const [lat, lon] = coords[i];
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }

    const dist = Number.isFinite(Number(rawDistance))
      ? Number(rawDistance)
      : haversineDistanceM(nU.lat, nU.lon, nV.lat, nV.lon);
    const cost = Number.isFinite(Number(rawCost)) ? Number(rawCost) : dist;

    const edgeObj = {
      key,
      u,
      v,
      name: rawName || '',
      coords,
      distance: dist,
      cost,
      minLat,
      maxLat,
      minLon,
      maxLon,
    };

    edgesByKey[key] = edgeObj;
    displayEdges.push(edgeObj);
  };

  // Kasus 1: { nodes: ..., edges?: ... }
  if ('nodes' in graphData) {
    const rawNodes = graphData.nodes;
    if (Array.isArray(rawNodes)) {
      for (let i = 0; i < rawNodes.length; i += 1) {
        const item = rawNodes[i];
        if (!item) continue;
        const id = item.id ?? item.node_id ?? item.nodeId ?? i;
        addNode(id, item);
      }
    } else if (rawNodes && typeof rawNodes === 'object') {
      const entries = Object.entries(rawNodes);
      for (let i = 0; i < entries.length; i += 1) {
        addNode(entries[i][0], entries[i][1]);
      }
    }

    if (Array.isArray(graphData.edges)) {
      for (let i = 0; i < graphData.edges.length; i += 1) {
        const e = graphData.edges[i];
        if (Array.isArray(e) && e.length >= 2) {
          addEdge(e[0], e[1]);
        } else if (e && typeof e === 'object') {
          const u = e.u ?? e.source ?? e.from;
          const v = e.v ?? e.target ?? e.to;
          if (u !== undefined && v !== undefined) {
            addEdge(
              u,
              v,
              e.distance ?? e.weight,
              e.cost,
              e.geometry ?? e.coords,
              e.name
            );
          }
        }
      }
    } else if (rawNodes && typeof rawNodes === 'object' && !Array.isArray(rawNodes)) {
      // Fallback jika edges tersimpan di dalam node.neighbors
      const entries = Object.entries(rawNodes);
      for (let i = 0; i < entries.length; i += 1) {
        const [u, nodeVal] = entries[i];
        if (nodeVal?.neighbors && typeof nodeVal.neighbors === 'object') {
          const nbrs = Object.entries(nodeVal.neighbors);
          for (let j = 0; j < nbrs.length; j += 1) {
            const [v, meta] = nbrs[j];
            addEdge(u, v, meta?.distance, meta?.cost);
          }
        }
      }
    }
  } else {
    // Kasus 2: Raw GraphDict { [nodeId]: { lat, lon, neighbors: { ... } } }
    const entries = Object.entries(graphData);
    for (let i = 0; i < entries.length; i += 1) {
      addNode(entries[i][0], entries[i][1]);
    }
    for (let i = 0; i < entries.length; i += 1) {
      const [u, nodeVal] = entries[i];
      if (nodeVal?.neighbors && typeof nodeVal.neighbors === 'object') {
        const nbrs = Object.entries(nodeVal.neighbors);
        for (let j = 0; j < nbrs.length; j += 1) {
          const [v, meta] = nbrs[j];
          addEdge(u, v, meta?.distance, meta?.cost);
        }
      }
    }
  }

  return { nodesList, nodesById, coordsById, edgesByKey, displayEdges };
}

/**
 * Mencari simpul terdekat dari koordinat klik `[lat, lon]` menggunakan
 * proyeksi equirectangular lokal diikuti verifikasi jarak Haversine eksak.
 */
function findNearestNode(lat, lon, nodesList) {
  if (!nodesList || nodesList.length === 0) return null;

  const cosLat = Math.cos((lat * Math.PI) / 180);
  let bestNode = null;
  let bestScore = Infinity;

  for (let i = 0; i < nodesList.length; i += 1) {
    const node = nodesList[i];
    const dLat = node.lat - lat;
    const dLon = (node.lon - lon) * cosLat;
    const score = dLat * dLat + dLon * dLon;
    if (score < bestScore) {
      bestScore = score;
      bestNode = node;
    }
  }

  if (!bestNode) return null;
  const distanceM = haversineDistanceM(lat, lon, bestNode.lat, bestNode.lon);
  return { ...bestNode, distance_m: distanceM };
}

/**
 * Snap akurat untuk titik Start / Goal:
 * 1. Memproyeksikan klik `[lat, lon]` secara ortogonal ke garis tengah ruas jalan terdekat (`displayEdges`).
 * 2. Jika dekat simpul persimpangan (`<= 38 m`), mengunci ke simpul tersebut.
 * 3. Jika berada di tengah ruas jalan (`<= 280 m`), mengembalikan titik proyeksi persis pada ruas
 *    jalan (`snapEdge`) sehingga pin dan rute berawal/berakhir akurat di titik yang diklik.
 */
function findAccurateSnapTarget(lat, lon, normalizedGraph, mode = 'start', zoom = 5) {
  const nodesList = normalizedGraph?.nodesList || [];
  const displayEdges = normalizedGraph?.displayEdges || [];
  const nodesById = normalizedGraph?.nodesById || {};

  const cosLat = Math.cos((lat * Math.PI) / 180);
  const metersPerPx = (40075016.686 * cosLat) / Math.pow(2, (zoom || 5) + 8);
  const nodeMagnetM = Math.max(40, Math.min(90000, metersPerPx * 18));

  const nearestNode = findNearestNode(lat, lon, nodesList);
  if (nearestNode && nearestNode.distance_m <= nodeMagnetM) {
    return {
      kind: 'node',
      id: nearestNode.id,
      lat: nearestNode.lat,
      lon: nearestNode.lon,
      name: nearestNode.name || '',
      distance_m: nearestNode.distance_m,
      cursorLat: lat,
      cursorLon: lon,
      snapEdge: null,
    };
  }

  const mPerDegLat = 110540;
  const mPerDegLon = 111320 * Math.max(0.2, cosLat);
  const maxRoadDistM = Math.max(280, Math.min(120000, metersPerPx * 24));
  const padLat = maxRoadDistM / mPerDegLat;
  const padLon = maxRoadDistM / mPerDegLon;

  const px = lon * mPerDegLon;
  const py = lat * mPerDegLat;

  let bestProj = null;

  for (let i = 0; i < displayEdges.length; i += 1) {
    const edge = displayEdges[i];
    if (
      lat < edge.minLat - padLat ||
      lat > edge.maxLat + padLat ||
      lon < edge.minLon - padLon ||
      lon > edge.maxLon + padLon
    ) {
      continue;
    }

    const pts = edge.coords;
    for (let j = 0; j < pts.length - 1; j += 1) {
      const [lat1, lon1] = pts[j];
      const [lat2, lon2] = pts[j + 1];
      const ax = lon1 * mPerDegLon;
      const ay = lat1 * mPerDegLat;
      const bx = lon2 * mPerDegLon;
      const by = lat2 * mPerDegLat;

      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;

      let t = 0;
      if (abLenSq > 1e-9) {
        t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }

      const cx = ax + t * abx;
      const cy = ay + t * aby;
      const distM = Math.hypot(px - cx, py - cy);

      if (distM <= maxRoadDistM && (!bestProj || distM < bestProj.distM)) {
        bestProj = {
          edge,
          segIdx: j,
          t,
          lat: lat1 + t * (lat2 - lat1),
          lon: lon1 + t * (lon2 - lon1),
          distM,
        };
      }
    }
  }

  if (bestProj) {
    const uNode = nodesById[bestProj.edge.u];
    const vNode = nodesById[bestProj.edge.v];
    const distU = uNode
      ? haversineDistanceM(bestProj.lat, bestProj.lon, uNode.lat, uNode.lon)
      : Infinity;
    const distV = vNode
      ? haversineDistanceM(bestProj.lat, bestProj.lon, vNode.lat, vNode.lon)
      : Infinity;

    if (distU <= 28 && uNode) {
      return {
        kind: 'node',
        id: uNode.id,
        lat: uNode.lat,
        lon: uNode.lon,
        name: bestProj.edge.name || '',
        distance_m: haversineDistanceM(lat, lon, uNode.lat, uNode.lon),
        cursorLat: lat,
        cursorLon: lon,
        snapEdge: null,
      };
    }
    if (distV <= 28 && vNode) {
      return {
        kind: 'node',
        id: vNode.id,
        lat: vNode.lat,
        lon: vNode.lon,
        name: bestProj.edge.name || '',
        distance_m: haversineDistanceM(lat, lon, vNode.lat, vNode.lon),
        cursorLat: lat,
        cursorLon: lon,
        snapEdge: null,
      };
    }

    return {
      kind: 'road_point',
      id: `snap_${mode}_${Date.now().toString(36)}`,
      lat: bestProj.lat,
      lon: bestProj.lon,
      name: bestProj.edge.name || 'Koridor Nasional Indonesia',
      distance_m: bestProj.distM,
      cursorLat: lat,
      cursorLon: lon,
      snapEdge: {
        u: bestProj.edge.u,
        v: bestProj.edge.v,
        edgeKey: bestProj.edge.key,
        segIdx: bestProj.segIdx,
        t: bestProj.t,
        lat: bestProj.lat,
        lon: bestProj.lon,
      },
    };
  }

  if (!nearestNode) return null;
  return {
    kind: 'node',
    id: nearestNode.id,
    lat: nearestNode.lat,
    lon: nearestNode.lon,
    name: nearestNode.name || '',
    distance_m: nearestNode.distance_m,
    cursorLat: lat,
    cursorLon: lon,
    snapEdge: null,
  };
}

/**
 * Mencari ruas jalan (edge) terdekat dari koordinat kursor `[lat, lon]`
 * dalam toleransi meter yang disesuaikan dengan zoom level peta.
 */
function findNearestEdge(lat, lon, displayEdges, zoom) {
  if (!displayEdges || displayEdges.length === 0) return null;

  const cosLat = Math.cos((lat * Math.PI) / 180);
  const metersPerPx = (40075016.686 * cosLat) / Math.pow(2, (zoom || 5) + 8);
  const toleranceM = Math.min(110000, Math.max(24, metersPerPx * 16));

  const padLat = toleranceM / 110540;
  const padLon = toleranceM / (111320 * Math.max(0.2, cosLat));

  const mPerDegLat = 110540;
  const mPerDegLon = 111320 * cosLat;

  const px = lon * mPerDegLon;
  const py = lat * mPerDegLat;

  let bestEdge = null;
  let bestDistM = toleranceM;

  for (let i = 0; i < displayEdges.length; i += 1) {
    const edge = displayEdges[i];
    if (
      lat < edge.minLat - padLat ||
      lat > edge.maxLat + padLat ||
      lon < edge.minLon - padLon ||
      lon > edge.maxLon + padLon
    ) {
      continue;
    }

    const pts = edge.coords;
    for (let j = 0; j < pts.length - 1; j += 1) {
      const [lat1, lon1] = pts[j];
      const [lat2, lon2] = pts[j + 1];
      const ax = lon1 * mPerDegLon;
      const ay = lat1 * mPerDegLat;
      const bx = lon2 * mPerDegLon;
      const by = lat2 * mPerDegLat;

      const abx = bx - ax;
      const aby = by - ay;
      const abLenSq = abx * abx + aby * aby;

      let t = 0;
      if (abLenSq > 1e-9) {
        t = ((px - ax) * abx + (py - ay) * aby) / abLenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }

      const cx = ax + t * abx;
      const cy = ay + t * aby;
      const distM = Math.hypot(px - cx, py - cy);

      if (distM <= bestDistM) {
        bestDistM = distM;
        bestEdge = edge;
      }
    }
  }

  return bestEdge;
}

/**
 * Memformat jarak meter secara ringkas dan konsisten.
 */
function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '-';
  if (meters >= 1000) return `${(meters / 1000).toFixed(2)} km`;
  return `${Math.round(meters)} m`;
}

/**
 * Memendekkan ID simpul OSM panjang untuk tampilan HUD/tooltip.
 */
function formatNodeLabel(nodeId) {
  const s = String(nodeId ?? '');
  if (s.length <= 12) return s;
  return `${s.slice(0, 5)}…${s.slice(-4)}`;
}

/**
 * Membuat custom L.divIcon geometris minimalis untuk Start & Goal
 * (tanpa pin biru default Leaflet).
 */
function createEndpointIcon(kind, isDark) {
  const isStart = kind === 'start';
  const ringStroke = isDark ? '#09090b' : '#ffffff';

  const svg = isStart
    ? `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 2px 5px rgba(15,23,42,0.28));">
         <circle cx="14" cy="14" r="11" fill="#10b981" fill-opacity="0.20"/>
         <circle cx="14" cy="14" r="7.5" fill="#10b981" stroke="${ringStroke}" stroke-width="2.5"/>
         <circle cx="14" cy="14" r="2.2" fill="#ffffff"/>
       </svg>`
    : `<svg width="34" height="42" viewBox="0 0 34 42" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;filter:drop-shadow(0 3px 6px rgba(15,23,42,0.34));">
         <ellipse cx="17" cy="37.2" rx="5.5" ry="2.2" fill="rgba(15,23,42,0.26)"/>
         <path d="M17 3C10.37 3 5 8.37 5 15C5 23.6 15.2 33.4 16.35 34.48C16.72 34.82 17.28 34.82 17.65 34.48C18.8 33.4 29 23.6 29 15C29 8.37 23.63 3 17 3Z" fill="#EA4335" stroke="${ringStroke}" stroke-width="1.8"/>
         <circle cx="17" cy="15" r="4.6" fill="#ffffff"/>
       </svg>`;

  return L.divIcon({
    className: 'carto-custom-marker',
    html: svg,
    iconSize: isStart ? [28, 28] : [34, 42],
    iconAnchor: isStart ? [14, 14] : [17, 36],
    tooltipAnchor: isStart ? [0, -16] : [0, -34],
  });
}

/**
 * Layer jaringan jalan normal berbasis Leaflet Canvas renderer agar tetap
 * responsif 60fps meskipun graf memiliki belasan ribu ruas jalan.
 */
function RoadNetworkCanvasLayer({ displayEdges, nodesList, showIntersections, isDark }) {
  const map = useMap();

  useEffect(() => {
    if (!map || !displayEdges || displayEdges.length === 0) return undefined;

    let pane = map.getPane('road-network-pane');
    if (!pane) {
      pane = map.createPane('road-network-pane');
    }
    pane.style.zIndex = '410';
    pane.style.pointerEvents = 'none';

    const renderer = L.canvas({
      pane: 'road-network-pane',
      padding: 0.5,
    });

    const multiCoords = displayEdges.map((edge) => edge.coords);
    const networkLine = L.polyline(multiCoords, {
      pane: 'road-network-pane',
      renderer,
      color: isDark ? '#94a3b8' : '#334155',
      weight: 1.85,
      opacity: isDark ? 0.42 : 0.34,
      lineCap: 'round',
      lineJoin: 'round',
      interactive: false,
    }).addTo(map);

    const nodeMarkers = [];
    if (Array.isArray(nodesList)) {
      for (let i = 0; i < nodesList.length; i += 1) {
        const n = nodesList[i];
        const dot = L.circleMarker([n.lat, n.lon], {
          pane: 'road-network-pane',
          renderer,
          radius: showIntersections ? 3.8 : 2.1,
          color: isDark ? '#e2e8f0' : '#0f172a',
          weight: showIntersections ? 1.3 : 1,
          fillColor: isDark ? '#38bdf8' : '#ffffff',
          fillOpacity: showIntersections ? 0.92 : 0.72,
          interactive: false,
        }).addTo(map);
        nodeMarkers.push(dot);
      }
    }

    return () => {
      nodeMarkers.forEach((m) => map.removeLayer(m));
      map.removeLayer(networkLine);
      if (map.hasLayer(renderer)) {
        map.removeLayer(renderer);
      }
    };
  }, [map, displayEdges, nodesList, showIntersections, isDark]);

  return null;
}

/**
 * Mengatur interaksi klik peta (nearest-node snapping & pemilihan ruas jalan),
 * hover highlight ruas jalan, serta auto-fit awal terhadap bounding box graf.
 */
function MapInteractionController({
  normalizedGraph,
  interactionMode,
  trafficKeySet,
  blockedKeySet,
  onSelectStart,
  onSelectGoal,
  onToggleTrafficEdge,
  onToggleBlockedEdge,
  onHoverEdgeChange,
  onHoverSnapChange,
  onSnapFeedback,
  fitTriggerRef,
  activePathCoords,
}) {
  const map = useMap();
  const hasAutoFittedRef = useRef(false);
  const hoverRafRef = useRef(null);
  const latestRef = useRef({
    normalizedGraph,
    interactionMode,
    trafficKeySet,
    blockedKeySet,
    onSelectStart,
    onSelectGoal,
    onToggleTrafficEdge,
    onToggleBlockedEdge,
    onHoverEdgeChange,
    onHoverSnapChange,
    onSnapFeedback,
  });

  latestRef.current = {
    normalizedGraph,
    interactionMode,
    trafficKeySet,
    blockedKeySet,
    onSelectStart,
    onSelectGoal,
    onToggleTrafficEdge,
    onToggleBlockedEdge,
    onHoverEdgeChange,
    onHoverSnapChange,
    onSnapFeedback,
  };

  // Pastikan ukuran kanvas Leaflet selalu sinkron saat container berubah ukuran
  useEffect(() => {
    const container = map.getContainer();
    if (!container) return undefined;

    const raf = requestAnimationFrame(() => map.invalidateSize());
    if (typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(raf);
    }

    const observer = new ResizeObserver(() => {
      map.invalidateSize();
    });
    observer.observe(container);

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [map]);

  // Auto-fit sekali saat graphData pertama kali tersedia
  useEffect(() => {
    if (hasAutoFittedRef.current) return;
    if (!normalizedGraph.nodesList.length) return;

    const bounds = L.latLngBounds(
      normalizedGraph.nodesList.map((n) => [n.lat, n.lon])
    );
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [18, 18], maxZoom: 6 });
      hasAutoFittedRef.current = true;
    }
  }, [map, normalizedGraph.nodesList]);

  // Ekspose aksi fit view ke tombol HUD
  useEffect(() => {
    fitTriggerRef.current = () => {
      if (activePathCoords && activePathCoords.length >= 2) {
        const routeBounds = L.latLngBounds(activePathCoords);
        if (routeBounds.isValid()) {
          map.fitBounds(routeBounds, { padding: [48, 48], maxZoom: 12 });
          return;
        }
      }
      if (normalizedGraph.nodesList.length > 0) {
        const graphBounds = L.latLngBounds(
          normalizedGraph.nodesList.map((n) => [n.lat, n.lon])
        );
        if (graphBounds.isValid()) {
          map.fitBounds(graphBounds, { padding: [18, 18], maxZoom: 6 });
          return;
        }
      }
      map.setView(DEFAULT_CENTER, DEFAULT_ZOOM);
    };
  }, [fitTriggerRef, map, activePathCoords, normalizedGraph.nodesList]);

  // Bersihkan hover edge & snap preview ketika mode berpindah
  useEffect(() => {
    if (interactionMode !== 'traffic' && interactionMode !== 'blocked') {
      onHoverEdgeChange(null);
    }
    if (interactionMode !== 'start' && interactionMode !== 'goal') {
      onHoverSnapChange(null);
    }
  }, [interactionMode, onHoverEdgeChange, onHoverSnapChange]);

  useEffect(
    () => () => {
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
      }
    },
    []
  );

  useMapEvents({
    mousemove(event) {
      const {
        interactionMode: mode,
        normalizedGraph: graph,
        onHoverEdgeChange: setHover,
        onHoverSnapChange: setHoverSnap,
      } = latestRef.current;

      const { lat, lng } = event.latlng;
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
      }

      if (mode === 'traffic' || mode === 'blocked') {
        hoverRafRef.current = requestAnimationFrame(() => {
          const edge = findNearestEdge(lat, lng, graph.displayEdges, map.getZoom());
          setHover(edge);
        });
        return;
      }

      if (mode === 'start' || mode === 'goal') {
        hoverRafRef.current = requestAnimationFrame(() => {
          const snap = findAccurateSnapTarget(lat, lng, graph, mode, map.getZoom());
          setHoverSnap(snap);
        });
      }
    },
    mouseout() {
      if (hoverRafRef.current !== null) {
        cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = null;
      }
      latestRef.current.onHoverEdgeChange(null);
      latestRef.current.onHoverSnapChange(null);
    },
    click(event) {
      const {
        interactionMode: mode,
        normalizedGraph: graph,
        trafficKeySet: tKeys,
        blockedKeySet: bKeys,
        onSelectStart: selectStart,
        onSelectGoal: selectGoal,
        onToggleTrafficEdge: toggleTraffic,
        onToggleBlockedEdge: toggleBlocked,
        onSnapFeedback: pushFeedback,
      } = latestRef.current;

      const { lat, lng } = event.latlng;

      if (mode === 'start' || mode === 'goal') {
        const snap = findAccurateSnapTarget(lat, lng, graph, mode, map.getZoom());
        if (!snap) {
          pushFeedback({
            type: 'warning',
            message: 'Graf jalan belum tersedia untuk snapping titik.',
          });
          return;
        }

        const selectionPayload =
          snap.kind === 'node'
            ? snap.id
            : {
                id: snap.id,
                lat: snap.lat,
                lon: snap.lon,
                name: snap.name,
                snapEdge: snap.snapEdge,
              };
        const labelPlace = snap.name || `simpul ${formatNodeLabel(snap.id)}`;

        if (mode === 'start') {
          selectStart?.(selectionPayload, snap);
          pushFeedback({
            type: snap.distance_m > MAX_RECOMMENDED_SNAP_M ? 'warning' : 'start',
            message:
              snap.distance_m > MAX_RECOMMENDED_SNAP_M
                ? `Start snap ${labelPlace} (${formatDistance(snap.distance_m)} — di luar radius ideal)`
                : `Start akurat di ${labelPlace} (${formatDistance(snap.distance_m)})`,
          });
        } else {
          selectGoal?.(selectionPayload, snap);
          pushFeedback({
            type: snap.distance_m > MAX_RECOMMENDED_SNAP_M ? 'warning' : 'goal',
            message:
              snap.distance_m > MAX_RECOMMENDED_SNAP_M
                ? `Goal snap ${labelPlace} (${formatDistance(snap.distance_m)} — di luar radius ideal)`
                : `Goal akurat di ${labelPlace} (${formatDistance(snap.distance_m)})`,
          });
        }
        return;
      }

      if (mode === 'traffic' || mode === 'blocked') {
        const edge = findNearestEdge(lat, lng, graph.displayEdges, map.getZoom());
        if (!edge) return;

        if (mode === 'traffic') {
          toggleTraffic?.([edge.u, edge.v]);
          const wasActive = tKeys.has(edge.key);
          pushFeedback({
            type: 'traffic',
            message: wasActive
              ? `Macet dihapus: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`
              : `Ditandai macet ×5: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
          });
        } else {
          toggleBlocked?.([edge.u, edge.v]);
          const wasActive = bKeys.has(edge.key);
          pushFeedback({
            type: 'blocked',
            message: wasActive
              ? `Akses dibuka: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`
              : `Jalan ditutup: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
          });
        }
      }
    },
  });

  return null;
}

function ModeIcon({ mode }) {
  if (mode === 'start') {
    return (
      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="5" fill="#10b981" />
        <circle cx="8" cy="8" r="2" fill="#ffffff" />
      </svg>
    );
  }
  if (mode === 'goal') {
    return (
      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
        <path
          d="M8 1.5C5.24 1.5 3 3.74 3 6.5C3 10.1 7.2 14.1 7.72 14.58C7.88 14.72 8.12 14.72 8.28 14.58C8.8 14.1 13 10.1 13 6.5C13 3.74 10.76 1.5 8 1.5Z"
          fill="#EA4335"
        />
        <circle cx="8" cy="6.5" r="2.1" fill="#ffffff" />
      </svg>
    );
  }
  if (mode === 'traffic') {
    return (
      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
        <path
          d="M2.5 11.5L6.5 4.5M9.5 11.5L13.5 4.5"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
        <path
          d="M8 5.5V10.5"
          stroke="#f59e0b"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (mode === 'blocked') {
    return (
      <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
        <circle cx="8" cy="8" r="5.5" stroke="#ef4444" strokeWidth="1.6" />
        <path
          d="M4.5 11.5L11.5 4.5"
          stroke="#ef4444"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg className="w-3.5 h-3.5 shrink-0" viewBox="0 0 16 16" fill="none">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 2.5V4.5M8 11.5V13.5M2.5 8H4.5M11.5 8H13.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Komponen MapCanvas:
 * Peta interaktif berbasis React-Leaflet dengan gaya Cartographic Clean / Minimalist Tactical Map.
 *
 * @param {Object} props
 * @param {Object} props.graphData - Data graf jaringan jalan (node & edge dari `/api/graph` atau dummy)
 * @param {string|Object|null} props.startNode - ID simpul atau objek simpul asal
 * @param {string|Object|null} props.goalNode - ID simpul atau objek simpul tujuan
 * @param {Function} props.onSelectStart - Callback `(nodeId, nodeInfo)` saat memilih simpul asal
 * @param {Function} props.onSelectGoal - Callback `(nodeId, nodeInfo)` saat memilih simpul tujuan
 * @param {'start'|'goal'|'traffic'|'blocked'|'normal'} [props.interactionMode='normal']
 * @param {Array} [props.trafficEdges=[]] - Daftar pasangan `[u, v]` ruas macet (×5)
 * @param {Array} [props.blockedEdges=[]] - Daftar pasangan `[u, v]` ruas ditutup
 * @param {Function} [props.onToggleTrafficEdge] - Callback `([u, v])`
 * @param {Function} [props.onToggleBlockedEdge] - Callback `([u, v])`
 * @param {Array|Object} [props.solveResults=[]] - Array hasil `/api/solve` atau objek respons lengkap `/api/solve`
 * @param {string|null} [props.activeAlgorithm=null] - Algoritma aktif yang dianimasikan
 * @param {number} [props.animationSpeed=50] - Kecepatan animasi dari slider (1-100)
 * @param {number} [props.replayToken=0] - Token inkremental untuk memutar ulang animasi
 * @param {number} [props.hudTopLeftOffset=12] - Offset vertikal (px) HUD kiri-atas
 * @param {number} [props.hudRightInset=12] - Inset kanan (px) agar kontrol peta tidak tertutup panel kanan
 * @param {number} [props.hudBottomLeftOffset=12] - Offset vertikal (px) legenda kiri-bawah
 * @param {boolean} [props.defaultLegendExpanded=false] - Status awal buka/lipat legenda peta
 */
export default function MapCanvas({
  graphData = null,
  startNode = null,
  goalNode = null,
  onSelectStart,
  onSelectGoal,
  interactionMode = 'normal',
  trafficEdges = [],
  blockedEdges = [],
  onToggleTrafficEdge,
  onToggleBlockedEdge,
  solveResults = [],
  activeAlgorithm = null,
  onSelectAlgorithm,
  animationSpeed = 50,
  replayToken = 0,
  hudTopLeftOffset = 12,
  hudRightInset = 12,
  hudBottomLeftOffset = 12,
  defaultLegendExpanded = false,
  theme = null,
  onChangeTheme,
}) {
  const [internalTheme, setInternalTheme] = useState('light');
  const basemapTheme = theme ?? internalTheme;
  const handleThemeChange = useCallback(
    (nextTheme) => {
      if (onChangeTheme) {
        onChangeTheme(nextTheme);
      } else {
        setInternalTheme(nextTheme);
      }
    },
    [onChangeTheme]
  );
  const [useTileFallback, setUseTileFallback] = useState(false);
  const [legendExpanded, setLegendExpanded] = useState(defaultLegendExpanded);
  const [showAllRoutes, setShowAllRoutes] = useState(true);
  const [hoveredEdge, setHoveredEdge] = useState(null);
  const [hoverSnap, setHoverSnap] = useState(null);
  const [snapFeedback, setSnapFeedback] = useState(null);
  const [animState, setAnimState] = useState({
    phase: 'idle',
    visitedShown: 0,
    visitedTotal: 0,
    found: null,
    algorithm: null,
  });

  const fitTriggerRef = useRef(() => {});
  const tileLoadSucceededRef = useRef(false);
  const tileErrorCountRef = useRef(0);
  const isDark = basemapTheme === 'dark';
  const activeBasemap = BASEMAPS[basemapTheme];
  const modeInfo = MODE_META[interactionMode] || MODE_META.normal;

  useEffect(() => {
    tileLoadSucceededRef.current = false;
    tileErrorCountRef.current = 0;
    setUseTileFallback(false);
  }, [basemapTheme]);

  const normalizedGraph = useMemo(
    () => normalizeGraphData(graphData),
    [graphData]
  );

  // Mendukung solveResults berupa array hasil atau objek respons penuh /api/solve
  const { resultsArray, solveNodeCoords } = useMemo(() => {
    if (Array.isArray(solveResults)) {
      return { resultsArray: solveResults, solveNodeCoords: null };
    }
    if (solveResults && typeof solveResults === 'object') {
      return {
        resultsArray: Array.isArray(solveResults.results)
          ? solveResults.results
          : [],
        solveNodeCoords: solveResults.node_coords || null,
      };
    }
    return { resultsArray: [], solveNodeCoords: null };
  }, [solveResults]);

  const mergedNodeCoords = useMemo(() => {
    if (!solveNodeCoords) return normalizedGraph.coordsById;
    return { ...normalizedGraph.coordsById, ...solveNodeCoords };
  }, [normalizedGraph.coordsById, solveNodeCoords]);

  const activeResult = useMemo(() => {
    if (!resultsArray.length) return null;
    if (!activeAlgorithm) return resultsArray[0] || null;
    const target = String(activeAlgorithm).trim().toLowerCase();
    return (
      resultsArray.find(
        (item) => String(item?.algorithm || '').trim().toLowerCase() === target
      ) || null
    );
  }, [resultsArray, activeAlgorithm]);

  const comparisonRoutes = useMemo(() => {
    const activeKey = String(activeResult?.algorithm || activeAlgorithm || '').toLowerCase();
    return resultsArray
      .filter((r) => r && r.found && Array.isArray(r.path_coords) && r.path_coords.length >= 2)
      .filter((r) => String(r.algorithm || '').toLowerCase() !== activeKey)
      .map((r) => {
        const algoKey = String(r.algorithm || '').toLowerCase();
        const style = ALGO_ROUTE_STYLES[algoKey] || {
          label: algoKey.toUpperCase(),
          color: '#64748b',
          darkColor: '#94a3b8',
          dashArray: '6 5',
          weight: 3.4,
        };
        return {
          algorithm: algoKey,
          label: style.label,
          color: isDark ? style.darkColor : style.color,
          dashArray: style.dashArray,
          weight: style.weight,
          coords: r.path_coords,
          distanceM: r.total_distance_m,
          cost: r.total_cost,
          timeMs: r.execution_time_ms,
        };
      });
  }, [resultsArray, activeResult, activeAlgorithm, isDark]);

  const activePathCoords = useMemo(() => {
    if (!activeResult || !activeResult.found) return [];
    if (Array.isArray(activeResult.path_coords) && activeResult.path_coords.length >= 2) {
      return activeResult.path_coords;
    }
    if (Array.isArray(activeResult.path_nodes) && activeResult.path_nodes.length >= 2) {
      return activeResult.path_nodes
        .map((id) => mergedNodeCoords[String(id)] || mergedNodeCoords[id])
        .filter((pt) => Array.isArray(pt) && pt.length >= 2);
    }
    return [];
  }, [activeResult, mergedNodeCoords]);

  // Memetakan trafficEdges & blockedEdges ke koordinat polyline + Set kunci kanonik
  const { trafficRenderList, trafficKeySet } = useMemo(() => {
    const list = [];
    const keys = new Set();
    if (!Array.isArray(trafficEdges)) return { trafficRenderList: list, trafficKeySet: keys };

    for (let i = 0; i < trafficEdges.length; i += 1) {
      const pair = extractEdgePair(trafficEdges[i]);
      if (!pair) continue;
      const [u, v] = pair;
      const key = makeEdgeKey(u, v);
      if (keys.has(key)) continue;
      keys.add(key);

      const edgeObj = normalizedGraph.edgesByKey[key];
      const fallbackP1 = mergedNodeCoords[u];
      const fallbackP2 = mergedNodeCoords[v];
      const coords =
        edgeObj?.coords?.length >= 2
          ? edgeObj.coords
          : fallbackP1 && fallbackP2
          ? [fallbackP1, fallbackP2]
          : null;
      if (coords) {
        list.push({
          key,
          u,
          v,
          name: edgeObj?.name || '',
          coords,
          distance:
            edgeObj?.distance ??
            haversineDistanceM(coords[0][0], coords[0][1], coords[coords.length - 1][0], coords[coords.length - 1][1]),
        });
      }
    }
    return { trafficRenderList: list, trafficKeySet: keys };
  }, [trafficEdges, normalizedGraph.edgesByKey, mergedNodeCoords]);

  const { blockedRenderList, blockedKeySet } = useMemo(() => {
    const list = [];
    const keys = new Set();
    if (!Array.isArray(blockedEdges)) return { blockedRenderList: list, blockedKeySet: keys };

    for (let i = 0; i < blockedEdges.length; i += 1) {
      const pair = extractEdgePair(blockedEdges[i]);
      if (!pair) continue;
      const [u, v] = pair;
      const key = makeEdgeKey(u, v);
      if (keys.has(key)) continue;
      keys.add(key);

      const edgeObj = normalizedGraph.edgesByKey[key];
      const fallbackP1 = mergedNodeCoords[u];
      const fallbackP2 = mergedNodeCoords[v];
      const coords =
        edgeObj?.coords?.length >= 2
          ? edgeObj.coords
          : fallbackP1 && fallbackP2
          ? [fallbackP1, fallbackP2]
          : null;
      if (coords) {
        list.push({
          key,
          u,
          v,
          name: edgeObj?.name || '',
          coords,
          distance:
            edgeObj?.distance ??
            haversineDistanceM(coords[0][0], coords[0][1], coords[coords.length - 1][0], coords[coords.length - 1][1]),
        });
      }
    }
    return { blockedRenderList: list, blockedKeySet: keys };
  }, [blockedEdges, normalizedGraph.edgesByKey, mergedNodeCoords]);

  // Resolusi koordinat Start & Goal
  const resolvedStart = useMemo(() => {
    const id = extractNodeId(startNode);
    if (!id) return null;
    const coord =
      mergedNodeCoords[id] ||
      (typeof startNode === 'object' && Number.isFinite(Number(startNode?.lat))
        ? [Number(startNode.lat), Number(startNode.lon)]
        : null);
    if (!coord) return null;
    return { id, lat: coord[0], lon: coord[1] };
  }, [startNode, mergedNodeCoords]);

  const resolvedGoal = useMemo(() => {
    const id = extractNodeId(goalNode);
    if (!id) return null;
    const coord =
      mergedNodeCoords[id] ||
      (typeof goalNode === 'object' && Number.isFinite(Number(goalNode?.lat))
        ? [Number(goalNode.lat), Number(goalNode.lon)]
        : null);
    if (!coord) return null;
    return { id, lat: coord[0], lon: coord[1] };
  }, [goalNode, mergedNodeCoords]);

  const startIcon = useMemo(() => createEndpointIcon('start', isDark), [isDark]);
  const goalIcon = useMemo(() => createEndpointIcon('goal', isDark), [isDark]);

  const handleAnimationStateChange = useCallback((nextState) => {
    setAnimState(nextState);
  }, []);

  // Hapus snap feedback otomatis setelah 4 detik
  useEffect(() => {
    if (!snapFeedback) return undefined;
    const timer = setTimeout(() => setSnapFeedback(null), 4000);
    return () => clearTimeout(timer);
  }, [snapFeedback]);

  const isEdgeMode = interactionMode === 'traffic' || interactionMode === 'blocked';
  const isNodePickMode = interactionMode === 'start' || interactionMode === 'goal';

  const mapCursorClass = useMemo(() => {
    if (isNodePickMode) return 'carto-cursor-crosshair';
    if (isEdgeMode && hoveredEdge) return 'carto-cursor-pointer';
    if (isEdgeMode) return 'carto-cursor-crosshair';
    return '';
  }, [isNodePickMode, isEdgeMode, hoveredEdge]);

  const hoveredStatusText = useMemo(() => {
    if (!hoveredEdge) return '';
    if (blockedKeySet.has(hoveredEdge.key)) return 'Ditutup';
    if (trafficKeySet.has(hoveredEdge.key)) return 'Macet ×5';
    return 'Normal';
  }, [hoveredEdge, blockedKeySet, trafficKeySet]);

  const surfaceClass = isDark
    ? 'bg-zinc-950/95 border-zinc-800 text-zinc-100'
    : 'bg-white/95 border-slate-200 text-slate-800';

  const mutedTextClass = isDark ? 'text-zinc-400' : 'text-slate-500';

  const activeAlgoLabel =
    ALGO_LABELS[String(activeResult?.algorithm || '').toLowerCase()] ||
    activeResult?.algorithm ||
    '';

  return (
    <div
      className={`relative w-full h-full min-h-[260px] select-none font-sans overflow-hidden ${
        isDark ? 'bg-zinc-950' : 'bg-slate-100'
      } ${mapCursorClass}`}
    >
      {/* Override ringan agar marker divIcon & kontrol zoom selaras dengan desain kartografi */}
      <style>{`
        .leaflet-tile-pane {
          filter: ${
            isDark
              ? 'invert(100%) hue-rotate(180deg) brightness(90%) contrast(92%) saturate(60%)'
              : 'none'
          };
          transition: filter 200ms ease;
        }
        .carto-custom-marker,
        .carto-car-marker {
          background: transparent !important;
          border: none !important;
          pointer-events: none !important;
        }
        .carto-cursor-crosshair .leaflet-container {
          cursor: crosshair !important;
        }
        .carto-cursor-pointer .leaflet-container {
          cursor: pointer !important;
        }
        .leaflet-bottom.leaflet-right {
          right: ${Math.max(0, hudRightInset - 12)}px !important;
          transition: right 200ms ease;
        }
        .leaflet-control-zoom {
          border: 1px solid ${isDark ? '#27272a' : '#e2e8f0'} !important;
          box-shadow: 0 2px 8px rgba(15, 23, 42, 0.12) !important;
          border-radius: 6px !important;
          overflow: hidden;
        }
        .leaflet-control-zoom a {
          background-color: ${isDark ? '#09090b' : '#ffffff'} !important;
          color: ${isDark ? '#e4e4e7' : '#334155'} !important;
          border-color: ${isDark ? '#27272a' : '#e2e8f0'} !important;
          width: 30px !important;
          height: 30px !important;
          line-height: 30px !important;
          font-size: 15px !important;
        }
        .leaflet-control-zoom a:hover {
          background-color: ${isDark ? '#18181b' : '#f8fafc'} !important;
        }
        .carto-tooltip.leaflet-tooltip {
          background-color: ${isDark ? '#09090b' : '#ffffff'};
          color: ${isDark ? '#f4f4f5' : '#0f172a'};
          border: 1px solid ${isDark ? '#27272a' : '#cbd5e1'};
          border-radius: 6px;
          box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14);
          padding: 5px 8px;
          font-size: 11px;
          line-height: 1.35;
        }
        .carto-tooltip.leaflet-tooltip-top::before {
          border-top-color: ${isDark ? '#27272a' : '#cbd5e1'};
        }
      `}</style>

      <div className="absolute inset-0 z-0">
        <MapContainer
          center={DEFAULT_CENTER}
          zoom={DEFAULT_ZOOM}
          minZoom={4}
          zoomSnap={0.25}
          zoomDelta={0.5}
          zoomControl={false}
          preferCanvas
          style={{ width: '100%', height: '100%' }}
          className="w-full h-full z-0"
        >
          <TileLayer
            key={`${activeBasemap.id}-${useTileFallback ? 'osm' : 'carto'}`}
            url={useTileFallback ? activeBasemap.fallbackUrl : activeBasemap.url}
            attribution={activeBasemap.attribution}
            maxZoom={19}
            eventHandlers={{
              tileload: () => {
                tileLoadSucceededRef.current = true;
              },
              tileerror: () => {
                if (tileLoadSucceededRef.current || useTileFallback) return;
                tileErrorCountRef.current += 1;
                if (tileErrorCountRef.current >= 3) {
                  setUseTileFallback(true);
                }
              },
            }}
          />

        <ZoomControl position="bottomright" />

        <MapInteractionController
          normalizedGraph={normalizedGraph}
          interactionMode={interactionMode}
          trafficKeySet={trafficKeySet}
          blockedKeySet={blockedKeySet}
          onSelectStart={onSelectStart}
          onSelectGoal={onSelectGoal}
          onToggleTrafficEdge={onToggleTrafficEdge}
          onToggleBlockedEdge={onToggleBlockedEdge}
          onHoverEdgeChange={setHoveredEdge}
          onHoverSnapChange={setHoverSnap}
          onSnapFeedback={setSnapFeedback}
          fitTriggerRef={fitTriggerRef}
          activePathCoords={activePathCoords}
        />

        {/* Layer 1: Jaringan jalan normal berbasis Canvas */}
        <RoadNetworkCanvasLayer
          displayEdges={normalizedGraph.displayEdges}
          nodesList={normalizedGraph.nodesList}
          showIntersections={isNodePickMode}
          isDark={isDark}
        />

        {/* Layer 2A: Rute perbandingan dari seluruh algoritma lain */}
        {showAllRoutes && comparisonRoutes.length > 0 && (
          <Pane name="comparison-routes-pane" style={{ zIndex: 436 }}>
            {comparisonRoutes.map((route) => (
              <Polyline
                key={`cmp-${route.algorithm}`}
                positions={route.coords}
                pathOptions={{
                  color: route.color,
                  weight: route.weight,
                  opacity: isDark ? 0.85 : 0.78,
                  dashArray: route.dashArray || undefined,
                  lineCap: 'round',
                  lineJoin: 'round',
                }}
                eventHandlers={{
                  click: (e) => {
                    L.DomEvent.stopPropagation(e);
                    onSelectAlgorithm?.(route.algorithm);
                  },
                }}
              >
                <Tooltip sticky className="carto-tooltip">
                  <div className="flex items-center gap-1.5 font-semibold">
                    <span
                      className="inline-block w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: route.color }}
                    />
                    <span>Rute {route.label}</span>
                  </div>
                  <div className="tabular-nums opacity-85">
                    {formatDistance(route.distanceM)} · Cost {Math.round(route.cost).toLocaleString('id-ID')}
                  </div>
                  <div className="text-[10px] opacity-65">Klik garis untuk memutar animasi</div>
                </Tooltip>
              </Polyline>
            ))}
          </Pane>
        )}

        {/* Layer 2B & 5: Animasi eksplorasi visited_edges + Rute Optimal Aktif + Mobil 3D */}
        <PathAnimator
          result={activeResult}
          nodeCoords={mergedNodeCoords}
          animationSpeed={animationSpeed}
          isDark={isDark}
          replayToken={replayToken}
          onAnimationStateChange={handleAnimationStateChange}
        />

        {/* Layer 3: Ruas jalan macet (x5) & ditutup (blocked) */}
        <Pane name="traffic-blocked-pane" style={{ zIndex: 430 }}>
          {trafficRenderList.map((edge) => (
            <Polyline
              key={`traffic-${edge.key}`}
              positions={edge.coords}
              pathOptions={{
                color: '#f59e0b',
                weight: 4.2,
                opacity: 0.92,
                lineCap: 'round',
              }}
              interactive={isEdgeMode}
              eventHandlers={
                isEdgeMode
                  ? {
                      click: (e) => {
                        L.DomEvent.stopPropagation(e);
                        if (interactionMode === 'traffic') {
                          onToggleTrafficEdge?.([edge.u, edge.v]);
                          setSnapFeedback({
                            type: 'traffic',
                            message: `Macet dihapus: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
                          });
                        } else if (interactionMode === 'blocked') {
                          onToggleBlockedEdge?.([edge.u, edge.v]);
                          setSnapFeedback({
                            type: 'blocked',
                            message: `Jalan ditutup: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
                          });
                        }
                      },
                    }
                  : undefined
              }
            >
              <Tooltip sticky className="carto-tooltip">
                <div className="font-medium">
                  Macet ×5 · <span className="tabular-nums">{formatDistance(edge.distance)}</span>
                </div>
                {edge.name && <div className="font-medium opacity-90">{edge.name}</div>}
                <div className="opacity-75 tabular-nums">
                  {formatNodeLabel(edge.u)} → {formatNodeLabel(edge.v)}
                </div>
              </Tooltip>
            </Polyline>
          ))}

          {blockedRenderList.map((edge) => (
            <Polyline
              key={`blocked-${edge.key}`}
              positions={edge.coords}
              pathOptions={{
                color: '#ef4444',
                weight: 4.2,
                opacity: 0.95,
                dashArray: '7 6',
                lineCap: 'butt',
              }}
              interactive={isEdgeMode}
              eventHandlers={
                isEdgeMode
                  ? {
                      click: (e) => {
                        L.DomEvent.stopPropagation(e);
                        if (interactionMode === 'blocked') {
                          onToggleBlockedEdge?.([edge.u, edge.v]);
                          setSnapFeedback({
                            type: 'blocked',
                            message: `Akses dibuka: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
                          });
                        } else if (interactionMode === 'traffic') {
                          onToggleTrafficEdge?.([edge.u, edge.v]);
                          setSnapFeedback({
                            type: 'traffic',
                            message: `Ditandai macet ×5: ${formatNodeLabel(edge.u)} → ${formatNodeLabel(edge.v)}`,
                          });
                        }
                      },
                    }
                  : undefined
              }
            >
              <Tooltip sticky className="carto-tooltip">
                <div className="font-medium text-red-500">
                  Jalan Ditutup · <span className="tabular-nums">{formatDistance(edge.distance)}</span>
                </div>
                {edge.name && <div className="font-medium opacity-90">{edge.name}</div>}
                <div className="opacity-75 tabular-nums">
                  {formatNodeLabel(edge.u)} → {formatNodeLabel(edge.v)}
                </div>
              </Tooltip>
            </Polyline>
          ))}
        </Pane>

        {/* Layer 4: Highlight hover ruas jalan saat mode traffic/blocked */}
        <Pane name="hover-edge-pane" style={{ zIndex: 440 }}>
          {isEdgeMode && hoveredEdge && (
            <Polyline
              key={`hover-${hoveredEdge.key}`}
              positions={hoveredEdge.coords}
              pathOptions={{
                color:
                  interactionMode === 'blocked'
                    ? '#ef4444'
                    : '#f59e0b',
                weight: 6.5,
                opacity: 0.85,
                lineCap: 'round',
              }}
              interactive={false}
            >
              <Tooltip permanent direction="top" offset={[0, -6]} className="carto-tooltip">
                <div className="flex items-center gap-1.5 font-medium">
                  <span>{hoveredStatusText}</span>
                  <span className="opacity-40">·</span>
                  <span className="tabular-nums">{formatDistance(hoveredEdge.distance)}</span>
                </div>
                {hoveredEdge.name && (
                  <div className="font-medium opacity-90">{hoveredEdge.name}</div>
                )}
                <div className="opacity-75 tabular-nums">
                  {formatNodeLabel(hoveredEdge.u)} → {formatNodeLabel(hoveredEdge.v)}
                </div>
              </Tooltip>
            </Polyline>
          )}
        </Pane>

        {/* Layer 5: Pratinjau snap akurat saat memilih Start / Goal */}
        {isNodePickMode && hoverSnap && (
          <Pane name="snap-preview-pane" style={{ zIndex: 445, pointerEvents: 'none' }}>
            <Polyline
              positions={[
                [hoverSnap.cursorLat, hoverSnap.cursorLon],
                [hoverSnap.lat, hoverSnap.lon],
              ]}
              pathOptions={{
                color: interactionMode === 'start' ? '#10b981' : '#dc2626',
                weight: 1.5,
                opacity: 0.7,
                dashArray: '4 4',
                interactive: false,
              }}
            />
            <Marker
              position={[hoverSnap.lat, hoverSnap.lon]}
              icon={L.divIcon({
                className: 'carto-custom-marker',
                html: `<div style="width:16px;height:16px;border-radius:9999px;border:2.5px solid ${
                  interactionMode === 'start' ? '#10b981' : '#dc2626'
                };background:rgba(255,255,255,0.88);box-shadow:0 1px 4px rgba(15,23,42,0.3);"></div>`,
                iconSize: [16, 16],
                iconAnchor: [8, 8],
              })}
              interactive={false}
            >
              <Tooltip permanent direction="top" offset={[0, -10]} className="carto-tooltip">
                <div className="font-semibold">
                  {interactionMode === 'start' ? 'Start → ' : 'Goal → '}
                  {hoverSnap.name || `Simpul ${formatNodeLabel(hoverSnap.id)}`}
                </div>
                <div className="opacity-70 tabular-nums text-[10px]">
                  {hoverSnap.lat.toFixed(5)}, {hoverSnap.lon.toFixed(5)}
                </div>
              </Tooltip>
            </Marker>
          </Pane>
        )}

        {/* Layer 6: Marker custom Start & Goal */}
        {resolvedStart && (
          <Marker
            position={[resolvedStart.lat, resolvedStart.lon]}
            icon={startIcon}
            zIndexOffset={500}
          >
            <Tooltip direction="top" offset={[0, -14]} className="carto-tooltip">
              <div className="font-semibold text-emerald-600">Titik Asal (Start)</div>
              <div className="tabular-nums">
                Node: {formatNodeLabel(resolvedStart.id)}
              </div>
              <div className="opacity-70 tabular-nums">
                {resolvedStart.lat.toFixed(5)}, {resolvedStart.lon.toFixed(5)}
              </div>
            </Tooltip>
          </Marker>
        )}

        {resolvedGoal && (
          <Marker
            position={[resolvedGoal.lat, resolvedGoal.lon]}
            icon={goalIcon}
            zIndexOffset={510}
          >
            <Tooltip direction="top" offset={[0, -14]} className="carto-tooltip">
              <div className="font-semibold text-rose-600">Titik Tujuan (Goal)</div>
              <div className="tabular-nums">
                Node: {formatNodeLabel(resolvedGoal.id)}
              </div>
              <div className="opacity-70 tabular-nums">
                {resolvedGoal.lat.toFixed(5)}, {resolvedGoal.lon.toFixed(5)}
              </div>
            </Tooltip>
          </Marker>
        )}
      </MapContainer>
      </div>

      {/* HUD Kiri-Atas: Indikator Mode Interaksi & Telemetri Animasi */}
      <div
        style={{ top: `${hudTopLeftOffset}px` }}
        className="pointer-events-none absolute left-3 z-[1000] flex flex-col gap-1.5 max-w-[340px]"
      >
        <div
          className={`pointer-events-auto border rounded-md px-2.5 py-2 shadow-sm ${surfaceClass}`}
        >
          <div className="flex items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded border text-[11px] font-semibold tracking-tight ${
                isDark ? modeInfo.accentDark : modeInfo.accentLight
              }`}
            >
              <ModeIcon mode={interactionMode} />
              <span>{modeInfo.label}</span>
            </span>

            {normalizedGraph.nodesList.length > 0 && (
              <span className={`text-[11px] tabular-nums ml-auto ${mutedTextClass}`}>
                {normalizedGraph.nodesList.length.toLocaleString('id-ID')} simpul
              </span>
            )}
          </div>

          <p className={`mt-1 text-[11px] leading-snug ${mutedTextClass}`}>
            {modeInfo.hint}
          </p>

          {snapFeedback && (
            <div
              className={`mt-1.5 pt-1.5 border-t text-[11px] font-medium tabular-nums ${
                isDark ? 'border-zinc-800' : 'border-slate-100'
              } ${
                snapFeedback.type === 'warning'
                  ? 'text-amber-500'
                  : snapFeedback.type === 'blocked'
                  ? 'text-red-500'
                  : snapFeedback.type === 'start'
                  ? 'text-emerald-600'
                  : snapFeedback.type === 'goal'
                  ? 'text-rose-600'
                  : ''
              }`}
            >
              {snapFeedback.message}
            </div>
          )}
        </div>

        {/* Badge Telemetri Hasil Aktif */}
        {activeResult && (
          <div
            className={`pointer-events-auto border rounded-md px-2.5 py-1.5 shadow-sm flex items-center justify-between gap-3 text-[11px] tabular-nums ${surfaceClass}`}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span
                className={`inline-block w-2 h-2 rounded-full shrink-0 ${
                  animState.phase === 'exploring' || animState.phase === 'drawing_path'
                    ? 'bg-sky-500 animate-pulse'
                    : animState.phase === 'driving'
                    ? 'bg-emerald-500 animate-pulse'
                    : activeResult.found
                    ? 'bg-blue-600'
                    : 'bg-red-500'
                }`}
              />
              <span className="font-semibold truncate">{activeAlgoLabel}</span>
              <span className={mutedTextClass}>·</span>
              <span className={mutedTextClass}>
                {animState.phase === 'exploring'
                  ? `${animState.visitedShown}/${animState.visitedTotal} ruas`
                  : animState.phase === 'driving'
                  ? animState.vehicleMode === 'sea'
                    ? `Menyeberangi laut ${animState.carProgress ?? 0}%`
                    : `Menyusuri rute ${animState.carProgress ?? 0}%`
                  : activeResult.found
                  ? formatDistance(activeResult.total_distance_m)
                  : 'Tidak ditemukan'}
              </span>
            </div>

            {Number.isFinite(Number(activeResult.execution_time_ms)) && (
              <span className={`font-medium shrink-0 ${mutedTextClass}`}>
                {Number(activeResult.execution_time_ms).toFixed(2)} ms
              </span>
            )}
          </div>
        )}
      </div>

      {/* HUD Kanan-Atas: Toggle Semua Rute, Switcher Basemap & Fit View */}
      <div
        style={{ right: `${hudRightInset}px` }}
        className="pointer-events-none absolute top-3 z-[1000] flex items-center gap-1.5 transition-[right] duration-200"
      >
        {resultsArray.length > 1 && (
          <button
            type="button"
            onClick={() => setShowAllRoutes((prev) => !prev)}
            title="Tampilkan atau sembunyikan jalur algoritma pembanding di peta"
            className={`pointer-events-auto border rounded-md px-2.5 py-1.5 text-[11px] font-medium shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer ${
              showAllRoutes
                ? 'bg-slate-900 border-slate-900 text-white'
                : `${surfaceClass} ${isDark ? 'hover:bg-zinc-900' : 'hover:bg-slate-50'}`
            }`}
          >
            <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />
            <span>
              {showAllRoutes
                ? `Semua Rute (${resultsArray.filter((r) => r.found).length})`
                : '1 Rute Aktif'}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => fitTriggerRef.current?.()}
          title="Pusatkan peta ke rute atau jaringan jalan"
          className={`pointer-events-auto border rounded-md px-2.5 py-1.5 text-[11px] font-medium shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer ${surfaceClass} ${
            isDark ? 'hover:bg-zinc-900' : 'hover:bg-slate-50'
          }`}
        >
          <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none">
            <path
              d="M2.5 5.5V2.5H5.5M10.5 2.5H13.5V5.5M13.5 10.5V13.5H10.5M5.5 13.5H2.5V10.5"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>Pusatkan</span>
        </button>

        <div
          className={`pointer-events-auto border rounded-md p-0.5 shadow-sm flex items-center text-[11px] font-medium ${surfaceClass}`}
        >
          <button
            type="button"
            onClick={() => handleThemeChange('light')}
            className={`px-2 py-1 rounded transition-colors cursor-pointer ${
              !isDark
                ? 'bg-slate-900 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Terang
          </button>
          <button
            type="button"
            onClick={() => handleThemeChange('dark')}
            className={`px-2 py-1 rounded transition-colors cursor-pointer ${
              isDark
                ? 'bg-zinc-100 text-zinc-900'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Gelap
          </button>
        </div>
      </div>

      {/* HUD Kiri-Bawah: Legenda Peta Ringkas */}
      <div
        style={{ bottom: `${hudBottomLeftOffset}px` }}
        className="pointer-events-none absolute left-3 z-[1000] max-w-[calc(100%-72px)]"
      >
        <div
          className={`pointer-events-auto border rounded-md shadow-sm ${surfaceClass}`}
        >
          <button
            type="button"
            onClick={() => setLegendExpanded((prev) => !prev)}
            className={`w-full px-2.5 py-1.5 flex items-center justify-between gap-3 text-[11px] font-semibold cursor-pointer ${
              isDark ? 'hover:bg-zinc-900/60' : 'hover:bg-slate-50'
            } rounded-md`}
          >
            <span className="tracking-tight">Legenda Peta</span>
            <svg
              className={`w-3.5 h-3.5 transition-transform ${
                legendExpanded ? 'rotate-180' : ''
              } ${mutedTextClass}`}
              viewBox="0 0 16 16"
              fill="none"
            >
              <path
                d="M4 6L8 10L12 6"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>

          {legendExpanded && (
            <div
              className={`px-2.5 pb-2 pt-1.5 border-t space-y-2 text-[11px] ${
                isDark ? 'border-zinc-800' : 'border-slate-100'
              }`}
            >
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-3.5 gap-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white/90 shrink-0" />
                  <span>Start</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <svg className="w-3 h-3 shrink-0" viewBox="0 0 16 16" fill="none">
                    <path
                      d="M8 1.5C5.24 1.5 3 3.74 3 6.5C3 10.1 7.2 14.1 7.72 14.58C7.88 14.72 8.12 14.72 8.28 14.58C8.8 14.1 13 10.1 13 6.5C13 3.74 10.76 1.5 8 1.5Z"
                      fill="#EA4335"
                    />
                    <circle cx="8" cy="6.5" r="2.1" fill="#ffffff" />
                  </svg>
                  <span>Goal</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-0.5 bg-sky-500/70 rounded-full shrink-0" />
                  <span>Eksplorasi</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-[3px] bg-amber-500 rounded-full shrink-0" />
                  <span className="tabular-nums">Macet ×5 ({trafficRenderList.length})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="w-3.5 h-0 border-t-2 border-dashed border-red-500 shrink-0" />
                  <span className="tabular-nums">Ditutup ({blockedRenderList.length})</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-3.5 h-px shrink-0 ${
                      isDark ? 'bg-slate-600' : 'bg-slate-400'
                    }`}
                  />
                  <span className={mutedTextClass}>Jaringan Jalan</span>
                </div>
              </div>

              <div
                className={`pt-1.5 border-t flex flex-wrap items-center gap-x-3 gap-y-1 ${
                  isDark ? 'border-zinc-800' : 'border-slate-100'
                }`}
              >
                <span className={`text-[10px] font-semibold uppercase tracking-wider ${mutedTextClass}`}>
                  Rute Algoritma:
                </span>
                {Object.entries(ALGO_ROUTE_STYLES).map(([id, style]) => (
                  <div key={id} className="flex items-center gap-1.5">
                    <span
                      className="w-4 h-0 border-t-[3px] shrink-0"
                      style={{
                        borderColor: isDark ? style.darkColor : style.color,
                        borderStyle: style.dashArray ? 'dashed' : 'solid',
                      }}
                    />
                    <span className="font-medium">{style.label}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
