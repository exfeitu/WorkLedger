"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Priority, TodoItem } from "@/types";
import { BASE_TAGS } from "@/lib/constants";
import {
  parseVoiceTask,
  parsedTaskToTodoDraft,
  parsedTaskToTodoItem,
  type ParsedVoiceTask,
} from "@/lib/voice-task-ai";
import { useFocusTrap } from "@/hooks/use-focus-trap";

type VoiceTaskPanelProps = {
  customTags?: string[];
  onTagCreated?: (tag: string) => void;
  onSave: (todo: TodoItem) => void;
  onEditDraft: (draft: Partial<TodoItem>) => void;
  onClose: () => void;
};

const MAX_RECORD_SECONDS = 60;

function pickAudioMimeType(): string {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return "";
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取录音数据失败"));
    reader.readAsDataURL(blob);
  });
}

function formatTimer(seconds: number): string {
  const m = String(Math.floor(seconds / 60)).padStart(2, "0");
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

export function VoiceTaskPanel({
  customTags = [],
  onTagCreated,
  onSave,
  onEditDraft,
  onClose,
}: VoiceTaskPanelProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, true);

  const [inputText, setInputText] = useState("");
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [parsing, setParsing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedVoiceTask | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    recorderRef.current = null;
  }, []);

  useEffect(() => () => cleanupMedia(), [cleanupMedia]);

  const runParse = useCallback(
    async (payload: { text?: string; audioBase64?: string; audioMimeType?: string }) => {
      setParsing(true);
      setError(null);
      try {
        const result = await parseVoiceTask({
          ...payload,
          availableTags: customTags,
        });
        setParsed(result);
        if (result.transcript) {
          setInputText(result.transcript);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "AI 解析失败，请重试");
      } finally {
        setParsing(false);
      }
    },
    [customTags],
  );

  const stopRecording = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
    setRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setError("当前浏览器不支持麦克风录音，可以直接在下方输入或用输入法语音转文字。");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError("当前浏览器不支持 MediaRecorder 录音，请直接在下方输入文字。");
      return;
    }

    setError(null);
    setParsed(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];

      const mimeType = pickAudioMimeType();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };

      recorder.onstop = () => {
        const finalMime = recorder.mimeType || mimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: finalMime });
        cleanupMedia();
        setRecording(false);

        if (blob.size < 400) {
          setError("录音时间太短，未采集到有效声音，请重试。");
          return;
        }

        void blobToBase64(blob)
          .then((audioBase64) => runParse({ audioBase64, audioMimeType: finalMime }))
          .catch((err) => setError(err instanceof Error ? err.message : "音频处理失败"));
      };

      recorder.start();
      setRecording(true);
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORD_SECONDS) {
            stopRecording();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      cleanupMedia();
      setRecording(false);
      const msg = err instanceof Error ? err.message : "";
      if (msg.toLowerCase().includes("denied") || msg.toLowerCase().includes("permission")) {
        setError("未获得麦克风权限，请在浏览器地址栏允许麦克风访问，或直接输入文字解析。");
      } else {
        setError(`无法启动录音：${msg || "请检查麦克风设备"}`);
      }
    }
  }, [cleanupMedia, runParse, stopRecording]);

  const handleToggleRecord = () => {
    if (recording) {
      stopRecording();
    } else {
      void startRecording();
    }
  };

  const handleParseText = () => {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setError("请先录音或输入一句任务描述");
      return;
    }
    void runParse({ text: trimmed });
  };

  const handleDirectSave = () => {
    if (!parsed) return;
    if (!parsed.title.trim()) {
      setError("任务标题不能为空");
      return;
    }
    for (const tag of parsed.tags) {
      if (!BASE_TAGS.includes(tag) && !customTags.includes(tag)) {
        onTagCreated?.(tag);
      }
    }
    onSave(parsedTaskToTodoItem(parsed));
  };

  const handleOpenInForm = () => {
    if (!parsed) return;
    onEditDraft(parsedTaskToTodoDraft(parsed));
  };

  const handleOverlayClick = (e: React.MouseEvent) => {
    if (e.target === e.currentTarget && !recording && !parsing) {
      onClose();
    }
  };

  return (
    <div
      className="modal-overlay"
      onClick={handleOverlayClick}
      role="dialog"
      aria-modal="true"
      aria-label="语音 AI 建任务"
    >
      <div className="modal-panel voice-task-panel" ref={panelRef}>
        <div className="modal-header">
          <h2>🎙️ 语音 / AI 建任务</h2>
          <button
            className="modal-close-button"
            type="button"
            onClick={() => {
              cleanupMedia();
              onClose();
            }}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>

        <div className="voice-capture-box">
          <button
            type="button"
            className={`voice-record-btn ${recording ? "is-recording" : ""}`}
            onClick={handleToggleRecord}
            disabled={parsing}
          >
            <span className="voice-record-dot" aria-hidden="true" />
            <span>
              {recording
                ? `正在录音 ${formatTimer(recordSeconds)} · 点击停止并解析`
                : "点击开始语音录入（最长 60 秒）"}
            </span>
          </button>
          <p className="voice-capture-hint">
            示例：“明天下午3点前把职级晋升材料发给组织部张主任，高优先级”
          </p>
        </div>

        <div className="record-section">
          <label className="record-label" htmlFor="voice-task-text">
            口述内容 / 文字描述
          </label>
          <textarea
            id="voice-task-text"
            className="record-detail-input"
            rows={3}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                handleParseText();
              }
            }}
            placeholder="录音后会自动转写到这里；也可以直接打字或用手机输入法语音输入，按 Ctrl+Enter 解析"
            disabled={recording || parsing}
          />
          <div className="voice-parse-row">
            <button
              type="button"
              className="primary-button"
              onClick={handleParseText}
              disabled={recording || parsing || !inputText.trim()}
            >
              {parsing ? "⏳ AI 正在解析..." : "✨ AI 解析为带时间任务"}
            </button>
          </div>
        </div>

        {error && <div className="record-error">{error}</div>}

        {parsed && (
          <div className="voice-preview-card">
            <div className="voice-preview-head">
              <strong>解析结果预览</strong>
              <span className="voice-preview-badge">可直接修改后保存</span>
            </div>

            <div className="record-section" style={{ marginBottom: 12 }}>
              <label className="record-label" htmlFor="voice-parsed-title">
                任务标题
              </label>
              <input
                id="voice-parsed-title"
                className="record-title-input"
                value={parsed.title}
                onChange={(e) => setParsed({ ...parsed, title: e.target.value })}
              />
            </div>

            <div className="task-form-grid" style={{ marginBottom: 12 }}>
              <div>
                <label className="record-label" htmlFor="voice-parsed-due">
                  截止时间
                </label>
                <input
                  id="voice-parsed-due"
                  type="datetime-local"
                  value={parsed.dueDate ?? ""}
                  onChange={(e) =>
                    setParsed({ ...parsed, dueDate: e.target.value || undefined })
                  }
                />
              </div>
              <div>
                <label className="record-label" htmlFor="voice-parsed-priority">
                  优先级
                </label>
                <select
                  id="voice-parsed-priority"
                  value={parsed.priority}
                  onChange={(e) =>
                    setParsed({ ...parsed, priority: e.target.value as Priority })
                  }
                >
                  <option value="high">🔴 高优先级</option>
                  <option value="medium">🟡 中优先级</option>
                  <option value="low">🟢 低优先级</option>
                </select>
              </div>
            </div>

            <div className="voice-preview-meta">
              {parsed.startTime && <span>🕒 开始：{parsed.startTime.replace("T", " ")}</span>}
              {parsed.department && <span>🏢 部门：{parsed.department}</span>}
              {parsed.contactPerson && <span>👤 联系人：{parsed.contactPerson}</span>}
              <span>🏷️ 标签：{parsed.tags.join("、")}</span>
            </div>

            {parsed.steps && parsed.steps.length > 0 && (
              <ul className="voice-preview-steps">
                {parsed.steps.map((step, index) => (
                  <li key={`${step.content}-${index}`}>
                    <span>{step.content}</span>
                    {step.scheduledTime && (
                      <small>{step.scheduledTime.replace("T", " ")}</small>
                    )}
                  </li>
                ))}
              </ul>
            )}

            {parsed.remarks && (
              <p className="voice-preview-remarks">备注：{parsed.remarks}</p>
            )}
          </div>
        )}

        <div className="record-actions">
          <button
            type="button"
            className="ghost-button"
            onClick={() => {
              cleanupMedia();
              onClose();
            }}
          >
            取消
          </button>
          {parsed && (
            <>
              <button
                type="button"
                className="ghost-button"
                onClick={handleOpenInForm}
              >
                进完整表单微调
              </button>
              <button
                type="button"
                className="primary-button"
                onClick={handleDirectSave}
              >
                ✅ 确认保存任务
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
