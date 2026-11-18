# Mneme 开场白记忆与发送内容澄清 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 Mneme 收录开场白、常驻注入主模型，并在副 API 可用时异步提炼成一条正式记忆；同时把「发给 AI 的内容」用 UI 文案讲清楚。

**Architecture:** 在 `MnemeState` 增加 `opening` 记录；纯函数模块负责采集与解析；宿主层监听开场白相关事件并驱动副 API 提炼；注入层新增 `<Mneme·开场>` 区块，世界书模式新增 `Mneme·开场` 托管条目。不改聊天记录，不改 `trimChatMessages` 的既有语义。

**Tech Stack:** TypeScript、Vue 3、Vite、Zod、Node 内置 `node:test`。

## Global Constraints

- **禁止执行 `git commit` / `git push`**。用户全局规则覆盖本技能模板中的提交步骤；每个任务末尾用「检查点」代替提交。
- **禁止新增依赖**。只使用仓库已有的 `vue`、`zod`、`vite`、`typescript`。
- **禁止硬编码密钥**。测试中的副 API `apiKey` 一律留空字符串。
- 所有命令在 `D:\AIRP\酒馆\插件\Mneme` 下执行。
- 测试命令统一用 `node --test tests/<file>.test.ts`；全量用 `npm test`。
- 类型检查用 `npm run typecheck`；构建用 `npm run build`。
- 所有代码改动只落在本计划列出的文件；不要顺手重构无关代码。

---

### Task 1: 数据模型与校验

**Files:**
- Modify: `src/core/types.ts`
- Modify: `src/core/schema.ts`
- Test: `tests/migrate.test.ts`

**Interfaces:**
- Consumes: 无。
- Produces: `OpeningMemory` 接口；`MnemeState.opening: OpeningMemory | null`；`createEmptyState()` 返回含 `opening: null` 的状态。

- [ ] **Step 1: 写失败测试**

在 `tests/migrate.test.ts` 末尾追加：

```ts
test('旧状态缺少 opening 时补 null', () => {
  const s: any = createEmptyState();
  delete s.opening;
  const r = migrateState(s);
  assert.equal(r.status, 'ok');
  assert.equal(r.state.opening, null);
});

test('opening 结构通过校验', () => {
  const s = createEmptyState();
  s.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    text: '开场白正文',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };
  const r = migrateState(JSON.parse(JSON.stringify(s)));
  assert.equal(r.status, 'ok');
  assert.equal(r.state.opening?.text, '开场白正文');
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/migrate.test.ts`

Expected: 第二个测试报 `s.opening` 类型/运行错误，第一个测试得到 `undefined !== null`。

- [ ] **Step 3: 实现类型**

在 `src/core/types.ts` 的 `MemoryEntry` 之前加入：

```ts
export interface OpeningMemory {
  /** 开场白所在的聊天楼层，通常是 0 */
  messageId: number;
  swipeId: number;
  /** 去掉 MNEME 块后的正文指纹 */
  mesHash: string;
  /** 原始开场白，最多 4000 字 */
  text: string;
  /** 副 API 提炼出的摘要；未提炼为 '' */
  summary: string;
  /** 对应的账本条目 id；未提炼为 null */
  entryId: string | null;
  capturedAt: number;
}
```

在 `MnemeState` 中加入字段：

```ts
export interface MnemeState {
  version: 1;
  entries: MemoryEntry[];
  volumes: Volume[];
  bonds: Record<string, Bond>;
  items: Item[];
  timeline: Timeline | null;
  opening: OpeningMemory | null;
  config: { worldBooks: string[] };
  stats: { totalEntries: number; sealedVolumes: number };
}
```

- [ ] **Step 4: 实现 Zod 校验**

在 `src/core/schema.ts` 的 `MemoryEntrySchema` 之前加入：

```ts
const OpeningSchema = z.object({
  messageId: z.number().int().default(0),
  swipeId: z.number().int().default(0),
  mesHash: z.string().default(''),
  text: z.string().default(''),
  summary: z.string().default(''),
  entryId: z.string().nullable().default(null),
  capturedAt: z.number().default(0),
});
```

在 `MnemeStateSchema` 的 `timeline` 之后加入：

```ts
  opening: OpeningSchema.nullable().default(null),
```

在 `createEmptyState()` 的返回对象中，`timeline: null` 之后加入：

```ts
    opening: null,
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test tests/migrate.test.ts`

Expected: 全部通过。

- [ ] **Step 6: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 2: 开场白采集与解析（core）

**Files:**
- Create: `src/core/opening.ts`
- Test: `tests/opening.test.ts`

**Interfaces:**
- Consumes: `MnemeState` / `MemoryEntry`、`stripDelta`、`hashText`、`cloneData`。
- Produces:
  - `OPENING_TEXT_LIMIT = 4000`
  - `OPENING_INJECT_LIMIT = 800`
  - `findOpeningMessage(chat: OpeningChatMessage[]): OpeningSource | null`
  - `captureOpening(state, chat, now?): MnemeState | null`
  - `findOpeningEntry(state): MemoryEntry | null`
  - `resolveOpeningText(state): string`

- [ ] **Step 1: 写失败测试**

创建 `tests/opening.test.ts`：

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';
import { hashText } from '../src/core/hash.ts';
import {
  OPENING_INJECT_LIMIT,
  OPENING_TEXT_LIMIT,
  captureOpening,
  findOpeningMessage,
  resolveOpeningText,
} from '../src/core/opening.ts';

