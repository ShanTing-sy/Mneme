# Mneme 补录弹窗与羁绊相处经历 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把「新增」改成补录弹窗，按未整理楼层逐层生成或手动填写记忆，并回填到对应旧卷；在羁绊页新增相处相识经历与关键节点，跟随注入模式进入提示词或世界书。

**Architecture:** 新增 `floor.ts` 负责楼层判定与回填定位；摘要请求增加目标楼层与禁封卷选项；摘要队列增加 backfill 模式；UI 新增面板内弹窗组件。羁绊数据模型增加 `acquaintance` 与 `history`，注入层与世界书各增加一个可选区块/条目。

**Tech Stack:** TypeScript、Vue 3、Vite、Zod、Node `node:test`。

## Global Constraints

- **禁止 `git commit` / `git push`**（用户全局规则）；每个任务用「检查点」代替提交。
- **禁止新增依赖**。
- 不删除或改写聊天正文。
- 所有命令在 `D:\AIRP\酒馆\插件\Mneme` 下执行。
- 单测：`node --test tests/<file>.test.ts`；全量：`npm test`。

---

### Task 1: 楼层判定与回填纯函数

**Files:** Create `src/core/floors.ts`, `tests/floors.test.ts`

**Interfaces:**
- Produces: `FloorChatMessage`、`UncoveredFloor`、`listUncoveredFloors`、`isFloorCovered`、`locateFloorVolume`、`insertEntryByFloor`、`moveEntryToFloorOrder`、`placeBackfilledEntry`、`entryFloorLabel`。

- [ ] **Step 1: 写失败测试**

创建 `tests/floors.test.ts`：

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';
import { hashText } from '../src/core/hash.ts';
import {
  entryFloorLabel,
  insertEntryByFloor,
  listUncoveredFloors,
  locateFloorVolume,
  placeBackfilledEntry,
} from '../src/core/floors.ts';
import type { MemoryEntry } from '../src/core/types.ts';

function entry(id: string, messageId: number, overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id,
    messageId,
    swipeId: 0,
    mesHash: id,
    at: 1,
    storyTime: `时间${messageId}`,
    location: '',
    summary: `摘要${id}`,
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
    ...overrides,
  };
}

test('只列出未整理的角色楼层', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '开场白',
    summary: '',
    entryId: null,
    capturedAt: 0,
  };
  state.entries.push(entry('e2', 2));
  state.volumes.push({
    index: 1,
    title: '',
    timeRange: '',
    recap: '',
    entries: [entry('v1', 1)],
    sealedAt: 0,
    auto: true,
  });

  const chat = [
    { mes: '开场白', is_user: false },
    { mes: '旧记忆楼层', is_user: false },
    { mes: '已有记忆', is_user: false },
    { mes: '用户', is_user: true },
    { mes: '系统', is_system: true },
    { mes: '隐藏', is_hidden: true },
    { mes: '未整理正文', is_user: false, swipe_id: 1 },
    { mes: '   ', is_user: false },
  ];

  const floors = listUncoveredFloors(state, chat);
  assert.deepEqual(floors.map((floor) => floor.messageId), [6]);
  assert.equal(floors[0].text, '未整理正文');
  assert.equal(floors[0].swipeId, 1);
  assert.equal(floors[0].mesHash, hashText('未整理正文'));
});

test('locateFloorVolume 覆盖旧卷与当前卷边界', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  state.volumes.push({
    index: 1,
    title: '',
    timeRange: '',
    recap: '',
    entries: [entry('v1', 1), entry('v3', 3), entry('v5', 5)],
    sealedAt: 0,
    auto: true,
  });
  state.entries.push(entry('c9', 9));

  assert.deepEqual(locateFloorVolume(state, 0), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 2), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 4), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 8), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 9), { kind: 'current' });
  assert.deepEqual(locateFloorVolume(state, 20), { kind: 'current' });
});

test('没有旧卷时归入当前卷', () => {
  const state = createEmptyState();
  state.entries.push(entry('c3', 3));
  assert.deepEqual(locateFloorVolume(state, 1), { kind: 'current' });
});

test('placeBackfilledEntry 插入旧卷并重算复盘', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  state.volumes.push({
    index: 1,
    title: '旧卷',
    timeRange: '旧时间',
    recap: '旧复盘',
    entries: [entry('v1', 1), entry('v3', 3)],
    sealedAt: 0,
    auto: false,
  });
  state.entries.push(entry('c9', 9), entry('new', 2));

  placeBackfilledEntry(state, 'new', 2);

  assert.deepEqual(state.volumes[0].entries.map((item) => item.messageId), [1, 2, 3]);
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].id, 'c9');
  assert.equal(state.volumes[0].recap, '时间1\n时间2\n时间3');
  assert.equal(state.volumes[0].auto, true);
});

test('placeBackfilledEntry 当前卷满员自动封卷', () => {
  const state = createEmptyState();
  state.entries.push(entry('c1', 1), entry('c2', 2), entry('new', 3));

  placeBackfilledEntry(state, 'new', 3);

  assert.equal(state.entries.length, 0);
  assert.equal(state.volumes.length, 1);
  assert.deepEqual(state.volumes[0].entries.map((item) => item.messageId), [1, 2, 3]);
  assert.equal(state.stats.sealedVolumes, 1);
});

