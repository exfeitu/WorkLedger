"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { loadSettings, initCloudSync, syncCloudSnapshot, readCloudSnapshot, getSyncStatus, getSyncError, getLastSyncAt, onSyncChange, reportSyncFailure } from "@/lib/storage";
import { consumeGitHubOAuthCallback } from "@/lib/github-oauth";
import { removeTagFromLedger } from "@/lib/ledger-operations";
import { localLedgerRepository } from "@/lib/storage-sync-local";
import { applyLocalChange, emptyMetadata, rebaseSync, sameValue, undoItems, type LedgerData, type SyncSnapshot } from "@/lib/sync-model";
import { SerialSyncQueue } from "@/lib/sync-coordinator";
import type { MemoItem } from "@/types";

type SyncedData = Pick<LedgerData,"events"|"todos">;
export type AppData = LedgerData & {
  isInitialized:boolean; cloudEnabled:boolean; isOnline:boolean;
  syncStatus:"idle"|"syncing"|"success"|"error"; syncError:string|null; lastSyncAt:string|null;
  canUndo:boolean; canUndoMemos:boolean;
  addCustomTag:(tag:string)=>void; deleteCustomTag:(tag:string)=>boolean; setCustomTags:(tags:string[])=>void;
  setData:(data:SyncedData)=>void; setMemos:(memos:MemoItem[])=>void;
  replaceData:(data:LedgerData)=>void;
  undo:()=>void; undoMemos:()=>void; refreshCloudStatus:()=>void;
  syncNow:()=>Promise<void>; loadCloudSnapshot:()=>Promise<LedgerData>;
};
type History = {before:SyncSnapshot;after:SyncSnapshot};
const blank = ():SyncSnapshot=>({events:[],todos:[],memos:[],customTags:[],sync:emptyMetadata()});
const now=()=>new Date().toISOString();
const maxHistory=20;

