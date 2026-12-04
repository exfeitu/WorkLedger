import { describe, expect, it } from "vitest";
import { patchVoiceQueueParsed, updateQueueItemPriority, type VoiceQueueItem } from "@/lib/voice-task-queue";

describe("voice-task-queue", () => {
  const baseItems: VoiceQueueItem[] = [
    {
      id: "vq-1",
      createdAt: "2026-12-04T12:00:00.000Z",
      source: "voice",
      status: "ready",
      rawText: "明天下午三点发材料给组织部",
      parsed: {
        transcript: "明天下午三点发材料给组织部",
        title: "发材料给组织部",
        dueDate: "2026-12-05T15:00",
        priority: "medium",
        tags: ["人事"],
      },
    },
    {
      id: "vq-2",
      createdAt: "2026-12-04T12:01:00.000Z",
      source: "text",
      status: "parsing",
      rawText: "后天上午开会",
    },
  ];

  it("patches parsed fields on target ready item without touching parsing items", () => {
    const next = patchVoiceQueueParsed(baseItems, "vq-1", {
      title: "提交职级晋升材料",
      dueDate: "2026-12-05T16:30",
    });
    expect(next[0].parsed?.title).toBe("提交职级晋升材料");
    expect(next[0].parsed?.dueDate).toBe("2026-12-05T16:30");
    expect(next[1]).toEqual(baseItems[1]);
  });

  it("updates priority via helper", () => {
    const next = updateQueueItemPriority(baseItems, "vq-1", "high");
    expect(next[0].parsed?.priority).toBe("high");
  });
});
