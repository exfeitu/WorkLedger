"use client";

import { useState, type RefObject } from "react";
import type { Priority, TodoItem } from "@/types";
import { BASE_TAGS } from "@/lib/constants";
import { parsedTaskToTodoDraft, parsedTaskToTodoItem } from "@/lib/voice-task-ai";
import type { VoiceQueueItem } from "@/lib/voice-task-queue";
import type { useVoiceTaskQueue } from "@/hooks/use-voice-task-queue";

type VoiceQueueController = ReturnType<typeof useVoiceTaskQueue>;

type VoiceTaskPanelProps = {
  captureOpen: boolean;
  onOpenCapture: () => void;
  onCloseCapture: () => void;
  queue: VoiceQueueController;
  customTags?: string[];
  onTagCreated?: (tag: string) => void;
  onConfirmTodo: (todo: TodoItem) => void;
  onEditDraft: (draft: Partial<TodoItem>, queueItemId: string) => void;
  sectionRef?: RefObject<HTMLElement>;
};

function formatTimer(seconds: number): string {
  const m = String(Math.floor(seconds / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function formatCreatedClock(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(+d)) return "";
  return d.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
}

export function VoiceTaskPanel({
  captureOpen,
  onOpenCapture,
  onCloseCapture,
  queue,
  customTags = [],
  onTagCreated,
  onConfirmTodo,
  onEditDraft,
  sectionRef,
}: VoiceTaskPanelProps) {
  const [inputText, setInputText] = useState("");
  const {
    items,
    recording,
    recordSeconds,
    captureError,
    toggleRecording,
    enqueueText,
    retryItem,
    updateItem,
    removeItem,
    clearQueue,
  } = queue;

  if (!captureOpen && items.length === 0) {
    return null;
  }

  const readyItems = items.filter((item) => item.status === "ready" && item.parsed);

  const handleEnqueueText = () => {
    if (enqueueText(inputText)) {
      setInputText("");
    }
  };

  const confirmOne = (item: VoiceQueueItem) => {
    if (!item.parsed || !item.parsed.title.trim()) return;
    for (const tag of item.parsed.tags) {
      if (!BASE_TAGS.includes(tag) && !customTags.includes(tag)) {
        onTagCreated?.(tag);
      }
    }
    onConfirmTodo(parsedTaskToTodoItem(item.parsed));
    removeItem(item.id);
  };

  const handleConfirmAll = () => {
    for (const item of readyItems) {
      confirmOne(item);
    }
  };

  return (
    <section ref={sectionRef} className="grid overview-grid voice-queue-wrapper" aria-label="语音与AI待确认任务队列">
      <article className="panel section-card voice-queue-panel">
        <div className="section-head section-head-tight">
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h2>🎙️ AI 待确认任务</h2>
            {items.length > 0 && (
              <span className="todo-count-badge">待处理 {items.length} 条</span>
            )}
          </div>
          <div className="voice-queue-head-actions">
            {!captureOpen && (
              <button type="button" className="ghost-button" onClick={onOpenCapture}>
                + 继续录入
              </button>
            )}
            {readyItems.length >= 2 && (
              <button type="button" className="primary-button voice-queue-sm-btn" onClick={handleConfirmAll}>
                ✅ 全部确认 ({readyItems.length})
              </button>
            )}
            {items.length > 0 && (
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  if (confirm("确定清空所有待确认卡片吗？")) clearQueue();
                }}
              >
                清空队列
              </button>
            )}
            {captureOpen && (
              <button
                type="button"
                className="ghost-button"
                onClick={onCloseCapture}
                disabled={recording}
              >
                收起录入
              </button>
            )}
          </div>
        </div>

        {captureOpen && (
          <div className="voice-inline-capture">
            <button
              type="button"
              className={`voice-record-btn voice-record-btn-inline ${recording ? "is-recording" : ""}`}
              onClick={toggleRecording}
            >
              <span className="voice-record-dot" aria-hidden="true" />
              <span>
                {recording ? `停止录音 ${formatTimer(recordSeconds)}` : "点击录音"}
              </span>
            </button>
            <input
              type="text"
              className="voice-inline-input"
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleEnqueueText();
                }
              }}
              placeholder="或者直接说/打一句话（例：明天下午3点前把材料发给组织部张主任，高优），回车加入待确认队列"
              disabled={recording}
            />
            <button
              type="button"
              className="primary-button voice-queue-sm-btn"
              onClick={handleEnqueueText}
              disabled={recording || !inputText.trim()}
            >
              ✨ 加入队列
            </button>
          </div>
        )}

        {captureError && <div className="record-error" style={{ marginTop: 10, marginBottom: 0 }}>{captureError}</div>}

        {items.length > 0 ? (
          <div className="voice-queue-list">
            {items.map((item) => {
              if (item.status === "parsing") {
                return (
                  <div key={item.id} className="voice-queue-card is-parsing">
                    <div className="voice-queue-card-top">
                      <span className="voice-queue-status-pill is-parsing">⏳ AI 正在解析...</span>
                      <span className="voice-queue-time">{formatCreatedClock(item.createdAt)}</span>
                    </div>
                    <p className="voice-queue-raw">
                      {item.rawText ? `“${item.rawText}”` : "正在转写语音并提取任务时间与优先级，你可以继续录入下一条…"}
                    </p>
                    <div className="voice-queue-card-actions">
                      <button type="button" className="ghost-button" onClick={() => removeItem(item.id)}>
                        取消
                      </button>
                    </div>
                  </div>
                );
              }

              if (item.status === "error" || !item.parsed) {
                return (
                  <div key={item.id} className="voice-queue-card is-error">
                    <div className="voice-queue-card-top">
                      <span className="voice-queue-status-pill is-error">⚠️ 解析未完成</span>
                      <span className="voice-queue-time">{formatCreatedClock(item.createdAt)}</span>
                    </div>
                    {item.rawText && <p className="voice-queue-raw">原文：“{item.rawText}”</p>}
                    <p className="voice-queue-error-text">{item.error ?? "解析失败，请重试"}</p>
                    <div className="voice-queue-card-actions">
                      {item.rawText && (
                        <button type="button" className="ghost-button" onClick={() => retryItem(item)}>
                          重试解析
                        </button>
                      )}
                      <button type="button" className="ghost-button" onClick={() => removeItem(item.id)}>
                        丢弃
                      </button>
                    </div>
                  </div>
                );
              }

              const parsed = item.parsed;
              return (
                <div key={item.id} className="voice-queue-card is-ready">
                  <div className="voice-queue-card-top">
                    <span className="voice-queue-status-pill is-ready">
                      {item.source === "voice" ? "🎙️ 语音待确认" : "✨ AI 待确认"}
                    </span>
                    <span className="voice-queue-time">{formatCreatedClock(item.createdAt)}</span>
                  </div>

                  <input
                    type="text"
                    className="voice-queue-title-input"
                    value={parsed.title}
                    aria-label="待确认任务标题"
                    onChange={(e) => updateItem(item.id, { title: e.target.value })}
                  />

                  <div className="voice-queue-inline-fields">
                    <input
                      type="datetime-local"
                      value={parsed.dueDate ?? ""}
                      aria-label="截止时间"
                      onChange={(e) => updateItem(item.id, { dueDate: e.target.value || undefined })}
                    />
                    <select
                      value={parsed.priority}
                      aria-label="优先级"
                      onChange={(e) => updateItem(item.id, { priority: e.target.value as Priority })}
                    >
                      <option value="high">🔴 高优</option>
                      <option value="medium">🟡 中优</option>
                      <option value="low">🟢 低优</option>
                    </select>
                  </div>

                  <div className="voice-preview-meta">
                    {parsed.startTime && <span>🕒 开始：{parsed.startTime.replace("T", " ")}</span>}
                    {parsed.department && <span>🏢 {parsed.department}</span>}
                    {parsed.contactPerson && <span>👤 {parsed.contactPerson}</span>}
                    <span>🏷️ {parsed.tags.join("、")}</span>
                  </div>

                  {parsed.steps && parsed.steps.length > 0 && (
                    <ul className="voice-preview-steps">
                      {parsed.steps.map((step, index) => (
                        <li key={`${step.content}-${index}`}>
                          <span>{step.content}</span>
                          {step.scheduledTime && <small>{step.scheduledTime.replace("T", " ")}</small>}
                        </li>
                      ))}
                    </ul>
                  )}

                  {parsed.remarks && (
                    <p className="voice-preview-remarks">备注：{parsed.remarks}</p>
                  )}

                  {parsed.transcript && parsed.transcript !== parsed.title && (
                    <p className="voice-queue-transcript">原话：{parsed.transcript}</p>
                  )}

                  <div className="voice-queue-card-actions">
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => removeItem(item.id)}
                    >
                      丢弃
                    </button>
                    <button
                      type="button"
                      className="ghost-button"
                      onClick={() => onEditDraft(parsedTaskToTodoDraft(parsed), item.id)}
                    >
                      详细编辑
                    </button>
                    <button
                      type="button"
                      className="primary-button voice-queue-sm-btn"
                      onClick={() => confirmOne(item)}
                      disabled={!parsed.title.trim()}
                    >
                      ✅ 确认入库
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="voice-queue-empty-hint">
            录音或输入文字后，AI 会自动解析并在下方生成待确认卡片，你可以连续录入多条，稍后再逐一确认入库。
          </p>
        )}
      </article>
    </section>
  );
}
