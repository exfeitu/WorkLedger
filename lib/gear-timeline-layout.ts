import type { EventItem, Priority, TodoItem } from "@/types";
import { eventInterval, todoAnchorMs } from "@/lib/timeline-adaptive";

export const GEAR_HOUR_MS = 3_600_000;
export const GEAR_DAY_MS = 24 * GEAR_HOUR_MS;
export const GEAR_CORE_START_H = 8;
export const GEAR_CORE_END_H = 20;
export const GEAR_NIGHT_HOURS = 12;
export const GEAR_NIGHT_FOLD_THRESHOLD_PPH = 18;
export const GEAR_MIN_PPH = 2.4;
export const GEAR_MAX_PPH = 340;
export const GEAR_BASE_PPH = 84;
export const GEAR_DEFAULT_TODO_DURATION_MS = 45 * 60_000;

export type GearLodTier = "detail" | "compact" | "bar" | "micro";

export type GearTimelineEntry = {
  id: string;
  kind: "event" | "todo";
  title: string;
  startMs: number;
  endMs: number;
  priority: Priority;
  status: string;
  tags: string[];
  notes: string;
  isMultiDay: boolean;
  event?: EventItem;
  todo?: TodoItem;
};

export type GearPlacedEntry = {
  entry: GearTimelineEntry;
  laneIdx: number;
  localLanes: number;
};

export type GearOverflowGroup = {
  id: string;
  startMs: number;
  endMs: number;
  entries: GearTimelineEntry[];
};

export type NightFoldConfig = {
  todayStartMs: number;
  pxPerHour: number;
  nightFoldEnabled: boolean;
  nightFoldPx: number;
  expandedNights: ReadonlySet<number>;
  occupiedNights: ReadonlySet<number>;
};

