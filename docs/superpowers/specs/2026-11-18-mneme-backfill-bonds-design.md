# Mneme · 补录弹窗与羁绊相处经历 设计规格

- 版本：V1.2.1
- 日期：2026-11-18
- 开发目录：`D:\AIRP\酒馆\插件\Mneme`
- 目标安装位置：`D:\sl\SillyTavern\data\default-user\extensions\Mneme`

---

## 1. 背景

V1.2.1 解决了开场白收录与注入。本轮新增两件事：

1. **补录弹窗**：把「新增」改为弹窗，列出尚未整理成记忆条目的 AI 回复楼层；勾选后由副 API 逐层生成摘要，副 API 不可用时回退手动填写。补录条目要放回它对应的旧卷。
2. **羁绊相处经历**：在羁绊页记录 user 与某个角色的相处相识总述与关键节点，跟随当前注入模式进入提示词或世界书。

## 2. 目标

- 补录弹窗只展示「未整理」的角色楼层，不列 system / hidden / user / 开场白 / 已覆盖楼层。
- 勾选多层，每层生成一条独立记忆。
- 补录条目按楼层放回对应旧卷；旧卷允许超员并重算复盘；当前卷满卷仍自动归档。
- 每条记忆在列表中明确显示 `第 X 层`。
- 羁绊页每个角色可填写「相处相识经历」总述 + 关键节点列表。
- 提示词模式注入相处经历区块；世界书模式写入 `Mneme·相处经历` 关键词条目。

## 3. 非目标

- 不新增依赖。
- 不删除聊天楼层、不改写聊天正文。
- 不保留「不关联楼层的手动记忆」入口。
- 不自动迁移旧的 `messageId = -1` 手动条目；它们显示为「未关联楼层」。
- 不自动提交代码（用户全局规则）。

---

## 4. 补录弹窗

### 4.1 未整理楼层判定

新增 `src/core/floors.ts`：

```ts
export interface FloorChatMessage {
  mes?: unknown;
  is_user?: boolean;
  is_system?: boolean;
  is_hidden?: boolean;
  swipe_id?: number;
}

export interface UncoveredFloor {
  messageId: number;
  swipeId: number;
  text: string;     // stripDelta 后 trim
  preview: string;  // 首行或前 80 字
  mesHash: string;  // hashText(stripDelta 原文，未 trim)
}

export function listUncoveredFloors(
  state: MnemeState,
  chat: FloorChatMessage[],
): UncoveredFloor[];
```

规则：

- 跳过 `is_system`、`is_hidden`、`is_user`；
- 跳过 `state.opening.messageId`（若为空则跳过第一条非 system 非 user 楼层）；
- 跳过已被 `state.entries` 或 `state.volumes[*].entries` 覆盖的 `messageId`；
- 跳过 `stripDelta(mes).text.trim()` 为空的楼层；
- 按楼层升序返回。

### 4.2 弹窗交互

- `panelState.addMemoryOpen: boolean`。
- `Panel.vue` 在 `.mneme-panel` 内挂载 `MemoryAddModal.vue`，`position:absolute; inset:0` 遮罩。
- 列表：复选框 + `第 X 层` + 首行预览，可滚动；全选 / 清空。
- 统计：`未整理 N 层 · 已选 M 层`。
- **副 API 可用**（`settings.enabled && aiSource === 'secondary' && 有启用 API`）：
  - 底部「生成 M 条摘要」；
  - 点击后逐层 `enqueueSecondarySummary(messageId, text, { mode: 'backfill' })`，关闭弹窗；
  - 现有「副 API 总结中 · 第 X 楼 · 排队 N」继续显示进度。
- **副 API 不可用**：
  - 提示「已切换为手动填写」；
  - 每个选中楼层展开摘要框（默认正文前 120 字）+ 时间 / 地点 / 重要度；
  - 底部「保存 M 条记忆」，逐层写入 `source: 'manual'` 条目。