test('insertEntryByFloor 与 entryFloorLabel', () => {
  const list = [entry('a', 1), entry('c', 5)];
  insertEntryByFloor(list, entry('b', 3));
  assert.deepEqual(list.map((item) => item.messageId), [1, 3, 5]);

  assert.equal(entryFloorLabel(entry('x', 4)), '第 5 层');
  assert.equal(entryFloorLabel(entry('x', 4), 'x'), '第 5 层 · 开场白');
  assert.equal(entryFloorLabel(entry('x', -1)), '未关联楼层');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/floors.test.ts`  
Expected: FAIL，找不到 `../src/core/floors.ts`。

- [ ] **Step 3: 实现 `src/core/floors.ts`**

```ts
import type { MemoryEntry, MnemeState } from './types.ts';
import { hashText } from './hash.ts';
import { stripDelta } from './strip.ts';
import { deriveTimeRange, mechanicalRecap, sealVolume } from './seal.ts';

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
  text: string;
  preview: string;
  mesHash: string;
}

export type FloorPlacement =
  | { kind: 'volume'; volumeIndex: number }
  | { kind: 'current' };

function previewOf(text: string): string {
  const line = text.split('\n').find((part) => part.trim()) ?? text;
  const clean = line.trim();
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
}

export function isFloorCovered(state: MnemeState, messageId: number): boolean {
  if (state.entries.some((entry) => entry.messageId === messageId)) return true;
  return state.volumes.some((volume) =>
    volume.entries.some((entry) => entry.messageId === messageId),
  );
}

export function listUncoveredFloors(
  state: MnemeState,
  chat: FloorChatMessage[],
): UncoveredFloor[] {
  if (!state || !Array.isArray(chat)) return [];

  const covered = new Set<number>();
  for (const entry of state.entries) {
    if (entry.messageId >= 0) covered.add(entry.messageId);
  }
  for (const volume of state.volumes) {
    for (const entry of volume.entries) {
      if (entry.messageId >= 0) covered.add(entry.messageId);
    }
  }

  const openingId = state.opening?.messageId ?? -1;
  const result: UncoveredFloor[] = [];

  for (let index = 0; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_system || message.is_hidden || message.is_user) continue;
    if (index === openingId || covered.has(index)) continue;

    const stripped = stripDelta(String(message.mes ?? '')).text;
    const text = stripped.trim();
    if (!text) continue;

    result.push({
      messageId: index,
      swipeId: Number.isInteger(message.swipe_id) ? Number(message.swipe_id) : 0,
      text,
      preview: previewOf(text),
      mesHash: hashText(stripped),
    });
  }

  return result;
}

export function locateFloorVolume(
  state: MnemeState,
  messageId: number,
): FloorPlacement {
  const sealed: Array<{ messageId: number; volumeIndex: number }> = [];
  for (const volume of state.volumes) {
    for (const entry of volume.entries) {
      if (entry.messageId >= 0) {
        sealed.push({ messageId: entry.messageId, volumeIndex: volume.index });
      }
    }
  }
  sealed.sort((a, b) => a.messageId - b.messageId);
  if (sealed.length === 0) return { kind: 'current' };

  if (messageId < sealed[0].messageId) {
    return { kind: 'volume', volumeIndex: sealed[0].volumeIndex };
  }

  let previous: { messageId: number; volumeIndex: number } | null = null;
  for (const item of sealed) {
    if (item.messageId <= messageId) previous = item;
    else break;
  }
  if (!previous) {
    return { kind: 'volume', volumeIndex: sealed[0].volumeIndex };
  }

  const currentIds = state.entries
    .filter((entry) => entry.messageId >= 0)
    .map((entry) => entry.messageId)
    .sort((a, b) => a - b);

  if (currentIds.length > 0 && messageId >= currentIds[0]) {
    return { kind: 'current' };
  }
  if (
    currentIds.length === 0 &&
    previous.messageId < messageId &&
    previous === sealed[sealed.length - 1]
  ) {
    return { kind: 'current' };
  }

  return { kind: 'volume', volumeIndex: previous.volumeIndex };
}

export function insertEntryByFloor(entries: MemoryEntry[], entry: MemoryEntry): void {
  const index = entries.findIndex((item) => {
    if (item.messageId < 0 || entry.messageId < 0) return false;
    if (item.messageId > entry.messageId) return true;
    if (item.messageId === entry.messageId) return item.swipeId > entry.swipeId;
    return false;
  });
  if (index === -1) entries.push(entry);
  else entries.splice(index, 0, entry);
}

export function moveEntryToFloorOrder(entries: MemoryEntry[], entryId: string): void {
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return;
  const [entry] = entries.splice(index, 1);
  insertEntryByFloor(entries, entry);
}

export function placeBackfilledEntry(
  state: MnemeState,
  entryId: string,
  volumeSize: number,
): void {
  const index = state.entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return;

  const [entry] = state.entries.splice(index, 1);
  const placement = locateFloorVolume(state, entry.messageId);

  if (placement.kind === 'volume') {
    const volume = state.volumes.find((item) => item.index === placement.volumeIndex);
    if (volume) {
      entry.volume = volume.index;
      insertEntryByFloor(volume.entries, entry);
      volume.recap = mechanicalRecap(volume.entries);
      volume.timeRange = deriveTimeRange(volume.entries) || volume.timeRange;
      volume.auto = true;
      return;
    }
  }

  insertEntryByFloor(state.entries, entry);
  if (state.entries.length >= volumeSize) {
    sealVolume(state, undefined, volumeSize);
  }
}