export function startOfLocalDayMs(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function buildGearEntries(events: EventItem[], todos: TodoItem[]): {
  entries: GearTimelineEntry[];
  unscheduledTodos: TodoItem[];
} {
  const entries: GearTimelineEntry[] = [];
  const unscheduledTodos: TodoItem[] = [];

  for (const event of events) {
    const interval = eventInterval(event);
    if (!interval) continue;
    entries.push({
      id: "event:" + event.id,
      kind: "event",
      title: event.title,
      startMs: interval.start,
      endMs: interval.end,
      priority: "low",
      status: "completed",
      tags: event.tags,
      notes: event.detail ?? "",
      isMultiDay: interval.end - interval.start >= GEAR_DAY_MS,
      event,
    });
  }

  for (const todo of todos) {
    if (todo.status === "completed" || todo.status === "cancelled") continue;
    const anchor = todoAnchorMs(todo);
    if (anchor === null) {
      unscheduledTodos.push(todo);
      continue;
    }

    let startMs = anchor;
    let endMs = anchor + GEAR_DEFAULT_TODO_DURATION_MS;

    if (todo.startTime && todo.dueDate) {
      const s = +new Date(todo.startTime);
      const e = /^\d{4}-\d{2}-\d{2}$/.test(todo.dueDate)
        ? startOfLocalDayMs(+new Date(todo.dueDate + "T00:00:00")) + 18 * GEAR_HOUR_MS
        : +new Date(todo.dueDate);
      if (Number.isFinite(s) && Number.isFinite(e) && e > s) {
        startMs = s;
        endMs = e;
      }
    }

    entries.push({
      id: "todo:" + todo.id,
      kind: "todo",
      title: todo.title,
      startMs,
      endMs,
      priority: todo.priority,
      status: todo.status,
      tags: todo.tags,
      notes: todo.remarks ?? "",
      isMultiDay: endMs - startMs >= GEAR_DAY_MS,
      todo,
    });
  }

  return { entries, unscheduledTodos };
}

export function collectOccupiedNights(entries: GearTimelineEntry[], todayStartMs: number): Set<number> {
  const occupied = new Set<number>();
  for (const entry of entries) {
    if (entry.isMultiDay) continue;
    const minK = Math.floor((entry.startMs - (todayStartMs + GEAR_CORE_START_H * GEAR_HOUR_MS)) / GEAR_DAY_MS) - 1;
    const maxK = Math.floor((entry.endMs - (todayStartMs + GEAR_CORE_START_H * GEAR_HOUR_MS)) / GEAR_DAY_MS) + 1;
    for (let k = minK; k <= maxK; k++) {
      const nStart = todayStartMs + k * GEAR_DAY_MS + GEAR_CORE_END_H * GEAR_HOUR_MS;
      const nEnd = todayStartMs + (k + 1) * GEAR_DAY_MS + GEAR_CORE_START_H * GEAR_HOUR_MS;
      if (entry.endMs > nStart && entry.startMs < nEnd) {
        occupied.add(k);
      }
    }
  }
  return occupied;
}

export function isNightFoldActive(cfg: NightFoldConfig): boolean {
  return cfg.nightFoldEnabled && cfg.pxPerHour >= GEAR_NIGHT_FOLD_THRESHOLD_PPH;
}

export function isNightFolded(dayIdx: number, cfg: NightFoldConfig): boolean {
  if (!isNightFoldActive(cfg)) return false;
  if (cfg.expandedNights.has(dayIdx)) return false;
  if (cfg.occupiedNights.has(dayIdx)) return false;
  return true;
}

export function getNightSpanPx(dayIdx: number, cfg: NightFoldConfig): number {
  return isNightFolded(dayIdx, cfg) ? cfg.nightFoldPx : GEAR_NIGHT_HOURS * cfg.pxPerHour;
}

export function msToWorldPx(ms: number, cfg: NightFoldConfig): number {
  const originMs = cfg.todayStartMs + GEAR_CORE_START_H * GEAR_HOUR_MS;
  if (!isNightFoldActive(cfg)) {
    return ((ms - originMs) / GEAR_HOUR_MS) * cfg.pxPerHour;
  }
  const daySpanPx = 12 * cfg.pxPerHour;
  const relMs = ms - originMs;
  const dayIdx = Math.floor(relMs / GEAR_DAY_MS);
  const inDayMs = relMs - dayIdx * GEAR_DAY_MS;

  let px = 0;
  if (dayIdx >= 0) {
    for (let k = 0; k < dayIdx; k++) {
      px += daySpanPx + getNightSpanPx(k, cfg);
    }
  } else {
    for (let k = -1; k >= dayIdx; k--) {
      px -= daySpanPx + getNightSpanPx(k, cfg);
    }
  }

  if (inDayMs <= 12 * GEAR_HOUR_MS) {
    return px + (inDayMs / GEAR_HOUR_MS) * cfg.pxPerHour;
  }
  const nightFrac = (inDayMs - 12 * GEAR_HOUR_MS) / (12 * GEAR_HOUR_MS);
  return px + daySpanPx + nightFrac * getNightSpanPx(dayIdx, cfg);
}

export function worldPxToMs(targetPx: number, cfg: NightFoldConfig): number {
  const originMs = cfg.todayStartMs + GEAR_CORE_START_H * GEAR_HOUR_MS;
  if (!isNightFoldActive(cfg)) {
    return originMs + (targetPx / cfg.pxPerHour) * GEAR_HOUR_MS;
  }
  const daySpanPx = 12 * cfg.pxPerHour;
  let px = 0;
  let dayIdx = 0;

  if (targetPx >= 0) {
    while (dayIdx < 600) {
      const cyclePx = daySpanPx + getNightSpanPx(dayIdx, cfg);
      if (px + cyclePx > targetPx) break;
      px += cyclePx;
      dayIdx++;
    }
  } else {
    while (dayIdx > -600) {
      dayIdx--;
      const cyclePx = daySpanPx + getNightSpanPx(dayIdx, cfg);
      px -= cyclePx;
      if (px <= targetPx) break;
    }
  }

  const remPx = targetPx - px;
  const baseMs = originMs + dayIdx * GEAR_DAY_MS;
  if (remPx <= daySpanPx) {
    return baseMs + (remPx / cfg.pxPerHour) * GEAR_HOUR_MS;
  }
  const nightPx = getNightSpanPx(dayIdx, cfg);
  const frac = (remPx - daySpanPx) / Math.max(1, nightPx);
  return baseMs + 12 * GEAR_HOUR_MS + frac * 12 * GEAR_HOUR_MS;
}

export function getGearLodTier(primarySizePx: number, vertical: boolean): GearLodTier {
  if (vertical) {
    if (primarySizePx >= 68) return "detail";
    if (primarySizePx >= 32) return "compact";
    if (primarySizePx >= 12) return "bar";
    return "micro";
  }
  if (primarySizePx >= 150) return "detail";
  if (primarySizePx >= 56) return "compact";
  if (primarySizePx >= 14) return "bar";
  return "micro";
}

export type SwimlaneLayoutOptions = {
  pxPerHour?: number;
  vertical?: boolean;
  minGapPx?: number;
};

export function layoutGearSwimlanes(
  items: GearTimelineEntry[],
  maxLanes: number,
  options?: SwimlaneLayoutOptions,
): {
  placed: GearPlacedEntry[];
  overflowGroups: GearOverflowGroup[];
  usedLanes: number;
  overflowCount: number;
} {
  const prioRank: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
  const pph = options?.pxPerHour;
  const vertical = options?.vertical ?? false;
  const minGapPx = options?.minGapPx ?? 6;

  // Classify whether a card is wide enough to render text inline (regular) vs. short/narrow
  const isRegularCard = (entry: GearTimelineEntry): boolean => {
    if (!pph || pph <= 0 || vertical) return true;
    const rawSpanPx = ((entry.endMs - entry.startMs) / GEAR_HOUR_MS) * pph;
    return rawSpanPx >= 56;
  };

  // Place regular (wide) cards in upper lanes first so short cards can flare downward into open lower space
  const sorted = [...items].sort((a, b) => {
    const regA = isRegularCard(a) ? 0 : 1;
    const regB = isRegularCard(b) ? 0 : 1;
    if (regA !== regB) return regA - regB;
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    if (prioRank[a.priority] !== prioRank[b.priority]) return prioRank[a.priority] - prioRank[b.priority];
    return (b.endMs - b.startMs) - (a.endMs - a.startMs);
  });

  // Compute visual end timestamp accounting for minimum rendered box width + breathing gap
  // so closely packed cards automatically stagger vertically into separate lanes when zoomed out.
  const effectiveEndOf = (entry: GearTimelineEntry): number => {
    if (!pph || pph <= 0) return entry.endMs;
    const rawSpanPx = ((entry.endMs - entry.startMs) / GEAR_HOUR_MS) * pph;
    const lod = getGearLodTier(rawSpanPx, vertical);
    const minVisualPx = lod === "micro" ? 6 : 14;
    const occupiedPx = Math.max(rawSpanPx, minVisualPx) + minGapPx;
    return Math.max(entry.endMs, entry.startMs + (occupiedPx / pph) * GEAR_HOUR_MS);
  };

  const laneEnds = Array<number>(maxLanes).fill(-Infinity);
  const placed: GearPlacedEntry[] = [];
  const placedEndMs = new Map<string, number>();
  const overflowRaw: GearTimelineEntry[] = [];

  for (const entry of sorted) {
    const effEnd = effectiveEndOf(entry);
    const laneIdx = laneEnds.findIndex(endTime => endTime <= entry.startMs);
    if (laneIdx === -1) {
      overflowRaw.push(entry);
    } else {
      laneEnds[laneIdx] = effEnd;
      placedEndMs.set(entry.id, effEnd);
      placed.push({ entry, laneIdx, localLanes: 1 });
    }
  }

  // Sort placed items chronologically before computing connected-component concurrency clusters
  placed.sort((a, b) => a.entry.startMs - b.entry.startMs);

  // Compute local concurrency clusters using visual occupied spans so staggered cards align cleanly
  const clusters: { items: GearPlacedEntry[]; maxEndMs: number; maxLane: number }[] = [];
  for (const item of placed) {
    const effEnd = placedEndMs.get(item.entry.id) ?? item.entry.endMs;
    const last = clusters[clusters.length - 1];
    if (last && item.entry.startMs < last.maxEndMs) {
      last.items.push(item);
      last.maxEndMs = Math.max(last.maxEndMs, effEnd);
      last.maxLane = Math.max(last.maxLane, item.laneIdx);
    } else {
      clusters.push({ items: [item], maxEndMs: effEnd, maxLane: item.laneIdx });
    }
  }
  for (const cluster of clusters) {
    const localLanes = cluster.maxLane + 1;
    for (const item of cluster.items) {
      item.localLanes = localLanes;
    }
  }

  const overflowGroups: GearOverflowGroup[] = [];
  for (const entry of overflowRaw) {
    const existing = overflowGroups.find(g => entry.startMs <= g.endMs + 15 * 60_000);
    if (existing) {
      existing.entries.push(entry);
      existing.endMs = Math.max(existing.endMs, entry.endMs);
    } else {
      overflowGroups.push({
        id: "ov-" + entry.id,
        startMs: entry.startMs,
        endMs: entry.endMs,
        entries: [entry],
      });
    }
  }

  const usedLanes = placed.reduce((max, p) => Math.max(max, p.laneIdx + 1), 0);
  return { placed, overflowGroups, usedLanes, overflowCount: overflowRaw.length };
}

export type GearWaveDot = {
  id: string;
  x: number;
  y: number;
  size: "sm" | "md" | "lg";
  variant: "ev" | "todo" | "todo-hi";
  entry: GearTimelineEntry;
};

export type GearWaveCluster = {
  id: string;
  left: number;
  width: number;
  centerX: number;
  startMs: number;
  endMs: number;
  totalDurationMs: number;
  entries: GearTimelineEntry[];
};

export type GearWaveStop = {
  offsetPct: number;
  color: string;
};

export type GearWaveHeatmap = {
  backAreaD: string;
  mainAreaD: string;
  mainStrokeD: string;
  strokeStops: GearWaveStop[];
  dots: GearWaveDot[];
  clusters: GearWaveCluster[];
  height: number;
};

function buildSmoothWavePath(
  points: { x: number; y: number }[],
  minY: number,
  baseY: number,
  closeArea: boolean,
): string {
  if (points.length === 0) return "";
  const clampY = (y: number) => Math.max(minY, Math.min(baseY, y));
  const parts: string[] = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(points.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    parts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    );
  }
  if (closeArea) {
    const last = points[points.length - 1];
    parts.push(`L ${last.x.toFixed(1)} ${(baseY + 1).toFixed(1)}`);
    parts.push(`L ${points[0].x.toFixed(1)} ${(baseY + 1).toFixed(1)}`);
    parts.push("Z");
  }
  return parts.join(" ");
}

