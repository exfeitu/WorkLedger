import type { EventItem, TodoItem, MemoItem } from "@/types";
import { syncLinkedItems } from "@/lib/utils";

export type LedgerData = { events: EventItem[]; todos: TodoItem[]; memos: MemoItem[]; customTags: string[] };
type Kind = "events" | "todos" | "memos";
type Item = { id: string; updatedAt: string };
type TagVersion = { present: boolean; at: string };
export type SyncMetadata = {
  deleted: Record<Kind, Record<string, string>>;
  tags: Record<string, TagVersion>;
};
export type SyncSnapshot = LedgerData & { sync: SyncMetadata };
export const emptyMetadata = (): SyncMetadata => ({ deleted: { events: {}, todos: {}, memos: {} }, tags: {} });
const epoch = "1970-01-01T00:00:00.000Z";
const kinds = ["events", "todos", "memos"] as const;
const stamp = (value: string | undefined) => Number.isFinite(Date.parse(value ?? "")) ? new Date(value!).toISOString() : epoch;
const own = <T>(value: Record<string, T>, key: string): T | undefined => Object.prototype.hasOwnProperty.call(value, key) ? value[key] : undefined;
function canonical(value: unknown): string {
  if (value === undefined) return "";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return "{" + Object.keys(obj).filter(key => obj[key] !== undefined).sort().map(key => JSON.stringify(key) + ":" + canonical(obj[key])).join(",") + "}";
}
export const sameValue = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const itemValue = (item?: Item) => item && Object.fromEntries(Object.entries(item).filter(([key]) => key !== "updatedAt"));
const sameItem = (a?: Item, b?: Item) => sameValue(itemValue(a), itemValue(b));
function nextStamp(now: string, ...values: (string | undefined)[]) {
  return new Date(Math.max(Date.parse(stamp(now)), ...values.map(v => Date.parse(stamp(v)) + 1))).toISOString();
}
export function decodeMetadata(value: unknown): SyncMetadata {
  const output = emptyMetadata();
  if (value === undefined) return output;
  if (!value || typeof value !== "object") throw new Error("Invalid sync metadata");
  const input = value as Partial<SyncMetadata>;
  if (!input.deleted || !input.tags || typeof input.tags !== "object" || Array.isArray(input.tags)) throw new Error("Invalid sync metadata");
  for (const kind of kinds) {
    const map = input.deleted[kind];
    if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Invalid deletion metadata");
    output.deleted[kind] = Object.fromEntries(Object.entries(map).map(([id, at]) => {
      if (typeof at !== "string" || !Number.isFinite(Date.parse(at))) throw new Error("Invalid deletion timestamp");
      return [id, stamp(at)];
    }));
  }
  output.tags = Object.fromEntries(Object.entries(input.tags).map(([tag, value]) => {
    if (!value || typeof value.present !== "boolean" || typeof value.at !== "string" || !Number.isFinite(Date.parse(value.at))) throw new Error("Invalid tag timestamp");
    return [tag, { present: value.present, at: stamp(value.at) }];
  }));
  return output;
}