export function entryFloorLabel(
  entry: MemoryEntry,
  openingEntryId?: string | null,
): string {
  if (entry.messageId < 0) return '未关联楼层';
  const floor = `第 ${entry.messageId + 1} 层`;
  return entry.id === openingEntryId ? `${floor} · 开场白` : floor;
}
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/floors.test.ts`  
Expected: 全部通过。

- [ ] **Step 5: 检查点**  
Run: `npm run typecheck`。**不要提交。**

---

### Task 2: 摘要请求目标楼层与禁封卷

**Files:** Modify `src/core/summary-request.ts`, `src/core/inject.ts`, `src/core/reduce.ts`；Test `tests/summary-request.test.ts`, `tests/reduce.test.ts`

**Interfaces:**
- Produces: `buildRecordInstruction(..., { allowSeal })`；`buildSummaryMessages(..., { targetMessageId, allowSeal })`；`DeltaMeta.allowSeal`。

- [ ] **Step 1: 写失败测试**

在 `tests/summary-request.test.ts` 末尾追加：

```ts
test('补录目标只取目标卷之前的条目', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  state.volumes.push({
    index: 1,
    title: '旧卷',
    timeRange: '',
    recap: '',
    entries: [
      {
        id: 'v1', messageId: 1, swipeId: 0, mesHash: 'h1', at: 1,
        storyTime: '', location: '', summary: '旧卷条目', characters: [],
        result: '', importance: 'normal', volume: 1, source: 'model',
      },
    ],
    sealedAt: 0,
    auto: true,
  });
  state.entries.push({
    id: 'c9', messageId: 9, swipeId: 0, mesHash: 'h9', at: 1,
    storyTime: '', location: '', summary: '当前卷条目', characters: [],
    result: '', importance: 'normal', volume: 2, source: 'model',
  });

  const messages = buildSummaryMessages(state, defaultSettings(), '提示', [], {
    targetMessageId: 5,
    allowSeal: false,
  });

  assert.match(messages[1].content, /旧卷条目/);
  assert.doesNotMatch(messages[1].content, /当前卷条目/);
  assert.match(messages[1].content, /目标卷已有记录/);
  assert.match(messages[0].content, /不要输出 "seal"/);
  assert.doesNotMatch(messages[0].content, /必须同时输出 "seal"/);
});
```

在 `tests/reduce.test.ts` 末尾追加：

```ts
test('allowSeal 为 false 时满卷不封', () => {
  let state = createEmptyState();
  for (let i = 0; i < 9; i += 1) {
    state = applyDelta(
      state,
      { summary: `第${i + 1}条` },
      { messageId: i, swipeId: 0, mesHash: `h${i}`, now: 1000 + i, volumeSize: 10 },
    ).state;
  }

  const result = applyDelta(
    state,
    { summary: '第10条' },
    {
      messageId: 9, swipeId: 0, mesHash: 'h9', now: 1010,
      volumeSize: 10, allowSeal: false,
    },
  );

  assert.equal(result.sealed, null);
  assert.equal(result.state.entries.length, 10);
  assert.equal(result.state.volumes.length, 0);
});
```

- [ ] **Step 2: 运行测试确认失败**  
Run: `node --test tests/summary-request.test.ts tests/reduce.test.ts`。Expected: 新用例失败。

- [ ] **Step 3: 修改 `buildRecordInstruction`**

在 `src/core/inject.ts`：

```ts
export interface RecordInstructionOptions {
  allowSeal?: boolean;
}

export function buildRecordInstruction(
  state: MnemeState,
  settings: MnemeSettings,
  promptText?: string,
  options: RecordInstructionOptions = {},
): string {
  const allowSeal = options.allowSeal !== false;
  const size = settings.volumeSize;
  const count = state.entries.length + 1;
  const needSeal = allowSeal && count >= size;
  const staticPart = (promptText ?? resolvePromptText(settings, null)).trim() || defaultSummaryPrompt();

  const sealLine = allowSeal
    ? needSeal
      ? `- 本条是本卷第 ${size} 条，必须同时输出 "seal":{"title":"卷名","timeRange":"本卷时间跨度","recap":"150-200字复盘"}。`
      : `- 当前卷已有 ${count - 1}/${size} 条。`
    : '- 本次是补录，不要输出 "seal" 字段，封卷由插件决定。';

  const dynamic = [
    state.timeline
      ? '- plot：仅在剧情节点推进时填写，advance 为已完成的节点 id，current 为进入的节点 id。'
      : '',
    sealLine,
    settings.keepRecentTurns > 0
      ? '- 更早的原始对话可能已被省略；请以本账本中的摘要为准，不要声称用户没说过。'
      : '',
    '不要复述这段说明，不要把它写进正文。',
  ]
    .filter(Boolean)
    .join('\n');

  return ['<Mneme·记录要求>', staticPart, dynamic, '</Mneme·记录要求>'].join('\n');
}
```

- [ ] **Step 4: 修改 `buildSummaryMessages`**

在 `src/core/summary-request.ts` 顶部加入：

```ts
import type { MemoryEntry, MnemeSettings, MnemeState, SummaryMessage } from './types.ts';
import { locateFloorVolume } from './floors.ts';
```

加入选项与辅助函数：

```ts
export interface SummaryRequestOptions {
  targetMessageId?: number;
  allowSeal?: boolean;
}

function floorKey(entry: MemoryEntry): number {
  return entry.messageId < 0 ? -1 : entry.messageId;
}

function collectRecent(
  state: MnemeState,
  targetMessageId?: number,
): { text: string; label: string } {
  let source: MemoryEntry[] = state.entries;
  let label = '当前卷已有记录';

  if (targetMessageId !== undefined) {
    const placement = locateFloorVolume(state, targetMessageId);
    if (placement.kind === 'volume') {
      source =
        state.volumes.find((volume) => volume.index === placement.volumeIndex)?.entries ?? [];
      label = '目标卷已有记录';
    }
  }

  const text = source
    .filter(
      (entry) =>
        targetMessageId === undefined ||
        entry.messageId < 0 ||
        entry.messageId < targetMessageId,
    )
    .slice()
    .sort((a, b) => floorKey(a) - floorKey(b))
    .slice(-10)
    .map((entry, index) => `${index + 1}. ${renderEntryLine(entry)}`)
    .join('\n');

  return { text, label };
}