- 关闭：取消、点遮罩、关闭面板。
- 不提供「不关联楼层」入口。

### 4.3 补录落账位置

新增：

```ts
export type FloorPlacement =
  | { kind: 'volume'; volumeIndex: number }
  | { kind: 'current' };

export function locateFloorVolume(state: MnemeState, messageId: number): FloorPlacement;
export function insertEntryByFloor(entries: MemoryEntry[], entry: MemoryEntry): void;
export function moveEntryToFloorOrder(entries: MemoryEntry[], entryId: string): void;
export function placeBackfilledEntry(state: MnemeState, entryId: string, volumeSize: number): void;
```

定位规则：

1. 取出所有旧卷条目（按 messageId 升序）。
2. 没有旧卷条目 → 当前卷。
3. 目标楼层早于第一条旧卷条目 → 第一卷。
4. 否则找到最后一条 `messageId <= 目标楼层` 的旧卷条目：
   - 若存在当前卷条目且目标 >= 当前卷第一条的 messageId → 当前卷；
   - 若目标大于最后一条旧卷条目且当前卷没有条目 → 当前卷；
   - 否则 → 该旧卷。

落账规则：

- **旧卷**：从 `state.entries` 移除条目，插入 `volume.entries` 按 messageId 排序；`entry.volume = volume.index`；`volume.recap = mechanicalRecap(volume.entries)`；`volume.timeRange = deriveTimeRange(volume.entries) || 原值`；`volume.auto = true`。允许超过 `volumeSize`。
- **当前卷**：按 messageId 插回 `state.entries`；若 `state.entries.length >= volumeSize`，调用 `sealVolume(state, undefined, volumeSize)` 自动归档。
- `stats.totalEntries` 由落账路径正常 +1，不重复加。

### 4.4 补录请求上下文

`buildSummaryMessages` 增加选项：

```ts
export interface SummaryRequestOptions {
  targetMessageId?: number;
  allowSeal?: boolean;
}
```

- 目标卷条目：按 `locateFloorVolume` 找到目标卷；取该卷中 `messageId < targetMessageId` 的条目，按楼层排序后取最后 10 条，作为「目标卷已有记录」。
- 目标在当前卷：取 `state.entries` 中 `messageId < targetMessageId` 的条目，最后 10 条。
- 已封卷宗：目标是旧卷时，只取 `index < 目标卷号` 的卷，最后 3 卷；目标是当前卷时，保持现有「最后 3 卷」。
- `allowSeal === false`：记录要求不要求输出 `seal`，改为「本次是补录，不要输出 seal 字段，封卷由插件决定」。

### 4.5 补录队列

`summary-runner.ts`：

- `QueueItem` 增加 `mode: 'auto' | 'backfill'`。
- `enqueueSecondarySummary(messageId, text, options?: { mode?: 'auto' | 'backfill' })`。
- 补录项：
  - `buildSummaryMessages(..., { targetMessageId, allowSeal: false })`；
  - `applyDelta(..., { allowSeal: false })`；
  - 落账后调用 `placeBackfilledEntry(result.state, result.entry.id, settings.volumeSize)`；
  - 再 `commitState`。
- 自动摘要路径保持原行为。

### 4.6 楼层展示

新增：

```ts
export function entryFloorLabel(entry: MemoryEntry, openingEntryId?: string | null): string;
```

- `messageId >= 0` → `第 X 层`；
- `entry.id === openingEntryId` → `第 X 层 · 开场白`；
- `messageId < 0` → `未关联楼层`。

展示位置：

- 当前卷条目头部：`#3 · 第 5 层 · 重要`；
- 已封卷宗条目：`· 第 5 层 · 摘要`；
- 弹窗列表：`第 5 层`。

---

## 5. 羁绊相处经历

### 5.1 数据结构

```ts
export interface BondHistoryNode {
  id: string;
  text: string;
}

export interface Bond {
  // ...现有字段
  acquaintance?: string;
  history?: BondHistoryNode[];
}
```

Zod：

