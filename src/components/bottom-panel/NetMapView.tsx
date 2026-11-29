import {
  useCallback,
  useEffect,
  memo,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { Icon } from '@/components/shared';
import {
  ancestorsToReveal,
  buildApplicationProjection,
  buildDomainProjection,
  buildNetworkProjection,
  filterGraphProjection,
  matchNetMapNodes,
  perspectiveForAsset,
  type NetMapTacticalFilter,
} from '@/lib/networkGraph';
import { assetBrowserUrl } from '@/lib/assetActions';
import { APP_FONT_SIZE_PX, APP_SUPPORTING_FONT_SIZE_PX } from '@/lib/typography';
import { getNetMapPalette, type NetMapPalette } from '@/lib/theme';
import { useAppPreferences, useI18n } from '@/i18n';
import {
  layoutDomain,
  netmapLayoutFingerprint,
  netmapNodeCoreSize,
  netmapNodeScale,
  NETMAP_SCANLINE_NODE_LIMIT,
  NETMAP_PREVIEW,
  resolveNodeOverlaps,
} from '@/lib/netmapLayout';
import { useAppStore, useNetMapStore, useSessionStore } from '@/stores';
import type { GraphEdge, GraphNode, GraphPerspective, GraphViewTransform } from '@/types';
import { openAssetTab, openBrowserTab } from '@/stores/useTabStore';

const NETMAP_EDGE_LABEL_FONT_SIZE = 7;
const NETMAP_EDGE_LABEL_HEIGHT = 13;

interface Point {
  x: number;
  y: number;
}

interface NodeDragState {
  nodeId: string;
  grabOffset: Point;
  startClient: Point;
  moved: boolean;
}

let automaticLayoutCache: {
  key: string;
  layout: ReturnType<typeof layoutDomain>;
} | null = null;

function cachedAutomaticLayout(
  key: string,
  nodes: GraphNode[],
  edges: GraphEdge[],
  viewport: { width: number; height: number },
) {
  if (automaticLayoutCache?.key === key) return automaticLayoutCache.layout;
  const layout = layoutDomain(nodes, edges, viewport);
  automaticLayoutCache = { key, layout };
  return layout;
}

export function NetMapView() {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLDivElement>(null);
  const dragOriginRef = useRef<Point | null>(null);
  const transformOriginRef = useRef<Point>({ x: 0, y: 0 });
  const nodeDragRef = useRef<NodeDragState | null>(null);
  const suppressedClickRef = useRef<{ nodeId: string } | null>(null);
  const hydratedLayoutRef = useRef(new Set<string>());
  const layoutInteractionRef = useRef(0);
  const [viewport, setViewport] = useState({ width: 960, height: 320 });
  const [previewSelection, setPreviewSelection] = useState<string | null>('preview-web');
  const [isDragging, setIsDragging] = useState(false);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [expandedNodeIds, setExpandedNodeIds] = useState<Set<string>>(new Set());
  const [showAllPorts, setShowAllPorts] = useState(false);
  const [tacticalFilter, setTacticalFilter] = useState<NetMapTacticalFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const nodes = useNetMapStore((state) => state.nodes);
  const edges = useNetMapStore((state) => state.edges);
  const selectedNodeId = useNetMapStore((state) => state.selectedNodeId);
  const highlightedNodeIds = useNetMapStore((state) => state.highlightedNodeIds);
  const selectNode = useNetMapStore((state) => state.selectNode);
  const view = useNetMapStore((state) => state.view);
  const manualPositions = useNetMapStore((state) => state.positions);
  const hydrateLayout = useNetMapStore((state) => state.hydrateLayout);
  const setViewTransform = useNetMapStore((state) => state.setViewTransform);
  const setManualPosition = useNetMapStore((state) => state.setManualPosition);
  const resetLayout = useNetMapStore((state) => state.resetLayout);
  const perspective = useNetMapStore((state) => state.perspective);
  const setPerspective = useNetMapStore((state) => state.setPerspective);
  const revealNodeId = useNetMapStore((state) => state.revealNodeId);
  const clearReveal = useNetMapStore((state) => state.clearReveal);
  const sessionId = useSessionStore((state) => state.currentSession?.id);
  const targets = useSessionStore((state) => state.targets);
  const assets = useSessionStore((state) => state.assets);
  const toggleNetMap = useAppStore((state) => state.toggleNetMap);
  const { resolvedTheme } = useAppPreferences();
  const palette = getNetMapPalette(resolvedTheme);
  const changePerspective = useCallback((next: GraphPerspective) => {
    if (next === perspective) return;
    if (sessionId) {
      hydratedLayoutRef.current.delete(`${sessionId}:${next}`);
      void window.hexestra?.invoke('netmap:layout:update', sessionId, {
        perspective,
        view,
        positions: manualPositions,
      }).then(() => window.hexestra?.invoke('netmap:layout:update', sessionId, { perspective: next }));
    }
    setPerspective(next);
  }, [manualPositions, perspective, sessionId, setPerspective, view]);

  const toggleExpandNode = useCallback((nodeId: string) => {
    setExpandedNodeIds((current) => {
      const next = new Set(current);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  const isPreview = nodes.length === 0;
  const canonicalNodes = isPreview ? NETMAP_PREVIEW.nodes : nodes;
  const canonicalEdges = isPreview ? NETMAP_PREVIEW.edges : edges;
  const baseProjection = useMemo(
    () => perspective === 'network'
      ? buildNetworkProjection(canonicalNodes, canonicalEdges, expandedNodeIds, showAllPorts)
      : perspective === 'application'
        ? buildApplicationProjection(canonicalNodes, canonicalEdges, expandedNodeIds)
        : buildDomainProjection(canonicalNodes, canonicalEdges),
    [canonicalEdges, canonicalNodes, expandedNodeIds, perspective, showAllPorts],
  );
  const projection = useMemo(
    () => isPreview ? baseProjection : filterGraphProjection(baseProjection, tacticalFilter),
    [baseProjection, isPreview, tacticalFilter],
  );
  const renderedNodes = projection.nodes;
  const renderedEdges = projection.edges;
  const searchMatchIds = useMemo(
    () => (isPreview || !searchQuery.trim() ? [] : matchNetMapNodes(renderedNodes, searchQuery)),
    [isPreview, renderedNodes, searchQuery],
  );
  const searchMatchSet = useMemo(() => new Set(searchMatchIds), [searchMatchIds]);
  const totalPortCount = useMemo(
    () => canonicalNodes.filter((n) => n.type === 'port').length,
    [canonicalNodes],
  );
  const riskNodeCount = useMemo(
    () => baseProjection.nodes.filter((n) => n.vulnCount > 0 || n.status === 'vulnerable' || n.status === 'compromised').length,
    [baseProjection.nodes],
  );
  const untestedNodeCount = useMemo(
    () => baseProjection.nodes.filter((n) => n.type !== 'local' && n.status === 'untested').length,
    [baseProjection.nodes],
  );
  const layoutFingerprint = useMemo(
    () => netmapLayoutFingerprint(renderedNodes, renderedEdges),
    [renderedEdges, renderedNodes],
  );
  const automaticLayoutKey = useMemo(
    () => `${perspective}:${tacticalFilter}:${showAllPorts ? 'allports' : 'compact'}:${viewport.width}x${viewport.height}:${layoutFingerprint}`,
    [layoutFingerprint, perspective, showAllPorts, tacticalFilter, viewport.height, viewport.width],
  );
  const denseGraph = renderedNodes.length > 36;
  const visualNodeScale = netmapNodeScale(renderedNodes.length, viewport);
  const requestedActiveNodeId = isPreview ? previewSelection : selectedNodeId;
  const activeNodeId = renderedNodes.some((node) => node.id === requestedActiveNodeId)
    ? requestedActiveNodeId
    : null;
  const relationshipFocusId = hoveredNodeId ?? activeNodeId;
  const relationshipNodeIds = useMemo(() => {
    if (!relationshipFocusId) return new Set<string>();
    const related = new Set([relationshipFocusId]);
    for (const edge of renderedEdges) {
      if (edge.source === relationshipFocusId) related.add(edge.target);
      if (edge.target === relationshipFocusId) related.add(edge.source);
    }
    return related;
  }, [relationshipFocusId, renderedEdges]);
  // The fingerprint contains every field that influences geometry. New IPC
  // arrays and React StrictMode's repeated render can therefore reuse it.
  const automaticLayout = useMemo(
    () => cachedAutomaticLayout(
      automaticLayoutKey,
      renderedNodes,
      renderedEdges,
      viewport,
    ),
    [automaticLayoutKey],
  );
  const automaticPositionById = useMemo(
    () => new Map(automaticLayout.map((node) => [node.id, node])),
    [automaticLayout],
  );
  const hasManualPositions = useMemo(
    () => automaticLayout.some((node) => Boolean(manualPositions[node.id])),
    [automaticLayout, manualPositions],
  );
  const overlapSafeLayout = useMemo(
    () => hasManualPositions
      ? resolveNodeOverlaps(
          automaticLayout.map((node) => {
            const manual = manualPositions[node.id];
            return manual ? { ...node, ...clampNodePosition(manual, viewport) } : node;
          }),
          viewport,
        )
      : automaticLayout,
    [automaticLayout, hasManualPositions, manualPositions, viewport.height, viewport.width],
  );
  const displayPositionById = useMemo(
    () => new Map(overlapSafeLayout.map((node) => [node.id, node])),
    [overlapSafeLayout],
  );
  const displayedNodes = useMemo(
    () => renderedNodes.map((node) => {
      const position = displayPositionById.get(node.id) ?? automaticPositionById.get(node.id);
      return {
        ...node,
        x: position?.x ?? viewport.width / 2,
        y: position?.y ?? viewport.height / 2,
        depth: position?.depth ?? 0,
      };
    }),
    [automaticPositionById, displayPositionById, renderedNodes, viewport.height, viewport.width],
  );
  const positionById = useMemo(
    () => new Map(displayedNodes.map((node) => [node.id, node])),
    [displayedNodes],
  );

  useEffect(() => {
    const element = canvasRef.current;
    if (!element) return;

    const measure = () => {
      const bounds = element.getBoundingClientRect();
      updateViewport(bounds.width, bounds.height);
    };
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      updateViewport(entry.contentRect.width, entry.contentRect.height);
    });
    measure();
    observer.observe(element);
    return () => observer.disconnect();

    function updateViewport(width: number, height: number) {
      const nextWidth = Math.max(Math.round(width), 480);
      const nextHeight = Math.max(Math.round(height), 160);
      setViewport((current) => (
        current.width === nextWidth && current.height === nextHeight
          ? current
          : { width: nextWidth, height: nextHeight }
      ));
    }
  }, []);

  useEffect(() => {
    if (!window.hexestra || !sessionId) return;
    const key = `${sessionId}:initial`;
    if (hydratedLayoutRef.current.has(key)) return;
    const interactionRevision = layoutInteractionRef.current;
    let cancelled = false;
    void window.hexestra.invoke<import('@/types').GraphLayoutState>('netmap:layout:get', sessionId)
      .then((state) => {
        if (cancelled) return;
        if (interactionRevision === layoutInteractionRef.current) {
          hydrateLayout(state);
          hydratedLayoutRef.current.add(`${sessionId}:${state.perspective}`);
        } else {
          const current = useNetMapStore.getState();
          void window.hexestra.invoke('netmap:layout:update', sessionId, {
            perspective: current.perspective,
            view: current.view,
            positions: current.positions,
          });
          hydratedLayoutRef.current.add(`${sessionId}:${current.perspective}`);
        }
        hydratedLayoutRef.current.add(key);
      })
      .catch((error) => console.error('[NetMap] Failed to load layout:', error));
    return () => { cancelled = true; };
  }, [hydrateLayout, sessionId]);

  useEffect(() => {
    if (!window.hexestra || !sessionId) return;
    if (!hydratedLayoutRef.current.has(`${sessionId}:initial`)) return;
    const key = `${sessionId}:${perspective}`;
    if (hydratedLayoutRef.current.has(key)) return;
    let cancelled = false;
    void window.hexestra.invoke<import('@/types').GraphLayoutState>(
      'netmap:layout:get', sessionId, perspective,
    ).then((state) => {
      if (!cancelled) {
        hydrateLayout(state);
        hydratedLayoutRef.current.add(key);
      }
    }).catch((error) => console.error('[NetMap] Failed to load perspective layout:', error));
    return () => { cancelled = true; };
  }, [hydrateLayout, perspective, sessionId]);

  useEffect(() => {
    if (!window.hexestra || !sessionId) return;
    const key = `${sessionId}:${perspective}`;
    if (!hydratedLayoutRef.current.has(key)) return;
    const timeout = window.setTimeout(() => {
      void window.hexestra.invoke(
        'netmap:layout:update',
        sessionId,
        { perspective, view, positions: manualPositions },
      );
    }, 300);
    return () => window.clearTimeout(timeout);
  }, [manualPositions, perspective, sessionId, view]);

  useEffect(() => {
    if (!revealNodeId) return;
    const requested = nodes.find((node) => node.id === revealNodeId);
    if (!requested) {
      clearReveal();
      return;
    }
    const targetPerspective = perspectiveForAsset(requested.id, nodes, edges);
    if (targetPerspective !== perspective) {
      changePerspective(targetPerspective);
    }
    if (targetPerspective === 'application') {
      const relatedApplicationNodes = edges
        .filter((edge) => edge.source === requested.id || edge.target === requested.id)
        .map((edge) => edge.source === requested.id ? edge.target : edge.source);
      setExpandedNodeIds((current) => new Set([
        ...current,
        ...ancestorsToReveal(requested.id, nodes, edges),
        ...relatedApplicationNodes.flatMap((nodeId) => [...ancestorsToReveal(nodeId, nodes, edges)]),
      ]));
    }
    selectNode(requested.id);
    clearReveal();
  }, [changePerspective, clearReveal, edges, nodes, perspective, revealNodeId, selectNode]);

  const resetView = useCallback(() => {
    layoutInteractionRef.current += 1;
    resetLayout();
  }, [resetLayout]);
  const zoomBy = useCallback((factor: number) => {
    layoutInteractionRef.current += 1;
    setViewTransform({ ...view, scale: clamp(view.scale * factor, 0.55, 2.4) });
  }, [setViewTransform, view]);

  const handleWheel = useCallback((event: ReactWheelEvent<SVGSVGElement>) => {
    event.preventDefault();
    layoutInteractionRef.current += 1;
    const factor = event.deltaY > 0 ? 0.9 : 1.1;
    setViewTransform({ ...view, scale: clamp(view.scale * factor, 0.55, 2.4) });
  }, [setViewTransform, view]);

  const handlePointerDown = useCallback(
    (event: ReactMouseEvent<SVGSVGElement>) => {
      if (event.button !== 0) return;
      dragOriginRef.current = { x: event.clientX, y: event.clientY };
      transformOriginRef.current = { x: view.x, y: view.y };
      setIsDragging(true);
    },
    [view.x, view.y],
  );

  const handlePointerMove = useCallback((event: ReactMouseEvent<SVGSVGElement>) => {
    const nodeDrag = nodeDragRef.current;
    if (nodeDrag) {
      const automaticPosition = automaticPositionById.get(nodeDrag.nodeId);
      if (!automaticPosition) return;

      const pointer = toGraphPoint(event.clientX, event.clientY, event.currentTarget, view);
      const desiredPosition = clampNodePosition(
        {
          x: pointer.x - nodeDrag.grabOffset.x,
          y: pointer.y - nodeDrag.grabOffset.y,
        },
        viewport,
      );
      nodeDrag.moved = nodeDrag.moved
        || Math.hypot(
          event.clientX - nodeDrag.startClient.x,
          event.clientY - nodeDrag.startClient.y,
        ) >= 4;
      setManualPosition(nodeDrag.nodeId, desiredPosition);
      layoutInteractionRef.current += 1;
      return;
    }

    const origin = dragOriginRef.current;
    if (!origin) return;
    layoutInteractionRef.current += 1;
    setViewTransform({
      ...view,
      x: transformOriginRef.current.x + event.clientX - origin.x,
      y: transformOriginRef.current.y + event.clientY - origin.y,
    });
  }, [automaticPositionById, setManualPosition, setViewTransform, view, viewport]);

  const stopDragging = useCallback(() => {
    const nodeDrag = nodeDragRef.current;
    if (nodeDrag?.moved) {
      const suppression = { nodeId: nodeDrag.nodeId };
      suppressedClickRef.current = suppression;
      window.setTimeout(() => {
        if (suppressedClickRef.current === suppression) suppressedClickRef.current = null;
      }, 0);
    }
    nodeDragRef.current = null;
    dragOriginRef.current = null;
    setDraggingNodeId(null);
    setIsDragging(false);
  }, []);

  const handleNodeDragStart = useCallback(
    (node: GraphNode & Point, event: ReactMouseEvent<SVGGElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      const svg = event.currentTarget.ownerSVGElement;
      if (!svg) return;
      const pointer = toGraphPoint(event.clientX, event.clientY, svg, view);
      nodeDragRef.current = {
        nodeId: node.id,
        grabOffset: { x: pointer.x - node.x, y: pointer.y - node.y },
        startClient: { x: event.clientX, y: event.clientY },
        moved: false,
      };
      setDraggingNodeId(node.id);
    },
    [view],
  );

  const handleSelect = useCallback(
    (nodeId: string) => {
      const suppressed = suppressedClickRef.current;
      suppressedClickRef.current = null;
      if (suppressed?.nodeId === nodeId) return;
      if (isPreview) setPreviewSelection(nodeId);
      else selectNode(nodeId);
    },
    [isPreview, selectNode],
  );

  const selectedProjectNode = !isPreview
    ? nodes.find((node) => node.id === selectedNodeId)
    : undefined;
  const selectedRenderedNode = selectedProjectNode
    ? renderedNodes.find((node) => node.id === selectedProjectNode.id)
    : undefined;
  const selectedIsVisible = Boolean(selectedRenderedNode);
  const selectedChildCount = typeof selectedRenderedNode?.properties?.childCount === 'number'
    ? selectedRenderedNode.properties.childCount
    : 0;
  const selectedExpandable = Boolean(
    selectedProjectNode
    && selectedIsVisible
    && (
      (perspective === 'application' && (selectedProjectNode.type === 'api' || selectedProjectNode.type === 'endpoint'))
      || (perspective === 'network' && !showAllPorts && (selectedProjectNode.type === 'host' || selectedProjectNode.type === 'port') && selectedChildCount > 0)
    ),
  );
  const selectedTarget = selectedProjectNode
    ? targets.find((item) => item.id === selectedProjectNode.id)
    : undefined;
  const selectedAsset = selectedProjectNode
    ? assets.find((item) => item.id === selectedProjectNode.id)
    : undefined;
  const selectedBrowserUrl = selectedProjectNode && selectedProjectNode.type !== 'local'
    ? assetBrowserUrl(selectedProjectNode, selectedTarget, selectedAsset)
    : undefined;

  const handleSearchSubmit = () => {
    const trimmed = searchQuery.trim();
    if (!trimmed || isPreview) return;
    const directMatch = searchMatchIds[0];
    if (directMatch) {
      selectNode(directMatch);
      return;
    }
    const allMatch = matchNetMapNodes(nodes, trimmed)[0];
    if (allMatch) {
      setTacticalFilter('all');
      useNetMapStore.getState().requestReveal(allMatch);
    }
  };

  return (
    <section className="netmap-shell flex h-full flex-col overflow-hidden rounded-t-xl" aria-label={`${perspective} asset relationship map`}>
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle/35 px-3 py-1.5 select-none">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Icon name="network" size={13} className="shrink-0 text-accent-teal" />
            <span className="font-mono text-[11px] font-semibold tracking-[0.14em] text-text-secondary">
              NETMAP
            </span>
            <span className="font-mono text-[10px] tabular-nums text-text-muted">
              {renderedNodes.length} NODES · {renderedEdges.length} LINKS
            </span>
          </div>

          <span className="h-3.5 w-px bg-border-subtle/60" aria-hidden="true" />

          <div
            className="inline-flex h-6 items-center rounded-[6px] border border-border-subtle/65 bg-panel/50 p-0.5"
            aria-label="NetMap perspective"
          >
            {(['network', 'domain', 'application'] as GraphPerspective[]).map((option) => {
              const active = perspective === option;
              return (
                <button
                  key={option}
                  type="button"
                  className={`inline-flex h-5 items-center rounded-[4px] px-2 font-mono text-[10px] uppercase tracking-[0.04em] transition-colors ${
                    active
                      ? 'bg-raised text-text-primary'
                      : 'text-text-muted hover:text-text-secondary'
                  }`}
                  onClick={() => changePerspective(option)}
                >
                  {option}
                </button>
              );
            })}
          </div>

          {!isPreview && (
            <>
              <span className="h-3.5 w-px bg-border-subtle/60" aria-hidden="true" />

              <div
                className="inline-flex h-6 items-center rounded-[6px] border border-border-subtle/65 bg-panel/50 p-0.5"
                role="group"
                aria-label="Tactical filters"
              >
                {([
                  { id: 'all', label: 'ALL', count: 0 },
                  { id: 'risk', label: 'RISK', count: riskNodeCount },
                  { id: 'attack', label: 'ATTACK', count: 0 },
                  { id: 'untested', label: 'UNTESTED', count: untestedNodeCount },
                ] as Array<{ id: NetMapTacticalFilter; label: string; count: number }>).map((item) => {
                  const active = tacticalFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTacticalFilter(item.id)}
                      className={`inline-flex h-5 items-center gap-1 rounded-[4px] px-2 font-mono text-[10px] uppercase tracking-[0.04em] transition-colors ${
                        active
                          ? item.id === 'risk'
                            ? 'bg-rose-500/15 text-rose-300'
                            : 'bg-raised text-text-primary'
                          : 'text-text-muted hover:text-text-secondary'
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.count > 0 && (
                        <span
                          className={`tabular-nums text-[10px] ${
                            item.id === 'risk'
                              ? active ? 'text-rose-200' : 'text-rose-400'
                              : 'text-text-muted/85'
                          }`}
                        >
                          {item.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {perspective === 'network' && totalPortCount > 0 && (
                <button
                  type="button"
                  title="Toggle showing all port nodes directly on the canvas"
                  onClick={() => setShowAllPorts((prev) => !prev)}
                  className={`inline-flex h-6 items-center gap-1 rounded-[6px] border px-2 font-mono text-[10px] uppercase tracking-[0.04em] transition-colors ${
                    showAllPorts
                      ? 'border-accent-teal/45 bg-accent-teal/12 text-accent-teal'
                      : 'border-border-subtle/65 bg-panel/50 text-text-muted hover:border-border-strong/80 hover:text-text-secondary'
                  }`}
                >
                  <span>PORTS</span>
                  <span className="tabular-nums text-[10px] opacity-80">{totalPortCount}</span>
                </button>
              )}
            </>
          )}

          {isPreview && (
            <span className="inline-flex h-6 items-center rounded-[6px] border border-accent-teal/25 bg-accent-teal/5 px-2 font-mono text-[10px] uppercase tracking-[0.04em] text-accent-teal/80">
              PREVIEW TOPOLOGY
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!isPreview && (
            <div className="flex h-6 items-center gap-1.5 rounded-[6px] border border-border-subtle/65 bg-panel/50 px-2 transition-colors focus-within:border-accent-teal/50">
              <Icon name="search" size={11} className="shrink-0 text-text-muted" />
              <input
                type="text"
                aria-label="Filter NetMap nodes"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleSearchSubmit();
                  if (event.key === 'Escape') setSearchQuery('');
                }}
                placeholder="FILTER..."
                className="w-24 bg-transparent font-mono text-[10px] text-text-primary outline-none placeholder:uppercase placeholder:tracking-[0.04em] placeholder:text-text-muted focus:w-32 transition-[width]"
              />
              {searchQuery && (
                <>
                  <span className="font-mono text-[10px] tabular-nums text-accent-teal">{searchMatchIds.length}</span>
                  <button
                    type="button"
                    aria-label="Clear NetMap search"
                    onClick={() => setSearchQuery('')}
                    className="text-text-muted hover:text-text-primary"
                  >
                    <Icon name="close" size={10} />
                  </button>
                </>
              )}
            </div>
          )}

          {selectedProjectNode && selectedProjectNode.type !== 'local' && (
            <>
              <span className="h-3.5 w-px bg-border-subtle/60" aria-hidden="true" />
              <div className="inline-flex h-6 items-center overflow-hidden rounded-[6px] border border-border-subtle/65 bg-panel/50 divide-x divide-border-subtle/60">
                <span
                  title={selectedProjectNode.label}
                  className="max-w-[128px] truncate px-2 font-mono text-[10px] text-text-primary"
                >
                  {selectedProjectNode.label}
                </span>
                {!selectedIsVisible && (
                  <button
                    type="button"
                    onClick={() => {
                      setTacticalFilter('all');
                      useNetMapStore.getState().requestReveal(selectedProjectNode.id);
                    }}
                    className="inline-flex h-full shrink-0 items-center rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.04em] text-text-secondary transition-colors hover:bg-raised hover:text-text-primary"
                  >
                    View in {perspectiveForAsset(selectedProjectNode.id, nodes, edges)}
                  </button>
                )}
                {selectedExpandable && (
                  <button
                    type="button"
                    aria-label={expandedNodeIds.has(selectedProjectNode.id) ? 'Collapse children' : 'Expand children'}
                    onClick={() => toggleExpandNode(selectedProjectNode.id)}
                    className="inline-flex h-full shrink-0 items-center rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.04em] text-text-secondary transition-colors hover:bg-raised hover:text-text-primary"
                  >
                    {expandedNodeIds.has(selectedProjectNode.id) ? 'COLLAPSE' : 'EXPAND'}
                  </button>
                )}
                {selectedBrowserUrl && (
                  <button
                    type="button"
                    aria-label="Browser"
                    title={selectedBrowserUrl}
                    onClick={() => openBrowserTab(selectedBrowserUrl)}
                    className="inline-flex h-full shrink-0 items-center rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.04em] text-text-secondary transition-colors hover:bg-raised hover:text-text-primary"
                  >
                    BROWSER
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('assets.viewDetails')}
                  title={`${selectedProjectNode.label} — ${t('assets.viewDetails')}`}
                  onClick={() => openAssetTab(selectedProjectNode.id, selectedProjectNode.label)}
                  className="inline-flex h-full shrink-0 items-center gap-1 rounded-none px-2 font-mono text-[10px] uppercase tracking-[0.04em] text-accent-teal transition-colors hover:bg-accent-teal/12"
                >
                  <span>DETAILS</span>
                  <Icon name="chevron-right" size={10} className="shrink-0 opacity-80" />
                </button>
              </div>
            </>
          )}

          <span className="h-3.5 w-px bg-border-subtle/60" aria-hidden="true" />

          <div className="flex items-center gap-0.5">
            <MapControl label="Zoom out" icon="zoom-out" onClick={() => zoomBy(0.86)} />
            <span className="min-w-9 text-center font-mono text-[10px] tabular-nums text-text-muted">
              {Math.round(view.scale * 100)}%
            </span>
            <MapControl label="Zoom in" icon="zoom-in" onClick={() => zoomBy(1.16)} />
            <MapControl label="Fit topology" icon="fit" onClick={resetView} />
            <MapControl label="Hide NetMap" icon="close" onClick={toggleNetMap} />
          </div>
        </div>
      </header>

      <div ref={canvasRef} className="netmap-canvas relative min-h-0 flex-1 overflow-hidden">
        <div className="netmap-grid absolute inset-0" />
        {renderedNodes.length <= NETMAP_SCANLINE_NODE_LIMIT && (
          <div className="netmap-scanline absolute inset-x-0 top-0 h-px" />
        )}
        <svg
          className={`absolute inset-0 h-full w-full ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
          onMouseDown={handlePointerDown}
          onMouseLeave={stopDragging}
          onMouseMove={handlePointerMove}
          onMouseUp={stopDragging}
          onWheel={handleWheel}
          role="img"
          aria-label="Interactive domain asset graph"
        >
          <defs>
            <filter id="netmap-glow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="3.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id="netmap-soft-glow" x="-100%" y="-100%" width="300%" height="300%">
              <feGaussianBlur stdDeviation="1.8" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <linearGradient id="netmap-link-gradient" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor={palette.edgeBase} stopOpacity=".45" />
              <stop offset=".5" stopColor={palette.edgeLink} stopOpacity=".9" />
              <stop offset="1" stopColor={palette.edgeBase} stopOpacity=".45" />
            </linearGradient>
          </defs>

          <g transform={`translate(${view.x} ${view.y}) scale(${view.scale})`}>
            <g aria-label="Asset links">
              {renderedEdges.map((edge) => (
                <AssetEdge
                  key={edge.id}
                  edge={edge}
                  source={positionById.get(edge.source)}
                  target={positionById.get(edge.target)}
                  dense={denseGraph}
                  palette={palette}
                  focused={Boolean(relationshipFocusId) && (
                    edge.source === relationshipFocusId || edge.target === relationshipFocusId
                  )}
                  dimmed={Boolean(relationshipFocusId) && edge.source !== relationshipFocusId && edge.target !== relationshipFocusId}
                />
              ))}
            </g>
            <g aria-label="Asset nodes">
              {displayedNodes.map((node) => {
                const isSearchHighlighted = searchMatchSet.has(node.id);
                const dimmedBySearch = searchQuery.trim().length > 0 && !isSearchHighlighted;
                const dimmedByRelation = Boolean(relationshipFocusId) && !relationshipNodeIds.has(node.id);
                return (
                  <AssetNode
                    key={node.id}
                    node={node}
                    dragging={node.id === draggingNodeId}
                    dense={denseGraph}
                    visualScale={visualNodeScale}
                    selected={node.id === activeNodeId}
                    highlighted={!isPreview && (highlightedNodeIds.includes(node.id) || isSearchHighlighted)}
                    expanded={expandedNodeIds.has(node.id) || (perspective === 'network' && showAllPorts)}
                    palette={palette}
                    related={relationshipNodeIds.has(node.id)}
                    dimmed={dimmedBySearch || dimmedByRelation}
                    onDragStart={handleNodeDragStart}
                    onHover={setHoveredNodeId}
                    onSelect={handleSelect}
                    onToggleExpand={toggleExpandNode}
                  />
                );
              })}
            </g>
          </g>
        </svg>
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle/30 px-3 py-1 font-mono text-[10px] text-text-muted select-none">
        <div className="flex items-center gap-3">
          {Object.entries(palette.nodeColors).map(([status, color]) => (
            <div key={status} className="flex items-center gap-1.5">
              <span
                className="h-1.5 w-1.5 rotate-45 border"
                style={{ borderColor: color, boxShadow: `0 0 6px ${color}` }}
              />
              <span className="uppercase tracking-wider">{status.replace('_', ' ')}</span>
            </div>
          ))}
        </div>
        {!isPreview && perspective === 'network' && totalPortCount > 0 && !showAllPorts && (
          <span className="hidden text-[10px] text-text-muted/80 sm:inline">
            Double-click host to expand ports
          </span>
        )}
      </footer>
    </section>
  );
}

const AssetEdge = memo(function AssetEdge({
  edge,
  source,
  target,
  dense,
  palette,
  focused,
  dimmed,
}: {
  edge: GraphEdge;
  source?: Point;
  target?: Point;
  dense: boolean;
  palette: NetMapPalette;
  focused: boolean;
  dimmed: boolean;
}) {
  const [hovered, setHovered] = useState(false);
  if (!source || !target) return null;

  const midX = (source.x + target.x) / 2;
  const midY = (source.y + target.y) / 2 - Math.min(28, Math.abs(target.x - source.x) * 0.08);
  const path = `M ${source.x} ${source.y} Q ${midX} ${midY} ${target.x} ${target.y}`;
  const attack = edge.type === 'attack_path';
  const color = attack ? palette.edgeAttack : edge.type === 'resolves_to' ? palette.edgeResolve : palette.edgeLink;
  const label = (edge.label ?? edge.semantic ?? edge.type).replaceAll('_', ' ').toUpperCase();
  const labelWidth = Math.max(48, label.length * NETMAP_EDGE_LABEL_FONT_SIZE * 0.62 + 12);

  return (
    <g
      className="pointer-events-auto select-none"
      data-edge-source={edge.source}
      data-edge-target={edge.target}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-label={`${edge.type.replace('_', ' ')} relationship`}
      data-relationship-state={focused ? 'focused' : dimmed ? 'dimmed' : 'visible'}
      opacity={hovered || focused ? 1 : dimmed ? 0.035 : dense ? 0.34 : 0.78}
    >
      <path d={path} fill="none" stroke={palette.edgeBase} strokeWidth={attack ? 5 : 3} opacity=".38" />
      <path
        d={path}
        className={attack ? 'netmap-link-active' : undefined}
        fill="none"
        stroke={attack || edge.type === 'resolves_to' ? color : 'url(#netmap-link-gradient)'}
        strokeDasharray={attack ? '7 5' : edge.type === 'belongs_to' ? '3 5' : undefined}
        strokeLinecap="round"
        strokeWidth={attack || focused ? 1.8 : 1.1}
        filter={dense && !hovered ? undefined : 'url(#netmap-soft-glow)'}
        opacity={attack ? 0.95 : 0.75}
      />
      <path d={path} fill="none" stroke="transparent" strokeWidth="12" />
      {hovered && (
        <g
          data-testid="netmap-edge-label"
          transform={`translate(${midX} ${midY - 5})`}
          className="pointer-events-none"
        >
          <rect
            x={-labelWidth / 2}
            y={-NETMAP_EDGE_LABEL_HEIGHT / 2}
            width={labelWidth}
            height={NETMAP_EDGE_LABEL_HEIGHT}
            rx="2"
            fill={palette.edgeLabelFill}
            stroke={palette.edgeLabelStroke}
            strokeWidth=".6"
          />
          <text
            className="font-mono"
            fill={color}
            fontSize={NETMAP_EDGE_LABEL_FONT_SIZE}
            y="-0.5"
            textAnchor="middle"
            dominantBaseline="central"
          >
            {label}
          </text>
        </g>
      )}
    </g>
  );
});

const PRIMARY_TACTICAL_TYPES = new Set<GraphNode['type']>(['local', 'subnet', 'host', 'domain', 'webapp', 'api']);

function truncateSvgText(value: string, maxChars: number) {
  return value.length > maxChars ? `${value.slice(0, maxChars - 1)}…` : value;
}

const AssetNode = memo(function AssetNode({
  node,
  dragging,
  dense,
  visualScale,
  selected,
  highlighted,
  expanded,
  related,
  dimmed,
  palette,
  onDragStart,
  onHover,
  onSelect,
  onToggleExpand,
}: {
  node: GraphNode & Point;
  dragging: boolean;
  dense: boolean;
  visualScale: number;
  selected: boolean;
  highlighted: boolean;
  expanded: boolean;
  related: boolean;
  dimmed: boolean;
  palette: NetMapPalette;
  onDragStart: (node: GraphNode & Point, event: ReactMouseEvent<SVGGElement>) => void;
  onHover: (nodeId: string | null) => void;
  onSelect: (nodeId: string) => void;
  onToggleExpand: (nodeId: string) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const color = node.type === 'local'
    ? palette.edgeLink
    : (palette.nodeColors[node.status] ?? palette.nodeColors.untested);
  const riskSize = netmapNodeCoreSize(node, dense);
  const url = typeof node.properties?.url === 'string' ? node.properties.url : undefined;
  const serviceName = typeof node.properties?.serviceName === 'string' ? node.properties.serviceName : undefined;
  const portPreview = Array.isArray(node.properties?.portPreview)
    ? (node.properties.portPreview as string[])
    : [];
  const childCount = typeof node.properties?.childCount === 'number' ? node.properties.childCount : undefined;
  const childKind = node.type === 'api'
    ? 'ENDPOINTS'
    : node.type === 'endpoint'
      ? 'PARAMETERS'
      : node.type === 'host'
        ? 'PORTS'
        : node.type === 'port'
          ? 'SERVICES'
          : undefined;
  const secondaryLabel = portPreview.length > 0
    ? `${portPreview.slice(0, 3).join(' · ')}${portPreview.length > 3 ? ` +${portPreview.length - 3}` : ''}`
    : serviceName
      ? serviceName.toUpperCase()
      : childCount && childKind
        ? `${childCount} ${childKind}`
        : node.type === 'local'
          ? 'ATTACKER'
          : node.ip ?? url ?? node.hostname ?? node.type.toUpperCase();
  const showSecondaryLabel = secondaryLabel.toLocaleLowerCase() !== node.label.toLocaleLowerCase();
  const showLabels = !dense || selected || highlighted || dragging || hovered;
  const showGlow = selected || highlighted || dragging || hovered;
  const isPrimaryNode = PRIMARY_TACTICAL_TYPES.has(node.type);
  const canExpand = Boolean(!dense && childCount && childCount > 0 && (node.type === 'host' || node.type === 'port' || node.type === 'api' || node.type === 'endpoint'));
  const nodeRadius = isPrimaryNode ? riskSize : Math.max(8, riskSize * 0.74);

  return (
    <g
      className={`netmap-node ${dragging ? 'cursor-grabbing' : 'cursor-move'}`}
      data-node-id={node.id}
      data-relationship-state={selected || hovered ? 'focused' : related ? 'related' : dimmed ? 'dimmed' : 'visible'}
      onMouseDown={(event) => onDragStart(node, event)}
      onMouseEnter={() => {
        setHovered(true);
        onHover(node.id);
      }}
      onMouseLeave={() => {
        setHovered(false);
        onHover(null);
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(node.id);
      }}
      onDoubleClick={(event) => {
        if (!canExpand) return;
        event.stopPropagation();
        onToggleExpand(node.id);
      }}
      transform={`translate(${node.x} ${node.y})`}
      role="button"
      aria-label={`${node.label}, ${node.status}${node.scopeAnnotation ? `, ${node.scopeAnnotation}` : ''}`}
      tabIndex={0}
      opacity={dimmed && !selected && !highlighted ? 0.2 : 1}
    >
      <g transform={`scale(${visualScale})`}>
        {(selected || highlighted) && (
          <circle
            data-testid="netmap-node-emphasis"
            r={nodeRadius + 7}
            fill="none"
            stroke={selected ? palette.nodeFocus : color}
            strokeWidth="1"
            opacity=".3"
          />
        )}
        {showGlow && (
          <circle r={nodeRadius + 5} fill={color} opacity=".07" filter="url(#netmap-glow)" />
        )}
        {isPrimaryNode ? (
          <>
            <circle
              r={nodeRadius + 3}
              fill="none"
              stroke={color}
              strokeDasharray={node.status === 'untested' && node.type !== 'local' ? '2 4' : undefined}
              strokeWidth={selected || node.vulnCount > 0 || node.status === 'compromised' ? '1' : '.65'}
              opacity={selected || node.vulnCount > 0 || node.status === 'compromised' ? '.8' : '.42'}
            />
            <circle
              r={nodeRadius}
              fill={palette.nodeFill}
              stroke={selected ? palette.nodeFocus : color}
              strokeWidth={selected ? 1.8 : 1.25}
              filter={showGlow ? 'url(#netmap-soft-glow)' : undefined}
            />
            <g transform="scale(.82)">
              <NodeGlyph type={node.type} color={color} />
            </g>
          </>
        ) : (
          <>
            <rect
              x={-nodeRadius / 1.38}
              y={-nodeRadius / 1.38}
              width={nodeRadius * 1.45}
              height={nodeRadius * 1.45}
              rx="2"
              transform="rotate(45)"
              fill={palette.nodeFill}
              stroke={selected ? palette.nodeFocus : color}
              strokeWidth={selected ? 1.6 : 1}
              filter={showGlow ? 'url(#netmap-soft-glow)' : undefined}
            />
            <g transform="scale(.62)">
              <NodeGlyph type={node.type} color={color} />
            </g>
          </>
        )}
        {node.vulnCount > 0 && (
          <g transform={`translate(${nodeRadius + 2} ${-nodeRadius - 2})`}>
            <circle r="7.5" fill={palette.badgeFill} stroke={palette.badgeText} strokeWidth=".9" />
            <text
              className="font-mono"
              dominantBaseline="central"
              fill={palette.badgeText}
              fontSize={APP_SUPPORTING_FONT_SIZE_PX}
              fontWeight="700"
              textAnchor="middle"
            >
              {node.vulnCount}
            </text>
          </g>
        )}
        {canExpand && (
          <g
            transform={`translate(${nodeRadius + 4} ${nodeRadius + 1})`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpand(node.id);
            }}
            className="cursor-pointer"
          >
            <rect
              x="-9"
              y="-5.5"
              width="18"
              height="11"
              rx="5.5"
              fill={palette.chrome}
              stroke={palette.edgeLink}
              strokeWidth=".75"
            />
            <text
              className="font-mono select-none"
              fill={palette.edgeLink}
              fontSize="7"
              fontWeight="600"
              textAnchor="middle"
              dominantBaseline="central"
            >
              {expanded ? `-${childCount}` : `+${childCount}`}
            </text>
          </g>
        )}
        {showLabels && (
          <text
            data-presentation-sensitive
            className="font-mono select-none"
            y={nodeRadius + 14}
            fill={selected ? palette.nodeFocus : palette.nodeLabel}
            fontSize={isPrimaryNode ? APP_FONT_SIZE_PX : 9.5}
            fontWeight="600"
            letterSpacing=".6"
            textAnchor="middle"
          >
            {truncateSvgText(node.label.toUpperCase(), dense ? 24 : 20)}
          </text>
        )}
        {showLabels && showSecondaryLabel && (
          <text
            data-presentation-sensitive
            className="font-mono select-none"
            y={nodeRadius + 26}
            fill={palette.nodeSecondaryLabel}
            fontSize={APP_SUPPORTING_FONT_SIZE_PX}
            textAnchor="middle"
          >
            {truncateSvgText(secondaryLabel, 24)}
          </text>
        )}
        {showLabels && node.scopeAnnotation && (
          <text
            className="font-mono select-none"
            y={nodeRadius + (showSecondaryLabel ? 37 : 26)}
            fill={node.scopeAnnotation === 'authorized' ? palette.edgeLink : palette.badgeText}
            fontSize={8}
            fontWeight="600"
            letterSpacing=".5"
            textAnchor="middle"
          >
            {node.scopeAnnotation === 'authorized' ? 'IN SCOPE' : 'EXCLUDED'}
          </text>
        )}
      </g>
    </g>
  );
});

function NodeGlyph({ type, color }: { type: GraphNode['type']; color: string }) {
  if (type === 'local') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <rect x="-8" y="-6" width="16" height="11" rx="1.5" />
        <path d="M-4 8H4M0 5v3M-5-2h10" />
      </g>
    );
  }

  if (type === 'domain') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <circle r="7" />
        <path d="M-7 0H7M0-7c3 3.5 3 10.5 0 14M0-7c-3 3.5-3 10.5 0 14" />
      </g>
    );
  }

  if (type === 'webapp') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <rect x="-8" y="-6" width="16" height="12" rx="1.5" />
        <path d="M-8-2H8M-5-4h.01M-2-4h.01M1-4h.01M-4 1h8M-4 4h5" />
      </g>
    );
  }

  if (type === 'api') {
    return <path d="M-3-7c-4 0-4 3-4 5v1c0 2-1 3-3 3 2 0 3 1 3 3v1c0 2 0 5 4 5M3-7c4 0 4 3 4 5v1c0 2 1 3 3 3-2 0-3 1-3 3v1c0 2 0 5-4 5" fill="none" stroke={color} strokeWidth="1" />;
  }

  if (type === 'endpoint') {
    return <path d="M-8-5h16v10H-8zM-5-2h4M-5 1h7" fill="none" stroke={color} strokeWidth=".9" />;
  }

  if (type === 'parameter') {
    return <path d="M-8-4h10M-8 1h16M5-7v6M-3-1v6" fill="none" stroke={color} strokeWidth="1" />;
  }

  if (type === 'port') {
    return <path d="M-7-6h14v12H-7zM-3-2h6v4H-3zM-5 6v3M0 6v3M5 6v3" fill="none" stroke={color} strokeWidth=".9" />;
  }

  if (type === 'certificate') {
    return <path d="M-6-7h12v10H-6zM-3-3h6M-3 0h4M-3 3l-2 6 5-2 5 2-2-6" fill="none" stroke={color} strokeWidth=".9" />;
  }

  if (type === 'identity') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <circle cy="-4" r="3" /><path d="M-7 7c1-5 3-7 7-7s6 2 7 7" />
      </g>
    );
  }

  if (type === 'service') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <circle r="4" /><circle r="7" strokeDasharray="2 2" /><path d="M0-4V4M-4 0H4" />
      </g>
    );
  }

  if (type === 'subnet') {
    return (
      <g fill="none" stroke={color} strokeWidth=".9">
        <circle cx="-6" cy="4" r="2.5" />
        <circle cx="6" cy="4" r="2.5" />
        <circle cy="-5" r="2.5" />
        <path d="m-4-3 2 1M4-3 2-2M-3.5 4h7" />
      </g>
    );
  }

  return (
    <g fill="none" stroke={color} strokeWidth=".9">
      <rect x="-7" y="-6" width="14" height="5" rx="1" />
      <rect x="-7" y="2" width="14" height="5" rx="1" />
      <path d="M-4-3.5h.01M-4 4.5h.01M0-3.5h4M0 4.5h4" />
    </g>
  );
}

function MapControl({
  label,
  icon,
  onClick,
}: {
  label: string;
  icon: 'zoom-in' | 'zoom-out' | 'fit' | 'close';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="inline-flex h-6 w-6 items-center justify-center rounded-[6px] border border-transparent text-text-muted transition-colors hover:bg-raised hover:text-text-primary select-none"
    >
      <Icon name={icon} size={13} />
    </button>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function toGraphPoint(
  clientX: number,
  clientY: number,
  svg: SVGSVGElement,
  view: GraphViewTransform,
): Point {
  const bounds = svg.getBoundingClientRect();
  return {
    x: (clientX - bounds.left - view.x) / view.scale,
    y: (clientY - bounds.top - view.y) / view.scale,
  };
}

function clampNodePosition(point: Point, viewport: { width: number; height: number }): Point {
  return {
    x: clamp(point.x, 38, Math.max(38, viewport.width - 38)),
    y: clamp(point.y, 34, Math.max(34, viewport.height - 42)),
  };
}