function collectRecaps(state: MnemeState, targetMessageId?: number): string {
  let volumes = state.volumes;

  if (targetMessageId !== undefined) {
    const placement = locateFloorVolume(state, targetMessageId);
    if (placement.kind === 'volume') {
      volumes = volumes.filter((volume) => volume.index < placement.volumeIndex);
    }
  }

  return volumes
    .slice(-3)
    .map(
      (volume) =>
        `第${volume.index}卷·【${volume.title || '未命名'}】${
          volume.timeRange ? `【${volume.timeRange}】` : ''
        }${volume.recap}`,
    )
    .join('\n');
}
```

把 `buildSummaryMessages` 改为：

```ts
export function buildSummaryMessages(
  state: MnemeState,
  settings: MnemeSettings,
  promptText: string,
  conversation: ConversationLine[],
  options: SummaryRequestOptions = {},
): SummaryMessage[] {
  const instruction = buildRecordInstruction(state, settings, promptText, {
    allowSeal: options.allowSeal !== false,
  });
  const system = `${defaultSecondaryPreamble()}\n\n${instruction}`;

  const dialog = conversation
    .filter((line) => line.text.trim())
    .map((line) => `${line.role === 'user' ? '用户' : '角色'}：${line.text.trim()}`)
    .join('\n');

  const recent = collectRecent(state, options.targetMessageId);
  const recaps = collectRecaps(state, options.targetMessageId);

  const user = [
    '【最近对话】',
    dialog || '（无）',
    '',
    `【${recent.label}】`,
    recent.text || '（无）',
    '',
    '【已封卷宗】',
    recaps || '（无）',
    '',
    '【任务】',
    '只为最后一条角色回复生成一条记忆记录。',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}
```

- [ ] **Step 5: 修改 `applyDelta` 的封卷条件**

在 `src/core/reduce.ts` 的 `DeltaMeta` 加入 `allowSeal?: boolean`，并把：

```ts
  if (next.entries.length >= size) {
    sealed = sealVolume(next, delta.seal as DeltaSeal | undefined, size);
  }
```

改为：

```ts
  if (meta.allowSeal !== false && next.entries.length >= size) {
    sealed = sealVolume(next, delta.seal as DeltaSeal | undefined, size);
  }
```

- [ ] **Step 6: 运行测试**

Run: `node --test tests/summary-request.test.ts tests/reduce.test.ts tests/inject.test.ts`  
Expected: 全部通过。

- [ ] **Step 7: 检查点**  
Run: `npm run typecheck`。**不要提交。**

---

### Task 3: 摘要队列 backfill 模式

**Files:** Modify `src/host/summary-runner.ts`, `src/core/types.ts`（无需新字段）

**Interfaces:**
- `enqueueSecondarySummary(messageId, text, options?: { mode?: 'auto' | 'backfill' })`
- `QueueItem.mode`。

- [ ] **Step 1: 修改 `QueueItem` 与入队函数**

```ts
interface QueueItem {
  messageId: number;
  swipeId: number;
  text: string;
  mode: 'auto' | 'backfill';
}
```

`enqueueSecondarySummary` 增加参数：

```ts
export function enqueueSecondarySummary(
  messageId: number,
  text: string,
  options: { mode?: 'auto' | 'backfill' } = {},
): void {
  const body = String(text ?? '').trim();
  if (!body) return;
  const mode = options.mode === 'backfill' ? 'backfill' : 'auto';
  // ...现有 state / message / hash 逻辑不变
  queue.push({ messageId, swipeId, text: body, mode });
  // ...
}
```

- [ ] **Step 2: 修改 `pump`**

在 `src/host/summary-runner.ts` 顶部加入：

```ts
import { placeBackfilledEntry } from '../core/floors.ts';
```

在 `pump` 的 `while` 循环中：

```ts
      const backfill = item.mode === 'backfill';
      // ...
        const messages = buildSummaryMessages(
          state,
          settings,
          promptText,
          buildConversation(item.messageId),
          {
            targetMessageId: item.messageId,
            allowSeal: !backfill,
          },
        );
```

落账段改为：

```ts
        const result = applyDelta(latestState, delta, {
          messageId: item.messageId,
          swipeId: item.swipeId,
          mesHash: hashText(stripDelta(item.text).text),
          volumeSize: settings.volumeSize,
          allowSeal: !backfill,
        });

        if (backfill) {
          placeBackfilledEntry(result.state, result.entry.id, settings.volumeSize);
          if (result.state.stats.sealedVolumes > latestState.stats.sealedVolumes) {
            panelState.lastSealed = result.state.stats.sealedVolumes;
            setWandDot(true);
            panelState.ballDot = true;
          }
        }
```

- [ ] **Step 3: 检查点**

Run: `npm run typecheck`、`npm test`  
Expected: 现有测试全部通过。**不要提交。**

---

### Task 4: 补录弹窗组件与样式

**Files:** Modify `src/ui/panel-state.ts`, `src/ui/Panel.vue`, `src/ui/styles.css`；Create `src/ui/components/MemoryAddModal.vue`；Modify `src/host/events.ts`

- [ ] **Step 1: 增加弹窗状态**

`src/ui/panel-state.ts` 的 `summaryQueue: 0,` 之后加入：

```ts
  addMemoryOpen: false,
```

`togglePanel` 中，`if (panelState.visible) { ... }` 之后加入：

```ts
  if (!panelState.visible) panelState.addMemoryOpen = false;
```

`src/host/events.ts` 的 `onChatChanged` 中，`resetOpeningRunner();` 之后加入：

```ts
  panelState.addMemoryOpen = false;
```

- [ ] **Step 2: 创建 `MemoryAddModal.vue`**

```vue
<template>
  <div class="mneme-modal-mask" @click.self="close">
    <section class="mneme-modal" role="dialog" aria-modal="true" aria-label="新增记忆">
      <header class="mneme-modal-head">
        <span class="mneme-modal-title">新增记忆</span>
        <button class="mneme-icon-btn" title="关闭" @click="close">×</button>
      </header>

      <div class="mneme-row">
        <span class="mneme-muted">未整理 {{ floors.length }} 层 · 已选 {{ selected.length }} 层</span>
        <button class="mneme-link" :disabled="!floors.length" @click="selectAll">全选</button>
        <button class="mneme-link" :disabled="!selected.length" @click="clearAll">清空</button>
      </div>

      <p v-if="autoMode" class="mneme-muted">
        将通过副 API 逐层生成摘要，共 {{ selected.length }} 次请求。
      </p>
      <p v-else class="mneme-muted">副 API 不可用，已切换为手动填写。</p>

      <div v-if="floors.length === 0" class="mneme-empty">没有待补录的角色楼层。</div>

      <div v-else class="mneme-floor-list">
        <label v-for="floor in floors" :key="floor.messageId" class="mneme-floor-item">
          <input
            type="checkbox"
            :checked="selected.includes(floor.messageId)"
            @change="toggle(floor.messageId)"
          />
          <span class="mneme-floor-no">第 {{ floor.messageId + 1 }} 层</span>
          <span class="mneme-floor-preview">{{ floor.preview }}</span>
        </label>
      </div>

      <div v-if="!autoMode" class="mneme-manual-list">
        <div v-for="floor in selectedFloors" :key="floor.messageId" class="mneme-card">
          <div class="mneme-muted">第 {{ floor.messageId + 1 }} 层</div>
          <textarea
            v-model="draft(floor).summary"
            class="mneme-textarea"
            rows="3"
            placeholder="这一层的完整摘要"
          ></textarea>
          <div class="mneme-row">
            <input v-model="draft(floor).storyTime" class="mneme-input" placeholder="故事时间" />
            <input v-model="draft(floor).location" class="mneme-input" placeholder="地点" />
            <select v-model="draft(floor).importance" class="mneme-input">
              <option value="normal">普通</option>
              <option value="major">重要</option>
              <option value="permanent">永久</option>
            </select>
          </div>
        </div>
      </div>

      <footer class="mneme-modal-actions">
        <button class="mneme-btn mneme-btn-sm" @click="close">取消</button>
        <button
          v-if="autoMode"
          class="mneme-btn mneme-btn-sm"
          :disabled="!selected.length"
          @click="generateAuto"
        >
          生成 {{ selected.length }} 条摘要
        </button>
        <button
          v-else
          class="mneme-btn mneme-btn-sm"
          :disabled="!canSaveManual"
          @click="saveManual"
        >
          保存 {{ selected.length }} 条记忆
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { Importance, MemoryEntry } from '../../core/types.ts';
import {
  isFloorCovered,
  listUncoveredFloors,
  placeBackfilledEntry,
  type UncoveredFloor,
} from '../../core/floors.ts';
import { cloneData } from '../../core/clone.ts';
import { getActiveSecondaryApi } from '../../core/presets.ts';
import { getCtx } from '../../host/context.ts';
import { refreshInjection } from '../../host/events.ts';
import { enqueueSecondarySummary } from '../../host/summary-runner.ts';
import { store, commitState, flushState } from '../../store/chat-state.ts';
import { settingsStore } from '../../store/ui-settings.ts';
import { panelState } from '../panel-state.ts';

const chat = (getCtx()?.chat ?? []) as any[];
const selected = ref<number[]>([]);
const drafts = reactive<
  Record<
    number,
    { summary: string; storyTime: string; location: string; importance: Importance }
  >
>({});

const floors = computed(() =>
  store.state ? listUncoveredFloors(store.state, chat) : [],
);

const selectedFloors = computed(() =>
  floors.value.filter((floor) => selected.value.includes(floor.messageId)),
);

const autoMode = computed(
  () =>
    settingsStore.enabled &&
    settingsStore.aiSource === 'secondary' &&
    !!getActiveSecondaryApi(settingsStore),
);

function ensureDraft(floor: UncoveredFloor): void {
  if (!drafts[floor.messageId]) {
    drafts[floor.messageId] = {
      summary: floor.text.slice(0, 120),
      storyTime: '',
      location: '',
      importance: 'normal',
    };
  }
}

function draft(floor: UncoveredFloor) {
  ensureDraft(floor);
  return drafts[floor.messageId];
}

function toggle(messageId: number): void {
  const index = selected.value.indexOf(messageId);
  if (index >= 0) selected.value.splice(index, 1);
  else selected.value.push(messageId);

  if (!autoMode.value) {
    const floor = floors.value.find((item) => item.messageId === messageId);
    if (floor) ensureDraft(floor);
  }
}

function selectAll(): void {
  selected.value = floors.value.map((floor) => floor.messageId);
  if (!autoMode.value) floors.value.forEach(ensureDraft);
}

function clearAll(): void {
  selected.value = [];
}

const canSaveManual = computed(
  () =>
    selectedFloors.value.length > 0 &&
    selectedFloors.value.every(
      (floor) => (drafts[floor.messageId]?.summary ?? '').trim(),
    ),
);

function generateAuto(): void {
  for (const floor of selectedFloors.value) {
    enqueueSecondarySummary(floor.messageId, floor.text, { mode: 'backfill' });
  }
  close();
}

function saveManual(): void {
  const current = store.state;
  if (!current) return;

  const now = Date.now();
  const next = cloneData(current);
  let added = 0;

  for (const floor of selectedFloors.value) {
    if (isFloorCovered(next, floor.messageId)) continue;
    const input = drafts[floor.messageId];
    const summary = (input?.summary ?? '').trim();
    if (!summary) continue;

    const entry: MemoryEntry = {
      id: `manual-${now.toString(36)}-${floor.messageId}`,
      messageId: floor.messageId,
      swipeId: floor.swipeId,
      mesHash: floor.mesHash,
      at: now,
      storyTime: (input?.storyTime ?? '').trim(),
      location: (input?.location ?? '').trim(),
      summary,
      characters: [],
      result: '',
      importance: input?.importance ?? 'normal',
      volume: next.stats.sealedVolumes + 1,
      source: 'manual',
    };

    next.entries.push(entry);
    next.stats.totalEntries += 1;
    placeBackfilledEntry(next, entry.id, settingsStore.volumeSize);
    added += 1;
  }

  if (added > 0) {
    commitState(next);
    refreshInjection();
    void flushState();
  }
  close();
}

function close(): void {
  panelState.addMemoryOpen = false;
}
</script>
```

- [ ] **Step 3: 挂载组件与样式**

`src/ui/Panel.vue`：

```ts
import MemoryAddModal from './components/MemoryAddModal.vue';
```

模板末尾 `<div class="mneme-resize" ...></div>` 之后加入：

```vue
    <MemoryAddModal v-if="panelState.addMemoryOpen" />
```

`src/ui/styles.css` 末尾加入：

```css
.mneme-floor {
  font-size: 11px;
  opacity: 0.6;
}

.mneme-modal-mask {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
  background: rgba(0, 0, 0, 0.55);
}

.mneme-modal {
  width: 100%;
  max-height: 100%;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 10px;
  border: 1px solid var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.12));
  background: var(--SmartThemeBlurTintColor, rgba(24, 24, 28, 0.98));
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
}

