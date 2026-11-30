import type { MemoItem } from "@/types";

export function upsertMemo(memos: MemoItem[], memo: MemoItem): MemoItem[] {
  return memos.some((item) => item.id === memo.id)
    ? memos.map((item) => item.id === memo.id ? memo : item)
    : [...memos, memo];
}

export function deleteMemoById(memos: MemoItem[], id: string): MemoItem[] {
  return memos.filter((item) => item.id !== id);
}

export function toggleMemoStep(memos: MemoItem[], memoId: string, stepId: string, updatedAt: string): MemoItem[] {
  return memos.map((memo) => memo.id === memoId
    ? { ...memo, updatedAt, steps: (memo.steps ?? []).map((step) =>
        step.id === stepId ? { ...step, completed: !step.completed } : step) }
    : memo);
}
