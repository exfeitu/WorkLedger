import type { Priority, TodoItem, TodoStep } from "@/types";
import { BASE_TAGS } from "@/lib/constants";
import { genId } from "@/lib/utils";

export type ParsedVoiceStep = {
  content: string;
  scheduledTime?: string;
};

export type ParsedVoiceTask = {
  transcript: string;
  title: string;
  dueDate?: string;
  startTime?: string;
  priority: Priority;
  tags: string[];
  department?: string;
  contactPerson?: string;
  remarks?: string;
  steps?: ParsedVoiceStep[];
};

export type ParseVoiceTaskInput = {
  text?: string;
  audioBase64?: string;
  audioMimeType?: string;
  availableTags?: string[];
};

const LOCAL_DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const LOCAL_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * 推导 AI 解析接口地址：
 *  1. 优先读取 NEXT_PUBLIC_AI_PARSE_URL
 *  2. 其次复用已配置的 NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL 同域 /api/parse-task
 *  3. 默认走同源 /api/parse-task（适用于 Vercel 部署）
 */
export function resolveAiParseUrl(
  explicitUrl = process.env.NEXT_PUBLIC_AI_PARSE_URL,
  oauthExchangeUrl = process.env.NEXT_PUBLIC_GITHUB_OAUTH_EXCHANGE_URL,
): string {
  const custom = (explicitUrl ?? "").trim();
  if (custom) return custom;

  const oauth = (oauthExchangeUrl ?? "").trim();
  if (oauth) {
    try {
      const parsed = new URL(oauth);
      parsed.pathname = "/api/parse-task";
      parsed.search = "";
      parsed.hash = "";
      return parsed.toString();
    } catch {
      // ignore invalid URL
    }
  }

  return "/api/parse-task";
}

export function normalizeDateTimeLocal(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (LOCAL_DATETIME_RE.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(trimmed)) {
    return trimmed.slice(0, 16);
  }
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(trimmed)) {
    return trimmed.replace(" ", "T").slice(0, 16);
  }
  if (LOCAL_DATE_RE.test(trimmed)) {
    return `${trimmed}T18:00`;
  }
  return undefined;
}

export function normalizeParsedVoiceTask(raw: unknown, fallbackText = ""): ParsedVoiceTask {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const transcript = typeof obj.transcript === "string" && obj.transcript.trim()
    ? obj.transcript.trim()
    : fallbackText.trim();
  const title = typeof obj.title === "string" && obj.title.trim()
    ? obj.title.trim()
    : transcript.slice(0, 40) || "未命名任务";

  const priority: Priority =
    obj.priority === "high" || obj.priority === "low" || obj.priority === "medium"
      ? obj.priority
      : "medium";

  const rawTags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
        .map((t) => t.trim())
        .slice(0, 5)
    : [];

  const rawSteps = Array.isArray(obj.steps)
    ? obj.steps
        .map((s): ParsedVoiceStep | null => {
          if (!s || typeof s !== "object") return null;
          const record = s as Record<string, unknown>;
          const content = typeof record.content === "string" ? record.content.trim() : "";
          if (!content) return null;
          const scheduledTime = normalizeDateTimeLocal(record.scheduledTime);
          return scheduledTime ? { content, scheduledTime } : { content };
        })
        .filter((s): s is ParsedVoiceStep => s !== null)
    : [];

  const department = typeof obj.department === "string" && obj.department.trim()
    ? obj.department.trim()
    : undefined;
  const contactPerson = typeof obj.contactPerson === "string" && obj.contactPerson.trim()
    ? obj.contactPerson.trim()
    : undefined;
  const remarks = typeof obj.remarks === "string" && obj.remarks.trim()
    ? obj.remarks.trim()
    : undefined;

  return {
    transcript,
    title,
    dueDate: normalizeDateTimeLocal(obj.dueDate),
    startTime: normalizeDateTimeLocal(obj.startTime),
    priority,
    tags: rawTags.length > 0 ? rawTags : ["其他"],
    department,
    contactPerson,
    remarks,
    steps: rawSteps.length > 0 ? rawSteps : undefined,
  };
}

export function parsedTaskToTodoDraft(parsed: ParsedVoiceTask): Partial<TodoItem> {
  const steps: TodoStep[] | undefined = parsed.steps?.map((step) => ({
    id: genId("step"),
    content: step.content,
    completed: false,
    scheduledTime: step.scheduledTime,
  }));

  return {
    title: parsed.title,
    dueDate: parsed.dueDate,
    startTime: parsed.startTime,
    priority: parsed.priority,
    status: "pending",
    tags: parsed.tags.length > 0 ? parsed.tags : ["其他"],
    department: parsed.department,
    contactPerson: parsed.contactPerson,
    remarks: parsed.remarks,
    steps,
  };
}

export function parsedTaskToTodoItem(parsed: ParsedVoiceTask): TodoItem {
  const draft = parsedTaskToTodoDraft(parsed);
  return {
    id: genId("todo"),
    title: draft.title ?? parsed.title,
    dueDate: draft.dueDate,
    startTime: draft.startTime,
    priority: draft.priority ?? "medium",
    status: "pending",
    tags: draft.tags ?? ["其他"],
    department: draft.department,
    contactPerson: draft.contactPerson,
    remarks: draft.remarks,
    parentId: null,
    pinnedToToday: true,
    steps: draft.steps,
    updatedAt: new Date().toISOString(),
  };
}

function formatLocalNow(date = new Date()): { nowLocal: string; weekday: string } {
  const pad = (n: number) => String(n).padStart(2, "0");
  const nowLocal = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const weekdays = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
  return { nowLocal, weekday: weekdays[date.getDay()] ?? "" };
}

export async function parseVoiceTask(input: ParseVoiceTaskInput): Promise<ParsedVoiceTask> {
  const url = resolveAiParseUrl();
  const { nowLocal, weekday } = formatLocalNow();
  const availableTags = Array.from(new Set([...BASE_TAGS, ...(input.availableTags ?? [])]));

  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        text: input.text?.trim() || undefined,
        audioBase64: input.audioBase64 || undefined,
        audioMimeType: input.audioMimeType || undefined,
        nowLocal,
        weekday,
        availableTags,
      }),
      signal: AbortSignal.timeout(35000),
    });
  } catch (error) {
    throw new Error(
      `无法连接 AI 解析服务（${error instanceof Error ? error.message : "网络错误"}）。请确认已部署 Vercel 接口并可正常访问。`,
    );
  }

  const data = (await response.json().catch(() => null)) as
    | { task?: unknown; error?: string; error_description?: string }
    | null;

  if (!response.ok || !data?.task) {
    const detail = data?.error_description || data?.error || `HTTP ${response.status}`;
    throw new Error(`AI 解析失败：${detail}`);
  }

  return normalizeParsedVoiceTask(data.task, input.text ?? "");
}