.mneme-theme-light .mneme-modal {
  background: #f7f3ea;
}

.mneme-theme-dark .mneme-modal {
  background: rgba(18, 18, 22, 0.98);
}

.mneme-modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.mneme-modal-title {
  font-size: 14px;
  color: var(--mneme-accent, #b08d57);
}

.mneme-floor-list {
  max-height: 260px;
  overflow: auto;
  display: flex;
  flex-direction: column;
  border: 1px solid var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.1));
  border-radius: 8px;
}

.mneme-floor-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border-bottom: 1px solid var(--SmartThemeBorderColor, rgba(255, 255, 255, 0.06));
  cursor: pointer;
}

.mneme-floor-item:last-child {
  border-bottom: none;
}

.mneme-floor-no {
  flex-shrink: 0;
  font-size: 12px;
  color: var(--mneme-accent, #b08d57);
}

.mneme-floor-preview {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  opacity: 0.65;
}

.mneme-manual-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-height: 320px;
  overflow: auto;
}

.mneme-modal-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
```

- [ ] **Step 4: 检查点**

Run: `npm run typecheck`、`npm run build`。**不要提交。**

---

### Task 5: 记忆页新增入口与楼层标签

**Files:** Modify `src/ui/tabs/MemoryTab.vue`

- [ ] **Step 1: 删除内联新增表单**

删除模板中的 `<form v-if="showForm" class="mneme-card" @submit.prevent="addEntry">...</form>` 整段。

把 `@click="showForm = !showForm"` 改为 `@click="panelState.addMemoryOpen = true"`。

删除脚本中的 `const showForm = ref(false);`、`const draft = reactive({...});`、`function addEntry(): void {...}`。

- [ ] **Step 2: 楼层标签**

在脚本中 import：

```ts
import { entryFloorLabel } from '../../core/floors.ts';
```

在 `latestId` 之后加入：

```ts
function floorLabel(entry: MemoryEntry): string {
  return entryFloorLabel(entry, store.state?.opening?.entryId);
}
```

模板当前卷条目头部：

```vue
            <span class="mneme-entry-number">#{{ item.number }}</span>
            <span class="mneme-floor">{{ floorLabel(item.entry) }}</span>
