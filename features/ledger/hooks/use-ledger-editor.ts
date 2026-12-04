"use client";

import { useCallback, useState } from "react";
import type { EventItem, TodoItem } from "@/types";
import type { AppData } from "@/hooks/use-app-data";
import { upsertTodo, upsertWorkRecord, deleteWorkRecord, deleteTodos } from "@/lib/ledger-operations";

export function useLedgerEditor({
  events,
  todos,
  setData,
  onQueueItemConfirmed,
}: Pick<AppData, "events" | "todos" | "setData"> & {
  onQueueItemConfirmed?: (queueItemId: string) => void;
}) {
  const [showWorkRecordPanel, setShowWorkRecordPanel] = useState(false);
  const [showTaskFormPanel, setShowTaskFormPanel] = useState(false);
  const [showVoiceCapture, setShowVoiceCapture] = useState(false);
  const [taskDraft, setTaskDraft] = useState<Partial<TodoItem> | undefined>(undefined);
  const [draftQueueItemId, setDraftQueueItemId] = useState<string | null>(null);
  const [editingEvent, setEditingEvent] = useState<EventItem | undefined>(undefined);
  const [editingTodo, setEditingTodo] = useState<TodoItem | undefined>(undefined);

  const handleSaveTask = useCallback((todo: TodoItem) => {
    setData(upsertTodo({ events, todos }, todo));
    if (draftQueueItemId) {
      onQueueItemConfirmed?.(draftQueueItemId);
      setDraftQueueItemId(null);
    }
    setShowTaskFormPanel(false);
    setTaskDraft(undefined);
    setEditingTodo(undefined);
  }, [events, todos, setData, draftQueueItemId, onQueueItemConfirmed]);

  const handleEditVoiceDraft = useCallback((draft: Partial<TodoItem>, queueItemId: string) => {
    setTaskDraft(draft);
    setDraftQueueItemId(queueItemId);
    setShowTaskFormPanel(true);
  }, []);

  const handleSaveWorkRecord = useCallback((event: EventItem, linkedTodoId: string | null) => {
    setData(upsertWorkRecord({ events, todos }, event, linkedTodoId));
    setShowWorkRecordPanel(false);
    setEditingEvent(undefined);
  }, [events, todos, setData]);

  const handleDeleteEvent = useCallback((id: string) => {
    setData(deleteWorkRecord({ events, todos }, id));
    setEditingEvent(undefined);
  }, [events, todos, setData]);

  const handleDeleteTodo = useCallback((id: string) => {
    setData(deleteTodos({ events, todos }, new Set([id])));
    setEditingTodo(undefined);
  }, [events, todos, setData]);

  const closeEditors = useCallback(() => {
    setShowWorkRecordPanel(false);
    setShowTaskFormPanel(false);
    setTaskDraft(undefined);
    setDraftQueueItemId(null);
    setEditingEvent(undefined);
    setEditingTodo(undefined);
  }, []);

  return {
    showWorkRecordPanel, setShowWorkRecordPanel, showTaskFormPanel, setShowTaskFormPanel,
    showVoiceCapture, setShowVoiceCapture, taskDraft, setTaskDraft, handleEditVoiceDraft,
    editingEvent, setEditingEvent, editingTodo, setEditingTodo,
    handleSaveTask, handleSaveWorkRecord, handleDeleteEvent, handleDeleteTodo, closeEditors,
  };
}