function heatStrokeColor(intensity: number): string {
  if (intensity >= 0.72) return "#195632";
  if (intensity >= 0.45) return "#2e7c49";
  if (intensity >= 0.2) return "#4f9d68";
  return "#79bf8d";
}

/**
 * Computes the A2+ organic double-layer wave heatmap, time-positioned star dots
 * (sized by duration, colored by event/todo status), and clickable peak clusters
 * for the horizontal gear ruler's teeth band.
 */
export function buildGearWaveHeatmap(
  entries: GearTimelineEntry[],
  axisSize: number,
  height: number,
  pxPerHour: number,
  msToPos: (ms: number) => number,
): GearWaveHeatmap {
  const safeW = Math.max(120, Math.round(axisSize));
  const baseY = height - 1;
  const minY = 3;

  // Include entries slightly outside the viewport so waves enter/exit edges smoothly
  const marginPx = 72;
  const positioned = entries
    .map(entry => {
      const startX = msToPos(entry.startMs);
      const endX = msToPos(entry.endMs);
      const midX = (startX + endX) / 2;
      const spanPx = Math.max(2, endX - startX);
      const durationHours = Math.max(0.08, (entry.endMs - entry.startMs) / GEAR_HOUR_MS);
      return { entry, startX, endX, midX, spanPx, durationHours };
    })
    .filter(item => item.endX >= -marginPx && item.startX <= safeW + marginPx);

  if (positioned.length === 0) {
    return {
      backAreaD: "",
      mainAreaD: "",
      mainStrokeD: "",
      strokeStops: [],
      dots: [],
      clusters: [],
      height,
    };
  }

  const stepPx = 8;
  const sampleCount = Math.max(24, Math.ceil(safeW / stepPx));
  const mainPoints: { x: number; y: number }[] = [];
  const backPoints: { x: number; y: number }[] = [];
  const intensities: number[] = [];

  for (let i = 0; i <= sampleCount; i++) {
    const x = i === sampleCount ? safeW : (i / sampleCount) * safeW;
    let mainVal = 0;
    let backVal = 0;

    for (const item of positioned) {
      const dx = x - item.midX;
      const sigma = Math.max(11, Math.min(34, item.spanPx * 0.48 + 11));
      if (Math.abs(dx) > sigma * 3.4) continue;
      const gaussMain = Math.exp(-(dx * dx) / (2 * sigma * sigma));
      const sigmaBack = sigma * 1.28;
      const gaussBack = Math.exp(-(dx * dx) / (2 * sigmaBack * sigmaBack));

      const mainWeight = 0.56 + Math.min(1.65, item.durationHours * 0.42);
      const backWeight = 0.65 + Math.min(2.1, item.durationHours * 0.55);
      mainVal += gaussMain * mainWeight;
      backVal += gaussBack * backWeight;
    }

    const normMain = mainVal < 0.025 ? 0 : 1 - Math.exp(-mainVal / 1.75);
    const normBack = backVal < 0.02 ? 0 : 1 - Math.exp(-backVal / 1.55);
    intensities.push(normMain);

    const maxMainRise = height - 7;
    const maxBackRise = height - 4;
    mainPoints.push({ x, y: baseY - normMain * maxMainRise });
    backPoints.push({ x, y: baseY - normBack * maxBackRise });
  }

  const mainAreaD = buildSmoothWavePath(mainPoints, minY, baseY, true);
  const mainStrokeD = buildSmoothWavePath(mainPoints, minY, baseY, false);
  const backAreaD = buildSmoothWavePath(backPoints, minY - 1, baseY, true);

  // Sample horizontal heat-spectrum gradient stops along the wave stroke
  const stopCount = 12;
  const strokeStops: GearWaveStop[] = [];
  for (let s = 0; s <= stopCount; s++) {
    const frac = s / stopCount;
    const idx = Math.min(intensities.length - 1, Math.round(frac * (intensities.length - 1)));
    strokeStops.push({
      offsetPct: Math.round(frac * 100),
      color: heatStrokeColor(intensities[idx]),
    });
  }

  // Helper to sample ridge Y at any X
  const sampleRidgeY = (x: number) => {
    const frac = Math.max(0, Math.min(1, x / safeW));
    const idx = Math.min(mainPoints.length - 1, Math.round(frac * (mainPoints.length - 1)));
    return mainPoints[idx]?.y ?? baseY;
  };

  // Build organic time-positioned star dots inside the wave body
  const visibleItems = positioned
    .filter(item => item.midX >= 2 && item.midX <= safeW - 2)
    .sort((a, b) => a.midX - b.midX);

  const dots: GearWaveDot[] = [];
  for (const item of visibleItems) {
    const mins = (item.entry.endMs - item.entry.startMs) / 60_000;
    const size: GearWaveDot["size"] = mins >= 120 ? "lg" : mins >= 30 ? "md" : "sm";
    const variant: GearWaveDot["variant"] =
      item.entry.kind === "event"
        ? "ev"
        : item.entry.priority === "high"
          ? "todo-hi"
          : "todo";

    const ridgeY = sampleRidgeY(item.midX);
    const minDotY = Math.max(6, ridgeY + 3.5);
    const maxDotY = height - 4.5;
    let y = Math.min(maxDotY, Math.max(minDotY, ridgeY + (maxDotY - ridgeY) * 0.45));

    // Gently stagger vertically if another dot sits within 8px horizontally
    const nearbyCount = dots.filter(d => Math.abs(d.x - item.midX) < 8).length;
    if (nearbyCount > 0) {
      const spanY = Math.max(4, maxDotY - minDotY);
      const frac = ((nearbyCount % 3) + 0.5) / 3;
      y = minDotY + spanY * frac;
    }

    dots.push({
      id: item.entry.id,
      x: item.midX,
      y,
      size,
      variant,
      entry: item.entry,
    });
  }

  // Build clickable peak clusters (by local day when zoomed out, or by contiguous gap <= 42px when zoomed in)
  const clusters: GearWaveCluster[] = [];
  const groupByDay = pxPerHour < 20;

  for (const item of visibleItems) {
    const itemDay = startOfLocalDayMs(item.entry.startMs);
    const last = clusters[clusters.length - 1];
    const canMerge =
      last &&
      (groupByDay
        ? startOfLocalDayMs(last.entries[0].startMs) === itemDay
        : item.startX <= last.left + last.width + 38);

    if (canMerge && last) {
      const rightEdge = Math.max(last.left + last.width, item.endX);
      last.left = Math.min(last.left, item.startX);
      last.width = Math.max(28, rightEdge - last.left);
      last.centerX = last.left + last.width / 2;
      last.startMs = Math.min(last.startMs, item.entry.startMs);
      last.endMs = Math.max(last.endMs, item.entry.endMs);
      last.totalDurationMs += Math.max(60_000, item.entry.endMs - item.entry.startMs);
      last.entries.push(item.entry);
    } else {
      const rawW = Math.max(28, item.endX - item.startX);
      const left = Math.max(0, Math.min(safeW - rawW, item.midX - rawW / 2));
      clusters.push({
        id: "wc-" + item.entry.id,
        left,
        width: rawW,
        centerX: left + rawW / 2,
        startMs: item.entry.startMs,
        endMs: item.entry.endMs,
        totalDurationMs: Math.max(60_000, item.entry.endMs - item.entry.startMs),
        entries: [item.entry],
      });
    }
  }

  return {
    backAreaD,
    mainAreaD,
    mainStrokeD,
    strokeStops,
    dots,
    clusters,
    height,
  };
}