export function useAppDataState():AppData {
  const [snapshot,setSnapshot]=useState(blank);
  const live=useRef(snapshot);
  const [revision,setRevision]=useState(0);
  const [isInitialized,setIsInitialized]=useState(false);
  const [cloudEnabled,setCloudEnabled]=useState(false);
  const [isOnline,setIsOnline]=useState(true);
  const [syncStatus,setStatus]=useState(getSyncStatus);
  const [syncError,setError]=useState(getSyncError);
  const [lastSyncAt,setLastSync]=useState(getLastSyncAt);
  const [canUndo,setCanUndo]=useState(false);
  const [canUndoMemos,setCanUndoMemos]=useState(false);
  const ledgerHistory=useRef<History[]>([]);
  const memoHistory=useRef<History[]>([]);
  const queue=useRef(new SerialSyncQueue());
  const initialized=useRef(false);
  const backgroundPending=useRef(false);
  const oauthHandled=useRef(false);

  const publish=useCallback((next:SyncSnapshot,local:boolean)=>{
    if (sameValue(live.current,next)) return;
    try { localLedgerRepository.save(next); } catch(error) {
      reportSyncFailure(error);
      if (local) window.alert("本地存储写入失败，本次修改未保存。请先导出备份并检查浏览器存储。");
      throw error;
    }
    live.current=next;
    setSnapshot(next);
    if (local) setRevision(r=>r+1);
  },[]);
  useEffect(()=>{
    if (!initialized.current) {
      const stored=localLedgerRepository.load();
      live.current=stored; setSnapshot(stored);
      initialized.current=true;
      setIsInitialized(true);
    }
    setCloudEnabled(loadSettings()!==null);
    setIsOnline(navigator.onLine);
    const stop=onSyncChange(()=>{
      setStatus(getSyncStatus());setError(getSyncError());setLastSync(getLastSyncAt());
      setCloudEnabled(loadSettings()!==null);
    });
    const online=()=>setIsOnline(true);
    const offline=()=>setIsOnline(false);
    window.addEventListener("online",online);window.addEventListener("offline",offline);
    return ()=>{stop();window.removeEventListener("online",online);window.removeEventListener("offline",offline);};
  },[]);

  const commit=useCallback((data:Partial<LedgerData>,history:"ledger"|"memo"|"both"|"none")=>{
    const before=live.current;
    const after=applyLocalChange(before,{...before,...data},now());
    if (sameValue(before,after)) return;
    publish(after,true);
    if (history==="ledger"||history==="both") {
      ledgerHistory.current=[...ledgerHistory.current.slice(-(maxHistory-1)),{before,after}];setCanUndo(true);
    }
    if (history==="memo"||history==="both") {
      memoHistory.current=[...memoHistory.current.slice(-(maxHistory-1)),{before,after}];setCanUndoMemos(true);
    }
  },[publish]);
  const setData=useCallback((data:SyncedData)=>commit(data,"ledger"),[commit]);
  const setMemos=useCallback((memos:MemoItem[])=>commit({memos},"memo"),[commit]);
  const setCustomTags=useCallback((tags:string[])=>commit({customTags:[...new Set(tags.filter(Boolean))]},"none"),[commit]);
  const replaceData=useCallback((data:LedgerData)=>commit(data,"both"),[commit]);
  const addCustomTag=useCallback((tag:string)=>{
    const value=tag.trim(); if(value&&!live.current.customTags.includes(value)) commit({customTags:[...live.current.customTags,value]},"none");
  },[commit]);
  const deleteCustomTag=useCallback((tag:string)=>{
    const current=live.current;
    const references=[...current.events,...current.todos,...current.memos].filter(item=>item.tags.includes(tag)).map(item=>item.title);
    if(!window.confirm("删除标签“"+tag+"”？\n"+references.join("\n")+"\n确认后保留关联条目，仅移除该标签。")) return false;
    const next=removeTagFromLedger(current,tag,now());
    commit({...next,customTags:current.customTags.filter(t=>t!==tag)},"none");return true;
  },[commit]);
  const undo=useCallback(()=>{
    const entry=ledgerHistory.current.at(-1);if(!entry)return;
    const current=live.current;
    commit({
      events:undoItems(current.events,entry.before.events,entry.after.events,current.sync.deleted.events,entry.after.sync.deleted.events),
      todos:undoItems(current.todos,entry.before.todos,entry.after.todos,current.sync.deleted.todos,entry.after.sync.deleted.todos),
    },"none");
    ledgerHistory.current.pop();setCanUndo(ledgerHistory.current.length>0);
  },[commit]);
  const undoMemos=useCallback(()=>{
    const entry=memoHistory.current.at(-1);if(!entry)return;
    const current=live.current;
    commit({memos:undoItems(current.memos,entry.before.memos,entry.after.memos,current.sync.deleted.memos,entry.after.sync.deleted.memos)},"none");
    memoHistory.current.pop();setCanUndoMemos(memoHistory.current.length>0);
  },[commit]);
  const refreshCloudStatus=useCallback(()=>setCloudEnabled(loadSettings()!==null),[]);
  const syncNow=useCallback(()=>queue.current.run(async()=>{
    const settings=loadSettings();
    if(!settings)throw new Error("Cloud sync is not configured");
    if(!initialized.current||!navigator.onLine)throw new Error("Offline or not initialized");
    const base=live.current;
    const result=await syncCloudSnapshot(settings,base);
    const current=live.current;
    const next=rebaseSync(base,current,result,now());
    publish(next,false);
    // If edits occurred during the request, they may need an additional push.
    if (!sameValue(next,result)) setRevision(r=>r+1);
  }),[publish]);
  const loadCloudSnapshot=useCallback(()=>{
    const requested=live.current;
    return queue.current.run(async()=>{
      const settings=loadSettings();if(!settings)throw new Error("Cloud sync is not configured");
      if(live.current!==requested)throw new Error("Local data changed; confirm loading again");
      const data=await readCloudSnapshot(settings);
      if(live.current!==requested)throw new Error("Local data changed; confirm loading again");
      publish(data,false);
      ledgerHistory.current=[];memoHistory.current=[];setCanUndo(false);setCanUndoMemos(false);
      return data;
    });
  },[publish]);
  const scheduleBackground=useCallback(()=>{
    if(backgroundPending.current)return;
    backgroundPending.current=true;
    void syncNow().catch(()=>{}).finally(()=>{backgroundPending.current=false;});
  },[syncNow]);
  useEffect(()=>{
    if(!isInitialized||!cloudEnabled||!isOnline)return;
    const timer=setTimeout(()=>{void syncNow().catch(()=>{});},3000);
    return ()=>clearTimeout(timer);
  },[revision,isInitialized,cloudEnabled,isOnline,syncNow]);
  useEffect(()=>{
    if(!isInitialized||oauthHandled.current)return;
    oauthHandled.current=true;
    void (async()=>{
      const callback=await consumeGitHubOAuthCallback();
      if(callback.status==="none")return;
      if(callback.status==="error"){
        reportSyncFailure(new Error(callback.message));
        return;
      }
      try{
        await initCloudSync(callback.token,{authType:"oauth"});
        refreshCloudStatus();
        await syncNow();
      }catch(error){
        reportSyncFailure(error);
      }
    })();
  },[isInitialized,refreshCloudStatus,syncNow]);
  useEffect(()=>{
    if(!isInitialized||!cloudEnabled||!isOnline)return;
    const onFocus=scheduleBackground;
    window.addEventListener("focus",onFocus);
    const timer=setInterval(onFocus,60000);
    return ()=>{window.removeEventListener("focus",onFocus);clearInterval(timer);};
  },[isInitialized,cloudEnabled,isOnline,scheduleBackground]);

  return {...snapshot,isInitialized,cloudEnabled,isOnline,syncStatus,syncError,lastSyncAt,canUndo,canUndoMemos,
    setData,setMemos,setCustomTags,replaceData,addCustomTag,deleteCustomTag,undo,undoMemos,refreshCloudStatus,syncNow,loadCloudSnapshot};
}
export const AppDataContext=createContext<AppData|null>(null);
export function useAppData():AppData {
  const context=useContext(AppDataContext);
  if(!context)throw new Error("useAppData must be used within AppDataProvider");
  return context;
}
