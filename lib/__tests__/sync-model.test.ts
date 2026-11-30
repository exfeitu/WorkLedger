import {describe,it,expect} from "vitest";
import {applyLocalChange,emptyMetadata,mergeSnapshots,rebaseSync,undoItems,decodeMetadata,type SyncSnapshot} from "@/lib/sync-model";
import type {TodoItem,EventItem,MemoItem} from "@/types";
const t=(n:number)=>new Date(Date.UTC(2026,10,28,0,0,n)).toISOString();
const todo=(id:string,title=id,updatedAt=t(1)):TodoItem=>({id,title,updatedAt,tags:[],priority:"medium",status:"pending",parentId:null,linkedEventIds:[]});
const event=(id:string):EventItem=>({id,title:id,startTime:"2026-11-28T09:00:00",endTime:"2026-11-28T10:00:00",updatedAt:t(1),tags:[],linkedTodoIds:[]});
const memo=(id:string):MemoItem=>({id,title:id,type:"note",createdAt:t(1),updatedAt:t(1),tags:[]});
const base=(data:Partial<SyncSnapshot>={}):SyncSnapshot=>({events:[],todos:[],memos:[],customTags:[],sync:emptyMetadata(),...data});
describe("versioned ledger synchronization",()=>{
  it("propagates deletions for all three collections and survives old devices",()=>{
    const original=base({todos:[todo("t")],events:[event("e")],memos:[memo("m")]});
    const removed=applyLocalChange(original,base(),t(2));
    const merged=mergeSnapshots(removed,original);
    expect(merged.todos).toEqual([]);expect(merged.events).toEqual([]);expect(merged.memos).toEqual([]);
    expect(merged.sync.deleted.todos.t).toBe(t(2));
    expect(mergeSnapshots(original,removed)).toEqual(merged);
  });
  it("allows intentional restoration with a newer timestamp",()=>{
    const original=base({todos:[todo("t")]});
    const removed=applyLocalChange(original,base(),t(2));
    const restored=applyLocalChange(removed,original,t(1));
    expect(restored.todos[0].updatedAt>t(2)).toBe(true);
    expect(mergeSnapshots(restored,removed).todos).toHaveLength(1);
  });
  it("removes deleted tags on all devices and supports explicit re-add",()=>{
    const original=base({customTags:["x"],todos:[{...todo("t"),tags:["x","other"]}]});
    const removed=applyLocalChange(original,{...original,customTags:[]},t(2));
    const synced=mergeSnapshots(removed,original);
    expect(synced.customTags).toEqual([]);expect(synced.todos[0].tags).toEqual(["other"]);
    const restored=applyLocalChange(synced,{...synced,customTags:["x"]},t(3));
    expect(mergeSnapshots(restored,removed).customTags).toEqual(["x"]);
  });
  it("does not let an equal-timestamp stale record beat a tombstone",()=>{
    const original=base({todos:[todo("t")]});
    const removed=applyLocalChange(original,base(),t(2));
    expect(mergeSnapshots(removed,base({todos:[todo("t","stale",t(2))]})).todos).toEqual([]);
  });
  it("merges independent edits and resolves equal timestamps deterministically",()=>{
    const left=base({todos:[todo("a","left"),todo("b")]});
    const right=base({todos:[todo("a","right"),todo("c")]});
    expect(mergeSnapshots(left,right)).toEqual(mergeSnapshots(right,left));
    expect(mergeSnapshots(left,right).todos.map(x=>x.id)).toEqual(["a","b","c"]);
  });
  it("protects edits made while a remote request was in flight",()=>{
    const original=base({todos:[todo("a")]});
    const local=applyLocalChange(original,{...original,todos:[todo("a","local")]},t(2));
    const cloud=base({todos:[todo("a","remote",t(5)),todo("b")]});
    const result=rebaseSync(original,local,cloud,t(3));
    expect(result.todos.map(x=>x.title)).toEqual(["local","b"]);
    expect(result.todos[0].updatedAt>t(5)).toBe(true);
  });
  it("protects a local deletion made during the network request",()=>{
    const original=base({todos:[todo("a")]});
    const local=applyLocalChange(original,base(),t(2));
    const result=rebaseSync(original,local,base({todos:[todo("a","remote",t(5)),todo("b")]}),t(3));
    expect(result.todos.map(x=>x.id)).toEqual(["b"]);
    expect(result.sync.deleted.todos.a>t(5)).toBe(true);
  });
  it("adopts remote deletions when local values were unchanged",()=>{
    const original=base({todos:[todo("a")]});
    const remote=applyLocalChange(original,base(),t(2));
    expect(rebaseSync(original,original,remote,t(3)).todos).toEqual([]);
  });
  it("undo keeps unrelated remote records and skips remotely modified values",()=>{
    const before=[todo("a")];
    const after=[todo("a","edited",t(2)),todo("b")];
    const remote=[todo("a","remote",t(3)),todo("b"),todo("c")];
    expect(undoItems(remote,before,after).map(x=>x.title)).toEqual(["remote","c"]);
  });
  it("undo does not reverse a newer remote tombstone",()=>{
    expect(undoItems([], [todo("a")], [], {a:t(4)}, {a:t(2)})).toEqual([]);
  });
  it("updates reciprocal links with new timestamps and removes orphaned links",()=>{
    const original=base({events:[{...event("e"),linkedTodoIds:["a"]}],todos:[{...todo("a"),linkedEventIds:["e"]}]});
    const local=applyLocalChange(original,{...original,events:[]},t(2));
    expect(local.todos[0].updatedAt).toBe(t(2));
    expect(mergeSnapshots(local,original).todos[0].linkedEventIds).toEqual([]);
  });
  it("rejects malformed deletion metadata",()=>{
    expect(()=>decodeMetadata({deleted:{events:{bad:"not-date"},todos:{},memos:{}},tags:{}})).toThrow();
    expect(decodeMetadata(undefined)).toEqual(emptyMetadata());
  });
});
