import { describe, expect, it } from "vitest";
import type { MemoItem } from "@/types";
import { upsertMemo, deleteMemoById, toggleMemoStep } from "@/lib/memo-operations";

const memo: MemoItem = {
  id: "m", type: "checklist", title: "SOP", tags: [],
  createdAt: "old", updatedAt: "old",
  steps: [{ id: "s", content: "check", completed: false }],
};

describe("memo operations", () => {
  it("inserts and updates without changing the input", () => {
    const original = [memo];
    const updated = upsertMemo(original, { ...memo, title: "new" });
    expect(updated).toHaveLength(1);
    expect(updated[0].title).toBe("new");
    expect(original[0].title).toBe("SOP");
    expect(upsertMemo([], memo)).toEqual([memo]);
  });
  it("toggles only the chosen step and updates its memo timestamp", () => {
    const other = { ...memo, id: "other" };
    const result = toggleMemoStep([memo, other], "m", "s", "new");
    expect(result[0].steps?.[0].completed).toBe(true);
    expect(result[0].updatedAt).toBe("new");
    expect(result[1]).toBe(other);
    expect(memo.steps?.[0].completed).toBe(false);
  });
  it("deletes only the selected memo", () => {
    const other = { ...memo, id: "other" };
    expect(deleteMemoById([memo, other], "m")).toEqual([other]);
  });
});
