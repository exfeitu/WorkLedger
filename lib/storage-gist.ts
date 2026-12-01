import { CURRENT_DATA_VERSION, migrateData, parseVersion } from "@/lib/storage-migrate";
import { LEGACY_GIST_FILENAME, LEGACY_STORAGE_KEYS } from "@/lib/storage-legacy";
import { localLedgerRepository } from "@/lib/storage-sync-local";
import { decodeMetadata, mergeSnapshots, mergeVersionedItems, type SyncSnapshot } from "@/lib/sync-model";
import { synchronize, type RemoteLedgerRepository } from "@/lib/sync-coordinator";
import type { EventItem, TodoItem, MemoItem } from "@/types";

const GIST_FILENAME = "work-ledger-data.json";
const GIST_DESCRIPTION = "工作台账 · 工作数据";
const GIST_API_BASE = "https://api.github.com";

// ============================================================
// 云同步配置类型
// ============================================================

export type GistAuthType = "pat" | "oauth";

export type GistSettings = {
  token: string;
  gistId: string;
  authType?: GistAuthType;
  githubLogin?: string;
};

export type SyncStatus = "idle" | "syncing" | "success" | "error";

let settingsGeneration = 0;
let _syncStatus: SyncStatus = "idle";
let _syncError: string | null = null;
let _lastSyncAt: string | null = null;
let _syncListeners: Array<() => void> = [];

export function getSyncStatus(): SyncStatus {
  return _syncStatus;
}

export function getSyncError(): string | null {
  return _syncError;
}

export function getLastSyncAt(): string | null {
  return _lastSyncAt;
}

export function onSyncChange(listener: () => void): () => void {
  _syncListeners.push(listener);
  return () => {
    _syncListeners = _syncListeners.filter((l) => l !== listener);
  };
}

function notifySyncListeners(): void {
  _syncListeners.forEach((l) => l());
}

function setSyncStatus(status: SyncStatus, error?: string | null): void {
  _syncStatus = status;
  _syncError = error ?? null;
  if (status === "success") {
    _lastSyncAt = new Date().toISOString();
  }
  notifySyncListeners();
}

// ============================================================
// 设置管理（Token + Gist ID 存在 LocalStorage）
// ============================================================

const STORAGE_KEY_SETTINGS = "work-ledger-settings";

