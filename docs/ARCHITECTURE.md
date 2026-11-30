# 架构文档

## Directory structure (Architecture V3)

```text
app/                        # Thin Next.js route entries, root layout, global CSS imports
features/
  workspace/                # Homepage composition and statistics
  calendar/                 # Daily calendar and schedule form
  ledger/components/        # Work record, task form, task tree, archive
  timeline/components/      # Adaptive and classic timelines, diary and detail panels
  memo/                     # Memo page and memo-specific components
  search/components/        # Global search results
components/                 # Shared header, settings, export, help, backup and error boundary
hooks/                      # Application state orchestration and reusable React hooks
  use-app-data.ts           # Snapshot state and cloud sync coordination
  use-data-panels.ts        # Import, export and settings controller
lib/                        # Pure domain logic and storage adapters
  ledger-operations.ts      # Shared record/task commands for workspace and calendar
  memo-operations.ts        # Memo CRUD and checklist commands
  memo.ts                    # Memo search, sorting, text and progress
  timeline-adaptive.ts
  legacy-timeline-layout.ts
  search-index.ts
  search-results.ts
  sync-model.ts              # Versioned merge, tombstones, rebase and conditional undo
  sync-coordinator.ts        # Remote repository contract, serialization and conflict retries
  storage-sync-local.ts      # Local repository contract and adapter
  storage.ts                 # Stable storage facade
  storage-local.ts
  storage-gist.ts
  storage-migrate.ts
  storage-legacy.ts
  __tests__/                 # Pure business and storage regression tests
styles/                      # Existing CSS modules and cascade order
types.ts                     # Stable persisted data contract
```

Dependency rules: routes compose feature pages; feature pages consume shared UI, hooks and domain commands.
Shared UI/hooks cannot depend on feature UI or routes. Pure domain modules cannot import React,
Next, UI, hooks or storage adapters. The architecture check enforces these boundaries and thin route entries.
Existing LocalStorage keys, record schema version 3, CSS and URL paths remain unchanged; V3 adds sync metadata to local and Gist snapshots.

## 核心类型 (`types.ts`)

```typescript
EventItem {
  id, startTime, endTime, title, detail?, tags[], linkedTodoIds?[], updatedAt
}
TodoItem {
  id, title, startTime?, dueDate?, priority(high|medium|low),
  status(pending|in_progress|completed|cancelled), tags[],
  department?, contactPerson?, remarks?, parentId|null,
  pinnedToToday?, linkedEventIds?[], steps?[], updatedAt
}
TodoTreeNode extends TodoItem { children[], computedStatus }
TodoStep { id, content, completed, scheduledTime? }
MemoItem { id, type("note"|"checklist"), title, tags[], date?, content?, steps?[], createdAt, updatedAt }
MemoStep { id, content, completed, isWarning? }
SearchResult { id, kind("event"|"todo"|"memo"), title, snippet, dateLabel, tags[] }
```

**关键约束**：Event ↔ Todo 通过 `linkedTodoIds` ↔ `linkedEventIds` 双向关联。任何修改关联的操作必须经过 `syncLinkedItems()` 保持两端一致。Memo 独立于 Event/Todo 关联模型，但与它们共用标签、LocalStorage、导入导出和 Gist 云同步。

## Data flow (V3)

    LocalRepository.load() -> AppDataProvider live snapshot
                                 -> feature UI and selectors
    User command -> applyLocalChange -> strict local save -> publish + revision
                 -> conditional undo history (20 entries per domain)
    Revision / online / manual sync -> serial queue -> latest local snapshot
       -> remote read -> merge -> revision recheck -> write if needed -> verify
       -> rebase against current local edits -> strict local save -> publish
    Explicit cloud load -> serial queue -> read -> confirm local state unchanged
       -> replace local snapshot -> clear undo histories

Initial hydration never writes an empty snapshot. Local commands persist before
publication, and a failed read/invalid cloud snapshot cannot lead to an upload.
Use the repository interfaces to replace adapters without coupling domain rules
to React or GitHub. See the V3 section at the end for protocol limitations.

| Module | Responsibility |
|---|---|
| storage-migrate.ts | Pure record migration; data version 3 |
| storage-local.ts | Existing local storage keys, strict bundle write, import/export, preferences |
| storage-sync-local.ts | Local repository; sync metadata and legacy tag migration |
| sync-model.ts | Item versions, deletion markers, versioned tags, rebase, undo |
| sync-coordinator.ts | Remote repository interface and serial synchronization algorithm |
| storage-gist.ts | GitHub transport, credentials, sync state and remote repository |
| storage.ts | Public storage API |

## 组件约定

