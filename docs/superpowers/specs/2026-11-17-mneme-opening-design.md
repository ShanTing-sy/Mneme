# Mneme · 开场白记忆与发送内容澄清 设计规格

- 版本：V1.2.1
- 日期：2026-11-17
- 开发目录：`D:\AIRP\酒馆\插件\Mneme`
- 目标安装位置：`D:\sl\SillyTavern\data\default-user\extensions\Mneme`

---

## 1. 背景与问题

用户在实际使用中发现两件事：

1. **Mneme 没有读取开场白。** 经过代码核对，这是三个独立原因叠加：
   - `src/host/events.ts:175` 对 `MESSAGE_RECEIVED` 的 `first_message` 直接返回，开场白永远不会成为记忆条目；
   - `src/core/trim-context.ts:19` 的裁剪以「倒数第 N 条 user」为起点，只要存在任意一条 user 消息，`chat[0]` 的开场白必被裁掉（实测 `keepTurns = 10`、仅 2 轮对话时仍然 `removed = 1`）；
   - 副 API 的对话窗口只有最后 10 条消息，开场白滚出窗口后，既不在窗口里也不在账本里，之后任何一次摘要都不会再读到它。
   - 附带缺口：插件没有监听 `MESSAGE_SWIPED`，切换备选开场白后记忆不会更新。

2. **「发送给 AI 的内容」不清晰。** 主模型链路与副 API 链路的窗口、单位、是否受设置影响都不同，而 UI 只有一句「发送给模型的最新轮数」。

## 2. 目标

- 让开场白成为 Mneme 的一等记忆：**本地立即收录、常驻注入、副 API 可用时异步提炼成一条正式记忆条目**。
- 开场条目占用卷宗条数，正常参与封卷。
- 不删除、不改写任何聊天楼层。
- 把两条链路的实际行为通过 UI 文案与帮助页讲清楚。

## 3. 非目标

- 不新增独立设置项（例如「开场白开关」「开场白长度」）。
- 不处理群聊中每个角色各自的入场白，只认第一条非 system、非 user 消息。
- 不修改 `trimChatMessages` 的既有裁剪语义。开场白由常驻注入兜底，不依赖它是否还在原始对话窗口里。
- 不自动提交代码（用户全局规则）。

## 4. 数据模型

### 4.1 `MnemeState` 新增 `opening`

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

`MnemeState` 增加 `opening: OpeningMemory | null`。

### 4.2 Zod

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
// ...
opening: OpeningSchema.nullable().default(null),
```

旧存档没有该字段时会得到 `null`，不需要提升 `version`。

### 4.3 账本条目

开场条目复用现有 `MemoryEntry`，不新增字段：

- `messageId` = 开场白楼层（通常 0）
- `swipeId` = 当前 swipe
- `mesHash` = 去块后正文指纹
- `importance` = 副 API 返回的 `normal` 或 `major`
- `source` = `'model'`

## 5. 采集

新增纯函数模块 `src/core/opening.ts`：

```ts
export const OPENING_TEXT_LIMIT = 4000;
export const OPENING_INJECT_LIMIT = 800;

