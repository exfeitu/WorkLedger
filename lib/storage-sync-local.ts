import { loadAndMigrateFromStorage, loadCustomTags, saveLedgerBundle } from "@/lib/storage-local";
import { decodeMetadata, emptyMetadata, mergeSnapshots, type SyncSnapshot } from "@/lib/sync-model";

export const SYNC_META_KEY = "work-ledger-sync-meta";
export interface LocalLedgerRepository {
  load(): SyncSnapshot;
  save(snapshot: SyncSnapshot): void;
}
export const localLedgerRepository: LocalLedgerRepository = {
  load() {
    const { events, todos, memos } = loadAndMigrateFromStorage();
    const customTags = loadCustomTags();
    let sync = emptyMetadata();
    if (typeof window !== "undefined") {
      const raw = localStorage.getItem(SYNC_META_KEY);
      if (raw) sync = decodeMetadata(JSON.parse(raw));
      else {
        const old: unknown = JSON.parse(localStorage.getItem("work-ledger-deleted-tags") ?? "[]");
        if (Array.isArray(old)) sync.tags = Object.fromEntries(old.filter(tag=>typeof tag==="string").map(tag=>[tag,{present:false,at:"1970-01-01T00:00:00.001Z"}]));
      }
    }
    const snapshot = {events,todos,memos,customTags,sync};
    return mergeSnapshots(snapshot,snapshot);
  },
  save(snapshot) {
    if (typeof window === "undefined") return;
    saveLedgerBundle(snapshot);
  },
};
