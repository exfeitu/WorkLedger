import { mergeSnapshots, sameValue, type SyncSnapshot } from "@/lib/sync-model";

export interface RemoteLedgerRepository {
  read(): Promise<{ snapshot: SyncSnapshot; revision: string }>;
  write(snapshot: SyncSnapshot): Promise<void>;
}
export class SerialSyncQueue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.tail.then(operation);
    this.tail = next.catch(()=>undefined);
    return next;
  }
}
// Gist has no guaranteed compare-and-swap here. Re-read before writing and verify
// the result afterwards. A conflict observed during this window is retried.
export async function synchronize(repo:RemoteLedgerRepository, local:SyncSnapshot, assertActive:()=>void=()=>{}):Promise<SyncSnapshot> {
  let candidate=local;
  for (let attempt=0;attempt<3;attempt++) {
    assertActive();
    const first=await repo.read();
    candidate=mergeSnapshots(candidate,first.snapshot);
    if (sameValue(candidate,first.snapshot)) { assertActive(); return candidate; }
    const second=await repo.read();
    if (second.revision!==first.revision) { candidate=mergeSnapshots(candidate,second.snapshot); continue; }
    assertActive();
    await repo.write(candidate);
    assertActive();
    const verified=await repo.read();
    if (sameValue(mergeSnapshots(candidate,verified.snapshot),verified.snapshot)) return verified.snapshot;
    candidate=mergeSnapshots(candidate,verified.snapshot);
  }
  throw new Error("Cloud data changed during synchronization; retry later.");
}