export interface OpeningChatMessage {
  mes?: string;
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

export function findOpeningMessage(chat: OpeningChatMessage[]): OpeningSource | null;
export function captureOpening(
  state: MnemeState,
  chat: OpeningChatMessage[],
  now?: number,
): MnemeState | null;
export function resolveOpeningText(state: MnemeState): string;
```

### 5.1 选择规则

从 `chat[0]` 起扫描：

- 跳过 `is_system === true`；
- 跳过 `is_user === true`（兼容用户先手开场）；
- 第一条 `!is_system && !is_user` 的消息即为开场白；
- 正文先 `stripDelta(...).text`，再 `slice(0, 4000)`、`trim()`；
- 结果为空则返回 `null`。

### 5.2 去重

若 `state.opening` 已存在，且 `mesHash` 与 `swipeId` 都相同，`captureOpening` 返回 `null`（无变化），调用方不写库。

### 5.3 采集时机

| 时机 | 处理 |
| --- | --- |
| `CHAT_CHANGED` | `loadFromChat()` 后采集；采集成功则 `commitState` + `flushState` |
| `MESSAGE_RECEIVED`，`type === 'first_message'` | 采集后立即返回，不做「漏写记忆」判定 |
| `MESSAGE_SWIPED`（新增监听） | 若 `messageId === opening.messageId`，重新采集 |
| `MESSAGE_EDITED` | 若 `messageId === opening.messageId`，重新采集 |
| `refreshInjection()` | 惰性兜底：`opening` 为空且存在开场白时采集，覆盖升级前的老聊天 |

### 5.4 重新采集时的清理

开场白被 swipe 或编辑后：

1. 更新 `text / swipeId / mesHash / capturedAt`；
2. `summary = ''`、`entryId = null`；
3. 若旧 `entryId` 存在，用 `removeEntry(state, entryId)` 删除旧账本条目；
4. `commitState`，触发注入刷新；
5. 若副 API 可用，重新排队提炼。

## 6. 异步提炼

### 6.1 触发条件

同时满足才执行：

- `settings.enabled === true`；
- `settings.aiSource === 'secondary'`；
- `getActiveSecondaryApi(settings)` 非 null；
- `state.opening` 存在且 `text` 非空；
- `state.opening.summary === ''`；
- 当前 `mesHash` 不在本次会话的失败集合中。

主模型模式只做本地收录与原文注入，不额外发请求。

### 6.2 请求内容

新增 `src/core/opening-request.ts`：

```ts
export function buildOpeningSummaryMessages(openingText: string): SummaryMessage[];
```

- `system` = `defaultSecondaryPreamble()` + `<Mneme·开场记录要求>`;
- `user` = `【开场白】\n<原文≤4000字>\n\n【任务】\n为这段开场白生成一条记忆记录。`

开场记录要求（完整写入实现）：

```text
<Mneme·开场记录要求>
你正在为一段角色扮演的开场白建立第一条记忆。
1. summary：40–80 字，必须写清时间、地点、在场人物、当前氛围、角色对用户的第一态度（能判断时才写）。
2. storyTime / location：能从开场白直接判断才填，否则留空字符串。
3. importance：只能是 normal 或 major；普通日常用 normal。
4. bonds：只有开场白明确体现角色对用户的好感倾向时才写；delta 取 -10~10，event 写依据。
5. items：只有开场白明确写到角色或用户持有、获得某物时才写。
6. 不要复述原文，不要解释。
只输出一个 HTML 注释块：
<!--MNEME
{"summary":"…","storyTime":"…","location":"…","characters":[],"importance":"normal","bonds":[],"items":[]}
MNEME-->
</Mneme·开场记录要求>
```

### 6.3 落账

- 复用 `parseDelta` 与 `applyDelta`，`meta = { messageId, swipeId, mesHash, volumeSize }`；
- 若落账后条目仍在 `entries` 中，把它移动到最前面（它代表最早的时间点）；若本次落账触发封卷，条目已在 `volumes[*].entries` 里，位置由封卷逻辑决定，不再移动；
- 写回 `state.opening.entryId = result.entry.id`、`state.opening.summary = result.entry.summary`；
- `commitState` → `refreshInjection()` → `scheduleWorldbookSync(true)` → `flushState()`。

### 6.4 护栏

新增 `src/host/opening-runner.ts`：

- `scheduleOpeningRefine()`：2 秒防抖，单飞（同一时间只跑一个）；
- 开始前记录 `chatId` 与 `mesHash`；请求返回后两者任一变化则丢弃结果；
- `parseDelta` 失败：不建条目，`panelState.openingError = '开场提炼失败'`，原文继续兜底注入；
- 本次会话内同一 `mesHash` 失败后不再自动重试，避免每次刷新都烧 API；
- 聊天切换时清空队列与失败集合。

## 7. 注入

### 7.1 主模型链路

`src/core/inject.ts` 的 `buildInjection` 增加最靠前的一段：

```text
<Mneme·开场>
<resolveOpeningText(state)>
</Mneme·开场>
```

- `resolveOpeningText` 优先级（返回纯文本，不依赖 `inject.ts` 的渲染函数，避免循环引用）：
  1. 按 `opening.entryId` 在 `entries` 与 `volumes[*].entries` 中找到条目 → `[storyTime·location] summary`（两者都为空时只返回 summary）；
  2. `opening.summary`；
  3. `opening.text.slice(0, 800)`。
- 区段 `required: true`，不参与 `tokenBudget` 裁剪；800 字硬上限防止长开场白把预算吃光。
- **始终注入**：只要 `state.opening` 存在，无论开场白是否还在原始对话窗口里，都渲染该区块。
- 去重：`buildInjection` 在遍历 `permanent / recent / archivedMajor` 时跳过 `entry.id === opening.entryId`，避免同一内容出现两次。

### 7.2 为什么不改裁剪逻辑

曾考虑给 `trimChatMessages` 增加 `keepOpening` 选项，始终保留第一条非 system 消息。自查后否决，原因有二：

1. 酒馆在触发 `GENERATE_AFTER_DATA` 之前会按自身上下文预算组装 prompt，开场白可能早已被挤出 `data.prompt`，此时“保留第一条”找不到目标；
2. 它和 `<Mneme·开场>` 常驻注入会重复发送同一段内容。

因此 `trimChatMessages` / `trimGenerateData` 保持现状。开场白能否进入模型上下文，完全由 `<Mneme·开场>` 区块负责，与酒馆的裁剪时机解耦。裁剪逻辑中仍会照常丢掉 `chat[0]`，这是预期行为。

### 7.3 副 API 链路

`buildSummaryMessages` 不改窗口语义。开场条目会作为普通条目出现在「当前卷已有记录」中；若已归档进卷宗，则由「已封卷宗」的复盘覆盖。

### 7.4 世界书模式

`buildWorldbookEntries` 新增一个托管条目：

- `key: 'opening'`、`comment: 'Mneme·开场'`、`constant: true`、`order: 5`；
- 内容 = `resolveOpeningText(state)`；
- 同时在渲染 `short` / `major` / `permanent` 时跳过 `entry.id === opening.entryId`，避免和开场条目重复；
- `WORLDBOOK_ENTRY_LABELS` 在最前面加入 `{ key: 'opening', label: '开场' }`。

这样即使世界书写入成功后扩展提示词被清空，开场白仍然通过 `Mneme·开场` 条目常驻。

## 8. UI 与文案

### 8.1 设置页

- 标签「发送给模型的最新轮数」→「**发给主模型的原始对话轮数（按用户消息计）**」；
- 下方增加一行说明：「只裁剪原始对话；记忆账本始终完整注入，不受此设置影响。」

### 8.2 概览抽屉

`OverviewDrawer.vue` 的「发送给模型」文案改为：

> 保留最近 N 轮用户消息及其之后的原文；记忆账本始终完整注入，不受此设置影响。

### 8.3 帮助页

`HelpPanel.vue` 增加两段：

- **主模型和副 API 看到的不一样**：主模型看账本 + 最近 N 轮用户消息及其后的原文；副 API 只看最后 10 条消息（≤12000 字）+ 账本最后 10 条 + 最后 3 卷复盘。
- **开场白**：新聊天会自动收录开场白并常驻注入；启用了副 API 时会异步提炼成一条正式记忆，占用卷宗条数。

### 8.4 记忆标签页状态行

`Panel.vue` 的记忆标签顶部增加一条只读状态行：

- 未收录：「未发现开场白」
- 已收录未提炼：「开场已收录 · 等待副 API 提炼」
- 已提炼：「开场已提炼（原文仍会兜底注入）」
- 失败：「开场提炼失败（原文仍会注入）」
- 副 API 可用且未在提炼中时，提供「重新提炼」按钮，清空失败集合后重新排队。

## 9. 边界情况

| 情况 | 行为 |
| --- | --- |
| 聊天没有开场白（直接用户发言） | `opening = null`，不注入开场区块 |
| 开场白超长 | 存储截断 4000 字；未提炼时注入截断 800 字 |
| 开场白被用户删除 | 保留已收录的 `opening` 与摘要，继续注入；若从未收录则无开场区块 |
| 切换聊天 | 重置 opening 来源、提炼队列与失败集合；由 `loadFromChat` 载入目标聊天的数据 |
| 副 API 请求期间切换聊天 | 结果丢弃 |
| 副 API 请求期间 swipe 开场白 | `mesHash` 不匹配，结果丢弃 |
| 提炼条目被用户手动删除 | `resolveOpeningText` 回退到 `opening.summary`，再回退到原文 |
| 用户手动编辑开场条目摘要 | `resolveOpeningText` 优先读条目，注入立即跟随 |
| 世界书模式 | 由 `Mneme·开场` 托管条目常驻；开场条目本身在世界书渲染时跳过，避免重复 |
| 群聊首条为 system | 跳过 system，取第一条角色消息 |
| 已封过卷的老聊天补录开场 | 条目落在当前卷（无法回填历史卷复盘）；`<Mneme·开场>` 仍常驻，内容不受影响 |

## 10. 改动文件

新增：

- `src/core/opening.ts`
- `src/core/opening-request.ts`
- `src/host/opening-runner.ts`
- `tests/opening.test.ts`
- `tests/opening-request.test.ts`

修改：

- `src/core/types.ts`
- `src/core/schema.ts`
- `src/core/inject.ts`
- `src/core/reduce.ts`（提供把条目移到最前的能力）
- `src/core/worldbook.ts`（新增「开场」托管条目）
- `src/host/events.ts`
- `src/ui/panel-state.ts`（`openingError` / `openingStage`）
- `src/ui/Panel.vue`、`src/ui/OverviewDrawer.vue`
- `src/ui/components/SettingsPanel.vue`、`src/ui/components/HelpPanel.vue`
- `tests/inject.test.ts`、`tests/worldbook.test.ts`、`tests/migrate.test.ts`、`tests/host-events.test.ts`

## 11. 测试计划

1. `opening.test.ts`
   - 跳过 system / user，取第一条角色消息；
   - 剥掉正文中的 MNEME 块；
   - 超过 4000 字截断；
   - 相同 `mesHash + swipeId` 返回 `null`；
   - swipe 变化后重新采集；
   - `resolveOpeningText` 的三级回退。
2. `opening-request.test.ts`
   - system 指令包含开场专用要求与输出格式；
   - user 消息包含开场白原文；
   - 原文超过 4000 字时被截断。
3. `inject.test.ts`
   - 有原文无摘要时渲染 `<Mneme·开场>`；
   - 有条目时优先渲染条目；
   - 开场条目不在「近期记忆」中重复出现；
   - 极小 `tokenBudget` 下开场区块仍保留；
   - 没有 `opening` 时不出现开场区块。
4. `worldbook.test.ts`
   - 世界书条目包含 `Mneme·开场`；
   - 开场条目不出现在 `Mneme·短期记忆` 中；
   - 没有 `opening` 时开场条目内容为空并被禁用。
5. `migrate.test.ts`
   - 旧状态缺少 `opening` 时得到 `null`。
6. `host-events.test.ts`
   - 假 ctx 补上 `MESSAGE_SWIPED`；
   - `first_message` 触发采集且不产生「漏写」计数；
   - `MESSAGE_SWIPED` 作用于开场白楼层时更新 `opening`；
   - `generate_after_data` 的裁剪结果不受开场白影响（保持既有语义）。

## 12. 验收标准

- 新聊天发完第一条用户消息后，主模型注入中始终能看到 `<Mneme·开场>`（提炼前为原文截断，提炼后为摘要）。
- 即使原始对话被裁到只剩最后一轮，开场区块仍然存在。
- 副 API 可用时，新聊天在数秒内自动生成一条 `messageId = 0` 的开场记忆，并出现在记忆列表最前面。
- 之后无论聊多少轮，注入中始终存在 `<Mneme·开场>`。
- 切换备选开场白后，旧开场条目被替换，新开场白被重新提炼。
- 关闭扩展后，注入清空，开场区块与记忆条目都不再出现在 prompt 中。
- `npm test`、`npm run typecheck`、`npm run build` 全部通过。
