import { describe, expect, it } from "vitest";
import {
  normalizeDateTimeLocal,
  normalizeParsedVoiceTask,
  parsedTaskToTodoDraft,
  parsedTaskToTodoItem,
  resolveAiParseUrl,
} from "@/lib/voice-task-ai";

describe("voice-task-ai", () => {
  it("resolves AI parse endpoint from explicit URL, OAuth exchange URL, or relative fallback", () => {
    expect(resolveAiParseUrl("/custom/parse-task", "http://localhost:3536/api/github-oauth"))
      .toBe("/custom/parse-task");
    expect(resolveAiParseUrl("", "http://localhost:3536/api/github-oauth"))
      .toBe("http://localhost:3536/api/parse-task");
    expect(resolveAiParseUrl("", "")).toBe("/api/parse-task");
  });

  it("normalizes datetime-local formats and date-only values", () => {
    expect(normalizeDateTimeLocal("2026-12-05T15:30")).toBe("2026-12-05T15:30");
    expect(normalizeDateTimeLocal("2026-12-05T15:30:00Z")).toBe("2026-12-05T15:30");
    expect(normalizeDateTimeLocal("2026-12-05 09:00")).toBe("2026-12-05T09:00");
    expect(normalizeDateTimeLocal("2026-12-05")).toBe("2026-12-05T18:00");
    expect(normalizeDateTimeLocal("")).toBeUndefined();
    expect(normalizeDateTimeLocal(null)).toBeUndefined();
  });

  it("normalizes parsed payload and converts to todo draft and todo item", () => {
    const parsed = normalizeParsedVoiceTask(
      {
        transcript: "明天下午三点把材料发给组织部张主任，高优",
        title: "提交职级晋升材料",
        dueDate: "2026-12-05T15:00:00",
        priority: "high",
        tags: ["人事", "党建"],
        department: "组织部",
        contactPerson: "张主任",
        steps: [{ content: "核对盖章", scheduledTime: "2026-12-05 14:00" }],
      },
      "fallback",
    );

    expect(parsed.dueDate).toBe("2026-12-05T15:00");
    expect(parsed.priority).toBe("high");
    expect(parsed.steps).toEqual([{ content: "核对盖章", scheduledTime: "2026-12-05T14:00" }]);

    const draft = parsedTaskToTodoDraft(parsed);
    expect(draft.title).toBe("提交职级晋升材料");
    expect(draft.steps?.[0].content).toBe("核对盖章");

    const item = parsedTaskToTodoItem(parsed);
    expect(item.id).toMatch(/^todo-/);
    expect(item.status).toBe("pending");
    expect(item.pinnedToToday).toBe(true);
    expect(item.dueDate).toBe("2026-12-05T15:00");
  });
});