test('findOpeningMessage 跳过 system/user 并剥离记忆块', () => {
  const chat = [
    { mes: '系统消息', is_system: true },
    { mes: '用户先手', is_user: true },
    {
      mes: '  \n开场白正文\n<!--MNEME {"summary":"x"} MNEME-->',
      is_user: false,
      is_system: false,
      swipe_id: 1,
    },
  ];

  const found = findOpeningMessage(chat);
  assert.equal(found?.messageId, 2);
  assert.equal(found?.swipeId, 1);
  assert.equal(found?.text, '开场白正文');
  assert.equal(found?.mesHash, hashText('开场白正文'));
});

test('开场白原文超过上限时截断', () => {
  const chat = [{ mes: '甲'.repeat(OPENING_TEXT_LIMIT + 50), is_user: false }];
  assert.equal(findOpeningMessage(chat)?.text.length, OPENING_TEXT_LIMIT);
});

test('相同 mesHash 与 swipeId 不重复采集', () => {
  const state = createEmptyState();
  const chat = [{ mes: '开场', is_user: false, swipe_id: 0 }];

  const once = captureOpening(state, chat, 1);
  assert.equal(once?.opening?.text, '开场');

  const again = captureOpening(once!, chat, 2);
  assert.equal(again, null);
});

test('开场白变化时清空摘要与条目并更新 swipe', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'old',
    text: '旧开场',
    summary: '旧摘要',
    entryId: 'e1',
    capturedAt: 1,
  };

  const next = captureOpening(
    state,
    [{ mes: '新开场', is_user: false, swipe_id: 1 }],
    2,
  );

  assert.equal(next?.opening?.text, '新开场');
  assert.equal(next?.opening?.swipeId, 1);
  assert.equal(next?.opening?.summary, '');
  assert.equal(next?.opening?.entryId, null);
  assert.equal(next?.opening?.capturedAt, 2);
});

