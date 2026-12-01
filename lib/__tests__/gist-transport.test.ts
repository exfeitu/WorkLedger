import {afterEach,describe,it,expect,vi} from "vitest";
import {createGistRepository,decodeCloudSnapshot,initCloudSync} from "@/lib/storage-gist";
import {emptyMetadata} from "@/lib/sync-model";
import {LEGACY_GIST_FILENAME} from "@/lib/storage-legacy";
import {synchronize} from "@/lib/sync-coordinator";
const settings={token:"fake-test-token",gistId:"fake-gist"};
const snapshot={events:[],todos:[],memos:[],customTags:[],sync:emptyMetadata()};
const data=JSON.stringify({version:3,events:[],todos:[],memos:[],customTags:[]});
const response=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status});
afterEach(()=>vi.unstubAllGlobals());
describe("Gist transport fail-closed behavior",()=>{
  it.each([401,403,404,500])("does not overwrite a remote after HTTP %s",async status=>{
    const fetch=vi.fn(async()=>response({},status));vi.stubGlobal("fetch",fetch);
    await expect(synchronize(createGistRepository(settings),snapshot)).rejects.toThrow("Gist read failed");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("does not write missing, truncated or malformed snapshots",async()=>{
    for(const file of [{truncated:true,content:data},{content:"broken JSON"},{content:JSON.stringify({version:3,events:{},todos:[]})}]){
      const fetch=vi.fn(async()=>response({files:{"work-ledger-data.json":file}}));vi.stubGlobal("fetch",fetch);
      await expect(synchronize(createGistRepository(settings),snapshot)).rejects.toThrow();
      expect(fetch).toHaveBeenCalledTimes(1);
    }
  });
  it("reads legacy Gist without writing during read",async()=>{
    const fetch=vi.fn(async()=>response({files:{[LEGACY_GIST_FILENAME]:{content:data}}}));vi.stubGlobal("fetch",fetch);
    expect((await createGistRepository(settings).read()).snapshot).toEqual(snapshot);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("reads v1 snapshots with deterministic historical timestamps",()=>{
    const legacy=JSON.stringify({version:1,events:[],todos:[{id:"t",title:"t",tags:[],priority:"medium",status:"pending",parentId:null}]});
    const decoded=decodeCloudSnapshot(legacy);
    expect(decoded.todos[0].updatedAt).toBe("1970-01-01T00:00:00.000Z");
    expect(decoded.sync).toEqual(emptyMetadata());
  });
  it("normalizes legacy v3 events missing tags, updatedAt, or with null linkedTodoIds",()=>{
    const legacyV3=JSON.stringify({
      version:3,
      events:[{id:"e1",title:"old event",startTime:"2026-01-01T09:00",endTime:"2026-01-01T10:00",linkedTodoIds:null}],
      todos:[],
      memos:null,
    });
    const decoded=decodeCloudSnapshot(legacyV3);
    expect(decoded.events[0]).toMatchObject({id:"e1",title:"old event",tags:[],updatedAt:"1970-01-01T00:00:00.000Z"});
    expect(decoded.events[0].linkedTodoIds).toEqual([]);
    expect(decoded.memos).toEqual([]);
  });
  it("refuses unknown future versions",()=>{
    expect(()=>decodeCloudSnapshot(JSON.stringify({version:999,events:[],todos:[]}))).toThrow("newer client");
  });
  it("does not create another Gist when list fetch fails",async()=>{
    const fetch=vi.fn().mockResolvedValueOnce(response({login:"test"})).mockResolvedValueOnce(response({},500));
    vi.stubGlobal("fetch",fetch);
    await expect(initCloudSync(settings.token)).rejects.toThrow("Gist list request failed");
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
