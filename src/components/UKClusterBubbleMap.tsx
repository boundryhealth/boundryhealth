import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { geoAlbers, geoGraticule10, geoPath } from 'd3-geo';
import { feature } from 'topojson-client';
import type { FeatureCollection, Geometry } from 'geojson';
import worldAtlas from 'world-atlas/countries-50m.json';
import { Maximize2, Minus, Plus, RotateCcw, X } from 'lucide-react';
import { UKCluster } from '../types/lifeScience';

export type BubbleMetricMode = 'vacancies' | 'labSpace' | 'medianSalary';

export interface ClusterAggregate {
  cluster: UKCluster;
  vacancyCount: number;
  disclosedPayCount: number;
  medianSalaryGbp: number;
  meanDaysOpen: number;
  juniorSharePct: number;
  featuredCount: number;
}

interface UKClusterBubbleMapProps {
  aggregates: ClusterAggregate[];
  selectedClusterId: string | null;
  onSelectCluster: (clusterId: string | null) => void;
  metricMode: BubbleMetricMode;
  onMetricModeChange: (mode: BubbleMetricMode) => void;
  showGoldenTriangleRing: boolean;
  onToggleGoldenTriangleRing: () => void;
}

const MAP_WIDTH = 720;
const MAP_HEIGHT = 760;
const MAX_ZOOM = 3.2;

const INSET_IDS = new Set(['cambridge', 'oxford', 'london', 'stevenage', 'reading']);

function clampPan(x: number, y: number, zoom: number): { x: number; y: number } {
  if (zoom <= 1) return { x: 0, y: 0 };
  const pad = 56;
  const minX = MAP_WIDTH * (1 - zoom) - pad;
  const maxX = pad;
  const minY = MAP_HEIGHT * (1 - zoom) - pad;
  const maxY = pad;
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y)),
  };
}

interface StaticMapBaseProps {
  graticulePath: string;
  neighbourPaths: { id: string; d: string }[];
  ukPath: string;
}

// Completely static GeoJSON layer using non-scaling-stroke so pan, zoom, and hover never re-render base geography
const StaticMapBase = memo<StaticMapBaseProps>(({ graticulePath, neighbourPaths, ukPath }) => (
  <>
    <path
      d={graticulePath}
      fill="none"
      stroke="#DFDDD5"
      strokeWidth={0.75}
      strokeDasharray="2 3"
      vectorEffect="non-scaling-stroke"
    />
    {neighbourPaths.map((np) => (
      <path
        key={np.id}
        d={np.d}
        fill="#E6E4DD"
        stroke="#CFCBC0"
        strokeWidth={0.75}
        vectorEffect="non-scaling-stroke"
      />
    ))}
    <path
      d={ukPath}
      fill="#FFFFFF"
      stroke="#9C988E"
      strokeWidth={1.1}
      vectorEffect="non-scaling-stroke"
    />
  </>
));
StaticMapBase.displayName = 'StaticMapBase';

const SE_COUNTY_BORDER_LINES: [number, number][][] = [
  // Oxfordshire (west, north, east with Bucks, south Thames with Berkshire)
  [[-1.72, 51.57], [-1.67, 51.74], [-1.64, 51.98], [-1.42, 52.14], [-1.18, 52.08], [-1.09, 51.90], [-0.94, 51.70], [-0.92, 51.52]],
  [[-1.72, 51.57], [-1.52, 51.52], [-1.18, 51.48], [-0.92, 51.52]],
  // Berkshire (west Wiltshire, south Hants/Surrey, east Thames/London)
  [[-1.58, 51.48], [-1.55, 51.34], [-1.25, 51.36], [-0.88, 51.35], [-0.62, 51.38], [-0.50, 51.44], [-0.48, 51.52], [-0.66, 51.54], [-0.84, 51.55], [-0.92, 51.52]],
  // Buckinghamshire / Bedfordshire east edge
  [[-1.18, 52.08], [-0.72, 52.16], [-0.62, 51.94], [-0.68, 51.80], [-0.54, 51.66], [-0.48, 51.52]],
  // Greater London boundary ring
  [[-0.48, 51.52], [-0.49, 51.61], [-0.28, 51.67], [-0.08, 51.69], [0.16, 51.64], [0.30, 51.55], [0.22, 51.46], [0.14, 51.36], [-0.04, 51.30], [-0.26, 51.34], [-0.44, 51.42], [-0.48, 51.52]],
  // Hertfordshire (north/east border with Beds, Cambs, Essex)
  [[-0.62, 51.94], [-0.54, 51.96], [-0.28, 52.04], [0.02, 52.05], [0.14, 51.94], [0.16, 51.78], [0.04, 51.68]],
  // Cambridgeshire (west/north/east border)
  [[-0.48, 52.08], [-0.45, 52.35], [-0.25, 52.62], [0.18, 52.66], [0.46, 52.45], [0.48, 52.22], [0.35, 52.05], [0.02, 52.05]],
  // Essex / Suffolk & Surrey / Kent context dividers
  [[0.35, 52.05], [0.78, 51.96], [1.28, 51.95]],
  [[-0.84, 51.35], [-0.82, 51.05]],
  [[-0.44, 51.42], [-0.44, 51.14]],
  [[0.04, 51.32], [0.06, 51.02]],
  [[-0.82, 51.12], [0.06, 51.08], [0.95, 50.95]],
];