```ts
const BondHistoryNodeSchema = z.object({
  id: z.string(),
  text: z.string().default(''),
});

const BondSchema = z.object({
  // ...现有字段
  acquaintance: z.string().default(''),
  history: z.array(BondHistoryNodeSchema).default([]),
});
```

旧存档自动补 `''` 与 `[]`。所有新建羁绊的地方（`init-parse.applyParsed`、`reduce.ensureBond`、`BondsTab.addBond`）写入默认值。

### 5.2 羁绊页交互

每个羁绊卡片下新增可折叠「相处相识经历」：

- 多行文本框，失焦保存到 `bond.acquaintance`；
- 关键节点列表：每条节点显示文本 + 删除按钮；
- 输入框 + 「添加节点」按钮，写入 `bond.history`；
- 不影响好感度与现有事件列表。

### 5.3 注入

**提示词模式**（`inject.ts`）：

```
<Mneme·相处经历>
甲：<总述，最多 300 字>
关键节点：<前 5 个节点，每节点最多 80 字>
</Mneme·相处经历>
```

- 区块非必需，priority 78，位于羁绊区块之后；
- 超预算时按现有规则丢弃。

**世界书模式**（`worldbook.ts`）：

- 新增 `WorldbookEntryKey = 'acquaintance'`，标签「相处经历」，order 65；
- 非 constant；关键词 = 各羁绊角色名；
- 内容 = 每个角色的完整总述 + 全部关键节点，总长截断 4000 字；
- 不并入 `Mneme·角色印象`，避免重复。

---

## 6. 改动文件

新增：

- `src/core/floors.ts`
- `src/ui/components/MemoryAddModal.vue`
- `tests/floors.test.ts`

修改：

- `src/core/types.ts`、`src/core/schema.ts`
- `src/core/summary-request.ts`、`src/core/summary-runner.ts`、`src/core/reduce.ts`
- `src/core/inject.ts`、`src/core/worldbook.ts`、`src/core/bonds.ts`
- `src/host/init-parse.ts`、`src/host/summary-runner.ts`
- `src/ui/panel-state.ts`、`src/ui/Panel.vue`、`src/ui/tabs/MemoryTab.vue`
- `src/ui/tabs/BondsTab.vue`、`src/ui/components/HelpPanel.vue`、`src/ui/styles.css`
- `manifest.json`、`package.json`、`package-lock.json`、`README.md`
- 相关测试

## 7. 测试

- `floors.test.ts`：
  - 过滤 system / hidden / user / 开场白 / 已覆盖；
  - 预览、hash、升序；
  - `locateFloorVolume` 的四种边界；
  - `placeBackfilledEntry` 插入旧卷、重算复盘、允许超员；
  - 当前卷满员自动封卷；
  - `entryFloorLabel` 三种情况。
- `summary-request.test.ts`：
  - `targetMessageId` 只取目标卷之前的条目；
  - `allowSeal: false` 不要求 seal；
  - 旧卷目标只取更早的卷宗复盘。
- `reduce.test.ts`：
  - `allowSeal: false` 时满卷不封。
- `inject.test.ts`：
  - 相处经历区块渲染、截断。
- `worldbook.test.ts`：
  - `Mneme·相处经历` 条目、关键词、内容。
- `migrate.test.ts`：
  - 旧羁绊补 `acquaintance` / `history` 默认值。

## 8. 验收标准

- 点击「新增」打开面板内弹窗，只列出未整理的角色楼层。
- 勾选多层并生成后，每层出现一条记忆，列表显示对应楼层。
- 补录到旧卷的条目出现在对应旧卷中，该卷复盘被重算；旧卷允许超过 10 条。
- 当前卷补满 10 条时自动封卷。
- 羁绊页可填写相处经历与关键节点；提示词模式注入 `<Mneme·相处经历>`，世界书模式生成 `Mneme·相处经历` 条目。
- `npm test`、`npm run typecheck`、`npm run build` 全部通过。