- 所有组件以 `"use client"` 开头 — 静态导出无 SSR
- Props 类型定义在组件文件内，用 `type` 不用 `interface`
- **展示型组件**：纯展示 + 回调；共享数据状态集中在 `useAppData()`，页面级 UI 状态留在各自 `page.tsx`
- **模态弹窗组件**：自管理表单状态，通过 `onSave`/`onClose` 回调通信；带 `role="dialog"` + `useFocusTrap`
- **派生数据**：全部用 `useMemo`

## CSS 规范

- 颜色/间距用 CSS 自定义属性：`var(--text)`, `var(--muted)`, `var(--border-color)` 等
- 类名语义化：`.line-timeline`, `.todo-card`, `.search-results-wrap`
- 内联 `style` 仅用于运行时动态值（位置、颜色变量），静态样式放 CSS
- **禁止 Tailwind 或任何 CSS 框架**
- 样式按模块拆分到 `styles/`，`globals.css` **仅做 `@import`**（顺序即级联顺序）；新增选择器放归属模块，不要继续向入口追加 CSS
## 工具函数分工

- `lib/utils.ts`：共享函数（`syncLinkedItems`、`buildTodoTree`、格式化、拼音、`genId`）
- `lib/ledger-operations.ts`：Event/Todo 的保存、删除、恢复、批量操作；无 UI/存储副作用，统一调用 `syncLinkedItems()`，页面只提交返回快照
- `features/workspace/workspace-page.tsx`：仅决定何时调用操作、更新选择和弹窗状态；其他页面修改 Event/Todo 时也应逐步复用此业务层
- `lib/timeline-adaptive.ts`：时间轴纯布局逻辑（可单测）
- `lib/storage-*.ts`：有副作用（`localStorage`、`fetch`、`FileReader`、`Blob`）
- 日期格式化统一用 `Intl.DateTimeFormat("zh-CN", ...)`，不用 `moment`/`dayjs`

## 标签系统

- 预设标签：`lib/constants.ts` 的 `BASE_TAGS` = `["党建", "人事", "纪检", "编制", "档案", "外出", "会议", "其他"]`
- 交互：`.chip-button.chip-tag` 点击切换选中态
- 自定义标签：在新建/编辑工作记录或任务的弹窗内联管理（输入框 + 回车添加，内联 ✕ 删除）
- 保存时合并预设 + 自定义为 `tags: string[]`，无标签默认 `["其他"]`
- 自定义标签存 LocalStorage + 云端同步

## 时间轴（双版本并存）

两套实现同时维护，由 `features/timeline/components/timeline-switcher.tsx` 按偏好只挂载一套；旧版通过 `next/dynamic` 懒加载。偏好写 LocalStorage（`loadTimelineMode` / `saveTimelineMode`），默认**经典版**。

| 版本 | 入口 | 纯计算 | 样式 |
|---|---|---|---|
| 经典版（默认） | `legacy-day-timeline.tsx` | `legacy-timeline-layout.ts` | `styles/legacy-timeline.css` |
| 自适应版 | `day-timeline.tsx` + `adaptive-*-view.tsx` | `timeline-adaptive.ts` | `styles/timeline.css` |

**两版共用规则**
- 条目统一由 `buildTimelineItems()` 构造：工作记录全绘制；待办**只绘制 `pending` / `in_progress`**。`completed` 与 `cancelled` 都不进入时间轴 —— 已完成项已收口到首页归档区，留在轴上会和进行中的计划混淆。
- 概览统计（7 天优先级数量、30 天密度）**仍计入已完成**。即「渲染不绘制、统计仍计入」，避免“本周工作量”被低估。
- 待办锚点取 `startTime`，否则 `dueDate`；逾期只按截止时间判断。待办跨度固定 30 分钟，跨零点时结束时间落到次日（`todoToTimeline`）。
- 未选中时不预占详情栏，详细视图高度跟随实际层数。

**经典版**
- 连续缩放 3%–2400%（`MIN_SCALE` / `MAX_SCALE`）：滚轮锚定光标位置，按钮锚定视窗中心。
- 卡片宽度 `clamp(时长占比, 72px, 260px)`；同侧避让只推 `--card-offset-x`，锚点圆点与连接线不动，保证时间对应关系可读。
- 画布按 today ±730 天铺开，视口虚拟化只渲染可见范围；待办以菱形锚点、记录以真实起止成块。
- 工具栏缩放按钮为「－ 百分比 ＋」，与常见软件方向一致。

**自适应版**
- 固定 1/3/7/30 天；滚轮按 1.75/4.5/10 天阈值切换表现，不无限压缩同一种 UI。
- 待办碰撞按画布宽度换算标签占位，复用最多 3 层；局部同时达 4 项才聚合，聚合窗口固定于首个节点，不随成员延伸成链。
- 工作块最多 3 lane，额外记录通过 `+N记录` 访问，不改变时长或横移；7 天看优先级数量与工时，30 天按六级密度，点击回到当天。
- `AdaptiveDayView` 被 1/3 天共用，周/月单独渲染统计。

