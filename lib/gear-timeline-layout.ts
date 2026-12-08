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

export type GearWaveNeedle = {
  id: string;
  x: number;
  height: number;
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
  fillStops: GearWaveStop[];
  needles: GearWaveNeedle[];
  clusters: GearWaveCluster[];
  height: number;
};

/**
 * Monotone cubic Hermite spline (Fritsch-Carlson) converted to SVG cubic Bézier segments.
 * Guarantees C1 smoothness with zero overshoot or kinks at every zoom scale.
 */
function buildSmoothWavePath(
  points: { x: number; y: number }[],
  minY: number,
  baseY: number,
  closeArea: boolean,
): string {
  const n = points.length;
  if (n === 0) return "";
  if (n === 1) return `M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`;

  const dx: number[] = new Array(n - 1);
  const dy: number[] = new Array(n - 1);
  const slopes: number[] = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    dx[i] = Math.max(0.001, points[i + 1].x - points[i].x);
    dy[i] = points[i + 1].y - points[i].y;
    slopes[i] = dy[i] / dx[i];
  }

  const tangents: number[] = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) * 0.5;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(slopes[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / slopes[i];
      const b = tangents[i + 1] / slopes[i];
      const sq = a * a + b * b;
      if (sq > 9) {
        const t = 3 / Math.sqrt(sq);
        tangents[i] = t * a * slopes[i];
        tangents[i + 1] = t * b * slopes[i];
      }
    }
  }

  const clampY = (y: number) => Math.max(minY, Math.min(baseY, y));
  const parts: string[] = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`];
  for (let i = 0; i < n - 1; i++) {
    const p1 = points[i];
    const p2 = points[i + 1];
    const step = dx[i] / 3;
    const cp1x = p1.x + step;
    const cp1y = clampY(p1.y + tangents[i] * step);
    const cp2x = p2.x - step;
    const cp2y = clampY(p2.y - tangents[i + 1] * step);
    parts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
    );
  }
  if (closeArea) {
    const last = points[n - 1];
    parts.push(`L ${last.x.toFixed(1)} ${(baseY + 1).toFixed(1)}`);
    parts.push(`L ${points[0].x.toFixed(1)} ${(baseY + 1).toFixed(1)}`);
    parts.push("Z");
  }
  return parts.join(" ");
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * Math.max(0, Math.min(1, t)));
}

function heatStrokeColor(intensity: number): string {
  const t = Math.max(0, Math.min(1, intensity));
  // Smooth continuous spectrum: pale mint (#9bd4ab) -> emerald (#499963) -> deep forest (#195a34)
  if (t < 0.5) {
    const k = t * 2;
    return `rgb(${lerpChannel(155, 73, k)}, ${lerpChannel(212, 153, k)}, ${lerpChannel(171, 99, k)})`;
  }
  const k = (t - 0.5) * 2;
  return `rgb(${lerpChannel(73, 25, k)}, ${lerpChannel(153, 90, k)}, ${lerpChannel(99, 52, k)})`;
}

function heatFillColor(intensity: number): string {
  const t = Math.max(0, Math.min(1, intensity));
  const alpha = (0.06 + t * 0.52).toFixed(3);
  if (t < 0.5) {
    const k = t * 2;
    return `rgba(${lerpChannel(184, 86, k)}, ${lerpChannel(228, 174, k)}, ${lerpChannel(196, 114, k)}, ${alpha})`;
  }
  const k = (t - 0.5) * 2;
  return `rgba(${lerpChannel(86, 26, k)}, ${lerpChannel(174, 96, k)}, ${lerpChannel(114, 54, k)}, ${alpha})`;
}

function smoothArray(values: number[], passes: number): number[] {
  let cur = values;
  for (let p = 0; p < passes; p++) {
    const next = new Array<number>(cur.length);
    for (let i = 0; i < cur.length; i++) {
      const prev = cur[Math.max(0, i - 1)];
      const self = cur[i];
      const after = cur[Math.min(cur.length - 1, i + 1)];
      next[i] = prev * 0.25 + self * 0.5 + after * 0.25;
    }
    cur = next;
  }
  return cur;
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

  // Include entries generously outside the viewport so wide smooth swells enter/exit cleanly
  const marginPx = 160;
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
      fillStops: [],
      needles: [],
      clusters: [],
      height,
    };
  }

  const stepPx = 6;
  const sampleCount = Math.max(36, Math.ceil(safeW / stepPx));
  const rawMain: number[] = new Array(sampleCount + 1);
  const rawBack: number[] = new Array(sampleCount + 1);

  for (let i = 0; i <= sampleCount; i++) {
    const x = i === sampleCount ? safeW : (i / sampleCount) * safeW;
    let mainVal = 0;
    let backVal = 0;

    for (const item of positioned) {
      const dx = x - item.midX;
      // Wide scale-adaptive Gaussian kernel so waves stay silky smooth at every zoom level
      const sigma = Math.max(26, Math.min(72, item.spanPx * 0.55 + 26));
      if (Math.abs(dx) > sigma * 3.5) continue;
      const gaussMain = Math.exp(-(dx * dx) / (2 * sigma * sigma));
      const sigmaBack = sigma * 1.32;
      const gaussBack = Math.exp(-(dx * dx) / (2 * sigmaBack * sigmaBack));

      const mainWeight = 0.52 + Math.min(1.65, item.durationHours * 0.42);
      const backWeight = 0.62 + Math.min(2.05, item.durationHours * 0.52);
      mainVal += gaussMain * mainWeight;
      backVal += gaussBack * backWeight;
    }

    rawMain[i] = mainVal < 0.015 ? 0 : 1 - Math.exp(-mainVal / 1.9);
    rawBack[i] = backVal < 0.012 ? 0 : 1 - Math.exp(-backVal / 1.65);
  }

  // Multi-pass smoothing eliminates micro-ripples and guarantees flowing ridges at all scales
  const smoothMain = smoothArray(rawMain, 3);
  const smoothBack = smoothArray(rawBack, 4);

  const mainPoints: { x: number; y: number }[] = [];
  const backPoints: { x: number; y: number }[] = [];
  const maxMainRise = height - 7;
  const maxBackRise = height - 4;

  for (let i = 0; i <= sampleCount; i++) {
    const x = i === sampleCount ? safeW : (i / sampleCount) * safeW;
    mainPoints.push({ x, y: baseY - smoothMain[i] * maxMainRise });
    backPoints.push({ x, y: baseY - smoothBack[i] * maxBackRise });
  }

  const mainAreaD = buildSmoothWavePath(mainPoints, minY, baseY, true);
  const mainStrokeD = buildSmoothWavePath(mainPoints, minY, baseY, false);
  const backAreaD = buildSmoothWavePath(backPoints, minY - 1, baseY, true);

  // Sample dense horizontal color-concentration gradient stops for both stroke and fill
  const stopCount = 24;
  const strokeStops: GearWaveStop[] = [];
  const fillStops: GearWaveStop[] = [];
  for (let s = 0; s <= stopCount; s++) {
    const frac = s / stopCount;
    const idx = Math.min(smoothMain.length - 1, Math.round(frac * (smoothMain.length - 1)));
    const offsetPct = Math.round(frac * 100);
    strokeStops.push({ offsetPct, color: heatStrokeColor(smoothMain[idx]) });
    fillStops.push({ offsetPct, color: heatFillColor(smoothMain[idx]) });
  }

  // Helper to sample ridge Y at any X
  const sampleRidgeY = (x: number) => {
    const frac = Math.max(0, Math.min(1, x / safeW));
    const idx = Math.min(mainPoints.length - 1, Math.round(frac * (mainPoints.length - 1)));
    return mainPoints[idx]?.y ?? baseY;
  };

  // Build precision vertical hairline needles inside the wave silhouette:
  // 1 needle = 1 item, height reflects duration, color distinguishes events vs todos.
  const visibleItems = positioned
    .filter(item => item.midX >= 2 && item.midX <= safeW - 2)
    .sort((a, b) => a.midX - b.midX);

  const needles: GearWaveNeedle[] = [];
  for (const item of visibleItems) {
    const variant: GearWaveNeedle["variant"] =
      item.entry.kind === "event"
        ? "ev"
        : item.entry.priority === "high"
          ? "todo-hi"
          : "todo";

    // Nudge slightly if another needle occupies the exact same x so simultaneous items stay countable
    let x = item.midX;
    const prevNeedle = needles[needles.length - 1];
    if (prevNeedle && Math.abs(x - prevNeedle.x) < 3.4) {
      x = Math.min(safeW - 2, prevNeedle.x + 3.4);
    }

    const ridgeY = sampleRidgeY(x);
    const maxUnderWave = Math.max(8, Math.min(height - 6, Math.round(height - ridgeY - 1)));
    const durationRatio = Math.min(1, item.durationHours / 3.5);
    const needleH = Math.round(Math.max(7, Math.min(maxUnderWave, 7 + durationRatio * (maxUnderWave - 7))));

    needles.push({
      id: item.entry.id,
      x,
      height: needleH,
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
    fillStops,
    needles,
    clusters,
    height,
  };
}
