import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { SyncSnapshot } from "../lib/sync-model";

const file = "work-ledger-data.json";
const empty = ():SyncSnapshot=>({events:[],todos:[],memos:[],customTags:[],sync:{deleted:{events:{},todos:{},memos:{}},tags:{}}});
function mockGist() {
  let data=empty();
  let revision=0;
  let failed=false;
  let hold: { started:()=>void; release:Promise<void> }|undefined;
  const headers={"access-control-allow-origin":"*","access-control-allow-headers":"authorization,content-type,x-github-api-version,accept","access-control-allow-methods":"GET,PATCH,OPTIONS","content-type":"application/json"};
  return {
    get snapshot(){return data;}, get writes(){return revision;},
    fail(){failed=true;},
    holdNextRead() {
      let started!:()=>void, release!:()=>void;
      const entered=new Promise<void>(r=>{started=r});
      const gate=new Promise<void>(r=>{release=r});
      hold={started,release:gate};
      return {entered,release};
    },
    async install(context:BrowserContext) {
      await context.addInitScript(()=>localStorage.setItem("work-ledger-settings",JSON.stringify({token:"fake-v3-test",gistId:"fake-gist"})));
      await context.route("https://api.github.com/gists/fake-gist",async route=>{
        const method=route.request().method();
        if(method==="OPTIONS")return route.fulfill({status:204,headers});
        if(method==="GET"){
          if(hold){const wait=hold;hold=undefined;wait.started();await wait.release;}
          if(failed)return route.fulfill({status:503,headers,body:"{}"});
          return route.fulfill({status:200,headers,body:JSON.stringify({files:{[file]:{content:JSON.stringify({version:3,...data})}},history:[{version:String(revision)}]})});
        }
        if(method==="PATCH"){
          const request=route.request().postDataJSON();
          data=JSON.parse(request.files[file].content);revision++;
          return route.fulfill({status:200,headers,body:"{}"});
        }
        return route.abort();
      });
    },
  };
}
async function addTask(page:Page,title:string) {
  await page.getByRole("button",{name:"+ 添加任务",exact:true}).click();
  await page.getByLabel("任务标题").fill(title);
  await page.getByRole("button",{name:"保存任务"}).click();
  await expect(page.getByRole("button",{name:"编辑任务："+title,exact:true})).toBeVisible();
}
async function openSettings(page:Page) {
  await page.locator(".sync-status-button").click();
  return page.getByRole("dialog",{name:"云同步设置"});
}
async function manualSync(page:Page) {
  const panel=await openSettings(page);
  await panel.getByRole("button",{name:/立即同步到云端/}).click();
  await expect(panel.locator(".settings-message")).toContainText("数据已同步到云端");
  await panel.getByRole("button",{name:"关闭",exact:true}).click();
}
test("V3 remote read failure is visible and never writes",async({page,context})=>{
  const gist=mockGist();gist.fail();await gist.install(context);
  await page.goto("/WorkLedger");
  await addTask(page,"V3 safe local task");
  const panel=await openSettings(page);
  await panel.getByRole("button",{name:/立即同步到云端/}).click();
  await expect(panel.locator(".settings-message")).toContainText("Gist read failed: 503");
  expect(gist.writes).toBe(0);
  await panel.getByRole("button",{name:"关闭",exact:true}).click();
  await expect(page.getByRole("button",{name:"编辑任务：V3 safe local task",exact:true})).toBeVisible();
});
test("V3 stale second device cannot resurrect a deleted task",async({page,context,browser})=>{
  const gist=mockGist();await gist.install(context);
  await page.goto("/WorkLedger");
  const title="V3 delete on device A";
  await addTask(page,title);await manualSync(page);
  const id=gist.snapshot.todos[0].id;
  const other=await browser.newContext();
  try {
    await gist.install(other);const b=await other.newPage();
    await b.goto("http://localhost:"+ (process.env.E2E_PORT||"3536") +"/WorkLedger");await manualSync(b);
    await expect(b.getByRole("button",{name:"编辑任务："+title,exact:true})).toBeVisible();
    await page.getByRole("button",{name:"编辑任务："+title,exact:true}).click();
    page.once("dialog",d=>d.accept());
    await page.getByRole("button",{name:"删除任务"}).click();
    await manualSync(page);
    expect(gist.snapshot.todos).toEqual([]);
    expect(gist.snapshot.sync.deleted.todos[id]).toBeTruthy();
    await manualSync(b);
    await expect(b.getByRole("button",{name:"编辑任务："+title,exact:true})).toHaveCount(0);
    expect(gist.snapshot.todos).toEqual([]);
    await b.reload();
    await expect(b.getByRole("button",{name:"+ 添加任务",exact:true})).toBeVisible();
    await expect(b.getByRole("button",{name:"编辑任务："+title,exact:true})).toHaveCount(0);
  } finally { await other.close(); }
});
test("V3 edits during in-flight synchronization survive and reach the cloud",async({page,context})=>{
  const gist=mockGist();await gist.install(context);
  await page.goto("/WorkLedger");
  await addTask(page,"V3 first local task");await manualSync(page);
  const gate=gist.holdNextRead();
  try {
    const panel=await openSettings(page);
    await panel.getByRole("button",{name:/立即同步到云端/}).click();
    await gate.entered;
    await panel.getByRole("button",{name:"关闭",exact:true}).click();
    await addTask(page,"V3 edit while syncing");
  } finally { gate.release(); }
  await manualSync(page);
  await expect(page.getByRole("button",{name:"编辑任务：V3 edit while syncing",exact:true})).toBeVisible();
  expect(gist.snapshot.todos.map(t=>t.title).sort()).toEqual(["V3 edit while syncing","V3 first local task"]);
});
