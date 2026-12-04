import type { Priority } from "@/types";
import type { ParsedVoiceTask } from "@/lib/voice-task-ai";

export type VoiceQueueItemStatus = "parsing" | "ready" | "error";

export type VoiceQueueItem = {
  id: string;
  createdAt: string;
  source: "voice" | "text";
  status: VoiceQueueItemStatus;
  rawText?: string;
  parsed?: ParsedVoiceTask;
  error?: string;
};

export const VOICE_QUEUE_STORAGE_KEY = "work-ledger-voice-queue-v1";
export const VOICE_QUEUE_CHANGE_EVENT = "work-ledger-voice-queue-change";

export function loadVoiceQueue(): VoiceQueueItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(VOICE_QUEUE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is VoiceQueueItem => Boolean(item && typeof item === "object" && typeof item.id === "string"))
      .map((item) =>
        // 页面刷新后，之前未完成的 parsing 状态无法继续，转为可重试/可丢弃的 error 状态
        item.status === "parsing"
          ? { ...item, status: "error" as const, error: "上次解析因页面刷新中断，请重新输入或重试" }
          : item,
      );
  } catch {
    return [];
  }
}

export function saveVoiceQueue(items: VoiceQueueItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(VOICE_QUEUE_STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new Event(VOICE_QUEUE_CHANGE_EVENT));
  } catch {
    // ignore quota errors
  }
}

export function patchVoiceQueueParsed(
  items: VoiceQueueItem[],
  id: string,
  patch: Partial<Pick<ParsedVoiceTask, "title" | "dueDate" | "priority" | "remarks">>,
): VoiceQueueItem[] {
  return items.map((item) => {
    if (item.id !== id || !item.parsed) return item;
    return {
      ...item,
      parsed: {
        ...item.parsed,
        ...patch,
      },
    };
  });
}

export function updateQueueItemPriority(
  items: VoiceQueueItem[],
  id: string,
  priority: Priority,
): VoiceQueueItem[] {
  return patchVoiceQueueParsed(items, id, { priority });
}
