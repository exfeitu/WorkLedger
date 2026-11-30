import {describe,it,expect,vi} from "vitest";
import {SerialSyncQueue,synchronize,type RemoteLedgerRepository} from "@/lib/sync-coordinator";
import {emptyMetadata,type SyncSnapshot} from "@/lib/sync-model";
import type {TodoItem} from "@/types";
const task=(id:string):TodoItem=>({id,title:id,updatedAt:"2026-11-28T00:00:00.000Z",tags:[],priority:"medium",status:"pending",parentId:null,linkedEventIds:[]});
const snap=(ids:string[]=[]):SyncSnapshot=>({events:[],todos:ids.map(task),memos:[],customTags:[],sync:emptyMetadata()});
describe("serialized synchronization",()=>{
  it("never writes if remote read fails",async()=>{
    const write=vi.fn();
    await expect(synchronize({read:async()=>{throw new Error("read failed")},write},snap(["local"]))).rejects.toThrow("read failed");
    expect(write).not.toHaveBeenCalled();
  });
  it("skips unchanged uploads",async()=>{
    const write=vi.fn();
    await synchronize({read:async()=>({snapshot:snap(["a"]),revision:"1"}),write},snap(["a"]));
    expect(write).not.toHaveBeenCalled();
  });
  it("retries when remote changes between reads",async()=>{
    let remote=snap(["remote"]),version=1,calls=0;
    const write=vi.fn(async(s:SyncSnapshot)=>{remote=s;version++});
    const repo:RemoteLedgerRepository={read:async()=>{
      if(++calls===2){remote=snap(["remote","concurrent"]);version++}
      return {snapshot:remote,revision:String(version)};
    },write};
    const result=await synchronize(repo,snap(["local"]));
    expect(result.todos.map(x=>x.id)).toEqual(["concurrent","local","remote"]);
    expect(write).toHaveBeenCalledTimes(1);
  });
  it("retries an observed overwrite after upload",async()=>{
    let remote=snap(["a"]),version=1,writes=0;
    const repo:RemoteLedgerRepository={read:async()=>({snapshot:remote,revision:String(version)}),write:async(s)=>{
      remote=++writes===1?snap(["a","b"]):s;version++;
    }};
    const result=await synchronize(repo,snap(["local"]));
    expect(result.todos.map(x=>x.id)).toEqual(["a","b","local"]);
    expect(writes).toBe(2);
  });
  it("aborts before write when credentials changed",async()=>{
    const write=vi.fn();let reads=0;
    await expect(synchronize({read:async()=>{reads++;return {snapshot:snap(),revision:"1"}},write},snap(["a"]),()=>{if(reads>=2)throw new Error("disconnected")})).rejects.toThrow("disconnected");
    expect(write).not.toHaveBeenCalled();
  });
  it("runs operations one at a time and recovers after rejection",async()=>{
    const q=new SerialSyncQueue();const order:string[]=[];
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve});
    const first=q.run(async()=>{order.push("first");await gate;throw new Error("failed")});
    const second=q.run(async()=>{order.push("second");return 42});
    await Promise.resolve();expect(order).toEqual(["first"]);release();
    await expect(first).rejects.toThrow("failed");await expect(second).resolves.toBe(42);
    expect(order).toEqual(["first","second"]);
  });
});
