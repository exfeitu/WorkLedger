"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { EventItem, TodoItem } from "@/types";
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
};

type TooltipState = { entry: GearTimelineEntry; x: number; y: number } | null;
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
  const [overflowPop, setOverflowPop] = useState<OverflowPopState>(null);
  const [quickMenu, setQuickMenu] = useState<QuickMenuState>(null);
  const [liftedDrag, setLiftedDrag] = useState<{ entryId: string; startMs: number; endMs: number } | null>(null);

  const canvasRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const overflowCloseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressClickId = useRef<string | null>(null);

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
      }
    };
    const onGlobalClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target?.closest(".gt-quick-menu")) setQuickMenu(null);
      if (!target?.closest(".gt-overflow-pop, .gt-overflow-btn")) setOverflowPop(null);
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

  const maxLanes = isVertical ? 2 : 3;
  const { placed, overflowGroups, usedLanes, overflowCount } = useMemo(
    () => layoutGearSwimlanes(visibleIntraday, maxLanes),
    [visibleIntraday, maxLanes],
  );

  // Compact, well-proportioned horizontal lane heights (solo cards stay comfortable 156px instead of stretching across empty void!)
  const isMacroScale = pxPerHour < 22;
  const laneGap = isVertical ? 8 : 10;
  const topPad = 14;
  const overflowRowH = overflowGroups.length > 0 ? 36 : 0;

  const horizontalCanvasHeight = useMemo(() => {
    if (isVertical) return 460;
    if (isMacroScale) {
      const lanes = Math.max(1, usedLanes);
      return topPad + lanes * 36 + overflowRowH + 20;
    }
    const baseByLanes = usedLanes <= 1 ? 158 : usedLanes === 2 ? 278 : 330;
    return topPad + baseByLanes + overflowRowH + 18;
  }, [isVertical, isMacroScale, usedLanes, overflowRowH]);

  const totalTrackH = Math.max(120, horizontalCanvasHeight - topPad - overflowRowH - 18);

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
  const spanLabel = totalSpanHours < 22 ? `${totalSpanHours.toFixed(1)}h` : `${(totalSpanHours / 24).toFixed(1)}天`;
  const zoomPct = Math.round((pxPerHour / GEAR_BASE_PPH) * 100);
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

  return (
    <div className="gt-root" data-timeline-version="gear">
      {/* Toolbar */}
      <div className="gt-toolbar">
        <div className="gt-toolbar-group">
          <div className="gt-seg" role="tablist" aria-label="类型过滤">
            <button type="button" className={filterMode === "all" ? "is-active" : ""} onClick={() => setFilterMode("all")}>全部</button>
            <button type="button" className={filterMode === "todo" ? "is-active" : ""} onClick={() => setFilterMode("todo")}>待办</button>
            <button type="button" className={filterMode === "event" ? "is-active" : ""} onClick={() => setFilterMode("event")}>记录</button>
          </div>
          <span className="gt-scale-pill">{spanLabel} · {Math.round(pxPerHour)}px/h</span>
        </div>

        <div className="gt-toolbar-group">
          <div className="gt-seg gt-hide-mobile" role="group" aria-label="视野快捷档">
            {[
              { label: "半天", hours: 8 },
              { label: "1天", hours: 14 },
              { label: "3天", hours: 42 },
              { label: "1周", hours: 168 },
              { label: "半月+", hours: 480 },
            ].map(preset => {
              const ratio = totalSpanHours / preset.hours;
              return (
                <button
                  key={preset.label}
                  type="button"
                  className={ratio >= 0.72 && ratio <= 1.38 ? "is-active" : ""}
                  onClick={() => applyPresetHours(preset.hours)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="gt-stepper">
            <button type="button" aria-label="缩小时间轴" onClick={() => zoomAtPos(axisSize / 2, 1 / 1.35)}>−</button>
            <span>{zoomPct}%</span>
            <button type="button" aria-label="放大时间轴" onClick={() => zoomAtPos(axisSize / 2, 1.35)}>＋</button>
          </div>

          <button
            type="button"
            className={"gt-btn" + (nightFoldEnabled ? " is-on" : "")}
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
            }}
            title="空闲夜间 20:00–08:00 自动折叠，有数据自动撑开"
          >
            {nightFoldEnabled ? (foldActive ? "🌙 已折叠夜间" : "🌙 线性态") : "☀️ 全天展开"}
          </button>

          <button type="button" className="gt-btn gt-btn-accent" onClick={jumpToNow}>此刻</button>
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

                {/* Cards */}
                {placed.map(({ entry, laneIdx, localLanes }) => {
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
                    // Balanced vertical height: solo cards cap cleanly at 156px (never stretching into empty void)
                    const naturalSlotH = (totalTrackH - (localLanes - 1) * laneGap) / localLanes;
                    const maxCapH = localLanes === 1 ? 156 : localLanes === 2 ? 134 : 106;
                    const slotH = (lod === "bar" || lod === "micro")
                      ? Math.min(30, naturalSlotH)
                      : Math.min(maxCapH, naturalSlotH);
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
                          <div className="gt-card-title">{entry.title}</div>
                          {showNote && <p className="gt-card-note">{entry.notes}</p>}
                        </>
                      )}
                      {lod === "compact" && (
                        <>
                          <div className="gt-card-top">
                            <span className="gt-card-time">{fmtClock(entry.startMs)} · {fmtDuration(entry.endMs - entry.startMs)}</span>
                            {width >= 86 && entry.tags[0] && <span className="gt-card-tag">{entry.tags[0]}</span>}
                          </div>
                          <div className="gt-card-title">{entry.title}</div>
                          {isSpacious && entry.notes && <p className="gt-card-note">{entry.notes}</p>}
                        </>
                      )}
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

          {/* Footer legend + Unscheduled Todos Popover */}
          <div className="gt-footer">
            <span>滚轮缩放 · 拖拽平移 · 单击预览 · 双击编辑/新建 · 长按卡片拖动改时间</span>
            <div className="gt-legend">
              <span><i className="gt-swatch" style={{ background: "#fff", border: "1px solid #4f8f63", borderLeft: "3px solid #4f8f63" }} />工作记录</span>
              <span><i className="gt-swatch" style={{ background: "#eff8f0", border: "1.5px dashed #d96d82" }} />高优待办</span>
              <span><i className="gt-swatch" style={{ background: "#eff8f0", border: "1.5px dashed #b88a44" }} />中优待办</span>
              <span><i className="gt-swatch" style={{ background: "#eff8f0", border: "1.5px dashed #4f8f63" }} />低优待办</span>
              <span>泳道 {usedLanes}/{maxLanes}{overflowCount > 0 ? `（+${overflowCount}）` : ""}</span>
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
