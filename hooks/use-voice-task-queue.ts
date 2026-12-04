"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { genId } from "@/lib/utils";
import { parseVoiceTask, type ParsedVoiceTask } from "@/lib/voice-task-ai";
import {
  VOICE_QUEUE_CHANGE_EVENT,
  VOICE_QUEUE_STORAGE_KEY,
  loadVoiceQueue,
  patchVoiceQueueParsed,
  saveVoiceQueue,
  type VoiceQueueItem,
} from "@/lib/voice-task-queue";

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

export function useVoiceTaskQueue(customTags: string[] = []) {
  const [items, setItems] = useState<VoiceQueueItem[]>(() => loadVoiceQueue());
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [captureError, setCaptureError] = useState<string | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);

  const commit = useCallback((updater: (prev: VoiceQueueItem[]) => VoiceQueueItem[]) => {
    setItems((prev) => {
      const next = updater(prev);
      saveVoiceQueue(next);
      return next;
    });
  }, []);

  useEffect(() => {
    const syncFromStorage = () => {
      setItems(loadVoiceQueue());
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === VOICE_QUEUE_STORAGE_KEY) syncFromStorage();
    };
    window.addEventListener(VOICE_QUEUE_CHANGE_EVENT, syncFromStorage);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(VOICE_QUEUE_CHANGE_EVENT, syncFromStorage);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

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

  const enqueueAndParse = useCallback(
    async (payload: {
      source: "voice" | "text";
      text?: string;
      audioBase64?: string;
      audioMimeType?: string;
      reuseId?: string;
    }) => {
      const id = payload.reuseId ?? genId("vqueue");
      const now = new Date().toISOString();

      commit((prev) => {
        const nextItem: VoiceQueueItem = {
          id,
          createdAt: now,
          source: payload.source,
          status: "parsing",
          rawText: payload.text,
        };
        if (payload.reuseId) {
          return prev.map((item) => (item.id === id ? nextItem : item));
        }
        return [nextItem, ...prev];
      });

      try {
        const parsed = await parseVoiceTask({
          text: payload.text,
          audioBase64: payload.audioBase64,
          audioMimeType: payload.audioMimeType,
          availableTags: customTags,
        });
        commit((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  status: "ready",
                  rawText: parsed.transcript || item.rawText,
                  parsed,
                  error: undefined,
                }
              : item,
          ),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : "AI 解析失败，请重试";
        commit((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, status: "error", error: message }
              : item,
          ),
        );
      }
    },
    [commit, customTags],
  );

  const enqueueText = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) {
        setCaptureError("请先录音或输入一句任务描述");
        return false;
      }
      setCaptureError(null);
      void enqueueAndParse({ source: "text", text: trimmed });
      return true;
    },
    [enqueueAndParse],
  );

  const retryItem = useCallback(
    (item: VoiceQueueItem) => {
      if (!item.rawText?.trim()) return;
      void enqueueAndParse({ source: "text", text: item.rawText, reuseId: item.id });
    },
    [enqueueAndParse],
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
      setCaptureError("当前浏览器不支持麦克风录音，可以直接在右侧输入文字或用输入法语音转文字。");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setCaptureError("当前浏览器不支持 MediaRecorder 录音，请直接输入文字解析。");
      return;
    }

    setCaptureError(null);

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
          setCaptureError("录音时间太短，未采集到有效声音，请重试。");
          return;
        }

        void blobToBase64(blob)
          .then((audioBase64) =>
            enqueueAndParse({ source: "voice", audioBase64, audioMimeType: finalMime }),
          )
          .catch((err) => setCaptureError(err instanceof Error ? err.message : "音频处理失败"));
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
        setCaptureError("未获得麦克风权限，请在浏览器地址栏允许麦克风访问，或直接输入文字解析。");
      } else {
        setCaptureError(`无法启动录音：${msg || "请检查麦克风设备"}`);
      }
    }
  }, [cleanupMedia, enqueueAndParse, stopRecording]);

  const toggleRecording = useCallback(() => {
    if (recording) stopRecording();
    else void startRecording();
  }, [recording, startRecording, stopRecording]);

  const updateItem = useCallback(
    (id: string, patch: Partial<Pick<ParsedVoiceTask, "title" | "dueDate" | "priority" | "remarks">>) => {
      commit((prev) => patchVoiceQueueParsed(prev, id, patch));
    },
    [commit],
  );

  const removeItem = useCallback(
    (id: string) => {
      commit((prev) => prev.filter((item) => item.id !== id));
    },
    [commit],
  );

  const clearQueue = useCallback(() => {
    commit(() => []);
  }, [commit]);

  return {
    items,
    recording,
    recordSeconds,
    captureError,
    setCaptureError,
    toggleRecording,
    enqueueText,
    retryItem,
    updateItem,
    removeItem,
    clearQueue,
  };
}
