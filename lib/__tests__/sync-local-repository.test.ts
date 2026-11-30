import { afterEach, describe, expect, it, vi } from "vitest";
import { localLedgerRepository, SYNC_META_KEY } from "@/lib/storage-sync-local";
import { applyLocalChange, emptyMetadata, type SyncSnapshot } from "@/lib/sync-model";
import type { TodoItem } from "@/types";
const old="2026-11-28T00:00:00.000Z", now="2026-11-28T01:00:00.000Z";
const task:TodoItem={id:"t",title:"t",updatedAt:old,priority:"medium",status:"pending",tags:["tag"],parentId:null,linkedEventIds:[]};
const snapshot:SyncSnapshot={events:[],todos:[task],memos:[],customTags:["tag"],sync:emptyMetadata()};
function storage(){
  const data=new Map<string,string>();
  const state={failKey:"",getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{
    if(key===state.failKey)throw new Error("quota");
    data.set(key,value);
  },removeItem:(key:string)=>{data.delete(key);}};
  vi.stubGlobal("window",{});vi.stubGlobal("localStorage",state);
  return state;
}
afterEach(()=>vi.unstubAllGlobals());
describe("V3 local repository",()=>{
  it("keeps legacy keys and persists tombstones across reload",()=>{
    const store=storage();
    localLedgerRepository.save(snapshot);
    const deleted=applyLocalChange(snapshot,{...snapshot,todos:[]},now);
    localLedgerRepository.save(deleted);
    expect(JSON.parse(store.getItem("work-ledger-todos")!)).toEqual([]);
    expect(JSON.parse(store.getItem(SYNC_META_KEY)!).deleted.todos.t).toBe(now);
    expect(localLedgerRepository.load().todos).toEqual([]);
  });
  it("rolls back partial writes on quota failure",()=>{
    const store=storage();localLedgerRepository.save(snapshot);
    const deleted=applyLocalChange(snapshot,{...snapshot,todos:[]},now);
    store.failKey="work-ledger-todos";
    expect(()=>localLedgerRepository.save(deleted)).toThrow("quota");
    expect(JSON.parse(store.getItem(SYNC_META_KEY)!)).toEqual(snapshot.sync);
    expect(JSON.parse(store.getItem("work-ledger-todos")!)).toEqual(snapshot.todos);
  });
  it("imports old deleted-tag markers and re-add persists after reload",()=>{
    const store=storage();
    store.setItem("work-ledger-events","[]");
    store.setItem("work-ledger-todos",JSON.stringify([task]));
    store.setItem("work-ledger-version","3");
    store.setItem("work-ledger-custom-tags",JSON.stringify(["tag"]));
    store.setItem("work-ledger-deleted-tags",JSON.stringify(["tag"]));
    const original=localLedgerRepository.load();
    expect(original.customTags).toEqual([]);
    expect(original.todos[0].tags).toEqual([]);
    const restored=applyLocalChange(original,{...original,customTags:["tag"]},now);
    localLedgerRepository.save(restored);
    expect(localLedgerRepository.load().customTags).toEqual(["tag"]);
  });
});