```

已封卷宗条目：

```vue
          <p v-for="entry in volume.entries" :key="entry.id" class="mneme-muted">
            · {{ floorLabel(entry) }} · {{ entry.summary }}
          </p>
```

- [ ] **Step 3: 检查点**

Run: `npm run typecheck`、`npm run build`。**不要提交。**

---

### Task 6: 羁绊数据模型

**Files:** Modify `src/core/types.ts`, `src/core/schema.ts`, `src/core/bonds.ts`, `src/core/reduce.ts`, `src/host/init-parse.ts`, `src/ui/tabs/BondsTab.vue`；Test `tests/migrate.test.ts`

**Interfaces:**
- `BondHistoryNode`、`Bond.acquaintance?`、`Bond.history?`、`bondAcquaintance`、`bondHistory`、`bondAcquaintanceText`。

- [ ] **Step 1: 写失败测试**

在 `tests/migrate.test.ts` 末尾追加：

```ts
test('旧羁绊缺少相处经历时补默认值', () => {
  const s: any = createEmptyState();
  s.bonds['甲'] = {
    name: '甲',
    initialScore: 0,
    manualDelta: 0,
    impression: '',
    events: [],
    updatedAt: 0,
  };
  const r = migrateState(s);
  assert.equal(r.status, 'ok');
  assert.equal(r.state.bonds['甲'].acquaintance, '');
  assert.deepEqual(r.state.bonds['甲'].history, []);
});
```

- [ ] **Step 2: 运行测试确认失败**  
Run: `node --test tests/migrate.test.ts`。Expected: 新用例失败。

- [ ] **Step 3: 类型与 Zod**

`src/core/types.ts` 在 `Bond` 之前加入：

```ts
export interface BondHistoryNode {
  id: string;
  text: string;
}
```

`Bond` 加入：

```ts
  acquaintance?: string;
  history?: BondHistoryNode[];
