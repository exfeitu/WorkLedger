"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { EventItem, TodoItem } from "@/types";
import type { TimelineMode } from "@/lib/storage";
import { TimelineDetailPanel, type TimelineSelection } from "./timeline-detail-panel";
import { TimelinePopover } from "./timeline-popover";
import { PRIORITY_COLORS, PRIORITY_LABEL } from "@/lib/timeline-adaptive";
import {
  GEAR_BASE_PPH,
  GEAR_CORE_END_H,
  GEAR_CORE_START_H,
  GEAR_DAY_MS,
  GEAR_HOUR_MS,
  GEAR_MAX_PPH,
  GEAR_MIN_PPH,
  buildGearEntries,
  buildGearWaveHeatmap,
  collectOccupiedNights,
  getGearLodTier,
  isNightFoldActive,
  isNightFolded,
  layoutGearSwimlanes,
  msToWorldPx,
  startOfLocalDayMs,
  worldPxToMs,
  type GearOverflowGroup,
  type GearTimelineEntry,
  type GearWaveCluster,
  type NightFoldConfig,
} from "@/lib/gear-timeline-layout";

type FilterMode = "all" | "todo" | "event";

type Props = {
  events: EventItem[];
  todos?: TodoItem[];
  onEventClick?: (event: EventItem) => void;
  onTodoClick?: (todo: TodoItem) => void;
  onMoveEvent?: (event: EventItem, newStartMs: number, newEndMs: number) => void;
  onMoveTodo?: (todo: TodoItem, newStartMs: number, newEndMs: number) => void;
  onCompleteTodo?: (todo: TodoItem) => void;
  onDeleteEvent?: (id: string) => void;
  onDeleteTodo?: (id: string) => void;
  onQuickCreateAt?: (startMs: number, kind: "event" | "todo") => void;
  headerLeft?: ReactNode;
  canUndo?: boolean;
  onUndo?: () => void;
  timelineMode?: TimelineMode;
  onChangeTimelineMode?: (mode: TimelineMode) => void;
};