const SE_COUNTY_LABELS: { name: string; lon: number; lat: number }[] = [
  { name: 'Oxfordshire', lon: -1.48, lat: 51.93 },
  { name: 'Berkshire', lon: -1.33, lat: 51.42 },
  { name: 'Cambridgeshire', lon: 0.12, lat: 52.46 },
  { name: 'Herts', lon: -0.44, lat: 51.82 },
  { name: 'Greater London', lon: -0.14, lat: 51.36 },
  { name: 'Essex', lon: 0.62, lat: 51.78 },
  { name: 'Kent', lon: 0.66, lat: 51.23 },
  { name: 'Surrey', lon: -0.42, lat: 51.24 },
];

const formatShortName = (name: string) =>
  name
    .replace(' & Cheshire', '')
    .replace(' & Thames Valley', '')
    .replace(' & Bath', '')
    .replace(' & Bradford', '')
    .replace(' & Craigavon', '');

export const UKClusterBubbleMap: React.FC<UKClusterBubbleMapProps> = ({
  aggregates,
  selectedClusterId,
  onSelectCluster,
  metricMode,
  onMetricModeChange,
  showGoldenTriangleRing,
  onToggleGoldenTriangleRing,
}) => {
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoveredClusterId, setHoveredClusterId] = useState<string | null>(null);
  const [showSouthEastInset, setShowSouthEastInset] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const panGroupRef = useRef<SVGGElement | null>(null);
  const panRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const zoomRef = useRef<number>(1);
  const isDraggingRef = useRef<boolean>(false);
  const rafIdRef = useRef<number | null>(null);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    panX: number;
    panY: number;
    scaleX: number;
    scaleY: number;
  } | null>(null);
  const draggedDistanceRef = useRef<number>(0);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  useEffect(() => {
    panRef.current = pan;
  }, [pan]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  const {
    ukPath,
    neighbourPaths,
    graticulePath,
    projection,
    insetUkPath,
    insetNeighbourPaths,
    insetGraticulePath,
    insetCountyPaths,
    insetCountyLabels,
    insetProjection,
  } = useMemo(() => {
    const topo = worldAtlas as unknown as Parameters<typeof feature>[0];
    const countriesObj = (
      worldAtlas as unknown as { objects: { countries: Parameters<typeof feature>[1] } }
    ).objects.countries;
    const fc = feature(topo, countriesObj) as unknown as FeatureCollection<Geometry>;

    const ukFeature = fc.features.find((f) => String(f.id) === '826');
    const neighbourFeatures = fc.features.filter((f) =>
      ['372', '250', '056', '528', '578'].includes(String(f.id))
    );

    const proj = geoAlbers()
      .center([0, 54.5])
      .rotate([2.7, 0])
      .parallels([50.5, 58.5])
      .scale(3550)
      .translate([MAP_WIDTH / 2 - 12, MAP_HEIGHT / 2 - 10]);

    const insetProj = geoAlbers()
      .center([0, 51.55])
      .rotate([0.35, 0])
      .parallels([50.8, 52.3])
      .scale(5600)
      .translate([128, 108]);

    const pathGen = geoPath(proj);
    const insetPathGen = geoPath(insetProj);
    const grat = geoGraticule10();

    const countyPaths = SE_COUNTY_BORDER_LINES.map((coords, idx) => ({
      id: `county-${idx}`,
      d:
        insetPathGen({
          type: 'Feature',
          properties: {},
          geometry: { type: 'LineString', coordinates: coords },
        }) ?? '',
    }));

    const countyLabels = SE_COUNTY_LABELS.map((lbl) => {
      const xy = insetProj([lbl.lon, lbl.lat]);
      return xy ? { name: lbl.name, x: xy[0], y: xy[1] } : null;
    }).filter((item): item is { name: string; x: number; y: number } => Boolean(item));

    return {
      ukPath: ukFeature ? pathGen(ukFeature) ?? '' : '',
      neighbourPaths: neighbourFeatures.map((nf) => ({
        id: String(nf.id),
        d: pathGen(nf) ?? '',
      })),
      graticulePath: pathGen(grat) ?? '',
      projection: proj,
      insetUkPath: ukFeature ? insetPathGen(ukFeature) ?? '' : '',
      insetNeighbourPaths: neighbourFeatures
        .filter((nf) => ['250', '056'].includes(String(nf.id)))
        .map((nf) => ({
          id: String(nf.id),
          d: insetPathGen(nf) ?? '',
        })),
      insetGraticulePath: insetPathGen(grat) ?? '',
      insetCountyPaths: countyPaths,
      insetCountyLabels: countyLabels,
      insetProjection: insetProj,
    };
  }, []);

  const getMetricValue = useCallback(
    (agg: ClusterAggregate): number => {
      if (metricMode === 'vacancies') return agg.vacancyCount;
      if (metricMode === 'labSpace') return agg.cluster.labSpaceSqFtK;
      return agg.disclosedPayCount >= 5 ? agg.medianSalaryGbp : 0;
    },
    [metricMode]
  );

  const maxVal = useMemo(() => {
    const vals = aggregates.map(getMetricValue);
    return Math.max(1, ...vals);
  }, [aggregates, getMetricValue]);

  const getBubbleRadius = useCallback(
    (agg: ClusterAggregate, baseMin = 7, baseSpan = 22): number => {
      const val = getMetricValue(agg);
      if (metricMode === 'vacancies' && val === 0) return 5;
      if (metricMode === 'medianSalary') {
        if (agg.disclosedPayCount < 5 || val <= 0) return 6;
        const normalized = Math.max(0.2, (val - 30000) / Math.max(1, maxVal - 30000));
        return baseMin + normalized * (baseSpan - 4);
      }
      const ratio = val / maxVal;
      return baseMin + Math.sqrt(ratio) * baseSpan;
    },
    [getMetricValue, metricMode, maxVal]
  );

  // Pre-compute projected coordinates & radii so hover/drag never re-runs geoAlbers projections
  const mainBubbles = useMemo(() => {
    return aggregates
      .map((agg) => {
        const projected = projection([agg.cluster.lon, agg.cluster.lat]);
        if (!projected) return null;
        const [cx, cy] = projected;
        const baseR = getBubbleRadius(agg);
        const isEmpty =
          (metricMode === 'vacancies' && agg.vacancyCount === 0) ||
          (metricMode === 'medianSalary' && agg.disclosedPayCount < 5);
        return {
          agg,
          cx,
          cy,
          baseR,
          isEmpty,
          isInsetCluster: INSET_IDS.has(agg.cluster.id),
          shortName: formatShortName(agg.cluster.name),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [aggregates, projection, getBubbleRadius, metricMode]);

  const insetBubbles = useMemo(() => {
    return aggregates
      .filter((a) => INSET_IDS.has(a.cluster.id))
      .map((agg) => {
        const coords = insetProjection([agg.cluster.lon, agg.cluster.lat]);
        if (!coords) return null;
        const [ix, iy] = coords;
        const r = getBubbleRadius(agg, 5.5, 11);
        const isEmpty =
          (metricMode === 'vacancies' && agg.vacancyCount === 0) ||
          (metricMode === 'medianSalary' && agg.disclosedPayCount < 5);
        const labelOffset =
          agg.cluster.id === 'stevenage'
            ? { dx: r + 5, dy: -2, anchor: 'start' as const }
            : agg.cluster.id === 'reading'
            ? { dx: -(r + 5), dy: 4, anchor: 'end' as const }
            : agg.cluster.id === 'oxford'
            ? { dx: -(r + 5), dy: 2, anchor: 'end' as const }
            : agg.cluster.id === 'london'
            ? { dx: r + 5, dy: 6, anchor: 'start' as const }
            : { dx: 0, dy: -(r + 5), anchor: 'middle' as const };
        return {
          agg,
          ix,
          iy,
          r,
          isEmpty,
          labelOffset,
          shortName: formatShortName(agg.cluster.name),
        };
      })
      .filter((item): item is NonNullable<typeof item> => item !== null);
  }, [aggregates, insetProjection, getBubbleRadius, metricMode]);

  const goldenTrianglePoints = useMemo(() => {
    const ids = ['cambridge', 'oxford', 'london'];
    const coords = ids
      .map((id) => aggregates.find((a) => a.cluster.id === id))
      .filter((a): a is ClusterAggregate => Boolean(a))
      .map((a) => projection([a.cluster.lon, a.cluster.lat]))
      .filter((p): p is [number, number] => Boolean(p));

    if (coords.length < 3) return '';
    return coords.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  }, [aggregates, projection]);

  const insetTrianglePoints = useMemo(() => {
    const ids = ['cambridge', 'oxford', 'london'];
    const coords = ids
      .map((id) => aggregates.find((a) => a.cluster.id === id))
      .filter((a): a is ClusterAggregate => Boolean(a))
      .map((a) => insetProjection([a.cluster.lon, a.cluster.lat]))
      .filter((p): p is [number, number] => Boolean(p));

    if (coords.length < 3) return '';
    return coords.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  }, [aggregates, insetProjection]);

  const hoveredAgg = useMemo(
    () => aggregates.find((a) => a.cluster.id === hoveredClusterId) ?? null,
    [aggregates, hoveredClusterId]
  );

  // Center-anchored zoom so zooming in/out up to 3.2x never shoots off-map or clips bottom hubs
  const applyZoom = useCallback(
    (nextZoomRaw: number, anchorX = MAP_WIDTH / 2, anchorY = MAP_HEIGHT / 2) => {
      const nextZoom = Math.max(1, Math.min(MAX_ZOOM, Number(nextZoomRaw.toFixed(2))));
      if (nextZoom <= 1) {
        const reset = { x: 0, y: 0 };
        zoomRef.current = 1;
        panRef.current = reset;
        setZoom(1);
        setPan(reset);
        return;
      }
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const worldX = (anchorX - curPan.x) / curZoom;
      const worldY = (anchorY - curPan.y) / curZoom;
      const nextPan = clampPan(
        anchorX - worldX * nextZoom,
        anchorY - worldY * nextZoom,
        nextZoom
      );
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      setZoom(nextZoom);
      setPan(nextPan);
    },
    []
  );

  const handleZoomIn = () => applyZoom(zoomRef.current + 0.5);
  const handleZoomOut = () => applyZoom(zoomRef.current - 0.5);

  const handleResetView = () => {
    const reset = { x: 0, y: 0 };
    zoomRef.current = 1;
    panRef.current = reset;
    setZoom(1);
    setPan(reset);
    onSelectCluster(null);
  };

  const handleZoomToSouthEast = () => {
    const seTarget = projection([-0.45, 51.72]);
    const targetZoom = 2.2;
    const nextPan = seTarget
      ? clampPan(
          MAP_WIDTH / 2 - seTarget[0] * targetZoom,
          MAP_HEIGHT / 2 - seTarget[1] * targetZoom,
          targetZoom
        )
      : clampPan(-540, -760, targetZoom);
    zoomRef.current = targetZoom;
    panRef.current = nextPan;
    setZoom(targetZoom);
    setPan(nextPan);
    setShowSouthEastInset(false);
  };

  const handleDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-inset-control="true"]')) return;
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      applyZoom(zoomRef.current + 0.6);
      return;
    }
    const anchorX = ((e.clientX - rect.left) / rect.width) * MAP_WIDTH;
    const anchorY = ((e.clientY - rect.top) / rect.height) * MAP_HEIGHT;
    applyZoom(zoomRef.current + 0.6, anchorX, anchorY);
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement).closest('[data-inset-control="true"]')) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = svgRef.current?.getBoundingClientRect();
    const scaleX = rect && rect.width > 0 ? MAP_WIDTH / rect.width : 1;
    const scaleY = rect && rect.height > 0 ? MAP_HEIGHT / rect.height : 1;
    isDraggingRef.current = true;
    setIsDragging(true);
    draggedDistanceRef.current = 0;
    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
      scaleX,
      scaleY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!isDraggingRef.current || !dragStartRef.current) return;
    const start = dragStartRef.current;
    const dxScreen = e.clientX - start.clientX;
    const dyScreen = e.clientY - start.clientY;
    draggedDistanceRef.current = Math.hypot(dxScreen, dyScreen);

    const nextPan = clampPan(
      start.panX + dxScreen * start.scaleX,
      start.panY + dyScreen * start.scaleY,
      zoomRef.current
    );
    panRef.current = nextPan;

    if (rafIdRef.current === null) {
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        if (panGroupRef.current) {
          panGroupRef.current.setAttribute(
            'transform',
            `translate(${panRef.current.x.toFixed(2)}, ${panRef.current.y.toFixed(2)}) scale(${zoomRef.current})`
          );
        }
      });
    }
  };

  const finishDrag = () => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    dragStartRef.current = null;
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    setIsDragging(false);
    setPan({ ...panRef.current });
  };

  const handleBubbleClick = (clusterId: string) => {
    if (draggedDistanceRef.current > 5) return;
    onSelectCluster(selectedClusterId === clusterId ? null : clusterId);
  };

  return (
    <div className="flex flex-col bg-white border border-[#E5E3DC] rounded-lg overflow-hidden">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[#E5E3DC] bg-[#F3F2EE]">
        <div className="flex items-center gap-1 p-1 bg-[#E7E5DE] rounded-md">
          <button
            type="button"
            onClick={() => onMetricModeChange('vacancies')}
            className={`px-3 py-1 text-xs font-medium rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              metricMode === 'vacancies'
                ? 'bg-white text-[#1C1B18]'
                : 'text-[#57544D] hover:text-[#1C1B18]'
            }`}
          >
            Live Vacancies
          </button>
          <button
            type="button"
            onClick={() => onMetricModeChange('labSpace')}
            className={`px-3 py-1 text-xs font-medium rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              metricMode === 'labSpace'
                ? 'bg-white text-[#1C1B18]'
                : 'text-[#57544D] hover:text-[#1C1B18]'
            }`}
          >
            Lab Capacity
          </button>
          <button
            type="button"
            onClick={() => onMetricModeChange('medianSalary')}
            className={`px-3 py-1 text-xs font-medium rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              metricMode === 'medianSalary'
                ? 'bg-white text-[#1C1B18]'
                : 'text-[#57544D] hover:text-[#1C1B18]'
            }`}
          >
            Median Pay
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleGoldenTriangleRing}
            className={`px-3 py-1 text-xs font-medium rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showGoldenTriangleRing
                ? 'bg-[#EFF4FF] border-[#BFDBFE] text-[#1E40AF]'
                : 'bg-white border-[#D6D3CB] text-[#57544D] hover:text-[#1C1B18]'
            }`}
          >
            Golden Triangle
          </button>

          <button
            type="button"
            onClick={() => setShowSouthEastInset((v) => !v)}
            className={`px-3 py-1 text-xs font-medium rounded-md border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showSouthEastInset
                ? 'bg-white border-[#1C1B18] text-[#1C1B18]'
                : 'bg-white border-[#D6D3CB] text-[#57544D] hover:text-[#1C1B18]'
            }`}
          >
            {showSouthEastInset ? 'Hide SE Inset' : 'Show SE Inset'}
          </button>

          <div className="flex items-center border border-[#D6D3CB] rounded-md bg-white overflow-hidden">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= 1}
              aria-label="Zoom out map"
              className="p-2 text-[#57544D] hover:text-[#1C1B18] hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1E40AF] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Minus className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-mono tabular-nums text-[#57544D] border-x border-[#E5E3DC]">
              {zoom.toFixed(1)}x
            </span>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= MAX_ZOOM}
              aria-label="Zoom in map"
              className="p-2 text-[#57544D] hover:text-[#1C1B18] hover:bg-[#FAF9F6] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1E40AF] disabled:opacity-40 transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleResetView}
              aria-label="Reset map view"
              className="p-2 text-[#57544D] hover:text-[#1C1B18] hover:bg-[#FAF9F6] border-l border-[#E5E3DC] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#1E40AF] transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* SVG Map Stage — Smooth rAF DOM Panning & Full-Bounds Zoom up to 3.2x */}
      <div className="relative bg-[#F2F1EC] overflow-hidden select-none">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${MAP_WIDTH} ${MAP_HEIGHT}`}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          onPointerLeave={finishDrag}
          onDoubleClick={handleDoubleClick}
          style={{ touchAction: zoom > 1 ? 'none' : 'pan-y' }}
          className={`w-full h-auto block ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          role="img"
          aria-label="Interactive UK Life Science Job Cluster Map"
        >
          <rect x={0} y={0} width={MAP_WIDTH} height={MAP_HEIGHT} fill="#F2F1EC" />

          <g
            ref={panGroupRef}
            transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}
            style={{
              willChange: 'transform',
              transition: isDragging ? 'none' : 'transform 120ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
          >
            <StaticMapBase
              graticulePath={graticulePath}
              neighbourPaths={neighbourPaths}
              ukPath={ukPath}
            />

            {showGoldenTriangleRing && goldenTrianglePoints && (
              <polygon
                points={goldenTrianglePoints}
                fill="#1E40AF"
                fillOpacity={0.06}
                stroke="#1E40AF"
                strokeWidth={1.2}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            )}

            {/* Main UK Map Bubbles */}
            {mainBubbles.map(({ agg, cx, cy, baseR, isEmpty, isInsetCluster, shortName }) => {
              const r = baseR / Math.sqrt(zoom);
              const isSelected = selectedClusterId === agg.cluster.id;
              const isHovered = hoveredClusterId === agg.cluster.id;

              const fillColor = isEmpty
                ? '#C7C3B8'
                : agg.cluster.isGoldenTriangle
                ? '#1E40AF'
                : '#57544D';

              return (
                <g
                  key={agg.cluster.id}
                  transform={`translate(${cx}, ${cy})`}
                  role="button"
                  tabIndex={0}
                  aria-label={`${agg.cluster.name}: ${agg.vacancyCount} roles`}
                  onClick={() => handleBubbleClick(agg.cluster.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleBubbleClick(agg.cluster.id);
                    }
                  }}
                  onMouseEnter={() => {
                    if (!isDraggingRef.current) setHoveredClusterId(agg.cluster.id);
                  }}
                  onMouseLeave={() => {
                    if (!isDraggingRef.current) setHoveredClusterId(null);
                  }}
                  className="cursor-pointer focus-visible:outline-2 focus-visible:outline-[#1E40AF]"
                >
                  {isSelected && (
                    <circle
                      r={r + 5 / zoom}
                      fill="none"
                      stroke="#1C1B18"
                      strokeWidth={1.75}
                      vectorEffect="non-scaling-stroke"
                    />
                  )}

                  <circle
                    r={r}
                    fill={fillColor}
                    fillOpacity={isEmpty ? 0.45 : isHovered || isSelected ? 0.92 : 0.78}
                    stroke="#FFFFFF"
                    strokeWidth={1.5}
                    vectorEffect="non-scaling-stroke"
                  />

                  {r * zoom >= 12 && !isEmpty && (
                    <text
                      textAnchor="middle"
                      dy="0.34em"
                      fill="#FFFFFF"
                      fontSize={10.5 / zoom}
                      fontWeight={500}
                      fontFamily="JetBrains Mono, monospace"
                      pointerEvents="none"
                    >
                      {metricMode === 'vacancies'
                        ? agg.vacancyCount
                        : metricMode === 'labSpace'
                        ? `${(agg.cluster.labSpaceSqFtK / 1000).toFixed(1)}M`
                        : `£${Math.round(agg.medianSalaryGbp / 1000)}k`}
                    </text>
                  )}

                  {(!isInsetCluster ||
                    zoom > 1.35 ||
                    !showSouthEastInset ||
                    agg.cluster.id === 'cambridge' ||
                    agg.cluster.id === 'oxford') && (
                    <text
                      x={
                        agg.cluster.id === 'oxford' || agg.cluster.id === 'reading'
                          ? -(r + 6 / zoom)
                          : agg.cluster.id === 'cambridge' || agg.cluster.id === 'stevenage'
                          ? r + 6 / zoom
                          : 0
                      }
                      y={
                        agg.cluster.id === 'oxford' ||
                        agg.cluster.id === 'cambridge' ||
                        agg.cluster.id === 'reading' ||
                        agg.cluster.id === 'stevenage'
                          ? 3 / zoom
                          : -(r + 5 / zoom)
                      }
                      textAnchor={
                        agg.cluster.id === 'oxford' || agg.cluster.id === 'reading'
                          ? 'end'
                          : agg.cluster.id === 'cambridge' || agg.cluster.id === 'stevenage'
                          ? 'start'
                          : 'middle'
                      }
                      fill={isSelected ? '#1C1B18' : '#3E3C37'}
                      fontSize={11 / zoom}
                      fontWeight={isSelected ? 600 : 500}
                      fontFamily="Plus Jakarta Sans, sans-serif"
                      pointerEvents="none"
                      style={{
                        paintOrder: 'stroke',
                        stroke: '#FFFFFF',
                        strokeWidth: `${2.5 / zoom}px`,
                        strokeLinejoin: 'round',
                      }}
                    >
                      {shortName}
                    </text>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        {/* Closable & Navigable South East Corridor Inset with Coastline & County Lines */}
        {showSouthEastInset && (
          <div
            data-inset-control="true"
            className="absolute bottom-4 right-4 w-[240px] sm:w-[256px] bg-[#FAF9F6] border border-[#C7C3B8] rounded-md overflow-hidden shadow-xs"
          >
            <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#F3F2EE] border-b border-[#D6D3CB]">
              <span className="text-[11px] font-semibold text-[#1C1B18]">
                South East Corridor · Counties
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleZoomToSouthEast}
                  title="Zoom main map into South East"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-[#1E40AF] hover:bg-[#EFF4FF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] rounded cursor-pointer"
                >
                  <Maximize2 className="w-3 h-3" />
                  Zoom
                </button>
                <button
                  type="button"
                  onClick={() => setShowSouthEastInset(false)}
                  aria-label="Close South East inset"
                  className="p-0.5 text-[#57544D] hover:text-[#1C1B18] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E40AF] rounded cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <svg viewBox="0 0 256 212" className="w-full h-auto block bg-[#EAE8E0]">
              <defs>
                <clipPath id="se-corridor-uk-clip">
                  <path d={insetUkPath} />
                </clipPath>
              </defs>
              <path
                d={insetGraticulePath}
                fill="none"
                stroke="#DCD9CF"
                strokeWidth={0.75}
                strokeDasharray="2 3"
              />
              {insetNeighbourPaths.map((np) => (
                <path
                  key={`inset-nb-${np.id}`}
                  d={np.d}
                  fill="#E4E1D8"
                  stroke="#C7C3B8"
                  strokeWidth={0.9}
                />
              ))}
              <path d={insetUkPath} fill="#FFFFFF" stroke="#8C887F" strokeWidth={1.25} />
              <g clipPath="url(#se-corridor-uk-clip)">
                {insetCountyPaths.map((cp) => (
                  <path
                    key={cp.id}
                    d={cp.d}
                    fill="none"
                    stroke="#B8B3A6"
                    strokeWidth={0.75}
                    strokeDasharray="2.5 2"
                  />
                ))}
                {insetCountyLabels.map((lbl) => (
                  <text
                    key={lbl.name}
                    x={lbl.x}
                    y={lbl.y}
                    textAnchor="middle"
                    fill="#9C988E"
                    fontSize={6.8}
                    fontWeight={500}
                    fontFamily="Plus Jakarta Sans, sans-serif"
                    pointerEvents="none"
                  >
                    {lbl.name}
                  </text>
                ))}
              </g>
              {showGoldenTriangleRing && insetTrianglePoints && (
                <polygon
                  points={insetTrianglePoints}
                  fill="#1E40AF"
                  fillOpacity={0.07}
                  stroke="#1E40AF"
                  strokeWidth={1}
                  strokeDasharray="3 2"
                />
              )}
              {insetBubbles.map(({ agg, ix, iy, r, isEmpty, labelOffset, shortName }) => {
                const isSelected = selectedClusterId === agg.cluster.id;
                return (
                  <g
                    key={`inset-${agg.cluster.id}`}
                    transform={`translate(${ix}, ${iy})`}
                    onClick={() => onSelectCluster(isSelected ? null : agg.cluster.id)}
                    onMouseEnter={() => setHoveredClusterId(agg.cluster.id)}
                    onMouseLeave={() => setHoveredClusterId(null)}
                    className="cursor-pointer"
                  >
                    {isSelected && (
                      <circle r={r + 4} fill="none" stroke="#1C1B18" strokeWidth={1.5} />
                    )}
                    <circle
                      r={r}
                      fill={isEmpty ? '#C7C3B8' : agg.cluster.isGoldenTriangle ? '#1E40AF' : '#57544D'}
                      fillOpacity={0.88}
                      stroke="#FFFFFF"
                      strokeWidth={1.25}
                    />
                    {!isEmpty && (
                      <text
                        textAnchor="middle"
                        dy="0.34em"
                        fill="#FFFFFF"
                        fontSize={8.5}
                        fontWeight={500}
                        fontFamily="JetBrains Mono, monospace"
                        pointerEvents="none"
                      >
                        {metricMode === 'vacancies'
                          ? agg.vacancyCount
                          : metricMode === 'labSpace'
                          ? `${(agg.cluster.labSpaceSqFtK / 1000).toFixed(1)}`
                          : `${Math.round(agg.medianSalaryGbp / 1000)}k`}
                      </text>
                    )}
                    <text
                      x={labelOffset.dx}
                      y={labelOffset.dy}
                      textAnchor={labelOffset.anchor}
                      fill="#1C1B18"
                      fontSize={9.5}
                      fontWeight={isSelected ? 600 : 500}
                      fontFamily="Plus Jakarta Sans, sans-serif"
                      pointerEvents="none"
                      style={{
                        paintOrder: 'stroke',
                        stroke: '#FFFFFF',
                        strokeWidth: '2.5px',
                        strokeLinejoin: 'round',
                      }}
                    >
                      {shortName}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}

        {/* Quiet Map Legend (Bottom Left) */}
        <div className="hidden sm:block absolute bottom-4 left-4 bg-white border border-[#D6D3CB] rounded-md px-3 py-2 text-xs text-[#57544D] space-y-1">
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-2">
              <svg width="10" height="10" aria-hidden="true">
                <rect width="10" height="10" rx="2" fill="#1E40AF" />
              </svg>
              Golden Triangle
            </span>
            <span className="inline-flex items-center gap-2">
              <svg width="10" height="10" aria-hidden="true">
                <rect width="10" height="10" rx="2" fill="#57544D" />
              </svg>
              Regional Hub
            </span>
          </div>
          <div className="text-[11px] text-[#78756E] font-mono">
            Drag to pan · Double-click or +/− to zoom · Click cluster
          </div>
        </div>

        {/* Hover Readout Box (Top Right) */}
        {hoveredAgg && !isDragging && (
          <div className="pointer-events-none absolute top-4 right-4 w-64 bg-[#1C1B18] text-[#FAF9F6] rounded-md p-3 border border-[#3E3C37]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-sm font-medium">{hoveredAgg.cluster.name}</span>
              <span className="text-xs font-mono text-[#B8B4AB]">{hoveredAgg.cluster.region}</span>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-3 text-xs border-t border-[#3E3C37] pt-2">
              <div>
                <div className="text-[11px] text-[#B8B4AB]">Matching Roles</div>
                <div className="font-mono font-medium tabular-nums">{hoveredAgg.vacancyCount}</div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B4AB]">
                  Median Pay (n={hoveredAgg.disclosedPayCount})
                </div>
                <div className="font-mono font-medium tabular-nums">
                  {hoveredAgg.disclosedPayCount >= 5 && hoveredAgg.medianSalaryGbp > 0
                    ? `£${Math.round(hoveredAgg.medianSalaryGbp).toLocaleString('en-GB')}`
                    : hoveredAgg.disclosedPayCount > 0
                    ? 'Low sample (<5)'
                    : '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B4AB]">Graduate Share</div>
                <div className="font-mono tabular-nums">{hoveredAgg.juniorSharePct}%</div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B4AB]">Lab Space</div>
                <div className="font-mono tabular-nums">
                  {(hoveredAgg.cluster.labSpaceSqFtK / 1000).toFixed(2)}M sq ft
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