```

`src/core/schema.ts` 在 `BondSchema` 之前加入：

```ts
const BondHistoryNodeSchema = z.object({
  id: z.string(),
  text: z.string().default(''),
});
```

`BondSchema` 加入：

```ts
  acquaintance: z.string().default(''),
  history: z.array(BondHistoryNodeSchema).default([]),
```

- [ ] **Step 4: 所有创建羁绊的位置补默认值**

`src/core/reduce.ts` 的 `ensureBond`：

```ts
      impression: '',
      events: [],
      acquaintance: '',
      history: [],
      updatedAt: now,
```

`src/host/init-parse.ts` 的 `applyParsed`：

```ts
      events: ...,
      acquaintance: '',
      history: [],
      updatedAt: now,
```

`src/ui/tabs/BondsTab.vue` 的 `addBond`：

```ts
      impression: '',
      events: [],
      acquaintance: '',
      history: [],
      updatedAt: Date.now(),
```

- [ ] **Step 5: 辅助函数**

在 `src/core/bonds.ts` 顶部 import：

```ts
import type { Bond, BondHistoryNode } from './types.ts';
```

文件末尾加入：

```ts
export function bondAcquaintance(bond: Bond): string {
  return String(bond.acquaintance ?? '').trim();
}

export function bondHistory(bond: Bond): BondHistoryNode[] {
  if (!Array.isArray(bond.history)) return [];
  return bond.history.filter(
    (node) => node && typeof node.text === 'string' && node.text.trim(),
  );
}

export function bondAcquaintanceText(bond: Bond): string {
  const narrative = bondAcquaintance(bond);
  const nodes = bondHistory(bond).map((node) => node.text.trim());
  return [narrative, nodes.length ? `关键节点：${nodes.join('；')}` : '']
    .filter(Boolean)
    .join('\n');
}
```

- [ ] **Step 6: 运行测试**  
Run: `node --test tests/migrate.test.ts`。Expected: 通过。

- [ ] **Step 7: 检查点**  
Run: `npm run typecheck`。**不要提交。**

---

### Task 7: 羁绊页相处经历 UI

**Files:** Modify `src/ui/tabs/BondsTab.vue`

- [ ] **Step 1: 模板**

在 `<details v-if="bond.events.length" ...>...</details>` 之后加入：

```vue
      <details class="mneme-bond-history">
        <summary>相处相识经历</summary>
        <textarea
          class="mneme-textarea"
          rows="3"
          :value="acquaintance(bond)"
          placeholder="user 与这个角色如何相识、目前的关系与共同经历"
          @change="setAcquaintance(bond.name, ($event.target as HTMLTextAreaElement).value)"
        ></textarea>

        <div v-if="history(bond).length" class="mneme-bond-nodes">
          <p v-for="node in history(bond)" :key="node.id" class="mneme-muted">
            · {{ node.text }}
            <button class="mneme-link danger" @click="removeHistory(bond.name, node.id)">×</button>
          </p>
        </div>

        <div class="mneme-row">
          <input
            v-model="historyDrafts[bond.name]"
            class="mneme-input"
            placeholder="添加一个关键节点"
            @keydown.enter.prevent="addHistory(bond.name)"
          />
          <button class="mneme-btn mneme-btn-sm" @click="addHistory(bond.name)">添加节点</button>
        </div>
      </details>
```

- [ ] **Step 2: 脚本**

把 import 改为：

```ts
import { computed, reactive, ref } from 'vue';
import type { Bond, BondHistoryNode } from '../../core/types.ts';
import { bondAcquaintance, bondHistory, bondScore, bondTier } from '../../core/bonds.ts';
```

加入：

```ts
const historyDrafts = reactive<Record<string, string>>({});

function acquaintance(bond: Bond): string {
  return bondAcquaintance(bond);
}

function history(bond: Bond): BondHistoryNode[] {
  return bondHistory(bond);
}

function setAcquaintance(name: string, text: string): void {
  if (!state.value) return;
  const next = cloneData(state.value);
  const bond = next.bonds[name];
  if (!bond) return;
  bond.acquaintance = text.trim();
  commitState(next);
  refreshInjection();
  void flushState();
}

function addHistory(name: string): void {
  if (!state.value) return;
  const text = (historyDrafts[name] ?? '').trim();
  if (!text) return;

  const next = cloneData(state.value);
  const bond = next.bonds[name];
  if (!bond) return;

  bond.history = Array.isArray(bond.history) ? bond.history : [];
  bond.history.push({
    id: `h${Date.now().toString(36)}-${bond.history.length}`,
    text: text.slice(0, 300),
  });
  historyDrafts[name] = '';

  commitState(next);
  refreshInjection();
  void flushState();
}

