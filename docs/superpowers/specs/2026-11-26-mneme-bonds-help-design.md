# Mneme · 首条记忆解析羁绊、世界书羁绊条目与帮助目录 设计规格

- 版本：V1.2.3
- 日期：2026-11-26
- 开发目录：`D:\AIRP\酒馆\插件\Mneme`

---

## 1. 目标

1. 取消「解析剧情线时同时解析羁绊」；改为「生成第一条记忆时解析羁绊」，默认关闭，可在设置勾选。
2. 世界书把 `Mneme·角色印象` 改名为 `Mneme·羁绊`，补全事件与相处内容；旧 `角色印象` 条目删除。
3. 使用说明页左侧加目录，点击平滑跳转到对应标题。

## 2. 非目标

- 不覆盖已有羁绊（只补缺失角色）。
- 不新增依赖。
- 不自动提交代码。

---

## 3. 第一条记忆触发羁绊解析

### 3.1 设置

`autoInitBonds` 的语义改为「生成第一条记忆时解析羁绊」，默认仍为 `false`。

- 设置页与提示词配置页的标签改为「生成第一条记忆时解析羁绊」。
- 剧情线自动生成 `autoTimeline` 保持独立，不再携带羁绊。

### 3.2 触发条件

纯函数：

```ts
export function isFirstRegularMemory(state: MnemeState): boolean;
```

- `state.volumes.length === 0`；
- `state.entries` 里除开场条目（`state.opening.entryId`）外没有其它条目。

触发函数：

```ts
export function maybeScheduleBondsOnFirstMemory(
  previous: MnemeState,
  settings: MnemeSettings,
): void;
```

- `settings.autoInitBonds === true`；
- `previous.bonds` 为空；
- `isFirstRegularMemory(previous)`；
- 延迟 800ms 调用 `runInitParse({ bonds: true, timeline: false })`；
- 若 init parse 正在运行，最多重试 10 次（每次 1.5s），避免与剧情线解析撞车后永久跳过。

调用点：

- `events.onMessageReceived`：主模型落账后，用落账前的 state 调用；
- `summary-runner.pump`：副 API 自动摘要落账后调用；`mode === 'backfill'` 不触发；
- 开场提炼、手动补录、回补旧卷不触发。

### 3.3 剧情线

- `scheduleInitParse` 只处理 `autoTimeline`，调用 `runInitParse({ bonds: false, timeline: true })`。
- 剧情线页「重新解析时间轴」恢复为只解析时间轴；「仅解析初始羁绊」保留。

---

## 4. 世界书 `Mneme·羁绊`

- `WORLDBOOK_ENTRY_LABELS` 中 `impressions` 的 label 改为 `羁绊`，comment 变为 `Mneme·羁绊`。
- `renderBondLine` 补全：
  ```
  甲｜好感 40（亲近）｜印象：谨慎的观察者
  相处：两人在旧书店相识……
  事件：
  - +5 一起躲雨
  ```
  - 相处取 `bondAcquaintance`（总述）；
  - 事件取最近 10 条；
  - 多个角色之间空行分隔。
- `Mneme·相处经历` 条目继续保留。
- `buildWorldbookData` 删除旧的 `Mneme·角色印象` 托管条目（不是只禁用）。
- 帮助页条目列表把「角色印象」改为「羁绊」。

---

## 5. 使用说明左侧目录

- 帮助页改为左右布局：左侧 sticky 目录，右侧正文。
- 目录项：Mneme 是什么 / 五个标签页 / 副 API / 世界书注入 / 发给模型的内容 / 开场白 / 相处相识经历 / 常见问题。
- 点击目录项，按 `.mneme-body` 的滚动容器计算目标位置，平滑滚动。
- 顺手修正帮助页里过时的「Hermes（跟随）」描述，改为「Hermes API 列表并入酒馆连接配置 + 模型下拉」。

---

## 6. 测试

- `tests/init-parse.test.ts`：`isFirstRegularMemory` 的空账本 / 仅开场 / 有普通条目 / 有卷宗四种情况。
- `tests/worldbook.test.ts`：
  - `impressions` 的 comment 为 `Mneme·羁绊`；
  - 内容包含印象、相处总述、事件；
  - 旧的 `Mneme·角色印象` 条目被删除。
- 现有测试保持通过。

## 7. 验收

- 开启「生成第一条记忆时解析羁绊」后，第一条 AI 记忆落账会补全缺失羁绊；已有羁绊不变。
- 剧情线解析不再自动解析羁绊。
- 聊天世界书里出现 `Mneme·羁绊`，旧 `Mneme·角色印象` 消失。
- 帮助页左侧目录可点击跳转。
- `npm test`、`npm run typecheck`、`npm run build` 通过。