test('resolveOpeningText 优先条目，其次摘要，最后原文', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    text: '甲'.repeat(OPENING_INJECT_LIMIT + 10),
    summary: '',
    entryId: null,
    capturedAt: 1,
  };

  assert.equal(resolveOpeningText(state).length, OPENING_INJECT_LIMIT);

  state.opening.summary = '摘要版';
  assert.equal(resolveOpeningText(state), '摘要版');

  state.entries.push({
    id: 'e1',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    at: 1,
    storyTime: '清晨',
    location: '车站',
    summary: '条目版',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  state.opening.entryId = 'e1';

  assert.equal(resolveOpeningText(state), '[清晨·车站] 条目版');
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/opening.test.ts`

Expected: FAIL，提示找不到 `../src/core/opening.ts`。

- [ ] **Step 3: 实现 `src/core/opening.ts`**

```ts
import type { MemoryEntry, MnemeState } from './types.ts';
import { cloneData } from './clone.ts';
import { hashText } from './hash.ts';
import { stripDelta } from './strip.ts';

export const OPENING_TEXT_LIMIT = 4000;
export const OPENING_INJECT_LIMIT = 800;

export interface OpeningChatMessage {
  mes?: unknown;
  is_user?: boolean;
  is_system?: boolean;
  swipe_id?: number;
}

export interface OpeningSource {
  messageId: number;
  swipeId: number;
  text: string;
  mesHash: string;
}

/** 找到聊天里的第一条角色开场白（跳过 system 与 user）。 */
export function findOpeningMessage(
  chat: OpeningChatMessage[],
): OpeningSource | null {
  if (!Array.isArray(chat)) return null;

  for (let index = 0; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_system || message.is_user) continue;

    // 指纹必须和 reconcile.ts 的算法一致：对 stripDelta 的结果原样哈希
    const stripped = stripDelta(String(message.mes ?? '')).text;
    const text = stripped.trim().slice(0, OPENING_TEXT_LIMIT);
    if (!text) continue;

    return {
      messageId: index,
      swipeId: Number.isInteger(message.swipe_id) ? Number(message.swipe_id) : 0,
      text,
      mesHash: hashText(stripped),
    };
  }

  return null;
}

/**
 * 把当前开场白写进 state。
 * 返回 null 表示没有开场白或与现有记录完全一致，调用方不需要写库。
 */
export function captureOpening(
  state: MnemeState,
  chat: OpeningChatMessage[],
  now = Date.now(),
): MnemeState | null {
  const source = findOpeningMessage(chat);
  if (!source) return null;

  const previous = state.opening;
  if (
    previous &&
    previous.mesHash === source.mesHash &&
    previous.swipeId === source.swipeId &&
    previous.text === source.text
  ) {
    return null;
  }

  const next = cloneData(state);
  next.opening = {
    messageId: source.messageId,
    swipeId: source.swipeId,
    mesHash: source.mesHash,
    text: source.text,
    summary: '',
    entryId: null,
    capturedAt: now,
  };
  return next;
}

/** 按 entryId 在未封卷条目与已封卷宗里找开场条目。 */
export function findOpeningEntry(state: MnemeState): MemoryEntry | null {
  const id = state.opening?.entryId;
  if (!id) return null;

  const active = state.entries.find((entry) => entry.id === id);
  if (active) return active;

  for (const volume of state.volumes) {
    const archived = volume.entries.find((entry) => entry.id === id);
    if (archived) return archived;
  }

  return null;
}

/**
 * 开场白最终注入文本：
 * 1. 已提炼条目（带时间地点前缀）；
 * 2. opening.summary；
 * 3. 原文截断。
 */
export function resolveOpeningText(state: MnemeState): string {
  const opening = state.opening;
  if (!opening) return '';

  const entry = findOpeningEntry(state);
  if (entry) {
    const meta = [entry.storyTime, entry.location].filter(Boolean).join('·');
    return `${meta ? `[${meta}] ` : ''}${entry.summary}`;
  }

  const summary = opening.summary.trim();
  if (summary) return summary;

  return opening.text.slice(0, OPENING_INJECT_LIMIT).trim();
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/opening.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 3: 开场提炼请求构造（core）

**Files:**
- Create: `src/core/opening-request.ts`
- Test: `tests/opening-request.test.ts`

**Interfaces:**
- Consumes: `SummaryMessage`、`defaultSecondaryPreamble()`、`OPENING_TEXT_LIMIT`。
- Produces:
  - `openingInstruction(): string`
  - `buildOpeningSummaryMessages(openingText: string): SummaryMessage[]`

- [ ] **Step 1: 写失败测试**

创建 `tests/opening-request.test.ts`：

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { OPENING_TEXT_LIMIT } from '../src/core/opening.ts';
import { buildOpeningSummaryMessages } from '../src/core/opening-request.ts';

test('开场请求包含专用要求与原文', () => {
  const messages = buildOpeningSummaryMessages('雨夜，她推门进来。');

  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /开场记录要求/);
  assert.match(messages[0].content, /40–80 字/);
  assert.match(messages[0].content, /MNEME/);

  assert.equal(messages[1].role, 'user');
  assert.match(messages[1].content, /雨夜，她推门进来/);
  assert.match(messages[1].content, /【任务】/);
});

test('开场白超过 4000 字时截断', () => {
  const messages = buildOpeningSummaryMessages('甲'.repeat(OPENING_TEXT_LIMIT + 100));
  const body = messages[1].content;
  assert.ok(body.length < OPENING_TEXT_LIMIT + 200);
  assert.ok(body.includes('甲'.repeat(100)));
  assert.ok(!body.includes('甲'.repeat(OPENING_TEXT_LIMIT + 1)));
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/opening-request.test.ts`

Expected: FAIL，提示找不到 `../src/core/opening-request.ts`。

- [ ] **Step 3: 实现 `src/core/opening-request.ts`**

```ts
import type { SummaryMessage } from './types.ts';
import { OPENING_TEXT_LIMIT } from './opening.ts';
import { defaultSecondaryPreamble } from './presets.ts';

export function openingInstruction(): string {
  return [
    '<Mneme·开场记录要求>',
    '你正在为一段角色扮演的开场白建立第一条记忆。',
    '1. summary：40–80 字，必须写清时间、地点、在场人物、当前氛围、角色对用户的第一态度（能判断时才写）。',
    '2. storyTime / location：能从开场白直接判断才填，否则留空字符串。',
    '3. importance：只能是 normal 或 major；普通日常用 normal。',
    '4. bonds：只有开场白明确体现角色对用户的好感倾向时才写；delta 取 -10~10，event 写依据。',
    '5. items：只有开场白明确写到角色或用户持有、获得某物时才写。',
    '6. 不要复述原文，不要解释。',
    '只输出一个 HTML 注释块：',
    '<!--MNEME',
    '{"summary":"…","storyTime":"…","location":"…","characters":[],"importance":"normal","bonds":[],"items":[]}',
    'MNEME-->',
    '</Mneme·开场记录要求>',
  ].join('\n');
}

export function buildOpeningSummaryMessages(openingText: string): SummaryMessage[] {
  const text = String(openingText ?? '').trim().slice(0, OPENING_TEXT_LIMIT);

  return [
    {
      role: 'system',
      content: `${defaultSecondaryPreamble()}\n\n${openingInstruction()}`,
    },
    {
      role: 'user',
      content: ['【开场白】', text, '', '【任务】', '为这段开场白生成一条记忆记录。'].join('\n'),
    },
  ];
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/opening-request.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 4: 开场条目落账并置顶

**Files:**
- Modify: `src/core/reduce.ts`
- Test: `tests/reduce.test.ts`

**Interfaces:**
- Consumes: `applyDelta(state, delta, meta): ApplyResult`。
- Produces: `applyOpeningDelta(state, delta, meta): ApplyResult`。

- [ ] **Step 1: 写失败测试**

在 `tests/reduce.test.ts` 的 import 中加入 `applyOpeningDelta`：

```ts
import { applyDelta, applyOpeningDelta, removeEntry } from '../src/core/reduce.ts';
```

在文件末尾追加：

```ts
test('applyOpeningDelta 把开场条目放到最前', () => {
  const first = applyDelta(
    createEmptyState(),
    { summary: '后来的对话' },
    { messageId: 1, swipeId: 0, mesHash: 'h1', now: 2, volumeSize: 10 },
  );

  const result = applyOpeningDelta(
    first.state,
    { summary: '开场白摘要' },
    { messageId: 0, swipeId: 0, mesHash: 'h0', now: 1, volumeSize: 10 },
  );

  assert.equal(result.state.entries[0].summary, '开场白摘要');
  assert.equal(result.state.entries[1].summary, '后来的对话');
  assert.equal(result.entry.id, result.state.entries[0].id);
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/reduce.test.ts`

Expected: FAIL，`applyOpeningDelta is not a function`。

- [ ] **Step 3: 实现 `applyOpeningDelta`**

在 `src/core/reduce.ts` 的 `applyDelta` 函数之后、`removeEntry` 之前加入：

```ts
/**
 * 开场条目落账：先走普通落账，再把条目移到 entries 最前面。
 * 若本次落账触发封卷，条目已在 volumes 里，保持原位。
 */
export function applyOpeningDelta(
  state: MnemeState,
  delta: Delta,
  meta: DeltaMeta,
): ApplyResult {
  const result = applyDelta(state, delta, meta);
  const index = result.state.entries.findIndex((entry) => entry.id === result.entry.id);
  if (index > 0) {
    const [entry] = result.state.entries.splice(index, 1);
    result.state.entries.unshift(entry);
  }
  return result;
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/reduce.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 5: 注入层开场区块与去重

**Files:**
- Modify: `src/core/inject.ts`
- Test: `tests/inject.test.ts`

**Interfaces:**
- Consumes: `resolveOpeningText(state): string`。
- Produces: `buildInjection` 输出中最前面出现 `<Mneme·开场>`；开场条目不再在近期/重要/永久区块重复出现。

- [ ] **Step 1: 写失败测试**

在 `tests/inject.test.ts` 末尾追加：

```ts
test('有原文无摘要时渲染开场区块', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '雨夜的站台，她撑着伞。',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };

  const text = buildInjection(state, settings, deps);
  assert.match(text, /<Mneme·开场>\n雨夜的站台，她撑着伞。/);
});

test('开场条目不会在近期记忆中重复出现', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '原始开场',
    summary: '开场摘要',
    entryId: 'opening-entry',
    capturedAt: 1,
  };
  state.entries.push({
    id: 'opening-entry',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    at: 1,
    storyTime: '',
    location: '',
    summary: '开场摘要',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });

  const text = buildInjection(state, settings, deps);
  const matches = text.match(/开场摘要/g) ?? [];
  assert.equal(matches.length, 1);
  assert.match(text, /<Mneme·开场>\n开场摘要/);
});