function removeHistory(name: string, id: string): void {
  if (!state.value) return;
  const next = cloneData(state.value);
  const bond = next.bonds[name];
  if (!bond || !Array.isArray(bond.history)) return;
  bond.history = bond.history.filter((node) => node.id !== id);
  commitState(next);
  refreshInjection();
  void flushState();
}
```

- [ ] **Step 3: 检查点**

Run: `npm run typecheck`、`npm run build`。**不要提交。**

---

### Task 8: 相处经历注入与世界书条目

**Files:** Modify `src/core/inject.ts`, `src/core/worldbook.ts`；Test `tests/inject.test.ts`, `tests/worldbook.test.ts`

- [ ] **Step 1: 写失败测试**

`tests/inject.test.ts` 末尾：

```ts
test('渲染羁绊相处经历区块', () => {
  const state = createEmptyState();
  state.bonds['甲'] = {
    name: '甲',
    initialScore: 0,
    manualDelta: 0,
    impression: '',
    events: [],
    acquaintance: '两人在旧书店相识。',
    history: [{ id: 'h1', text: '一起躲雨' }],
    updatedAt: 0,
  };

  const text = buildInjection(state, settings, deps);
  assert.match(text, /<Mneme·相处经历>/);
  assert.match(text, /两人在旧书店相识/);
  assert.match(text, /关键节点：一起躲雨/);
});
```

`tests/worldbook.test.ts` 末尾：

```ts
test('世界书包含相处经历关键词条目', () => {
  const state = createEmptyState();
  state.bonds['甲'] = {
    name: '甲',
    initialScore: 0,
    manualDelta: 0,
    impression: '',
    events: [],
    acquaintance: '两人在旧书店相识。',
    history: [{ id: 'h1', text: '一起躲雨' }],
    updatedAt: 0,
  };

  const entries = buildWorldbookEntries(state, defaultSettings(), {
    includeInstruction: true,
  });
  const acquaintance = entries.find((item) => item.key === 'acquaintance');
  assert.equal(acquaintance?.comment, 'Mneme·相处经历');
  assert.deepEqual(acquaintance?.keys, ['甲']);
  assert.match(acquaintance?.content ?? '', /两人在旧书店相识/);
});
```

- [ ] **Step 2: 运行测试确认失败**  
Run: `node --test tests/inject.test.ts tests/worldbook.test.ts`。

- [ ] **Step 3: 修改 `inject.ts`**

import 改为：

```ts
import { bondAcquaintance, bondHistory, bondScore, bondTier } from './bonds.ts';
```

在 `bonds` 区段之后加入：

```ts
  const acquaintanceLines = Object.values(state.bonds)
    .map((bond) => {
      const narrative = bondAcquaintance(bond).slice(0, 300);
      const nodes = bondHistory(bond)
        .slice(0, 5)
        .map((node) => node.text.trim().slice(0, 80));
      if (!narrative && nodes.length === 0) return '';
      return [
        `${bond.name}：${narrative}`,
        nodes.length ? `关键节点：${nodes.join('；')}` : '',
      ]
        .filter(Boolean)
        .join('\n');
    })
    .filter(Boolean);

  sections.push({
    key: 'acquaintance',
    text: acquaintanceLines.length
      ? `<Mneme·相处经历>\n${acquaintanceLines.join('\n')}\n</Mneme·相处经历>`
      : '',
    priority: 78,
    required: false,
  });
```

最终返回数组中加入：

```ts
    byKey.get('bonds')?.text,
    byKey.get('acquaintance')?.text,
    byKey.get('items')?.text,
```

- [ ] **Step 4: 修改 `worldbook.ts`**

import 改为：

```ts
import { bondAcquaintanceText, bondScore, bondTier } from './bonds.ts';
```

`WorldbookEntryKey` 加入 `'acquaintance'`，`WORLDBOOK_ENTRY_LABELS` 在 `impressions` 之前加入：

```ts
  { key: 'acquaintance', label: '相处经历' },
```

在 `buildWorldbookEntries` 中 `bondKeys` 之后加入：

```ts
  const acquaintanceLines = bonds
    .map((bond) => {
      const text = bondAcquaintanceText(bond);
      return text ? `${bond.name}：${text}` : '';
    })
    .filter(Boolean)
    .join('\n')
    .slice(0, 4000);
```

`drafts` 中在 `impressions` 之前加入：

```ts
    {
      key: 'acquaintance',
      content: acquaintanceLines,
      constant: false,
      keys: [...bondKeys].slice(0, 24),
      order: 65,
    },
```

- [ ] **Step 5: 运行测试**  
Run: `node --test tests/inject.test.ts tests/worldbook.test.ts`。Expected: 通过。

- [ ] **Step 6: 检查点**  
Run: `npm test`、`npm run typecheck`、`npm run build`。**不要提交。**

---

### Task 9: 帮助文案、版本与安装

**Files:** Modify `src/ui/components/HelpPanel.vue`, `README.md`, `manifest.json`, `package.json`, `package-lock.json`

- [ ] **Step 1: 帮助页**

在「世界书注入」段落提到条目时加入「相处经历」；在「五个标签页」的羁绊说明加入相处经历。

新增一段：

```vue
    <h3 class="mneme-help-title">相处相识经历</h3>
    <p class="mneme-entry-body">
      在羁绊页展开某个角色，可填写「相处相识经历」总述与关键节点。提示词模式下会注入
      <code>&lt;Mneme·相处经历&gt;</code> 区块；世界书模式下会写入关键词触发的
      <code>Mneme·相处经历</code> 条目。
    </p>
```

- [ ] **Step 2: README**

在「使用」列表加入：

```markdown
- 「新增」打开补录弹窗：勾选未整理的角色楼层，副 API 可用时逐层生成摘要，不可用时手动填写。
- 补录条目按楼层回填到对应旧卷；旧卷允许超员并重算复盘，当前卷满员仍自动归档。
- 每条记忆显示对应楼层（`第 X 层`）。
- 羁绊页可记录与角色的相处相识经历与关键节点；提示词模式注入 `<Mneme·相处经历>`，世界书模式写入同名关键词条目。
```

版本号改为 `V1.2.1`。

- [ ] **Step 3: 版本号**

`manifest.json`：`version` 与 `js`/`css` 的 `?ver=` 改为 `1.2.1`。  
`package.json` 与 `package-lock.json` 的两处 `version` 改为 `1.2.1`。

- [ ] **Step 4: 全量验收**

Run: `npm test`、`npm run typecheck`、`npm run build`  
Expected: 全部通过。

- [ ] **Step 5: 安装**

Run: `node scripts/install.mjs`  
Expected: 输出安装成功，刷新酒馆页面生效。**不要提交。**