export function loadSettings(): GistSettings | null {
  if (typeof window === "undefined") return null;

  try {
    const current = localStorage.getItem(STORAGE_KEY_SETTINGS);
    const legacy = current ? null : localStorage.getItem(LEGACY_STORAGE_KEYS.settings);
    const data = current ?? legacy;
    if (!data) return null;

    const parsed = JSON.parse(data);
    if (parsed.token && parsed.gistId) {
      if (!current) {
        localStorage.setItem(STORAGE_KEY_SETTINGS, data);
        localStorage.removeItem(LEGACY_STORAGE_KEYS.settings);
      }
      return parsed as GistSettings;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveSettings(settings: GistSettings): void {
  if (typeof window === "undefined") return;
  settingsGeneration++;

  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
    localStorage.removeItem(LEGACY_STORAGE_KEYS.settings);
  } catch (error) {
    console.error("Failed to save settings:", error);
  }
}

export function clearSettings(): void {
  if (typeof window === "undefined") return;
  settingsGeneration++;

  localStorage.removeItem(STORAGE_KEY_SETTINGS);
  localStorage.removeItem(LEGACY_STORAGE_KEYS.settings);
  _lastSyncAt = null;
  setSyncStatus("idle");
}

// ============================================================
// GitHub Gist API
// ============================================================

function gistHeaders(token: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

/**
 * 查找当前用户下已有的工作台账 Gist
 */
function timedFetch(url: string, init: RequestInit = {}) {
  return fetch(url, {...init, signal:AbortSignal.timeout(20000)});
}

async function findExistingGist(token: string): Promise<string | null> {
  for (let page = 1; page <= 100; page++) {
    const response = await timedFetch(GIST_API_BASE + "/gists?per_page=100&page=" + page, { headers: gistHeaders(token) });
    if (!response.ok) throw new Error("Gist list request failed: " + response.status);
    const gists: Array<{ id: string; files: Record<string, unknown> }> = await response.json();
    if (!Array.isArray(gists)) throw new Error("Invalid Gist list");
    const found = gists.find(g => g.files && (g.files[GIST_FILENAME] || g.files[LEGACY_GIST_FILENAME]));
    if (found) return found.id;
    if (gists.length < 100) return null;
  }
  throw new Error("Gist list pagination limit reached");
}

function encode(snapshot: SyncSnapshot): string {
  return JSON.stringify({ version: CURRENT_DATA_VERSION, updatedAt: new Date().toISOString(), ...snapshot }, null, 2);
}

export function decodeCloudSnapshot(content: string): SyncSnapshot {
  const raw = JSON.parse(content);
  if (!raw || !Array.isArray(raw.events) || !Array.isArray(raw.todos)
    || (raw.memos !== undefined && raw.memos !== null && !Array.isArray(raw.memos))
    || (raw.customTags !== undefined && raw.customTags !== null && (!Array.isArray(raw.customTags) || raw.customTags.some((tag: unknown) => typeof tag !== "string")))) {
    throw new Error("Invalid cloud ledger; refusing to overwrite");
  }
  const version = parseVersion(raw.version);
  if (version > CURRENT_DATA_VERSION) throw new Error("Cloud ledger requires a newer client");
  const validate = (items: unknown[], kind: "events" | "todos" | "memos") => {
    const ids = new Set<string>();
    for (const value of items) {
      if (!value || typeof value !== "object") throw new Error("Invalid cloud " + kind + " item");
      const item = value as Record<string, unknown>;
      if (typeof item.id !== "string" || !item.id || ids.has(item.id) || typeof item.title !== "string"
        || (item.tags !== undefined && item.tags !== null && (!Array.isArray(item.tags) || item.tags.some(tag => typeof tag !== "string")))
        || (kind === "events" && (typeof item.startTime !== "string" || typeof item.endTime !== "string"))
        || (kind === "todos" && (!["pending","in_progress","completed","cancelled"].includes(String(item.status)) || !["high","medium","low"].includes(String(item.priority))))
        || (kind === "memos" && !["note","checklist"].includes(String(item.type)))
        || (item.linkedTodoIds !== undefined && item.linkedTodoIds !== null && (!Array.isArray(item.linkedTodoIds) || item.linkedTodoIds.some(id => typeof id !== "string")))
        || (item.linkedEventIds !== undefined && item.linkedEventIds !== null && (!Array.isArray(item.linkedEventIds) || item.linkedEventIds.some(id => typeof id !== "string")))) {
        throw new Error("Invalid cloud " + kind + " item");
      }
      ids.add(item.id);
    }
  };
  const normalizeItems = <T extends Record<string, unknown>>(items: unknown[]): T[] =>
    items.map((rawItem) => {
      const item = rawItem as Record<string, unknown>;
      const next: Record<string, unknown> = {
        ...item,
        tags: Array.isArray(item.tags) ? item.tags : [],
        updatedAt: typeof item.updatedAt === "string" && Number.isFinite(Date.parse(item.updatedAt))
          ? item.updatedAt
          : "1970-01-01T00:00:00.000Z",
      };
      if (next.linkedTodoIds === null) delete next.linkedTodoIds;
      if (next.linkedEventIds === null) delete next.linkedEventIds;
      return next as T;
    });
  validate(raw.events,"events"); validate(raw.todos,"todos"); validate(raw.memos ?? [],"memos");
  const data = migrateData({
    events: normalizeItems<EventItem>(raw.events),
    todos: normalizeItems<TodoItem>(raw.todos),
    memos: normalizeItems<MemoItem>(raw.memos ?? []),
  },version);
  const snapshot:SyncSnapshot = {events:data.events,todos:data.todos,memos:data.memos ?? [],customTags:raw.customTags ?? [],sync:decodeMetadata(raw.sync)};
  return mergeSnapshots(snapshot,snapshot);
}

export function createGistRepository(settings:GistSettings):RemoteLedgerRepository {
  let legacy = false;
  const url = GIST_API_BASE + "/gists/" + encodeURIComponent(settings.gistId);
  return {
    async read() {
      const res = await timedFetch(url,{headers:gistHeaders(settings.token),cache:"no-store"});
      if (!res.ok) throw new Error("Gist read failed: " + res.status);
      const data = await res.json();
      const current = data.files?.[GIST_FILENAME];
      const file = current ?? data.files?.[LEGACY_GIST_FILENAME];
      if (!file || file.truncated || typeof file.content !== "string") throw new Error("Missing or truncated cloud ledger; refusing to overwrite");
      legacy = !current;
      return {snapshot:decodeCloudSnapshot(file.content),revision:String(data.history?.[0]?.version ?? "") + ":" + file.content};
    },
    async write(snapshot) {
      const files:Record<string,{content:string}|null> = {[GIST_FILENAME]:{content:encode(snapshot)}};
      if (legacy) files[LEGACY_GIST_FILENAME] = null;
      const res = await timedFetch(url,{method:"PATCH",headers:{...gistHeaders(settings.token),"Content-Type":"application/json"},body:JSON.stringify({files})});
      if (!res.ok) throw new Error("Gist write failed: " + res.status);
    },
  };
}

export type InitCloudSyncOptions = {
  authType?: GistAuthType;
  githubLogin?: string;
};

export async function initCloudSync(token:string, options:InitCloudSyncOptions = {}):Promise<GistSettings> {
  const response = await timedFetch(GIST_API_BASE + "/user",{headers:gistHeaders(token)});
  if (!response.ok) throw new Error("GitHub authentication failed: " + response.status);
  const user = await response.json().catch(() => null) as { login?: unknown } | null;
  const githubLogin = typeof user?.login === "string" && user.login ? user.login : options.githubLogin;
  let gistId = await findExistingGist(token);
  if (!gistId) {
    const created = await timedFetch(GIST_API_BASE + "/gists",{
      method:"POST",headers:{...gistHeaders(token),"Content-Type":"application/json"},
      body:JSON.stringify({description:GIST_DESCRIPTION,public:false,files:{[GIST_FILENAME]:{content:encode(localLedgerRepository.load())}}}),
    });
    if (!created.ok) throw new Error("Gist creation failed: " + created.status);
    gistId = (await created.json()).id;
    if (!gistId) throw new Error("Gist creation returned no ID");
  }
  const settings:GistSettings = {
    token,
    gistId,
    authType: options.authType ?? "pat",
    ...(githubLogin ? { githubLogin } : {}),
  };
  saveSettings(settings);
  setSyncStatus("idle");
  return settings;
}

function activeSettings(settings:GistSettings, generation=settingsGeneration) {
  const current=loadSettings();
  if (generation!==settingsGeneration || !current || current.gistId!==settings.gistId || current.token!==settings.token) throw new Error("Cloud settings changed; retry synchronization");
}
function isActive(settings:GistSettings,generation:number) {
  try { activeSettings(settings,generation); return true; } catch { return false; }
}

export async function syncCloudSnapshot(settings:GistSettings,snapshot:SyncSnapshot):Promise<SyncSnapshot> {
  const generation=settingsGeneration;
  activeSettings(settings,generation);
  setSyncStatus("syncing");
  try {
    const work=()=>synchronize(createGistRepository(settings),snapshot,()=>activeSettings(settings,generation));
    const result=typeof navigator!=="undefined" && navigator.locks
      ? await navigator.locks.request("work-ledger-gist-"+settings.gistId,work)
      : await work();
    activeSettings(settings,generation);
    setSyncStatus("success");
    return result;
  } catch(error) {
    if (isActive(settings,generation)) setSyncStatus("error",error instanceof Error ? error.message : "Cloud sync failed");
    throw error;
  }
}
export async function readCloudSnapshot(settings:GistSettings):Promise<SyncSnapshot> {
  const generation=settingsGeneration;
  activeSettings(settings,generation);
  setSyncStatus("syncing");
  try {
    const result=await createGistRepository(settings).read();
    activeSettings(settings,generation);
    setSyncStatus("success");
    return result.snapshot;
  } catch(error) {
    if (isActive(settings,generation)) setSyncStatus("error",error instanceof Error ? error.message : "Cloud read failed");
    throw error;
  }
}

// Compatibility for existing merge tests and domain callers.
export function mergeItems<T extends {id:string;updatedAt:string}>(local:T[],remote:T[]) {
  const merged=mergeVersionedItems(local,remote,{});
  const byId=new Map(local.map(item=>[item.id,item]));
  return {merged,fromRemote:merged.filter(item=>byId.get(item.id)!==item).map(item=>item.id)};
}

export function reportSyncFailure(error:unknown) {
  setSyncStatus("error",error instanceof Error ? error.message : "Local persistence failed");
}