**验证**：`legacy-timeline-layout.test.ts` 覆盖条目过滤与跨零点时长；`timeline-adaptive.test.ts` 覆盖聚合、lane、跨日统计和密度；Playwright 覆盖详情编辑、切换、月视图跳转、拖拽及窄屏。系统保留 3536 时可仅为测试设置 `E2E_PORT`，不改变 `npm run dev` 端口。

## 数据版本迁移

- `CURRENT_DATA_VERSION` 定义在 `lib/storage-migrate.ts` 顶部
- `migrations[]` 数组存放各版本的转换函数
- 所有数据入口自动调用 `migrateData()`

**加字段流程**：
1. 在 `types.ts` 加字段（用 `?` 可选）
2. `CURRENT_DATA_VERSION` 加 1
3. 在 `migrations` 末尾追加迁移函数
4. 组件中做好 `undefined` 兜底（`??` 默认值）

## 质量保障

- `npm run build`：类型检查 + 静态导出
- `npm run lint`：ESLint 9 + `eslint-config-next`（关闭 React Compiler 专属规则）
- `npm test`：Vitest 单元测试（纯函数 + buildCsv）
- `npm run test:e2e`：Playwright 冒烟测试（需先 `npx playwright install chromium`）
- `npm run check:architecture`：样式入口/纯业务层边界守卫
- `npm run typecheck`：全仓库 TS 检查，包含 Vitest 测试文件
- CI（deploy.yml）：lint → architecture → test → build → 部署

## Architecture V2 (2026-11-28)

- app/layout.tsx mounts components/app-data-provider.tsx exactly once around routes.
- hooks/use-app-data.ts: useAppDataState owns the live snapshots; useAppData consumes context.
  Client-side navigation preserves data, the 3-second sync timer and separate undo histories.
  Browser reloads still initialize from the existing LocalStorage format.
- features/ledger/hooks/use-ledger-editor.ts: shared task/record editor controller for calendar and workspace.
- hooks/use-data-panels.ts: shared settings/import/export callbacks and panel state.
- features/workspace/hooks/use-workspace-view.ts: memoized filtering, trees, search and linked titles.
- tests/shared-state.spec.ts: cross-route state and undo regression tests.
- The architecture check restricts useAppDataState to the root provider.
- V3 remains responsible for in-flight sync races, conflict resolution and storage adapters.

## Architecture V3 (2026-11-28)

Current implementation (supersedes V1/V2 persistence and undo implementation descriptions):

- hooks/use-app-data.ts owns a live SyncSnapshot and revision counter. Local commands write through the local repository before publication. Import is one snapshot operation. Undo records before/after state and reverses only affected, still-matching items.
- lib/sync-model.ts is pure: deterministic item-level last-write-wins, ID deletion timestamps for events/todos/memos, versioned custom tags, reciprocal link normalization, rebase of edits made during a request, and conditional undo.
- lib/storage-sync-local.ts implements LocalLedgerRepository; lib/storage-local.ts implements strict writes to the existing keys with rollback on write failure. Additional key: work-ledger-sync-meta. Existing deleted-tag markers are read when the new key is absent. Existing record types, data version 3, and old import files remain compatible.
- lib/sync-coordinator.ts defines RemoteLedgerRepository, a serialized request queue, reread-before-write, post-write verification, bounded conflict retries, and skip-if-unchanged behavior.
- lib/storage-gist.ts implements the remote adapter. A missing/truncated/malformed/unsupported remote response or failed read never permits a subsequent overwrite. Old Gist filenames are read without a write; a needed update can rename the legacy file in the same PATCH. GitHub request timeout: 20 seconds.
- Automatic and manual sync share one queue, read the newest local state when dequeued, and rebase concurrent local changes instead of replacing them. Sync on change (3s debounce), reconnect, focus, and every 60s while online. Web Locks serialize same-origin tabs when supported.
- Explicit cloud load still replaces local data after confirmation and aborts if local data changes while waiting. It resets undo history. Export/import continues using data-only backup format; an explicit import is treated as a new local change.
- Gist uses an optional sync field; old clients can drop it on write, so update all active devices before relying on deletion markers. No atomic compare-and-swap is guaranteed by this implementation across devices. The read/write/verify protocol is best effort; future syncs can repair observed conflicts. Item-level timestamps are not field-level CRDTs. Web Storage multi-key writes are rolled back on caught errors but are not crash-atomic. Truncated Gist files stop synchronization safely; full raw-file retrieval is not implemented. Tombstones are retained without compaction.

Validation: mock Gist transport, queue/model unit tests, and isolated browser contexts using fake credentials. No production Gist or user data used. Existing timeline browser regression issues remain for V4.
