# AI 开发入口：改哪里、如何验证

这是给新接手的 AI/Agent 的执行索引，不是功能需求清单。先看本文件，再按改动类型读取相关源码；不要无差别读完整仓库。

## 开始前（必须）
1. 运行 `git status --short --branch` 和 `git log -3 --oneline`，确认当前分支、未提交改动和本地/远端差异。
2. 若工作区不干净：保留所有已有修改和未跟踪文件。只修改本次必要文件；不要 reset、clean、覆盖或擅自提交他人的进行中工作。
3. 读取 `AGENTS.md` 的技术硬约束及 `docs/ARCHITECTURE.md` 中对应模块。
4. 记录本次改动范围和可验证的验收条件；先定位现有入口与测试再编辑。
5. 修改后至少运行 `npm run check:architecture && npm run lint && npm run typecheck && npm test && npm run build`；UI 改动再跑对应 Playwright 与真实页面检查。
6. 只有在确认工作区归属、测试通过且发布被授权后才提交/推送；不要把其他人的 WIP 混入发布。

## Current architecture (V3)

```text
app/*/page.tsx (thin route exports)
    -> features/{workspace,calendar,memo}/*-page.tsx (composition)
        -> features/*/components/ (feature UI)
        -> components/ (shared UI)
        -> hooks/use-app-data.ts (state and cloud orchestration)
             -> lib/sync-model.ts (pure rules and undo)
             -> lib/sync-coordinator.ts (remote queue and protocol)
             -> lib/storage-sync-local.ts / lib/storage-gist.ts (repositories)
        -> lib/ledger-operations.ts / lib/memo-operations.ts (pure commands)
        -> lib/timeline-adaptive.ts / lib/search-index.ts / lib/search-results.ts
        -> types.ts + lib/utils.ts
```

Route modules are thin exports; feature UI is organized by capability. Shared components and
hooks must not import feature UI or routes. Domain logic must not depend on React, UI, or storage adapters.
Run npm run check:architecture to validate the enforced boundaries.

## 改动定位表
| 需求 | 首先查看 | 必须联动 |
|---|---|---|
| 工作记录或待办保存/删除/批量状态 | `lib/ledger-operations.ts` | `features/workspace/workspace-page.tsx` 调用、`lib/__tests__/ledger-operations.test.ts` |
| 跨页面数据状态、撤销、云同步 | `hooks/use-app-data.ts` | `lib/storage-*.ts`、迁移与存储测试 |
| 改数据字段 | `types.ts`、`lib/storage-migrate.ts` | `docs/PATTERNS.md` 的字段变更清单、导入导出和云端测试 |
| 1 天任务/记录的重叠与统计 | `lib/timeline-adaptive.ts` | `features/timeline/components/adaptive-day-view.tsx`、timeline 单测及 E2E |
| 3/7/30 天展示 | `features/timeline/components/adaptive-three-day-view.tsx`、`adaptive-week-view.tsx`、`adaptive-month-view.tsx` | `features/timeline/components/day-timeline.tsx`、timeline 单测/E2E |
| 时间轴缩放、日期导航、详情选择 | `features/timeline/components/day-timeline.tsx` | `hooks/use-continuous-day-scroll.ts`、`features/timeline/components/timeline-detail-panel.tsx` |
| 首页搜索与排序 | `lib/search-index.ts`、`lib/search-results.ts` | `features/search/components/search-panel.tsx`、相关单测；`features/workspace/workspace-page.tsx` 只保留 useMemo 组装 |
| 日历 | `features/calendar/calendar-page.tsx` | Event/Todo 双向关联、日历 E2E |
| 备忘录与富文本 | `features/memo/memo-page.tsx`、`lib/memo.ts` | `components/memo-*.tsx`、memo 测试 |
| 改样式 | `app/globals.css`（只看 import 顺序） | 下面的 CSS 模块归属表、截图对比 |

## CSS 所有权与版本隔离
- `app/globals.css` **只放 @import**；不在此新增选择器。
- `styles/variables.css`：令牌/基础；`layout.css`：整体布局；`components.css`：通用部件；`modal.css`：弹窗。
- `styles/timeline.css`：自适应时间轴；`styles/legacy-timeline.css`：旧版时间轴（仅在切换功能完整集成时存在）。
- `styles/workspace.css`：首页、统计、批量、备份提醒；`styles/memo.css`：备忘录/富文本；`styles/archive.css`：归档。
- 不把同一个选择器分别追加到多个文件末尾“覆盖”旧样式；找到原定义再改。不要让新时间轴和旧版共用不必要的全局类。

## 数据与 UI 交界
- Event ↔ Todo 是双向关系。业务变更通过 `lib/ledger-operations.ts` 返回**两份数组**；页面只调用 `setData(result)` 提交，不能就地修改数据。
- `syncLinkedItems()` 使用双侧链接并集，不能仅删一侧就声称已解除关联；解绑需先同时清理两端，并补回归测试。
- `useAppData()` 负责初始化守卫、自动保存、Gist 合并和撤销；不要把浏览器副作用放到 `lib/ledger-operations.ts`。
- 历史数据、导入文件、私有 Gist 属于用户数据，不要用测试脚本或重构顺手覆盖。

## 完成判据
- 变更前后的关键用户操作仍可用；新增业务分支有单测。
- 对 UI 至少测：空数据、同刻密集、跨日、窄屏、切换视图；保留旧版时分别测试新旧两条路径。
- 记录修改文件、测试输出及尚未解决的风险。未通过测试不要写“已完成”；未经确认不要写“已上线”。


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

## Architecture V3

Use AppDataProvider as the sole state owner. Use sync-model for pure merge, tombstone,
rebase and undo rules; sync-coordinator for queued remote orchestration; storage-sync-local
and storage-gist as repositories. Do not call GitHub transport from feature components.
SettingsPanel uses the same syncNow/loadCloudSnapshot commands as automatic sync.
Never write after a failed or invalid remote read. Do not test with the user's real Gist.
The optional cloud sync metadata is additive to version 3; update all clients.
See docs/ARCHITECTURE.md, V3, for limitations and migration rules.