test('极小预算下开场区块仍保留', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '必须保留的开场白',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };

  const text = buildInjection(state, { ...settings, tokenBudget: 1 }, deps);
  assert.match(text, /必须保留的开场白/);
});

test('没有 opening 时不出现开场区块', () => {
  const text = buildInjection(createEmptyState(), settings, deps);
  assert.doesNotMatch(text, /Mneme·开场/);
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/inject.test.ts`

Expected: 前三个新增测试 FAIL，找不到 `<Mneme·开场>`。

- [ ] **Step 3: 修改 `buildInjection`**

在 `src/core/inject.ts` 顶部加入 import：

```ts
import { resolveOpeningText } from './opening.ts';
```

在 `buildInjection` 中 `if (!state) return '';` 之后加入：

```ts
  const openingEntryId = state.opening?.entryId ?? '';
  const openingText = resolveOpeningText(state);
```

把两处收集条目的循环改成跳过开场条目：

```ts
  for (const entry of state.entries) {
    if (entry.id === openingEntryId) continue;
    if (entry.importance === 'permanent') permanent.push(entry);
    else recent.push(entry);
  }
```

```ts
  for (const volume of state.volumes) {
    for (const entry of volume.entries) {
      if (entry.id === openingEntryId) continue;
      if (entry.importance === 'permanent') archivedPermanent.push(entry);
      else if (entry.importance === 'major' && volume.index >= firstMajorVolume) {
        archivedMajor.push(entry);
      }
    }
  }
```

在 `const sections: Section[] = [` 的第一项之前加入开场区段：

```ts
  const sections: Section[] = [
    {
      key: 'opening',
      text: openingText ? `<Mneme·开场>\n${openingText}\n</Mneme·开场>` : '',
      priority: 100,
      required: true,
    },
    {
      key: 'director',
      text: buildDirectorText(state.timeline, settings.directorView),
      priority: 90,
      required: false,
    },
```

把最终返回数组的第一项改为开场：

```ts
  return [
    byKey.get('opening')?.text,
    byKey.get('director')?.text,
    byKey.get('permanent')?.text,
    recentText ? `<Mneme·近期记忆>\n${recentText}\n</Mneme·近期记忆>` : '',
    byKey.get('major')?.text,
    byKey.get('volumes')?.text,
    byKey.get('bonds')?.text,
    byKey.get('items')?.text,
    byKey.get('instruction')?.text,
  ]
    .filter(Boolean)
    .join('\n');
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/inject.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 6: 世界书开场托管条目

**Files:**
- Modify: `src/core/worldbook.ts`
- Test: `tests/worldbook.test.ts`

**Interfaces:**
- Consumes: `resolveOpeningText(state): string`。
- Produces: `buildWorldbookEntries` 返回的条目中包含 `key: 'opening'`、`comment: 'Mneme·开场'`；开场条目不在 `short/major/permanent` 中重复。

- [ ] **Step 1: 写失败测试**

在 `tests/worldbook.test.ts` 末尾追加：

```ts
test('世界书包含开场托管条目，且不在短期记忆中重复', () => {
  const state = sampleState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '开场原文',
    summary: '开场摘要',
    entryId: 'op',
    capturedAt: 1,
  };
  state.entries.unshift(
    entry('op', 'normal', { messageId: 0, summary: '开场摘要' }),
  );

  const entries = buildWorldbookEntries(state, defaultSettings(), {
    includeInstruction: true,
  });

  const opening = entries.find((item) => item.key === 'opening');
  assert.equal(opening?.comment, 'Mneme·开场');
  assert.equal(opening?.constant, true);
  assert.match(opening?.content ?? '', /开场摘要/);

  const short = entries.find((item) => item.key === 'short');
  assert.doesNotMatch(short?.content ?? '', /开场摘要/);
});

test('没有 opening 时开场条目内容为空', () => {
  const entries = buildWorldbookEntries(createEmptyState(), defaultSettings(), {
    includeInstruction: true,
  });
  const opening = entries.find((item) => item.key === 'opening');
  assert.equal(opening?.content, '');
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/worldbook.test.ts`

Expected: FAIL，`entries.find(item => item.key === 'opening')` 为 `undefined`。

- [ ] **Step 3: 修改 `src/core/worldbook.ts`**

在顶部加入 import：

```ts
import { resolveOpeningText } from './opening.ts';
```

在 `WorldbookEntryKey` 联合类型最前面加入 `'opening'`：

```ts
export type WorldbookEntryKey =
  | 'opening'
  | 'instruction'
  | 'long'
  | 'short'
  | 'major'
  | 'permanent'
  | 'items'
  | 'impressions';
```

在 `WORLDBOOK_ENTRY_LABELS` 最前面加入：

```ts
export const WORLDBOOK_ENTRY_LABELS: WorldbookEntryLabel[] = [
  { key: 'opening', label: '开场' },
  { key: 'instruction', label: '记录要求' },
  { key: 'long', label: '长期记忆' },
  { key: 'short', label: '短期记忆' },
  { key: 'major', label: '重要记忆' },
  { key: 'permanent', label: '永久记忆' },
  { key: 'items', label: '永久物品' },
  { key: 'impressions', label: '角色印象' },
];
```

在 `buildWorldbookEntries` 开头改为：

```ts
export function buildWorldbookEntries(
  state: MnemeState,
  settings: MnemeSettings,
  options: { includeInstruction: boolean; promptText?: string },
): DesiredWorldbookEntry[] {
  const openingEntryId = state.opening?.entryId ?? '';
  const normalEntries = state.entries.filter(
    (entry) => entry.importance === 'normal' && entry.id !== openingEntryId,
  );
  const majors = majorEntries(state, settings.majorRetentionVolumes).filter(
    (entry) => entry.id !== openingEntryId,
  );
  const permanents = permanentEntries(state).filter(
    (entry) => entry.id !== openingEntryId,
  );
```

在 `const drafts: EntryDraft[] = [` 的第一项之前加入：

```ts
  const drafts: EntryDraft[] = [
    {
      key: 'opening',
      content: resolveOpeningText(state),
      constant: true,
      keys: [],
      order: 5,
    },
    {
      key: 'instruction',
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/worldbook.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 7: 异步提炼执行器

**Files:**
- Create: `src/host/opening-runner.ts`
- Modify: `src/ui/panel-state.ts`
- Test: `tests/opening-runner.test.ts`

**Interfaces:**
- Consumes: `applyOpeningDelta`、`parseDelta`、`buildOpeningSummaryMessages`、`getActiveSecondaryApi`、`callSecondaryApi`、`ensureStateForChat`、`commitState`、`flushState`、`readSettings`、`scheduleWorldbookSync`。
- Produces:
  - `setOpeningRefreshHandler(handler: () => void): void`
  - `scheduleOpeningRefine(immediate?: boolean): void`
  - `retryOpeningRefine(): void`
  - `resetOpeningRunner(): void`
  - `runOpeningRefine(): Promise<void>`
  - `panelState.openingStage`、`panelState.openingError`

- [ ] **Step 1: 在 `panel-state.ts` 增加两个字段**

在 `summaryQueue: 0,` 之后加入：

```ts
  openingStage: '',
  openingError: '',
```

- [ ] **Step 2: 写失败测试**

创建 `tests/opening-runner.test.ts`：

```ts
import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';

function installFakeContext() {
  const ctx: any = {
    chatId: 'chat-1',
    chatMetadata: {},
    extensionSettings: {
      mneme: {
        enabled: true,
        aiSource: 'secondary',
        activeSecondaryApiId: 'a1',
        secondaryApis: [
          {
            id: 'a1',
            name: 'API',
            enabled: true,
            source: 'custom',
            profileId: '',
            baseUrl: 'https://api.example.com/v1',
            apiKey: '',
            model: 'm',
            availableModels: [],
            promptId: null,
            params: {
              temperature: 0.3,
              topP: 1,
              maxTokens: 800,
              timeoutMs: 30000,
              retries: 0,
            },
          },
        ],
      },
    },
    async saveMetadata() {
      ctx.saved = (ctx.saved ?? 0) + 1;
    },
    saveSettingsDebounced() {},
  };
  (globalThis as any).SillyTavern = { getContext: () => ctx };

  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '雨夜，她推门进来。',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };
  ctx.chatMetadata.mneme = state;
  return { ctx };
}

function stubFetch(content: string, counter: { calls: number }) {
  const original = globalThis.fetch;
  (globalThis as any).fetch = async () => {
    counter.calls += 1;
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  return () => {
    globalThis.fetch = original;
  };
}

test('提炼成功后写入开场条目并置顶', async () => {
  const { ctx } = installFakeContext();
  const {
    resetOpeningRunner,
    runOpeningRefine,
    setOpeningRefreshHandler,
  } = await import('../src/host/opening-runner.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  let refreshed = 0;
  setOpeningRefreshHandler(() => {
    refreshed += 1;
  });

  const counter = { calls: 0 };
  const restore = stubFetch(
    '<!--MNEME\n{"summary":"雨夜里她推门进来，看见了你。","storyTime":"雨夜","location":"门口"}\nMNEME-->',
    counter,
  );

  try {
    loadFromChat();
    await runOpeningRefine();
  } finally {
    restore();
    resetOpeningRunner();
  }

  const state = ctx.chatMetadata.mneme;
  assert.equal(counter.calls, 1);
  assert.equal(state.entries.length, 1);
  assert.equal(state.opening.summary, '雨夜里她推门进来，看见了你。');
  assert.equal(state.opening.entryId, state.entries[0].id);
  assert.ok(refreshed > 0);
});

test('提炼返回坏内容时不建条目并记录错误', async () => {
  const { ctx } = installFakeContext();
  const { panelState } = await import('../src/ui/panel-state.ts');
  const {
    resetOpeningRunner,
    runOpeningRefine,
  } = await import('../src/host/opening-runner.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  const counter = { calls: 0 };
  const restore = stubFetch('这不是记忆块', counter);

  try {
    loadFromChat();
    await runOpeningRefine();
  } finally {
    restore();
  }

  const error = panelState.openingError;
  resetOpeningRunner();

  assert.equal(counter.calls, 1);
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
  assert.match(error, /开场提炼失败/);
});
```

- [ ] **Step 3: 运行测试，确认失败**

Run: `node --test tests/opening-runner.test.ts`

Expected: FAIL，提示找不到 `../src/host/opening-runner.ts`。

- [ ] **Step 4: 实现 `src/host/opening-runner.ts`**

```ts
import { applyOpeningDelta } from '../core/reduce.ts';
import { parseDelta } from '../core/parse.ts';
import { buildOpeningSummaryMessages } from '../core/opening-request.ts';
import { getActiveSecondaryApi } from '../core/presets.ts';
import { getCtx } from './context.ts';
import { callSecondaryApi } from './secondary-api.ts';
import { ensureStateForChat, commitState, flushState } from '../store/chat-state.ts';
import { readSettings } from '../store/ui-settings.ts';
import { panelState } from '../ui/panel-state.ts';
import { scheduleWorldbookSync } from './worldbook-sync.ts';

const REFINE_DELAY = 2000;

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let notifyRefresh: (() => void) | null = null;
const failedHashes = new Set<string>();

export function setOpeningRefreshHandler(handler: () => void): void {
  notifyRefresh = handler;
}

export function resetOpeningRunner(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  failedHashes.clear();
  panelState.openingStage = '';
  panelState.openingError = '';
}

export function retryOpeningRefine(): void {
  failedHashes.clear();
  panelState.openingError = '';
  scheduleOpeningRefine(true);
}

export function scheduleOpeningRefine(immediate = false): void {
  const settings = readSettings();
  if (!settings.enabled || settings.aiSource !== 'secondary') return;

  if (timer) {
    clearTimeout(timer);
    timer = null;
  }

  if (immediate) {
    void runOpeningRefine();
    return;
  }

  timer = setTimeout(() => {
    timer = null;
    void runOpeningRefine();
  }, REFINE_DELAY);
}

export async function runOpeningRefine(): Promise<void> {
  if (running) return;

  const ctx = getCtx();
  if (!ctx) return;

  const settings = readSettings();
  if (!settings.enabled || settings.aiSource !== 'secondary') return;

  const state = ensureStateForChat();
  const opening = state?.opening;
  if (!state || !opening || !opening.text.trim() || opening.summary) return;
  if (failedHashes.has(opening.mesHash)) return;

  const api = getActiveSecondaryApi(settings);
  if (!api) return;

  const chatId = ctx.chatId ?? null;
  const hash = opening.mesHash;
  running = true;
  panelState.openingStage = `${api.name} · 提炼开场白`;
  panelState.openingError = '';

  try {
    const raw = await callSecondaryApi(api, buildOpeningSummaryMessages(opening.text));

    if ((getCtx()?.chatId ?? null) !== chatId) return;

    const latest = ensureStateForChat();
    if (!latest?.opening || latest.opening.mesHash !== hash) return;

    const parsed = parseDelta(raw);
    if (!parsed.ok || !parsed.delta) {
      failedHashes.add(hash);
      panelState.openingError = `开场提炼失败：${parsed.reason ?? '未返回记忆块'}`;
      return;
    }

    const result = applyOpeningDelta(latest, parsed.delta, {
      messageId: latest.opening.messageId,
      swipeId: latest.opening.swipeId,
      mesHash: latest.opening.mesHash,
      volumeSize: settings.volumeSize,
    });

    if (result.state.opening) {
      result.state.opening.entryId = result.entry.id;
      result.state.opening.summary = result.entry.summary;
    }

    commitState(result.state);
    notifyRefresh?.();
    scheduleWorldbookSync(true);
    await flushState();
  } catch (error: any) {
    failedHashes.add(hash);
    panelState.openingError = `开场提炼失败：${String(error?.message ?? error)}`;
    console.warn('[Mneme] 开场白提炼失败', error);
  } finally {
    running = false;
    panelState.openingStage = '';
  }
}
```

- [ ] **Step 5: 运行测试，确认通过**

Run: `node --test tests/opening-runner.test.ts`

Expected: 全部通过。

- [ ] **Step 6: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 8: 宿主事件接入

**Files:**
- Modify: `src/host/events.ts`
- Test: `tests/host-events.test.ts`

**Interfaces:**
- Consumes: `captureOpening`、`removeEntry`、`scheduleOpeningRefine`、`resetOpeningRunner`、`setOpeningRefreshHandler`。
- Produces: `captureOpeningForChat(): void`；`MESSAGE_SWIPED` 监听；`first_message` 采集；聊天切换重置提炼状态。

- [ ] **Step 1: 写失败测试**

在 `tests/host-events.test.ts` 的假 ctx 中补上 `MESSAGE_SWIPED`：

```ts
    eventTypes: {
      MESSAGE_RECEIVED: 'message_received',
      MESSAGE_EDITED: 'message_edited',
      MESSAGE_DELETED: 'message_deleted',
      MESSAGE_SWIPED: 'message_swiped',
      CHAT_CHANGED: 'chat_changed',
      GENERATION_STARTED: 'generation_started',
      GENERATE_AFTER_DATA: 'generate_after_data',
    },
```

在文件末尾追加：

```ts
test('first_message 只采集开场白，不计入漏写', async () => {
  const { ctx } = installFakeContext();
  const { onMessageReceived } = await import('../src/host/events.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '开场白正文', is_user: false, is_system: false, swipe_id: 0 });

  await onMessageReceived(0, 'first_message');

  assert.equal(ctx.chatMetadata.mneme.opening.text, '开场白正文');
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
  assert.equal(ctx.chat[0].mes, '开场白正文');
});

test('切换开场白会移除旧的开场条目', async () => {
  const { ctx } = installFakeContext();
  const { captureOpeningForChat } = await import('../src/host/events.ts');
  const { store, loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '开场 A', is_user: false, is_system: false, swipe_id: 0 });
  captureOpeningForChat();

  store.state!.entries.push({
    id: 'opening-entry',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    at: 1,
    storyTime: '',
    location: '',
    summary: '旧开场摘要',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  store.state!.opening!.entryId = 'opening-entry';
  store.state!.opening!.summary = '旧开场摘要';

  ctx.chat[0].swipe_id = 1;
  ctx.chat[0].mes = '开场 B';
  captureOpeningForChat();

  assert.equal(ctx.chatMetadata.mneme.opening.text, '开场 B');
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
});
```

- [ ] **Step 2: 运行测试，确认失败**

Run: `node --test tests/host-events.test.ts`

Expected: FAIL，`captureOpeningForChat` 未导出；`first_message` 后 `opening` 为 `undefined`。

- [ ] **Step 3: 修改 `src/host/events.ts`**

顶部 import 调整：

```ts
import { applyDelta, removeEntry } from '../core/reduce.ts';
import { captureOpening } from '../core/opening.ts';
import {
  resetOpeningRunner,
  scheduleOpeningRefine,
  setOpeningRefreshHandler,
} from './opening-runner.ts';
```

在 `initHost` 中，注册 `MESSAGE_DELETED` 之后加入：

```ts
  if (events.MESSAGE_SWIPED) {
    ctx.eventSource.on(events.MESSAGE_SWIPED, (id: number) => {
      const state = ensureStateForChat();
      if (state?.opening && id === state.opening.messageId) {
        captureOpeningForChat();
      }
    });
  }
```

在 `initHost` 末尾：

```ts
  setSummaryRefreshHandler(() => refreshInjection());
  setOpeningRefreshHandler(() => refreshInjection());
  reloadSettings();
  loadFromChat();
  captureOpeningForChat();
  refreshInjection();
  scheduleInitParse();
```

在 `refreshInjection` 中，`ensureStateForChat();` 之后加入：

```ts
  captureOpeningForChat();
```

在 `onMessageReceived` 中，把开场白分支改为：

```ts
  // 角色开场白不是生成结果：只收录为记忆来源，不算「模型漏写记忆」
  if (type === 'first_message') {
    captureOpeningForChat();
    return;
  }
  if (type === 'command') return;
```

在 `onMessageEdited` 中，`if (!ctx || !store.state) return;` 之后加入：

```ts
  const openingState = ensureStateForChat();
  if (openingState?.opening && messageId === openingState.opening.messageId) {
    captureOpeningForChat();
    return;
  }
```

在 `onChatChanged` 中，`abortSecondarySummary();` 之后加入：

```ts
  resetOpeningRunner();
```

并在 `loadFromChat();` 之后加入：

```ts
  captureOpeningForChat();
```

在文件中新增导出函数（放在 `refreshInjection` 之后）：

```ts
/** 收录当前聊天的开场白；文本变化时清掉旧开场条目。 */
export function captureOpeningForChat(): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (!readSettings().enabled) return;

  const state = ensureStateForChat();
  if (!state) return;

  const previous = state.opening;
  const next = captureOpening(state, Array.isArray(ctx.chat) ? ctx.chat : []);
  if (!next) return;

  const cleaned = previous?.entryId ? removeEntry(next, previous.entryId) : next;
  commitState(cleaned);
  void flushState();
  scheduleOpeningRefine();
}
```

- [ ] **Step 4: 运行测试，确认通过**

Run: `node --test tests/host-events.test.ts`

Expected: 全部通过。

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。**不要执行 git commit。**

---

### Task 9: UI 文案与开场状态行

**Files:**
- Modify: `src/ui/components/SettingsPanel.vue`
- Modify: `src/ui/OverviewDrawer.vue`
- Modify: `src/ui/components/HelpPanel.vue`
- Modify: `src/ui/tabs/MemoryTab.vue`

**Interfaces:**
- Consumes: `panelState.openingStage`、`panelState.openingError`、`retryOpeningRefine()`、`getActiveSecondaryApi()`、`store.state.opening`。
- Produces: 用户可见的轮数说明、开场状态与重新提炼按钮。

- [ ] **Step 1: 修改 `SettingsPanel.vue`**

把：

```vue
      <span>发送给模型的最新轮数</span>
```

改为：

```vue
      <span>发给主模型的原始对话轮数（按用户消息计）</span>
```

把：

```vue
    <p class="mneme-muted">
      只影响发给模型的原始对话，不会删除聊天记录；系统提示与记忆账本始终保留，摘要不受影响。
    </p>
```

改为：

```vue
    <p class="mneme-muted">
      只裁剪发给主模型的原始对话，不会删除聊天记录；记忆账本始终完整注入，不受此设置影响。
    </p>
```

- [ ] **Step 2: 修改 `OverviewDrawer.vue`**

把：

```vue
            <p class="mneme-muted">
              发送给模型：最近 {{ overview.floors.keepRecentTurns }} 轮原始对话（聊天记录保留）
            </p>
```

改为：

```vue
            <p class="mneme-muted">
              保留最近 {{ overview.floors.keepRecentTurns }} 轮用户消息及其之后的原文；记忆账本始终完整注入，不受此设置影响。
            </p>
```

- [ ] **Step 3: 修改 `HelpPanel.vue`**

在 `<h3 class="mneme-help-title">常见问题</h3>` 之前加入：

```vue
    <h3 class="mneme-help-title">发给模型的到底是什么</h3>
    <p class="mneme-entry-body">
      主模型看到的是<b>完整的记忆账本</b> + 最近 N 轮用户消息及其之后的原始对话（N 由
      「发给主模型的原始对话轮数」设置）。<br />
      副 API 只在每条回复后看<b>最后 10 条消息（≤12000 字）</b> + 账本最后 10 条 +
      最后 3 卷复盘，和 N 无关。<br />
      两条链路都只改发给模型的内容，不删除、不改写聊天楼层。
    </p>

    <h3 class="mneme-help-title">开场白</h3>
    <p class="mneme-entry-body">
      新聊天会自动收录开场白，并作为<b>Mneme·开场</b>常驻注入；即使原始对话被裁到只剩最后一轮，
      它也还在。<br />
      摘要来源设为副 API 时，插件会异步把开场白提炼成一条正式记忆，占用卷宗条数；
      提炼失败时原文继续兜底注入。
    </p>
```

把常见问题中的：

```vue
      「发送给模型的最新轮数」也只减少发给模型的原始对话，不会隐藏聊天楼层。<br /><br />
```

改为：

```vue
      「发给主模型的原始对话轮数」也只减少发给主模型的原始对话，不会隐藏聊天楼层。<br /><br />
```

- [ ] **Step 4: 修改 `MemoryTab.vue`**

在模板中，`panelState.summaryError` 那一行之后加入：

```vue
    <p v-if="openingStatus" class="mneme-muted">
      {{ openingStatus }}
      <button
        v-if="canRetryOpening && !panelState.openingStage"
        class="mneme-link"
        @click.prevent="retryOpeningRefine"
      >
        重新提炼
      </button>
    </p>
    <p v-if="panelState.openingError" class="mneme-warn">{{ panelState.openingError }}</p>
```

在 `<script setup>` 的 import 区域加入：

```ts
import { getActiveSecondaryApi } from '../../core/presets.ts';
import { retryOpeningRefine } from '../../host/opening-runner.ts';
```

在 `latestId` 计算属性之后加入：

```ts
const openingStatus = computed(() => {
  const opening = store.state?.opening;
  if (!opening) return '未发现开场白';
  if (panelState.openingStage) return `开场提炼中 · ${panelState.openingStage}`;
  if (opening.summary) return '开场已提炼（原文仍会兜底注入）';
  return settingsStore.aiSource === 'secondary'
    ? '开场已收录 · 等待副 API 提炼'
    : '开场已收录 · 当前由主模型直接读取原文';
});

const canRetryOpening = computed(
  () =>
    settingsStore.aiSource === 'secondary' &&
    !!getActiveSecondaryApi(settingsStore) &&
    !!store.state?.opening &&
    !store.state?.opening?.summary,
);
```

- [ ] **Step 5: 检查点**

Run: `npm run typecheck`

Expected: 无错误。

Run: `npm run build`

Expected: 构建成功。

**不要执行 git commit。**

---

### Task 10: 版本、README 与全量验收

**Files:**
- Modify: `manifest.json`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `README.md`

**Interfaces:**
- Consumes: 前面所有任务。
- Produces: 可安装的 `dist/` 与更新后的版本号。

- [ ] **Step 1: 更新版本号**

`manifest.json`：

```json
{
  "display_name": "Mneme",
  "loading_order": 120,
  "requires": [],
  "optional": [],
  "js": "dist/index.js?ver=1.2.1",
  "css": "dist/index.css?ver=1.2.1",
  "author": "简舒然",
  "version": "1.2.1",
  "homePage": "https://github.com/ShanTing-sy/Mneme",
  "auto_update": false
}
```

`package.json` 的 `"version": "1.2.0"` 改为 `"version": "1.2.1"`。

`package-lock.json` 顶部的两处 `"version": "1.1.0"` 改为 `"1.2.1"`。

- [ ] **Step 2: 更新 README**

在「使用」列表中加入：

```markdown
- 新聊天会自动收录开场白，作为 `<Mneme·开场>` 常驻注入；即使原始对话被裁掉，开场白仍在。
- 摘要来源为副 API 时，开场白会被异步提炼成一条正式记忆，占用卷宗条数。
```

把「设置里的『发送给模型的最新轮数』……」那一条改为：

```markdown
- 设置里的「发给主模型的原始对话轮数」只减少发给主模型的原始对话，不会隐藏聊天楼层；
  记忆账本始终完整注入，副 API 的 10 条窗口不受该设置影响。
```

把末尾版本号 `V1.2.0` 改为 `V1.2.1`。

- [ ] **Step 3: 全量测试**

Run: `npm test`

Expected: 所有测试通过，无 FAIL。

- [ ] **Step 4: 类型检查**

Run: `npm run typecheck`

Expected: 无错误。

- [ ] **Step 5: 构建**

Run: `npm run build`

Expected: 构建成功，`dist/index.js` 与 `dist/index.css` 更新。

- [ ] **Step 6: 安装到本机酒馆（可选，需用户确认）**

Run: `node scripts/install.mjs`

Expected: 输出安装成功。若用户未确认安装目录，跳过此步。

- [ ] **Step 7: 最终检查点**

Run: `node --test tests/opening.test.ts tests/opening-request.test.ts tests/opening-runner.test.ts tests/host-events.test.ts tests/inject.test.ts tests/worldbook.test.ts tests/migrate.test.ts`

Expected: 全部通过。**不要执行 git commit / git push。**

---

## 自检记录

- 规格每一条都能对应到任务：数据模型（Task 1）、采集（Task 2/8）、提炼（Task 3/7）、落账（Task 4）、注入（Task 5）、世界书（Task 6）、UI（Task 9）、版本与验收（Task 10）。
- 未使用 `keepOpening`，`trimChatMessages` 不改；与规格 7.2 一致。
- `opening.ts` 不依赖 `inject.ts`，避免循环引用；`worldbook.ts` 与 `inject.ts` 都只依赖 `resolveOpeningText`。
- 所有测试命令、文件路径、函数签名均已对齐。