function mergeDeleted(a: Record<string, string>, b: Record<string, string>) {
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(id => [id, [own(a,id), own(b,id)].filter(Boolean).sort().at(-1)!]));
}
export function mergeVersionedItems<T extends Item>(a: T[], b: T[], deleted: Record<string, string>): T[] {
  const map = new Map<string, T>();
  for (const item of [...a, ...b]) {
    const current = map.get(item.id);
    if (!current || stamp(item.updatedAt) > stamp(current.updatedAt)
      || (stamp(item.updatedAt) === stamp(current.updatedAt) && canonical(item) > canonical(current))) map.set(item.id, item);
  }
  return [...map.values()].filter(item => !own(deleted,item.id) || stamp(item.updatedAt) > own(deleted,item.id)!)
    .sort((x,y) => x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
}
function mergeTagVersions(a: SyncSnapshot, b: SyncSnapshot) {
  const map = new Map<string, TagVersion>();
  for (const snapshot of [a,b]) {
    for (const tag of snapshot.customTags) if (!map.has(tag)) map.set(tag, { present:true, at:epoch });
    for (const [tag, candidate] of Object.entries(snapshot.sync.tags)) {
      const old = map.get(tag);
      if (!old || candidate.at > old.at || (candidate.at === old.at && !candidate.present)) map.set(tag,candidate);
    }
  }
  return Object.fromEntries([...map.entries()].sort(([a],[b])=>a < b ? -1 : a > b ? 1 : 0));
}
export function mergeSnapshots(a: SyncSnapshot, b: SyncSnapshot): SyncSnapshot {
  const sync = { deleted: {
    events: mergeDeleted(a.sync.deleted.events,b.sync.deleted.events),
    todos: mergeDeleted(a.sync.deleted.todos,b.sync.deleted.todos),
    memos: mergeDeleted(a.sync.deleted.memos,b.sync.deleted.memos),
  }, tags: mergeTagVersions(a,b) };
  const filterTags = <T extends {tags:string[]}>(items:T[]):T[] => items.map(item => {
    const tags = item.tags.filter(tag => own(sync.tags,tag)?.present !== false);
    return tags.length === item.tags.length ? item : { ...item, tags };
  });
  const ledger = syncLinkedItems(
    filterTags(mergeVersionedItems(a.events,b.events,sync.deleted.events)),
    filterTags(mergeVersionedItems(a.todos,b.todos,sync.deleted.todos)),
  );
  return { ...ledger, memos: filterTags(mergeVersionedItems(a.memos,b.memos,sync.deleted.memos)),
    customTags: Object.keys(sync.tags).filter(tag => sync.tags[tag].present), sync };
}
function stampItems<T extends Item>(before: T[], after: T[], deleted: Record<string,string>, now: string) {
  const old = new Map(before.map(item => [item.id,item]));
  const nextIds = new Set(after.map(item=>item.id));
  const tombstones = new Map(Object.entries(deleted));
  for (const item of before) if (!nextIds.has(item.id)) tombstones.set(item.id,nextStamp(now,item.updatedAt,tombstones.get(item.id)));
  const items = after.map(item => {
    const previous = old.get(item.id);
    if (previous && sameItem(previous,item)) return previous;
    return { ...item, updatedAt: nextStamp(now,previous?.updatedAt,item.updatedAt,tombstones.get(item.id)) };
  });
  return { items, deleted: Object.fromEntries(tombstones) };
}
export function applyLocalChange(before: SyncSnapshot, after: LedgerData, now: string): SyncSnapshot {
  const ledger = syncLinkedItems(after.events,after.todos);
  const events = stampItems(before.events,ledger.events,before.sync.deleted.events,now);
  const todos = stampItems(before.todos,ledger.todos,before.sync.deleted.todos,now);
  const memos = stampItems(before.memos,after.memos,before.sync.deleted.memos,now);
  const tags = new Map(Object.entries(before.sync.tags));
  const next = new Set(after.customTags);
  const old = new Set(before.customTags);
  for (const tag of new Set([...old,...next])) if (old.has(tag) !== next.has(tag)) tags.set(tag,{present:next.has(tag),at:nextStamp(now,tags.get(tag)?.at)});
  const filterTags = <T extends {tags:string[]}>(items:T[]):T[] => items.map(item => {
    const filtered=item.tags.filter(tag=>tags.get(tag)?.present!==false);
    return filtered.length===item.tags.length ? item : {...item,tags:filtered};
  });
  return { events:filterTags(events.items),todos:filterTags(todos.items),memos:filterTags(memos.items),customTags:[...next],sync:{deleted:{events:events.deleted,todos:todos.deleted,memos:memos.deleted},tags:Object.fromEntries(tags)} };
}
// Preserve unrelated remote changes and only reverse values still matching the original command.
export function undoItems<T extends Item>(current:T[], before:T[], after:T[], currentDeleted:Record<string,string>={}, afterDeleted:Record<string,string>={}):T[] {
  const prior = new Map(before.map(item=>[item.id,item]));
  const applied = new Map(after.map(item=>[item.id,item]));
  const next = new Map(current.map(item=>[item.id,item]));
  for (const id of new Set([...prior.keys(),...applied.keys()])) {
    if (sameItem(prior.get(id),applied.get(id)) || !sameItem(next.get(id),applied.get(id)) || (!next.has(id) && own(currentDeleted,id)!==own(afterDeleted,id))) continue;
    const previous = prior.get(id);
    if (previous) next.set(id,previous); else next.delete(id);
  }
  return [...next.values()];
}
function overlayChanged<T extends Item>(base:T[], current:T[], merged:T[]):T[] {
  const old = new Map(base.map(item=>[item.id,item]));
  const latest = new Map(current.map(item=>[item.id,item]));
  const next = new Map(merged.map(item=>[item.id,item]));
  for (const id of new Set([...old.keys(),...latest.keys()])) {
    if (sameValue(old.get(id),latest.get(id))) continue;
    const value = latest.get(id);
    if (value) next.set(id,value); else next.delete(id);
  }
  return [...next.values()];
}
export function rebaseSync(base:SyncSnapshot,current:SyncSnapshot,remote:SyncSnapshot,now:string):SyncSnapshot {
  const merged = mergeSnapshots(current,remote);
  const tags = new Set(merged.customTags);
  for (const tag of new Set([...base.customTags,...current.customTags])) {
    if (base.customTags.includes(tag) === current.customTags.includes(tag)) continue;
    if (current.customTags.includes(tag)) tags.add(tag); else tags.delete(tag);
  }
  return applyLocalChange(merged,{
    events:overlayChanged(base.events,current.events,merged.events),
    todos:overlayChanged(base.todos,current.todos,merged.todos),
    memos:overlayChanged(base.memos,current.memos,merged.memos),
    customTags:[...tags],
  },now);
}
