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