type TooltipState = { entry: GearTimelineEntry; x: number; y: number } | null;
type WaveHoverState = { cluster: GearWaveCluster; left: number; top: number } | null;
type OverflowPopState = { group: GearOverflowGroup; left: number; top: number } | null;
type QuickMenuState =
  | { kind: "entry"; entry: GearTimelineEntry; left: number; top: number }
  | { kind: "canvas"; targetMs: number; left: number; top: number }
  | null;

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function fmtClock(ms: number) {
  const d = new Date(ms);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function fmtDateShort(ms: number) {
  const d = new Date(ms);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`;
}

function fmtDuration(ms: number) {
  const mins = Math.max(1, Math.round(ms / 60_000));
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `${h}h` : `${h}h${m}m`;
}

export function GearTimeline({
  events,
  todos = [],
  onEventClick,
  onTodoClick,
  onMoveEvent,
  onMoveTodo,
  onCompleteTodo,
  onDeleteEvent,
  onDeleteTodo,
  onQuickCreateAt,
  headerLeft,
  canUndo,
  onUndo,
  timelineMode = "gear",
  onChangeTimelineMode,
}: Props) {
  const [now, setNow] = useState(() => Date.now());
  const todayStartMs = useMemo(() => startOfLocalDayMs(now), [now]);

  const [pxPerHour, setPxPerHour] = useState(GEAR_BASE_PPH);
  const [viewStartMs, setViewStartMs] = useState(() => startOfLocalDayMs(Date.now()) + GEAR_CORE_START_H * GEAR_HOUR_MS);
  const [filterMode, setFilterMode] = useState<FilterMode>("all");
  const [nightFoldEnabled, setNightFoldEnabled] = useState(true);
  const [expandedNights, setExpandedNights] = useState<Set<number>>(() => new Set());
  const [selection, setSelection] = useState<TimelineSelection>(null);
  const [isVertical, setIsVertical] = useState(false);
  const [axisSize, setAxisSize] = useState(960);
  const [crossWidth, setCrossWidth] = useState(320);
  const [isPanning, setIsPanning] = useState(false);
  const [cursorGuide, setCursorGuide] = useState<{ pos: number; label: string } | null>(null);
  const [tooltip, setTooltip] = useState<TooltipState>(null);
  const [waveHover, setWaveHover] = useState<WaveHoverState>(null);
  const [overflowPop, setOverflowPop] = useState<OverflowPopState>(null);
  const [quickMenu, setQuickMenu] = useState<QuickMenuState>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [liftedDrag, setLiftedDrag] = useState<{ entryId: string; startMs: number; endMs: number } | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const overflowCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickId = useRef<string | null>(null);
  const stickyBubbleRef = useRef<Map<string, { direction: "down" | "up"; band: number; alignIdx: number }>>(new Map());

  // Tick current time every 30s
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  // Responsive viewport & orientation observer (< 768px switches to vertical timeline)
  useEffect(() => {
    const updateViewport = () => {
      const mobile = window.innerWidth < 768;
      setIsVertical(mobile);
      const el = canvasRef.current;
      if (el) {
        setAxisSize(Math.max(260, mobile ? el.clientHeight : el.clientWidth));
        setCrossWidth(Math.max(180, el.clientWidth));
      }
    };
    updateViewport();
    const el = canvasRef.current;
    const ro = el ? new ResizeObserver(updateViewport) : null;
    if (el && ro) ro.observe(el);
    window.addEventListener("resize", updateViewport);
    return () => {
      ro?.disconnect();
      window.removeEventListener("resize", updateViewport);
    };
  }, []);

  const { entries, unscheduledTodos } = useMemo(() => buildGearEntries(events, todos), [events, todos]);
  const occupiedNights = useMemo(() => collectOccupiedNights(entries, todayStartMs), [entries, todayStartMs]);

  const foldConfig = useMemo<NightFoldConfig>(() => ({
    todayStartMs,
    pxPerHour,
    nightFoldEnabled,
    nightFoldPx: isVertical ? 24 : 30,
    expandedNights,
    occupiedNights,
  }), [todayStartMs, pxPerHour, nightFoldEnabled, isVertical, expandedNights, occupiedNights]);

  const foldActive = isNightFoldActive(foldConfig);
  const viewStartWorldPx = useMemo(() => msToWorldPx(viewStartMs, foldConfig), [viewStartMs, foldConfig]);
  const viewEndMs = useMemo(() => worldPxToMs(viewStartWorldPx + axisSize, foldConfig), [viewStartWorldPx, axisSize, foldConfig]);

  const msToPos = useCallback((ms: number) => msToWorldPx(ms, foldConfig) - viewStartWorldPx, [foldConfig, viewStartWorldPx]);
  const posToMs = useCallback((pos: number) => worldPxToMs(viewStartWorldPx + pos, foldConfig), [foldConfig, viewStartWorldPx]);

  // Keep refs to latest coordinate helpers for non-passive wheel listeners
  const stateRef = useRef({ pxPerHour, viewStartMs, foldConfig, axisSize, isVertical, viewStartWorldPx });
  useEffect(() => {
    stateRef.current = { pxPerHour, viewStartMs, foldConfig, axisSize, isVertical, viewStartWorldPx };
  }, [pxPerHour, viewStartMs, foldConfig, axisSize, isVertical, viewStartWorldPx]);

  const zoomAtPos = useCallback((anchorPos: number, factor: number) => {
    const cur = stateRef.current;
    const anchorMs = worldPxToMs(cur.viewStartWorldPx + anchorPos, cur.foldConfig);
    const nextPph = Math.max(GEAR_MIN_PPH, Math.min(GEAR_MAX_PPH, cur.pxPerHour * factor));
    const nextCfg: NightFoldConfig = { ...cur.foldConfig, pxPerHour: nextPph };
    const nextViewStartMs = worldPxToMs(msToWorldPx(anchorMs, nextCfg) - anchorPos, nextCfg);
    setPxPerHour(nextPph);
    setViewStartMs(nextViewStartMs);
  }, []);

  const panByPx = useCallback((deltaPx: number) => {
    const cur = stateRef.current;
    setViewStartMs(worldPxToMs(cur.viewStartWorldPx + deltaPx, cur.foldConfig));
  }, []);

  // Non-passive wheel listener on both ruler and canvas
  useEffect(() => {
    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      const el = canvasRef.current;
      if (!el) return;
      const cur = stateRef.current;
      const rect = el.getBoundingClientRect();
      const rawPos = cur.isVertical ? (ev.clientY - rect.top) : (ev.clientX - rect.left);
      const anchorPos = Math.max(0, Math.min(cur.axisSize, rawPos));

      if (ev.shiftKey || (!cur.isVertical && Math.abs(ev.deltaX) > Math.abs(ev.deltaY))) {
        const delta = Math.abs(ev.deltaX) > Math.abs(ev.deltaY) ? ev.deltaX : ev.deltaY;
        panByPx(delta);
        return;
      }

      const normalizedDelta = ev.deltaY * (ev.deltaMode === 1 ? 16 : 1);
      const factor = Math.exp(-normalizedDelta * 0.0018);
      zoomAtPos(anchorPos, factor);
    };

    const canvasEl = canvasRef.current;
    const rulerEl = rulerRef.current;
    canvasEl?.addEventListener("wheel", onWheel, { passive: false });
    rulerEl?.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvasEl?.removeEventListener("wheel", onWheel);
      rulerEl?.removeEventListener("wheel", onWheel);
    };
  }, [zoomAtPos, panByPx]);

  // Dismiss menus on Escape or outside click
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setSelection(null);
        setQuickMenu(null);
        setOverflowPop(null);
        setMoreMenuOpen(false);
      }
    };
    const onGlobalClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.closest(".gt-quick-menu")) setQuickMenu(null);
      if (!target?.closest(".gt-overflow-pop, .gt-overflow-btn")) setOverflowPop(null);
      if (!target?.closest(".gt-more-wrap")) setMoreMenuOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onGlobalClick);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onGlobalClick);
    };
  }, []);

  const toggleNight = useCallback((dayIdx: number) => {
    setExpandedNights(prev => {
      const next = new Set(prev);
      if (next.has(dayIdx)) next.delete(dayIdx);
      else next.add(dayIdx);
      return next;
    });
  }, []);

  const cancelOverflowClose = useCallback(() => {
    if (overflowCloseTimer.current) {
      clearTimeout(overflowCloseTimer.current);
      overflowCloseTimer.current = null;
    }
  }, []);

  const scheduleOverflowClose = useCallback(() => {
    cancelOverflowClose();
    overflowCloseTimer.current = setTimeout(() => {
      setOverflowPop(null);
      overflowCloseTimer.current = null;
    }, 180);
  }, [cancelOverflowClose]);

  const openOverflow = useCallback((group: GearOverflowGroup, anchor: HTMLElement) => {
    cancelOverflowClose();
    const rect = anchor.getBoundingClientRect();
    const estH = Math.min(280, 48 + group.entries.length * 56);
    const left = Math.max(10, Math.min(window.innerWidth - 284, rect.left + rect.width / 2 - 135));
    const top = (window.innerHeight - rect.bottom - 10) >= estH
      ? rect.bottom + 6
      : Math.max(10, rect.top - estH - 6);
    setOverflowPop({ group, left, top });
  }, [cancelOverflowClose]);

  const selectEntry = useCallback((entry: GearTimelineEntry) => {
    setQuickMenu(null);
    setOverflowPop(null);
    if (entry.kind === "event" && entry.event) {
      setSelection({ kind: "event", id: entry.event.id });
    } else if (entry.kind === "todo" && entry.todo) {
      setSelection({ kind: "todo", id: entry.todo.id });
    }
  }, []);

  const editEntry = useCallback((entry: GearTimelineEntry) => {
    setQuickMenu(null);
    setOverflowPop(null);
    if (entry.kind === "event" && entry.event) onEventClick?.(entry.event);
    else if (entry.kind === "todo" && entry.todo) onTodoClick?.(entry.todo);
  }, [onEventClick, onTodoClick]);

  // Visible entries (applying liftedDrag live position if dragging)
  const filteredEntries = useMemo(() => {
    return entries
      .filter(e => filterMode === "all" || e.kind === filterMode)
      .map(e => (liftedDrag && liftedDrag.entryId === e.id ? { ...e, startMs: liftedDrag.startMs, endMs: liftedDrag.endMs } : e));
  }, [entries, filterMode, liftedDrag]);

  const multiDayEntries = useMemo(() => {
    return filteredEntries
      .filter(e => e.isMultiDay && e.endMs > viewStartMs && e.startMs < viewEndMs)
      .sort((a, b) => a.startMs - b.startMs);
  }, [filteredEntries, viewStartMs, viewEndMs]);

  const visibleIntraday = useMemo(() => {
    return filteredEntries.filter(e => !e.isMultiDay && e.endMs > viewStartMs && e.startMs < viewEndMs);
  }, [filteredEntries, viewStartMs, viewEndMs]);

  const intradayEntries = useMemo(() => {
    return filteredEntries.filter(e => !e.isMultiDay);
  }, [filteredEntries]);

  const waveHeatmap = useMemo(() => {
    if (isVertical) return null;
    return buildGearWaveHeatmap(intradayEntries, axisSize, 34, pxPerHour, msToPos);
  }, [isVertical, intradayEntries, axisSize, pxPerHour, msToPos]);

  const focusWaveCluster = useCallback((cluster: GearWaveCluster) => {
    const centerMs = (cluster.startMs + cluster.endMs) / 2;
    const spanHours = Math.max(1.2, (cluster.endMs - cluster.startMs) / GEAR_HOUR_MS);
    const fitPph = (axisSize * 0.52) / spanHours;
    const targetPph = Math.max(
      GEAR_MIN_PPH,
      Math.min(160, pxPerHour < 52 ? Math.max(56, fitPph) : Math.max(pxPerHour, Math.min(120, fitPph))),
    );
    const nextCfg: NightFoldConfig = { ...foldConfig, pxPerHour: targetPph };
    setPxPerHour(targetPph);
    setViewStartMs(worldPxToMs(msToWorldPx(centerMs, nextCfg) - axisSize / 2, nextCfg));
    setWaveHover(null);
    if (cluster.entries[0]) {
      selectEntry(cluster.entries[0]);
    }
  }, [axisSize, foldConfig, pxPerHour, selectEntry]);

  const maxLanes = isVertical ? 2 : 3;
  // Compute swimlanes on ALL intraday entries (independent of viewStartMs) so panning never
  // shifts lanes or causes expanded bubbles to jump/disappear.
  const {
    placed: allPlaced,
    overflowGroups: allOverflowGroups,
    usedLanes,
    overflowCount,
  } = useMemo(
    () => layoutGearSwimlanes(intradayEntries, maxLanes, { pxPerHour, vertical: isVertical, minGapPx: 6 }),
    [intradayEntries, maxLanes, pxPerHour, isVertical],
  );

  const placed = useMemo(() => {
    return allPlaced.filter(({ entry }) => entry.endMs > viewStartMs && entry.startMs < viewEndMs);
  }, [allPlaced, viewStartMs, viewEndMs]);

  const overflowGroups = useMemo(() => {
    return allOverflowGroups.filter(g => g.endMs > viewStartMs && g.startMs < viewEndMs);
  }, [allOverflowGroups, viewStartMs, viewEndMs]);

  // 桌面横向画布保持统一固定高度，避免跨天平移或有无卡片时页面上下跳动；
  // 卡片自身仍按并发数封顶高度（单卡 156px / 双卡 134px / 三卡 106px），不强行撑满空白区域。
  const laneGap = isVertical ? 8 : 10;
  const topPad = 14;
  const horizontalCanvasHeight = isVertical ? 460 : 386;
  const totalTrackH = 330;

  // Visible day indices for ruler & grid rendering
  const originMs = todayStartMs + GEAR_CORE_START_H * GEAR_HOUR_MS;
  const minDayIdx = Math.floor((viewStartMs - originMs) / GEAR_DAY_MS) - 1;
  const maxDayIdx = Math.floor((viewEndMs - originMs) / GEAR_DAY_MS) + 1;

  // Dynamic gear tick cadence (NO 15-minute lines per user preference!)
  const tickSpec = useMemo(() => {
    if (pxPerHour >= 64) return { minor: 30 * 60_000, medium: 30 * 60_000, major: GEAR_HOUR_MS, fmt: "clock" as const };
    if (pxPerHour >= 28) return { minor: GEAR_HOUR_MS, medium: GEAR_HOUR_MS, major: 2 * GEAR_HOUR_MS, fmt: "clock" as const };
    if (pxPerHour >= 12) return { minor: GEAR_HOUR_MS, medium: 3 * GEAR_HOUR_MS, major: 6 * GEAR_HOUR_MS, fmt: "clock" as const };
    if (pxPerHour >= 4.5) return { minor: 6 * GEAR_HOUR_MS, medium: 12 * GEAR_HOUR_MS, major: GEAR_DAY_MS, fmt: "day" as const };
    return { minor: 12 * GEAR_HOUR_MS, medium: GEAR_DAY_MS, major: 3 * GEAR_DAY_MS, fmt: "day" as const };
  }, [pxPerHour]);

  // Pan & empty-canvas click / long-press handler
  const startBackgroundPan = useCallback((ev: React.PointerEvent<HTMLDivElement>, allowCanvasLongPress: boolean) => {
    if (ev.button !== 0) return;
    const target = ev.target as HTMLElement;
    if (target.closest(".gt-card, .gt-overflow-btn, .gt-ruler-night, .gt-canvas-night, button")) return;

    setQuickMenu(null);
    setOverflowPop(null);

    const startX = ev.clientX;
    const startY = ev.clientY;
    const cur = stateRef.current;
    const originWorldPx = cur.viewStartWorldPx;
    let moved = false;
    let longPressed = false;
    let lpTimer: ReturnType<typeof setTimeout> | null = null;

    setIsPanning(true);

    if (allowCanvasLongPress && canvasRef.current) {
      const rect = canvasRef.current.getBoundingClientRect();
      const pos = cur.isVertical ? (ev.clientY - rect.top) : (ev.clientX - rect.left);
      const targetMs = Math.floor(worldPxToMs(originWorldPx + pos, cur.foldConfig) / 60_000) * 60_000;
      const cx = ev.clientX;
      const cy = ev.clientY;
      lpTimer = setTimeout(() => {
        if (!moved) {
          longPressed = true;
          setIsPanning(false);
          setQuickMenu({ kind: "canvas", targetMs, left: cx, top: cy });
        }
      }, 340);
    }

    const onMove = (moveEv: PointerEvent) => {
      if (Math.hypot(moveEv.clientX - startX, moveEv.clientY - startY) > 6) {
        moved = true;
        if (lpTimer) {
          clearTimeout(lpTimer);
          lpTimer = null;
        }
      }
      if (longPressed) return;
      const delta = cur.isVertical ? (moveEv.clientY - startY) : (moveEv.clientX - startX);
      setViewStartMs(worldPxToMs(originWorldPx - delta, cur.foldConfig));
    };

    const onUp = () => {
      if (lpTimer) clearTimeout(lpTimer);
      setIsPanning(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (!moved && !longPressed) {
        setSelection(null);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, []);

  // Card Long-Press (300ms): lift & drag along timeline (1-minute free precision) OR release for quick menu
  const handleCardPointerDown = useCallback((ev: React.PointerEvent<HTMLDivElement>, entry: GearTimelineEntry) => {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    setQuickMenu(null);

    const downX = ev.clientX;
    const downY = ev.clientY;
    const cur = stateRef.current;
    const origStart = entry.startMs;
    const origDur = entry.endMs - entry.startMs;
    const origWorldPx = msToWorldPx(origStart, cur.foldConfig);
    let lifted = false;
    let dragged = false;
    let latestStart = origStart;

    const timer = setTimeout(() => {
      lifted = true;
      suppressClickId.current = entry.id;
      setTooltip(null);
      setLiftedDrag({ entryId: entry.id, startMs: origStart, endMs: origStart + origDur });
    }, 300);

    const onMove = (moveEv: PointerEvent) => {
      const dist = Math.hypot(moveEv.clientX - downX, moveEv.clientY - downY);
      if (!lifted) {
        if (dist > 6) clearTimeout(timer);
        return;
      }
      if (dist > 6) dragged = true;
      const deltaAxis = cur.isVertical ? (moveEv.clientY - downY) : (moveEv.clientX - downX);
      const rawMs = worldPxToMs(origWorldPx + deltaAxis, cur.foldConfig);
      // Free 1-minute precision (no 15-minute snapping)
      latestStart = Math.round(rawMs / 60_000) * 60_000;
      setLiftedDrag({ entryId: entry.id, startMs: latestStart, endMs: latestStart + origDur });
    };

    const onUp = (upEv: PointerEvent) => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);

      if (lifted) {
        setLiftedDrag(null);
        if (dragged) {
          if (entry.kind === "event" && entry.event) onMoveEvent?.(entry.event, latestStart, latestStart + origDur);
          else if (entry.kind === "todo" && entry.todo) onMoveTodo?.(entry.todo, latestStart, latestStart + origDur);
        } else {
          setQuickMenu({ kind: "entry", entry, left: upEv.clientX, top: upEv.clientY });
        }
        setTimeout(() => {
          if (suppressClickId.current === entry.id) suppressClickId.current = null;
        }, 80);
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }, [onMoveEvent, onMoveTodo]);

  // 2-finger pinch zoom on touch
  const pinchDistRef = useRef<number | null>(null);
  const handleTouchStart = useCallback((ev: React.TouchEvent<HTMLDivElement>) => {
    if (ev.touches.length === 2) {
      pinchDistRef.current = Math.hypot(
        ev.touches[0].clientX - ev.touches[1].clientX,
        ev.touches[0].clientY - ev.touches[1].clientY,
      );
    }
  }, []);
  const handleTouchMove = useCallback((ev: React.TouchEvent<HTMLDivElement>) => {
    if (ev.touches.length === 2 && pinchDistRef.current !== null && canvasRef.current) {
      const nextDist = Math.hypot(
        ev.touches[0].clientX - ev.touches[1].clientX,
        ev.touches[0].clientY - ev.touches[1].clientY,
      );
      const rect = canvasRef.current.getBoundingClientRect();
      const mid = isVertical
        ? ((ev.touches[0].clientY + ev.touches[1].clientY) / 2) - rect.top
        : ((ev.touches[0].clientX + ev.touches[1].clientX) / 2) - rect.left;
      zoomAtPos(mid, nextDist / pinchDistRef.current);
      pinchDistRef.current = nextDist;
    }
  }, [isVertical, zoomAtPos]);

  const handleCursorMove = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pos = isVertical ? (ev.clientY - rect.top) : (ev.clientX - rect.left);
    if (pos < 0 || pos > axisSize) {
      setCursorGuide(null);
      return;
    }
    const t = posToMs(pos);
    setCursorGuide({ pos, label: pxPerHour >= 12 ? fmtClock(t) : fmtDateShort(t) });
  }, [isVertical, axisSize, posToMs, pxPerHour]);

  const handleCanvasDoubleClick = useCallback((ev: React.MouseEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement;
    if (target.closest(".gt-card, .gt-overflow-btn, .gt-canvas-night")) return;
    const el = canvasRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const pos = isVertical ? (ev.clientY - rect.top) : (ev.clientX - rect.left);
    const clickedMs = Math.floor(posToMs(pos) / 60_000) * 60_000;
    onQuickCreateAt?.(clickedMs, clickedMs < now ? "event" : "todo");
  }, [isVertical, posToMs, now, onQuickCreateAt]);

  const jumpToNow = useCallback(() => {
    const nextPph = isVertical ? 72 : GEAR_BASE_PPH;
    const nextCfg: NightFoldConfig = { ...foldConfig, pxPerHour: nextPph };
    setPxPerHour(nextPph);
    setViewStartMs(worldPxToMs(msToWorldPx(now, nextCfg) - axisSize * 0.45, nextCfg));
  }, [isVertical, foldConfig, now, axisSize]);

  const applyPresetHours = useCallback((targetHours: number) => {
    const centerMs = posToMs(axisSize / 2);
    const nextPph = Math.max(GEAR_MIN_PPH, Math.min(GEAR_MAX_PPH, axisSize / targetHours));
    const nextCfg: NightFoldConfig = { ...foldConfig, pxPerHour: nextPph };
    setPxPerHour(nextPph);
    setViewStartMs(worldPxToMs(msToWorldPx(centerMs, nextCfg) - axisSize / 2, nextCfg));
  }, [posToMs, axisSize, foldConfig]);

  const totalSpanHours = (viewEndMs - viewStartMs) / GEAR_HOUR_MS;
  const nowPos = msToPos(now);
  const showDetail = selection !== null && (
    selection.kind === "todo" ? todos.some(t => t.id === selection.id) : events.some(e => e.id === selection.id)
  );

  // Build ruler ticks & date headers
  const dayHeaders: { key: string; left: number; width: number; label: string; isToday: boolean }[] = [];
  if (!isVertical) {
    for (let k = minDayIdx; k <= maxDayIdx; k++) {
      const dayStart = todayStartMs + k * GEAR_DAY_MS;
      const segStart = foldActive ? (dayStart + GEAR_CORE_START_H * GEAR_HOUR_MS) : dayStart;
      const segEnd = foldActive ? (dayStart + GEAR_CORE_END_H * GEAR_HOUR_MS) : (dayStart + GEAR_DAY_MS);
      const p1 = msToPos(segStart);
      const p2 = msToPos(segEnd);
      if (p2 < 0 || p1 > axisSize) continue;
      const left = Math.max(0, p1);
      const width = Math.min(axisSize, p2) - left;
      const d = new Date(dayStart);
      const label = (p2 - p1) >= 92
        ? `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}${k === 0 ? " · 今天" : ""}`
        : (p2 - p1) >= 44 ? `${d.getMonth() + 1}/${d.getDate()}` : `${d.getDate()}`;
      dayHeaders.push({ key: "dh-" + k, left, width, label, isToday: k === 0 });
    }
  }

  // Ruler teeth + night seams
  const rulerTeeth: { key: string; pos: number; level: "major" | "medium"; label?: string }[] = [];
  const verticalDayTags: { key: string; pos: number; label: string }[] = [];
  const nightSeams: { dayIdx: number; startPos: number; spanPx: number; folded: boolean; manuallyExpanded: boolean }[] = [];
  let lastLabelEnd = -100;
  const minLabelGap = isVertical ? 24 : 36;

  if (foldActive) {
    for (let k = minDayIdx; k <= maxDayIdx; k++) {
      const dayCoreStart = originMs + k * GEAR_DAY_MS;
      const dayCoreEnd = dayCoreStart + 12 * GEAR_HOUR_MS;
      const nightEnd = dayCoreEnd + 12 * GEAR_HOUR_MS;
      const d1 = msToPos(dayCoreStart);
      const d2 = msToPos(dayCoreEnd);

      if (d2 >= -12 && d1 <= axisSize + 12) {
        if (isVertical && d1 >= 4 && d1 <= axisSize - 18) {
          const dt = new Date(todayStartMs + k * GEAR_DAY_MS);
          verticalDayTags.push({ key: "vdt-" + k, pos: d1 + 2, label: `${dt.getMonth() + 1}/${dt.getDate()}` });
          lastLabelEnd = Math.max(lastLabelEnd, d1 + 20);
        }
        for (let t = dayCoreStart; t <= dayCoreEnd; t += tickSpec.minor) {
          const pos = msToPos(t);
          if (pos < -10 || pos > axisSize + 10) continue;
          const off = t - startOfLocalDayMs(t);
          const level = off % tickSpec.major === 0 ? "major" : "medium";
          let label: string | undefined;
          if (level === "major" && pos > lastLabelEnd + minLabelGap && pos < d2 - 14) {
            label = fmtClock(t);
            lastLabelEnd = pos + (isVertical ? 14 : 32);
          }
          rulerTeeth.push({ key: "t-" + t, pos, level, label });
        }
      }

      const n1 = msToPos(dayCoreEnd);
      const n2 = msToPos(nightEnd);
      if (n2 >= -12 && n1 <= axisSize + 12) {
        const folded = isNightFolded(k, foldConfig);
        nightSeams.push({
          dayIdx: k,
          startPos: n1,
          spanPx: Math.max(16, n2 - n1),
          folded,
          manuallyExpanded: expandedNights.has(k) && !occupiedNights.has(k),
        });
        if (folded) {
          lastLabelEnd = Math.max(lastLabelEnd, n2);
        } else {
          for (let t = dayCoreEnd + tickSpec.minor; t < nightEnd; t += tickSpec.minor) {
            const pos = msToPos(t);
            if (pos < -10 || pos > axisSize + 10) continue;
            const off = t - startOfLocalDayMs(t);
            const level = off % tickSpec.major === 0 ? "major" : "medium";
            let label: string | undefined;
            if (level === "major" && pos > lastLabelEnd + minLabelGap) {
              label = fmtClock(t);
              lastLabelEnd = pos + (isVertical ? 14 : 32);
            }
            rulerTeeth.push({ key: "nt-" + t, pos, level, label });
          }
        }
      }
    }
  } else {
    const startTick = Math.floor(viewStartMs / tickSpec.minor) * tickSpec.minor;
    for (let t = startTick; t <= viewEndMs + tickSpec.minor; t += tickSpec.minor) {
      const pos = msToPos(t);
      if (pos < -12 || pos > axisSize + 12) continue;
      const off = t - startOfLocalDayMs(t);
      const level = (tickSpec.major >= GEAR_DAY_MS ? (off === 0) : (off % tickSpec.major === 0)) ? "major" : "medium";
      if (isVertical && off === 0 && pos >= 8 && pos <= axisSize - 16) {
        const d = new Date(t);
        verticalDayTags.push({ key: "vdt-" + t, pos: pos + 3, label: `${d.getMonth() + 1}/${d.getDate()}` });
        lastLabelEnd = pos + 22;
        rulerTeeth.push({ key: "lt-" + t, pos, level: "major" });
        continue;
      }
      let label: string | undefined;
      if (level === "major" && pos > lastLabelEnd + minLabelGap) {
        label = tickSpec.fmt === "clock" ? fmtClock(t) : `${new Date(t).getMonth() + 1}/${new Date(t).getDate()}`;
        lastLabelEnd = pos + (isVertical ? 14 : 32);
      }
      rulerTeeth.push({ key: "lt-" + t, pos, level, label });
    }
  }

  const midDayMs = startOfLocalDayMs(posToMs(axisSize / 2));

  // World-space stable layout for refined liquid-neck bubbles (independent of viewStartMs,
  // with sticky placement memory across wheel zoom so bubbles never flicker or vanish while moving).
  type Box2D = { left: number; right: number; top: number; bottom: number };
  type FlaredShortCard = {
    entry: GearTimelineEntry;
    direction: "down" | "up";
    worldLeft: number;
    svgTop: number;
    svgWidth: number;
    svgHeight: number;
    pathD: string;
    contentLeft: number;
    contentTop: number;
    contentWidth: number;
    contentHeight: number;
    strokeColor: string;
    isDashed: boolean;
  };

  const { flaredCardIds, allFlaredCards } = useMemo(() => {
    const ids = new Set<string>();
    const cards: FlaredShortCard[] = [];
    if (isVertical) return { flaredCardIds: ids, allFlaredCards: cards };

    const pad = 8;
    const intersects = (a: Box2D, b: Box2D) =>
      a.left < b.right + pad && a.right + pad > b.left && a.top < b.bottom + pad && a.bottom + pad > b.top;

    // 1) Record world-space 2D bounding boxes of all regular cards & overflow pills
    const occupiedBoxes: Box2D[] = [];
    for (const group of allOverflowGroups) {
      const ovLeft = msToWorldPx(group.startMs, foldConfig);
      occupiedBoxes.push({
        left: ovLeft,
        right: ovLeft + 96,
        top: topPad + totalTrackH + 4,
        bottom: topPad + totalTrackH + 34,
      });
    }

    const shortCandidates: {
      entry: GearTimelineEntry;
      neckLeft: number;
      neckWidth: number;
      neckTop: number;
      slotH: number;
      laneIdx: number;
    }[] = [];

    for (const { entry, laneIdx, localLanes } of allPlaced) {
      const rawStart = msToWorldPx(entry.startMs, foldConfig);
      const rawEnd = msToWorldPx(entry.endMs, foldConfig);
      const rawSpan = rawEnd - rawStart;
      const lod = getGearLodTier(rawSpan, false);
      const visualSpan = lod === "micro" ? Math.max(6, rawSpan) : Math.max(14, rawSpan - 2);
      const naturalSlotH = (totalTrackH - (localLanes - 1) * laneGap) / localLanes;
      const maxCapH = localLanes === 1 ? 156 : localLanes === 2 ? 134 : 106;
      const slotH = Math.min(maxCapH, naturalSlotH);
      const cardTop = topPad + laneIdx * (slotH + laneGap);

      if (lod === "bar" || lod === "micro") {
        shortCandidates.push({ entry, neckLeft: rawStart, neckWidth: visualSpan, neckTop: cardTop, slotH, laneIdx });
      } else {
        occupiedBoxes.push({ left: rawStart, right: rawStart + visualSpan, top: cardTop, bottom: cardTop + slotH });
      }
    }

    // 2) Refined liquid-neck geometry: sleek 19px total neck+shoulder (8px neck + 11px localized S-curve)
    const bodyH = pxPerHour < 14 ? 76 : 80;
    const flareH = 11;
    const minNeckH = 8;
    const totalBubbleH = bodyH + flareH + minNeckH;
    const canvasMinY = 10;
    const canvasMaxY = horizontalCanvasHeight - 10;

    type BubblePlacement = {
      direction: "down" | "up";
      bodyLeft: number;
      bodyTop: number;
      bodyW: number;
      neckStartY: number;
      neckEndY: number;
      band: number;
      alignIdx: number;
    };

    const placedCenters: { x: number; band: number; direction: "down" | "up"; alignBias: number }[] = [];
    const nextSticky = new Map<string, { direction: "down" | "up"; band: number; alignIdx: number }>();

    const band0Top = canvasMinY;
    const band1Top = Math.round((canvasMinY + canvasMaxY - totalBubbleH) / 2);
    const band2Top = canvasMaxY - totalBubbleH;
    const bandTops = [band0Top, band1Top, band2Top];

    const makeVerticalOpt = (bandIdx: number, direction: "down" | "up") => {
      const topY = bandTops[Math.max(0, Math.min(2, bandIdx))];
      if (direction === "down") {
        return {
          direction: "down" as const,
          neckStartY: topY,
          bodyTop: topY + minNeckH + flareH,
          neckEndY: topY + minNeckH + flareH,
          band: bandIdx,
        };
      }
      return {
        direction: "up" as const,
        bodyTop: topY,
        neckStartY: topY + bodyH,
        neckEndY: topY + totalBubbleH,
        band: bandIdx,
      };
    };

    for (let i = 0; i < shortCandidates.length; i++) {
      const cand = shortCandidates[i];
      const { entry, neckLeft, neckWidth, laneIdx } = cand;
      const neckRight = neckLeft + neckWidth;
      const neckCenter = neckLeft + neckWidth / 2;

      const otherStickBoxes: Box2D[] = [];
      for (let j = 0; j < shortCandidates.length; j++) {
        if (j === i) continue;
        const other = shortCandidates[j];
        if (ids.has(other.entry.id)) continue;
        // Only check nearby sticks within horizontal reach to keep O(N) fast
        if (Math.abs(other.neckLeft - neckLeft) > 260) continue;
        otherStickBoxes.push({
          left: other.neckLeft,
          right: other.neckLeft + other.neckWidth,
          top: other.neckTop,
          bottom: other.neckTop + other.slotH,
        });
      }

      const nearbyPrev = placedCenters.filter(p => Math.abs(p.x - neckCenter) < 230);
      const lastNearby = nearbyPrev.length > 0 ? nearbyPrev[nearbyPrev.length - 1] : null;
      const usedBandsNearby = new Set(nearbyPrev.map(p => p.band));
      const prevChoice = stickyBubbleRef.current.get(entry.id);

      // Prefer sticking to previous band/direction during zoom so bubbles stay rock-solid
      const bandOrder = [0, 1, 2].sort((a, b) => {
        if (prevChoice) {
          const aPrev = a === prevChoice.band ? 0 : 1;
          const bPrev = b === prevChoice.band ? 0 : 1;
          if (aPrev !== bPrev) return aPrev - bPrev;
        }
        const aUsed = usedBandsNearby.has(a) ? 1 : 0;
        const bUsed = usedBandsNearby.has(b) ? 1 : 0;
        if (aUsed !== bUsed) return aUsed - bUsed;
        return Math.abs(a - laneIdx) - Math.abs(b - laneIdx);
      });

      const verticalCandidates: ReturnType<typeof makeVerticalOpt>[] = [];
      for (const bIdx of bandOrder) {
        if (prevChoice && bIdx === prevChoice.band) {
          verticalCandidates.push(makeVerticalOpt(bIdx, prevChoice.direction));
          verticalCandidates.push(makeVerticalOpt(bIdx, prevChoice.direction === "down" ? "up" : "down"));
        } else if (bIdx === 2) {
          verticalCandidates.push(makeVerticalOpt(bIdx, "up"), makeVerticalOpt(bIdx, "down"));
        } else if (bIdx === 0) {
          verticalCandidates.push(makeVerticalOpt(bIdx, "down"), makeVerticalOpt(bIdx, "up"));
        } else {
          const preferUp = lastNearby?.direction === "down";
          verticalCandidates.push(
            makeVerticalOpt(bIdx, preferUp ? "up" : "down"),
            makeVerticalOpt(bIdx, preferUp ? "down" : "up"),
          );
        }
      }

      const widthCandidates = [186, 156, 130];
      let chosen: BubblePlacement | null = null;

      for (const bodyW of widthCandidates) {
        const alignOffsets = [
          neckCenter - bodyW / 2,  // 0: centered
          neckLeft - 18,           // 1: lean right
          neckRight - bodyW + 18,  // 2: lean left
          neckLeft - 8,            // 3: extend right
          neckRight - bodyW + 8,   // 4: extend left
        ];

        const baseAlignOrder =
          lastNearby && lastNearby.alignBias > 0
            ? [2, 0, 4, 1, 3]
            : lastNearby && lastNearby.alignBias < 0
              ? [1, 0, 3, 2, 4]
              : [0, 1, 2, 3, 4];

        const alignOrder = prevChoice
          ? [prevChoice.alignIdx, ...baseAlignOrder.filter(idx => idx !== prevChoice.alignIdx)]
          : baseAlignOrder;

        for (const vc of verticalCandidates) {
          if (vc.bodyTop < canvasMinY || vc.bodyTop + bodyH > canvasMaxY) continue;
          if (vc.neckStartY < canvasMinY || vc.neckEndY > canvasMaxY) continue;

          for (const alignIdx of alignOrder) {
            const bodyLeft = alignOffsets[alignIdx];
            const bodyBox: Box2D = { left: bodyLeft, right: bodyLeft + bodyW, top: vc.bodyTop, bottom: vc.bodyTop + bodyH };
            const neckBox: Box2D = { left: neckLeft, right: neckRight, top: vc.neckStartY, bottom: vc.neckEndY };
            const shoulderSpread = 16;
            const flareBox: Box2D = vc.direction === "down"
              ? {
                  left: Math.max(bodyLeft, neckLeft - shoulderSpread),
                  right: Math.min(bodyLeft + bodyW, neckRight + shoulderSpread),
                  top: vc.bodyTop - flareH,
                  bottom: vc.bodyTop,
                }
              : {
                  left: Math.max(bodyLeft, neckLeft - shoulderSpread),
                  right: Math.min(bodyLeft + bodyW, neckRight + shoulderSpread),
                  top: vc.bodyTop + bodyH,
                  bottom: vc.bodyTop + bodyH + flareH,
                };

            const hitsExisting =
              occupiedBoxes.some(box => intersects(bodyBox, box) || intersects(neckBox, box) || intersects(flareBox, box)) ||
              otherStickBoxes.some(box => intersects(bodyBox, box) || intersects(neckBox, box) || intersects(flareBox, box));
            if (!hitsExisting) {
              chosen = { ...vc, bodyLeft, bodyW, alignIdx };
              break;
            }
          }
          if (chosen) break;
        }
        if (chosen) break;
      }

      if (!chosen) continue;

      const { direction, bodyLeft, bodyTop, bodyW, neckStartY, neckEndY, band, alignIdx } = chosen;
      const shoulderSpread = 16;
      occupiedBoxes.push({ left: bodyLeft, right: bodyLeft + bodyW, top: bodyTop, bottom: bodyTop + bodyH });
      occupiedBoxes.push({ left: neckLeft, right: neckRight, top: neckStartY, bottom: neckEndY });
      occupiedBoxes.push(
        direction === "down"
          ? {
              left: Math.max(bodyLeft, neckLeft - shoulderSpread),
              right: Math.min(bodyLeft + bodyW, neckRight + shoulderSpread),
              top: bodyTop - flareH,
              bottom: bodyTop,
            }
          : {
              left: Math.max(bodyLeft, neckLeft - shoulderSpread),
              right: Math.min(bodyLeft + bodyW, neckRight + shoulderSpread),
              top: bodyTop + bodyH,
              bottom: bodyTop + bodyH + flareH,
            },
      );
      ids.add(entry.id);
      nextSticky.set(entry.id, { direction, band, alignIdx });
      placedCenters.push({
        x: bodyLeft + bodyW / 2,
        band,
        direction,
        alignBias: (bodyLeft + bodyW / 2) - neckCenter,
      });

      const svgPad = 4;
      const worldLeft = Math.min(neckLeft, bodyLeft) - svgPad;
      const worldRight = Math.max(neckRight, bodyLeft + bodyW) + svgPad;
      const svgTop = Math.min(bodyTop, neckStartY) - 2;
      const svgBottom = Math.max(bodyTop + bodyH, neckEndY) + 4;
      const svgWidth = worldRight - worldLeft;
      const svgHeight = svgBottom - svgTop;

      const nx1 = neckLeft - worldLeft;
      const nx2 = neckRight - worldLeft;
      const bx1 = bodyLeft - worldLeft;
      const bx2 = bodyLeft + bodyW - worldLeft;
      const by1 = bodyTop - svgTop;
      const by2 = bodyTop + bodyH - svgTop;
      const rn = Math.min(3.5, (nx2 - nx1) / 2);
      const rb = 10;

      // Localized graceful shoulder: curves smoothly onto the straight top/bottom card edge
      // instead of distorting the entire card width into a dome.
      const shoulderL = Math.max(bx1 + rb, Math.min(nx1 - 2, nx1 - 15));
      const shoulderR = Math.min(bx2 - rb, Math.max(nx2 + 2, nx2 + 15));

      let pathD: string;
      if (direction === "down") {
        const ny1 = neckStartY - svgTop;
        const flareY1 = by1 - flareH;
        pathD = [
          `M ${bx1 + rb} ${by1}`,
          `L ${shoulderL} ${by1}`,
          `C ${shoulderL + (nx1 - shoulderL) * 0.58} ${by1}, ${nx1} ${by1 - flareH * 0.32}, ${nx1} ${flareY1}`,
          `L ${nx1} ${ny1 + rn}`,
          `Q ${nx1} ${ny1} ${nx1 + rn} ${ny1}`,
          `L ${nx2 - rn} ${ny1}`,
          `Q ${nx2} ${ny1} ${nx2} ${ny1 + rn}`,
          `L ${nx2} ${flareY1}`,
          `C ${nx2} ${by1 - flareH * 0.32}, ${shoulderR - (shoulderR - nx2) * 0.58} ${by1}, ${shoulderR} ${by1}`,
          `L ${bx2 - rb} ${by1}`,
          `Q ${bx2} ${by1} ${bx2} ${by1 + rb}`,
          `L ${bx2} ${by2 - rb}`,
          `Q ${bx2} ${by2} ${bx2 - rb} ${by2}`,
          `L ${bx1 + rb} ${by2}`,
          `Q ${bx1} ${by2} ${bx1} ${by2 - rb}`,
          `L ${bx1} ${by1 + rb}`,
          `Q ${bx1} ${by1} ${bx1 + rb} ${by1}`,
          "Z",
        ].join(" ");
      } else {
        const ny2 = neckEndY - svgTop;
        const flareY2 = by2 + flareH;
        pathD = [
          `M ${bx1 + rb} ${by1}`,
          `L ${bx2 - rb} ${by1}`,
          `Q ${bx2} ${by1} ${bx2} ${by1 + rb}`,
          `L ${bx2} ${by2 - rb}`,
          `Q ${bx2} ${by2} ${bx2 - rb} ${by2}`,
          `L ${shoulderR} ${by2}`,
          `C ${shoulderR - (shoulderR - nx2) * 0.58} ${by2}, ${nx2} ${by2 + flareH * 0.32}, ${nx2} ${flareY2}`,
          `L ${nx2} ${ny2 - rn}`,
          `Q ${nx2} ${ny2} ${nx2 - rn} ${ny2}`,
          `L ${nx1 + rn} ${ny2}`,
          `Q ${nx1} ${ny2} ${nx1} ${ny2 - rn}`,
          `L ${nx1} ${flareY2}`,
          `C ${nx1} ${by2 + flareH * 0.32}, ${shoulderL + (nx1 - shoulderL) * 0.58} ${by2}, ${shoulderL} ${by2}`,
          `L ${bx1 + rb} ${by2}`,
          `Q ${bx1} ${by2} ${bx1} ${by2 - rb}`,
          `L ${bx1} ${by1 + rb}`,
          `Q ${bx1} ${by1} ${bx1 + rb} ${by1}`,
          "Z",
        ].join(" ");
      }

      cards.push({
        entry,
        direction,
        worldLeft,
        svgTop,
        svgWidth,
        svgHeight,
        pathD,
        contentLeft: bodyLeft - worldLeft,
        contentTop: bodyTop - svgTop,
        contentWidth: bodyW,
        contentHeight: bodyH,
        strokeColor: entry.kind === "event" ? "rgba(79, 143, 99, 0.42)" : PRIORITY_COLORS[entry.priority],
        isDashed: entry.kind === "todo",
      });
    }

    stickyBubbleRef.current = nextSticky;
    return { flaredCardIds: ids, allFlaredCards: cards };
  }, [allPlaced, allOverflowGroups, foldConfig, isVertical, pxPerHour, horizontalCanvasHeight, totalTrackH, topPad, laneGap]);

  const flaredCards = useMemo(() => {
    const minX = viewStartWorldPx - 240;
    const maxX = viewStartWorldPx + axisSize + 240;
    return allFlaredCards.filter(fc => fc.worldLeft + fc.svgWidth >= minX && fc.worldLeft <= maxX);
  }, [allFlaredCards, viewStartWorldPx, axisSize]);

  return (
    <div className="gt-root" data-timeline-version="gear">
      {/* Minimal Single-Row Header */}
      <div className="gt-toolbar">
        <div className="gt-toolbar-group">
          {headerLeft && <div className="gt-title-wrap">{headerLeft}</div>}
          <div className="gt-filter-tabs" role="tablist" aria-label="类型过滤">
            <button type="button" className={filterMode === "all" ? "is-active" : ""} onClick={() => setFilterMode("all")}>全部</button>
            <button type="button" className={filterMode === "todo" ? "is-active" : ""} onClick={() => setFilterMode("todo")}>待办</button>
            <button type="button" className={filterMode === "event" ? "is-active" : ""} onClick={() => setFilterMode("event")}>记录</button>
          </div>
        </div>

        <div className="gt-toolbar-group">
          <div className="gt-seg gt-hide-mobile" role="group" aria-label="视图尺度">
            <button
              type="button"
              className={totalSpanHours <= 36 ? "is-active" : ""}
              onClick={() => applyPresetHours(14)}
            >
              日
            </button>
            <button
              type="button"
              className={totalSpanHours > 36 ? "is-active" : ""}
              onClick={() => applyPresetHours(168)}
            >
              周
            </button>
          </div>

          <button type="button" className="gt-btn gt-btn-accent" onClick={jumpToNow}>此刻</button>

          <div className="gt-more-wrap">
            <button
              type="button"
              className="gt-more-btn"
              aria-label="更多时间轴设置"
              aria-expanded={moreMenuOpen}
              onClick={(ev) => {
                ev.stopPropagation();
                setMoreMenuOpen(open => !open);
              }}
            >
              ···
            </button>
            {moreMenuOpen && (
              <div className="gt-more-menu" role="menu">
                <button
                  type="button"
                  onClick={() => {
                    const centerMs = posToMs(axisSize / 2);
                    const nextEnabled = !nightFoldEnabled;
                    const nextCfg: NightFoldConfig = {
                      ...foldConfig,
                      nightFoldEnabled: nextEnabled,
                      expandedNights: nextEnabled ? expandedNights : new Set(),
                    };
                    setNightFoldEnabled(nextEnabled);
                    if (!nextEnabled) setExpandedNights(new Set());
                    setViewStartMs(worldPxToMs(msToWorldPx(centerMs, nextCfg) - axisSize / 2, nextCfg));
                    setMoreMenuOpen(false);
                  }}
                >
                  <span>空闲夜间自动折叠</span>
                  <span>{nightFoldEnabled ? "开" : "关"}</span>
                </button>
                {onUndo && (
                  <button
                    type="button"
                    disabled={!canUndo}
                    onClick={() => {
                      onUndo();
                      setMoreMenuOpen(false);
                    }}
                  >
                    <span>↩ 撤销上一步</span>
                    <span style={{ fontSize: 10, color: "var(--muted)" }}>Ctrl+Z</span>
                  </button>
                )}
                {onChangeTimelineMode && (
                  <>
                    <div className="gt-more-sep" />
                    <div className="gt-more-label">时间轴版本</div>
                    <button type="button" onClick={() => { onChangeTimelineMode("gear"); setMoreMenuOpen(false); }}>
                      <span>新版齿标</span>
                      <span>{timelineMode === "gear" ? "✓" : ""}</span>
                    </button>
                    <button type="button" onClick={() => { onChangeTimelineMode("classic"); setMoreMenuOpen(false); }}>
                      <span>经典版</span>
                      <span>{timelineMode === "classic" ? "✓" : ""}</span>
                    </button>
                    <button type="button" onClick={() => { onChangeTimelineMode("adaptive"); setMoreMenuOpen(false); }}>
                      <span>分轨版</span>
                      <span>{timelineMode === "adaptive" ? "✓" : ""}</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Main Layout */}
      <div className={"gt-layout" + (showDetail ? " has-detail" : "")}>
        <div>
          <div className={"gt-frame" + (isVertical ? " is-vertical" : "")}>
            {/* Vertical Top Date Bar */}
            <div className="gt-vertical-bar">
              <strong>{fmtDateShort(midDayMs)}{midDayMs === todayStartMs ? " · 今天" : ""}</strong>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                并发列 {usedLanes}/{maxLanes}{overflowCount > 0 ? ` · 收口 +${overflowCount}` : ""}
              </span>
            </div>

            {/* Cross-Day Long-Span Strip */}
            {multiDayEntries.length > 0 && (
              <div
                className="gt-multiday"
                style={{ height: Math.min(2, multiDayEntries.length) * 26 + 10 }}
              >
                <span className="gt-multiday-badge">跨天长任务</span>
                {multiDayEntries.slice(0, 2).map((entry, idx) => {
                  const isSel = selection?.id === (entry.event?.id ?? entry.todo?.id);
                  const style: CSSProperties = isVertical
                    ? { left: 74, right: 8, top: 5 + idx * 26 }
                    : {
                        left: Math.max(76, msToPos(entry.startMs)),
                        width: Math.max(24, Math.min(axisSize - 8, msToPos(entry.endMs)) - Math.max(76, msToPos(entry.startMs))),
                        top: 5 + idx * 26,
                      };
                  return (
                    <button
                      key={entry.id}
                      type="button"
                      className={"gt-multiday-bar" + (isSel ? " is-selected" : "")}
                      style={style}
                      onClick={(ev) => { ev.stopPropagation(); selectEntry(entry); }}
                      onDoubleClick={(ev) => { ev.stopPropagation(); editEntry(entry); }}
                    >
                      {entry.title}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Core Split: Ruler + Card Canvas */}
            <div className="gt-core">
              {/* 1. Independent Gear Ruler */}
              <div
                ref={rulerRef}
                className={"gt-ruler" + (isPanning ? " is-panning" : "")}
                onPointerDown={(ev) => startBackgroundPan(ev, false)}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onMouseMove={handleCursorMove}
                onMouseLeave={() => setCursorGuide(null)}
              >
                <div className="gt-date-band">
                  {dayHeaders.map(dh => (
                    <div
                      key={dh.key}
                      className={"gt-day-header" + (dh.isToday ? " is-today" : "")}
                      style={{ left: dh.left, width: dh.width }}
                    >
                      {dh.label}
                    </div>
                  ))}
                </div>

                <div className="gt-teeth-band">
                  {!isVertical && waveHeatmap && waveHeatmap.mainAreaD && (
                    <div className="gt-wave-layer">
                      <svg
                        className="gt-wave-svg"
                        viewBox={`0 0 ${Math.max(120, Math.round(axisSize))} ${waveHeatmap.height}`}
                        preserveAspectRatio="none"
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient id="gt-wave-stroke" x1="0%" y1="0%" x2="100%" y2="0%">
                            {waveHeatmap.strokeStops.map((st, idx) => (
                              <stop key={idx} offset={`${st.offsetPct}%`} stopColor={st.color} />
                            ))}
                          </linearGradient>
                          <linearGradient id="gt-wave-fill-main" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#236b3e" stopOpacity="0.44" />
                            <stop offset="58%" stopColor="#5db077" stopOpacity="0.18" />
                            <stop offset="100%" stopColor="#bfe5c9" stopOpacity="0.03" />
                          </linearGradient>
                          <linearGradient id="gt-wave-fill-back" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#7bc490" stopOpacity="0.26" />
                            <stop offset="100%" stopColor="#d4eedb" stopOpacity="0.02" />
                          </linearGradient>
                        </defs>
                        <path d={waveHeatmap.backAreaD} fill="url(#gt-wave-fill-back)" />
                        <path d={waveHeatmap.mainAreaD} fill="url(#gt-wave-fill-main)" />
                        <path
                          d={waveHeatmap.mainStrokeD}
                          fill="none"
                          stroke="url(#gt-wave-stroke)"
                          strokeWidth={1.7}
                          strokeLinecap="round"
                        />
                      </svg>
                      {waveHeatmap.needles.map(needle => (
                        <span
                          key={"wn-" + needle.id}
                          className={`gt-wave-needle var-${needle.variant}`}
                          style={{ left: needle.x, height: needle.height }}
                        />
                      ))}
                      {waveHeatmap.clusters.map(cluster => (
                        <button
                          key={cluster.id}
                          type="button"
                          className={"gt-wave-hit" + (waveHover?.cluster.id === cluster.id ? " is-active" : "")}
                          style={{ left: cluster.left, width: cluster.width }}
                          aria-label={`${fmtDateShort(cluster.startMs)} ${cluster.entries.length}项，点击定位展开`}
                          onMouseEnter={(ev) => {
                            const rect = ev.currentTarget.getBoundingClientRect();
                            setWaveHover({
                              cluster,
                              left: rect.left + rect.width / 2,
                              top: rect.top,
                            });
                          }}
                          onMouseLeave={() => setWaveHover(null)}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            focusWaveCluster(cluster);
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {verticalDayTags.map(tag => (
                    <div key={tag.key} className="gt-day-tag" style={{ top: tag.pos }}>{tag.label}</div>
                  ))}

                  {rulerTeeth.map(tooth => (
                    <div key={tooth.key}>
                      <div
                        className={`gt-tooth ${tooth.level}`}
                        style={isVertical ? { top: tooth.pos } : { left: tooth.pos }}
                      />
                      {tooth.label && (
                        <span
                          className="gt-tooth-label"
                          style={isVertical ? { top: tooth.pos } : { left: tooth.pos }}
                        >
                          {tooth.label}
                        </span>
                      )}
                    </div>
                  ))}

                  {nightSeams.map(seam => {
                    if (seam.folded) {
                      return (
                        <div
                          key={"rn-" + seam.dayIdx}
                          className="gt-ruler-night"
                          title="20:00–08:00 空闲夜间已折叠，点击展开"
                          style={isVertical
                            ? { top: seam.startPos, height: seam.spanPx }
                            : { left: seam.startPos, width: seam.spanPx }}
                          onClick={(ev) => { ev.stopPropagation(); toggleNight(seam.dayIdx); }}
                        >
                          <span>夜</span>
                        </div>
                      );
                    }
                    if (seam.manuallyExpanded) {
                      const mid = seam.startPos + seam.spanPx / 2;
                      return (
                        <button
                          key={"rnc-" + seam.dayIdx}
                          type="button"
                          className="gt-night-collapse-chip"
                          style={isVertical ? { top: mid, left: 4 } : { left: mid, transform: "translateX(-50%)" }}
                          onClick={(ev) => { ev.stopPropagation(); toggleNight(seam.dayIdx); }}
                        >
                          收起夜间
                        </button>
                      );
                    }
                    return null;
                  })}
                </div>

                {nowPos >= 0 && nowPos <= axisSize && (
                  <div
                    className="gt-now-pill"
                    style={isVertical ? { top: nowPos } : { left: nowPos }}
                  >
                    {fmtClock(now)}
                  </div>
                )}

                {cursorGuide && (
                  <div
                    className="gt-cursor-pill"
                    style={isVertical ? { top: cursorGuide.pos } : { left: cursorGuide.pos }}
                  >
                    {cursorGuide.label}
                  </div>
                )}
              </div>

              {/* 2. Pure Card Canvas */}
              <div
                ref={canvasRef}
                className={"gt-canvas" + (isPanning ? " is-panning" : "")}
                style={isVertical ? undefined : { height: horizontalCanvasHeight }}
                onPointerDown={(ev) => startBackgroundPan(ev, true)}
                onDoubleClick={handleCanvasDoubleClick}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onMouseMove={handleCursorMove}
                onMouseLeave={() => setCursorGuide(null)}
              >
                {/* Background subtle gridlines */}
                {rulerTeeth.filter(t => t.level === "major").map(t => (
                  <div
                    key={"bg-" + t.key}
                    className="gt-gridline"
                    style={isVertical ? { top: t.pos } : { left: t.pos }}
                  />
                ))}

                {/* Night seams & expanded night tints */}
                {nightSeams.map(seam => {
                  if (seam.folded) {
                    return (
                      <div
                        key={"cn-" + seam.dayIdx}
                        className="gt-canvas-night"
                        title="空闲夜间已折叠（20:00–08:00），点击展开"
                        style={isVertical
                          ? { top: seam.startPos, height: seam.spanPx }
                          : { left: seam.startPos, width: seam.spanPx }}
                        onClick={(ev) => { ev.stopPropagation(); toggleNight(seam.dayIdx); }}
                      >
                        <span>20:00–08:00</span>
                      </div>
                    );
                  }
                  return (
                    <div
                      key={"cnt-" + seam.dayIdx}
                      className="gt-night-tint"
                      style={isVertical
                        ? { top: Math.max(0, seam.startPos), height: Math.max(0, seam.spanPx) }
                        : { left: Math.max(0, seam.startPos), width: Math.max(0, seam.spanPx) }}
                    />
                  );
                })}

                {/* Now vertical/horizontal needle */}
                {nowPos >= 0 && nowPos <= axisSize && (
                  <div
                    className="gt-now-line"
                    style={isVertical ? { top: nowPos } : { left: nowPos }}
                  />
                )}

                {/* Live cursor guide */}
                {cursorGuide && (
                  <div
                    className="gt-cursor-line"
                    style={isVertical ? { top: cursorGuide.pos } : { left: cursorGuide.pos }}
                  />
                )}

                {/* Cards (skipping short items that rendered as unified flared silhouettes) */}
                {placed.filter(({ entry }) => !flaredCardIds.has(entry.id)).map(({ entry, laneIdx, localLanes }) => {
                  const rawStart = msToPos(entry.startMs);
                  const rawEnd = msToPos(entry.endMs);
                  const rawSpan = rawEnd - rawStart;
                  const lod = getGearLodTier(rawSpan, isVertical);
                  const visualSpan = lod === "micro" ? Math.max(5, rawSpan) : Math.max(14, rawSpan - 2);

                  let left = 0;
                  let top = 0;
                  let width = 0;
                  let height = 0;

                  if (isVertical) {
                    const colPadX = 8;
                    const localColW = (crossWidth - colPadX * 2 - (localLanes - 1) * laneGap) / localLanes;
                    top = rawStart;
                    height = visualSpan;
                    left = colPadX + laneIdx * (localColW + laneGap);
                    width = localColW;
                  } else {
                    // Balanced vertical height across all zoom levels (no sudden vertical shrinking in macro/micro LOD)
                    const naturalSlotH = (totalTrackH - (localLanes - 1) * laneGap) / localLanes;
                    const maxCapH = localLanes === 1 ? 156 : localLanes === 2 ? 134 : 106;
                    const slotH = Math.min(maxCapH, naturalSlotH);
                    left = rawStart;
                    width = visualSpan;
                    height = slotH;
                    top = topPad + laneIdx * (slotH + laneGap);
                  }

                  const isSpacious = !isVertical ? height >= 124 : (height >= 96 && width >= 150);
                  const isSel = selection?.id === (entry.event?.id ?? entry.todo?.id);
                  const isLifted = liftedDrag?.entryId === entry.id;
                  const prioColor = PRIORITY_COLORS[entry.priority];
                  const showNote = Boolean(entry.notes) && (isVertical ? height >= 72 : height >= 84);

                  return (
                    <div
                      key={entry.id}
                      role="button"
                      tabIndex={0}
                      className={
                        `gt-card kind-${entry.kind} lod-${lod}` +
                        (isSpacious ? " is-spacious" : "") +
                        (isSel ? " is-selected" : "") +
                        (isLifted ? " is-lifted" : "")
                      }
                      style={{
                        left,
                        top,
                        width,
                        height,
                        "--prio-color": prioColor,
                      } as CSSProperties}
                      onPointerDown={(ev) => handleCardPointerDown(ev, entry)}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        if (suppressClickId.current === entry.id) return;
                        selectEntry(entry);
                      }}
                      onDoubleClick={(ev) => {
                        ev.stopPropagation();
                        editEntry(entry);
                      }}
                      onKeyDown={(ev) => {
                        if (ev.key === "Enter" || ev.key === " ") {
                          ev.preventDefault();
                          selectEntry(entry);
                        }
                      }}
                      onMouseEnter={(ev) => {
                        if (!isLifted && !isVertical) setTooltip({ entry, x: ev.clientX, y: ev.clientY });
                      }}
                      onMouseMove={(ev) => {
                        if (!isLifted && !isVertical) setTooltip({ entry, x: ev.clientX, y: ev.clientY });
                      }}
                      onMouseLeave={() => setTooltip(null)}
                    >
                      {lod === "detail" && (
                        <>
                          <div className="gt-card-top">
                            <span className="gt-card-time">{fmtClock(entry.startMs)}–{fmtClock(entry.endMs)}</span>
                            {entry.tags[0] && <span className="gt-card-tag">{entry.tags[0]}</span>}
                          </div>
                          <div className="gt-card-body">
                            <div className="gt-card-title">{entry.title}</div>
                            {showNote && <p className="gt-card-note">{entry.notes}</p>}
                          </div>
                        </>
                      )}
                      {lod === "compact" && (
                        <>
                          <div className="gt-card-top">
                            <span className="gt-card-time">{fmtClock(entry.startMs)} · {fmtDuration(entry.endMs - entry.startMs)}</span>
                            {width >= 86 && entry.tags[0] && <span className="gt-card-tag">{entry.tags[0]}</span>}
                          </div>
                          <div className="gt-card-body">
                            <div className="gt-card-title">{entry.title}</div>
                            {isSpacious && entry.notes && <p className="gt-card-note">{entry.notes}</p>}
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}

                {/* Refined Localized Liquid-Neck Bubbles for Short-Duration Items */}
                {flaredCards.map(fc => {
                  const isSel = selection?.id === (fc.entry.event?.id ?? fc.entry.todo?.id);
                  const gradId = "gt-flare-grad-" + fc.entry.id.replace(/[^a-zA-Z0-9_-]/g, "_");
                  return (
                    <div
                      key={"fc-" + fc.entry.id}
                      className={"gt-flared-wrap" + (isSel ? " is-selected" : "")}
                      style={{
                        left: fc.worldLeft - viewStartWorldPx,
                        top: fc.svgTop,
                        width: fc.svgWidth,
                        height: fc.svgHeight,
                      }}
                    >
                      <svg
                        className="gt-flared-svg"
                        viewBox={`0 0 ${fc.svgWidth} ${fc.svgHeight}`}
                        aria-hidden="true"
                      >
                        <defs>
                          <linearGradient
                            id={gradId}
                            x1="0"
                            y1={fc.direction === "down" ? "0" : "1"}
                            x2="0"
                            y2={fc.direction === "down" ? "1" : "0"}
                          >
                            <stop offset="0%" stopColor={fc.entry.kind === "event" ? "#dcefe0" : "#f7e6ea"} />
                            <stop offset="22%" stopColor="#f8fcf9" />
                            <stop offset="100%" stopColor="#ffffff" />
                          </linearGradient>
                        </defs>
                        <path
                          className="gt-flared-path"
                          d={fc.pathD}
                          fill={`url(#${gradId})`}
                          stroke={fc.strokeColor}
                          strokeWidth={1.1}
                          strokeDasharray={fc.isDashed ? "4 3" : undefined}
                          onPointerDown={(ev) => handleCardPointerDown(ev as unknown as React.PointerEvent<HTMLDivElement>, fc.entry)}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            if (suppressClickId.current === fc.entry.id) return;
                            selectEntry(fc.entry);
                          }}
                          onDoubleClick={(ev) => {
                            ev.stopPropagation();
                            editEntry(fc.entry);
                          }}
                          onMouseEnter={(ev) => setTooltip({ entry: fc.entry, x: ev.clientX, y: ev.clientY })}
                          onMouseMove={(ev) => setTooltip({ entry: fc.entry, x: ev.clientX, y: ev.clientY })}
                          onMouseLeave={() => setTooltip(null)}
                        />
                      </svg>
                      <div
                        role="button"
                        tabIndex={0}
                        className="gt-flared-content"
                        style={{
                          left: fc.contentLeft,
                          top: fc.contentTop,
                          width: fc.contentWidth,
                          height: fc.contentHeight,
                        }}
                        onPointerDown={(ev) => handleCardPointerDown(ev, fc.entry)}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (suppressClickId.current === fc.entry.id) return;
                          selectEntry(fc.entry);
                        }}
                        onDoubleClick={(ev) => {
                          ev.stopPropagation();
                          editEntry(fc.entry);
                        }}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter" || ev.key === " ") {
                            ev.preventDefault();
                            selectEntry(fc.entry);
                          }
                        }}
                        onMouseEnter={(ev) => setTooltip({ entry: fc.entry, x: ev.clientX, y: ev.clientY })}
                        onMouseMove={(ev) => setTooltip({ entry: fc.entry, x: ev.clientX, y: ev.clientY })}
                        onMouseLeave={() => setTooltip(null)}
                      >
                        <div className="gt-card-top" style={{ marginBottom: 2 }}>
                          <span className="gt-card-time">
                            {pxPerHour < 14
                              ? `${new Date(fc.entry.startMs).getMonth() + 1}/${new Date(fc.entry.startMs).getDate()} ${fmtClock(fc.entry.startMs)}`
                              : `${fmtClock(fc.entry.startMs)} · ${fmtDuration(fc.entry.endMs - fc.entry.startMs)}`}
                          </span>
                          {fc.contentWidth >= 140 && fc.entry.tags[0] && <span className="gt-card-tag">{fc.entry.tags[0]}</span>}
                        </div>
                        <div className={"gt-callout-title" + (fc.entry.notes ? "" : " is-solo")}>{fc.entry.title}</div>
                        {fc.entry.notes && <p className="gt-callout-note">{fc.entry.notes}</p>}
                      </div>
                    </div>
                  );
                })}

                {/* Overflow Capsules (+N) — hover opens automatically, leave closes */}
                {overflowGroups.map(group => {
                  const style: CSSProperties = isVertical
                    ? { top: Math.max(8, Math.min(axisSize - 34, msToPos(group.startMs) + 4)), right: 8 }
                    : { left: Math.max(8, Math.min(axisSize - 110, msToPos(group.startMs))), top: topPad + totalTrackH + 6 };
                  return (
                    <button
                      key={group.id}
                      type="button"
                      className="gt-overflow-btn"
                      style={style}
                      onMouseEnter={(ev) => openOverflow(group, ev.currentTarget)}
                      onMouseLeave={scheduleOverflowClose}
                      onClick={(ev) => { ev.stopPropagation(); openOverflow(group, ev.currentTarget); }}
                    >
                      +{group.entries.length} 项重叠
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {unscheduledTodos.length > 0 && (
            <div className="at-unplaced" style={{ marginTop: 6 }}>
              <TimelinePopover
                label={`未安排时间 · ${unscheduledTodos.length}项待办`}
                trigger={`未安排时间 · ${unscheduledTodos.length}项待办`}
              >
                {unscheduledTodos.map(todo => (
                  <button
                    key={todo.id}
                    type="button"
                    onClick={() => setSelection({ kind: "todo", id: todo.id })}
                  >
                    {todo.title}
                  </button>
                ))}
              </TimelinePopover>
            </div>
          )}
        </div>

        {/* Non-blocking Right Detail Panel (reuses WorkLedger TimelineDetailPanel) */}
        {showDetail && (
          <TimelineDetailPanel
            selection={selection}
            todos={todos}
            events={events}
            onSelect={setSelection}
            onEditTodo={onTodoClick}
            onEditEvent={onEventClick}
          />
        )}
      </div>

      {/* Wave Heatmap Peak Hover Preview */}
      {waveHover && (
        <div
          className="gt-wave-pop"
          style={{
            left: Math.max(110, Math.min(window.innerWidth - 110, waveHover.left)),
            top: Math.max(12, waveHover.top - 8),
          }}
        >
          <div className="gt-wave-pop-head">
            <span>{fmtDateShort(waveHover.cluster.startMs)}</span>
            <span>{waveHover.cluster.entries.length}项 · {fmtDuration(waveHover.cluster.totalDurationMs)}</span>
          </div>
          {waveHover.cluster.entries.slice(0, 3).map(entry => (
            <div key={entry.id} className="gt-wave-pop-row">
              <span className={"gt-wave-pop-dot" + (entry.kind === "todo" ? " is-todo" : "")} />
              <span className="gt-wave-pop-time">{fmtClock(entry.startMs)}</span>
              <span className="gt-wave-pop-title">{entry.title}</span>
            </div>
          ))}
          {waveHover.cluster.entries.length > 3 && (
            <div className="gt-wave-pop-more">另有 {waveHover.cluster.entries.length - 3} 项…</div>
          )}
          <div className="gt-wave-pop-foot">点击定位并展开卡片</div>
        </div>
      )}

      {/* Hover Tooltip */}
      {tooltip && (
        <div
          className="gt-tooltip"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 275, tooltip.x + 14)),
            top: Math.max(8, Math.min(window.innerHeight - 110, tooltip.y + 14)),
          }}
        >
          <div className="gt-tooltip-time">
            {fmtDateShort(tooltip.entry.startMs)} {fmtClock(tooltip.entry.startMs)}–{fmtClock(tooltip.entry.endMs)} · {fmtDuration(tooltip.entry.endMs - tooltip.entry.startMs)}
          </div>
          <div style={{ fontWeight: 600 }}>
            {tooltip.entry.kind === "event" ? "[记录] " : `[${PRIORITY_LABEL[tooltip.entry.priority]}优待办] `}
            {tooltip.entry.title}
          </div>
          {tooltip.entry.notes && <div className="gt-tooltip-note">{tooltip.entry.notes}</div>}
        </div>
      )}

      {/* Hover-Activated Overflow Popover */}
      {overflowPop && (
        <div
          className="gt-overflow-pop"
          style={{ left: overflowPop.left, top: overflowPop.top }}
          onMouseEnter={cancelOverflowClose}
          onMouseLeave={scheduleOverflowClose}
        >
          <div className="gt-overflow-head">
            <span>{fmtClock(overflowPop.group.startMs)}–{fmtClock(overflowPop.group.endMs)} 重叠的 {overflowPop.group.entries.length} 项</span>
            <button type="button" style={{ border: 0, background: "none", fontSize: 16 }} onClick={() => setOverflowPop(null)}>×</button>
          </div>
          {overflowPop.group.entries.map(entry => (
            <button
              key={entry.id}
              type="button"
              className="gt-overflow-item"
              onClick={() => selectEntry(entry)}
              onDoubleClick={() => editEntry(entry)}
            >
              <div style={{ display: "flex", justifyContent: "space-between", gap: 6 }}>
                <strong style={{ fontSize: 12 }}>{entry.title}</strong>
                <span style={{ fontSize: 10, color: "var(--muted)", flexShrink: 0 }}>{fmtClock(entry.startMs)}–{fmtClock(entry.endMs)}</span>
              </div>
              <span style={{ fontSize: 11, color: "var(--muted)" }}>
                {entry.kind === "event" ? "工作记录" : `${PRIORITY_LABEL[entry.priority]}优待办`}
                {entry.tags[0] ? ` · ${entry.tags[0]}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Long-Press Quick Action Menu */}
      {quickMenu && (
        <div
          className="gt-quick-menu"
          role="menu"
          style={{
            left: Math.max(10, Math.min(window.innerWidth - 260, quickMenu.left - 110)),
            top: Math.max(10, quickMenu.top - 48),
          }}
        >
          {quickMenu.kind === "entry" ? (
            <>
              {quickMenu.entry.kind === "todo" && quickMenu.entry.todo && onCompleteTodo && (
                <button type="button" onClick={() => { onCompleteTodo(quickMenu.entry.todo!); setQuickMenu(null); }}>
                  ✓ 标记完成
                </button>
              )}
              <button type="button" onClick={() => editEntry(quickMenu.entry)}>编辑</button>
              <button
                type="button"
                onClick={() => {
                  const e = quickMenu.entry;
                  if (e.kind === "event" && e.event) onMoveEvent?.(e.event, e.startMs + GEAR_DAY_MS, e.endMs + GEAR_DAY_MS);
                  else if (e.kind === "todo" && e.todo) onMoveTodo?.(e.todo, e.startMs + GEAR_DAY_MS, e.endMs + GEAR_DAY_MS);
                  setQuickMenu(null);
                }}
              >
                顺延1天
              </button>
              <button
                type="button"
                className="is-danger"
                onClick={() => {
                  const e = quickMenu.entry;
                  if (e.kind === "event" && e.event) onDeleteEvent?.(e.event.id);
                  else if (e.kind === "todo" && e.todo) onDeleteTodo?.(e.todo.id);
                  setQuickMenu(null);
                }}
              >
                删除
              </button>
            </>
          ) : (
            <>
              <button type="button" onClick={() => { onQuickCreateAt?.(quickMenu.targetMs, "todo"); setQuickMenu(null); }}>
                + {fmtClock(quickMenu.targetMs)} 新建待办
              </button>
              <button type="button" onClick={() => { onQuickCreateAt?.(quickMenu.targetMs, "event"); setQuickMenu(null); }}>
                + {fmtClock(quickMenu.targetMs)} 记工作
              </button>
              <button type="button" onClick={() => { jumpToNow(); setQuickMenu(null); }}>定位此刻</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
