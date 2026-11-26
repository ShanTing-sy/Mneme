# Mneme 首条记忆解析羁绊 · 世界书羁绊条目 · 帮助目录 实现计划

**Goal:** 第一条记忆落账时可选解析羁绊；世界书用 `Mneme·羁绊` 取代旧 `角色印象`；帮助页加左侧目录。

**Tech Stack:** TypeScript、Vue 3、Vite、Node `node:test`。

## Global Constraints

- 禁止 `git commit` / `git push`。
- 禁止新增依赖。
- 已有羁绊不覆盖，只补缺失角色。
- 命令在 `D:\AIRP\酒馆\插件\Mneme` 下执行。

---

### Task 1: 首条记忆触发羁绊解析

**Files:** Modify `src/host/init-parse.ts`、`src/host/events.ts`、`src/host/summary-runner.ts`、`src/ui/components/SettingsPanel.vue`、`src/ui/tabs/PromptTab.vue`；Test `tests/init-parse.test.ts`

- [ ] **Step 1: 写失败测试**

在 `tests/init-parse.test.ts` 末尾加入：

```ts
import { createEmptyState } from '../src/core/schema.ts';
import { isFirstRegularMemory } from '../src/host/init-parse.ts';

test('isFirstRegularMemory：空账本与仅开场算第一条', () => {
  const empty = createEmptyState();
  assert.equal(isFirstRegularMemory(empty), true);

  const onlyOpening = createEmptyState();
  onlyOpening.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    text: '开场',
    summary: '',
    entryId: 'op1',
    capturedAt: 1,
  };
  onlyOpening.entries.push({
    id: 'op1',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    at: 1,
    storyTime: '',
    location: '',
    summary: '开场',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  assert.equal(isFirstRegularMemory(onlyOpening), true);
});

test('isFirstRegularMemory：普通条目或卷宗后不再算第一条', () => {
  const withEntry = createEmptyState();
  withEntry.entries.push({
    id: 'e1',
    messageId: 1,
    swipeId: 0,
    mesHash: 'h1',
    at: 1,
    storyTime: '',
    location: '',
    summary: '第一条',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  assert.equal(isFirstRegularMemory(withEntry), false);

  const withVolume = createEmptyState();
  withVolume.volumes.push({
    index: 1,
    title: '',
    timeRange: '',
    recap: '',
    entries: [],
    sealedAt: 0,
    auto: true,
  });
  assert.equal(isFirstRegularMemory(withVolume), false);
});
```

> 注意：`tests/init-parse.test.ts` 顶部已有 `assert` 与 `createEmptyState` 的 import；若重复，合并到现有 import 中。

- [ ] **Step 2: 运行确认失败**  
Run: `node --test tests/init-parse.test.ts`。Expected: `isFirstRegularMemory` 未导出。

- [ ] **Step 3: 实现 `init-parse.ts`**

顶部 import 加入 `MnemeSettings`：

```ts
import type { Bond, MnemeSettings, MnemeState, Timeline, TimelineNode } from '../core/types.ts';
```

把 `scheduleInitParse` 改为只处理剧情线：

```ts
export function scheduleInitParse(): void {
  const settings = readSettings();
  if (!settings.autoTimeline) return;
  setTimeout(() => {
    void runInitParse({ bonds: false, timeline: true });
  }, 1800);
}
```

加入：

```ts
/** 账本里还没有「非开场白、非手动」的普通条目，也没有已封卷宗。 */
export function isFirstRegularMemory(state: MnemeState): boolean {
  if (state.volumes.length > 0) return false;
  const openingId = state.opening?.entryId ?? '';
  return state.entries.every((entry) => entry.id === openingId);
}

/**
 * 第一条普通记忆落账时，按设置补全角色羁绊。
 * previous 必须是落账前的 state。
 */
export function maybeScheduleBondsOnFirstMemory(
  previous: MnemeState,
  settings: MnemeSettings,
): void {
  if (!settings.autoInitBonds) return;
  if (Object.keys(previous.bonds).length > 0) return;
  if (!isFirstRegularMemory(previous)) return;

  let attempts = 0;
  const attempt = (): void => {
    attempts += 1;
    if (running) {
      if (attempts < 10) setTimeout(attempt, 1500);
      return;
    }
    void runInitParse({ bonds: true, timeline: false });
  };
  setTimeout(attempt, 800);
}
```

- [ ] **Step 4: 接入落账点**

`src/host/events.ts`：

```ts
import { scheduleInitParse, maybeScheduleBondsOnFirstMemory } from './init-parse.ts';
```

在 `onMessageReceived` 的 `commitState(result.state);` 之后加入：

```ts
  maybeScheduleBondsOnFirstMemory(state, settings);
```

`src/host/summary-runner.ts`：

```ts
import { maybeScheduleBondsOnFirstMemory } from './init-parse.ts';
```

在 `pump` 的 `commitState(result.state);` 之后加入：

```ts
        if (item.mode === 'auto') {
          maybeScheduleBondsOnFirstMemory(latestState, settings);
        }
```

- [ ] **Step 5: 设置文案**

`SettingsPanel.vue` 与 `PromptTab.vue` 的标签：

```
生成第一条记忆时解析羁绊
```

- [ ] **Step 6: 运行通过**  
Run: `node --test tests/init-parse.test.ts`、`npm run typecheck`。

---

### Task 2: 世界书 `Mneme·羁绊`

**Files:** Modify `src/core/worldbook.ts`、`src/ui/components/HelpPanel.vue`；Test `tests/worldbook.test.ts`

- [ ] **Step 1: 写失败测试**

在 `tests/worldbook.test.ts` 的 `sampleState` 的羁绊对象中加入：

```ts
    acquaintance: '两人在旧书店相识。',
    history: [{ id: 'h1', text: '一起躲雨' }],
```

在「世界书条目按长期/短期/重要/永久/物品/印象拆分」用例中，把 `impressions` 的断言补为：

```ts
  assert.equal(impressions?.comment, 'Mneme·羁绊');
  assert.match(impressions?.content ?? '', /事件：/);
  assert.match(impressions?.content ?? '', /两人在旧书店相识/);
```

新增用例：

```ts
test('世界书同步删除旧的 Mneme·角色印象 条目', () => {
  const existing = {
    entries: {
      0: { uid: 0, comment: 'Mneme·角色印象', content: '旧内容', disable: false },
      1: { uid: 1, comment: '用户条目', content: '保留', disable: false },
    },
  };
  const desired = buildWorldbookEntries(sampleState(), defaultSettings(), {
    includeInstruction: true,
  });
  const next = buildWorldbookData(existing, desired, {
    charId: 0,
    chatId: 'chat',
    charName: '甲',
  });
  const comments = Object.values(next.entries).map((entry: any) => entry.comment);
  assert.ok(!comments.includes('Mneme·角色印象'));
  assert.ok(comments.includes('用户条目'));
});
```

- [ ] **Step 2: 运行确认失败**  
Run: `node --test tests/worldbook.test.ts`。

- [ ] **Step 3: 修改 `worldbook.ts`**

- `WORLDBOOK_ENTRY_LABELS`：`{ key: 'impressions', label: '羁绊' }`。
- import 加入 `bondAcquaintance`。
- `renderBondLine` 改为：

```ts
function renderBondLine(bond: Bond): string {
  const score = bondScore(bond);
  const impression = bond.impressionOverride ?? bond.impression;
  const narrative = bondAcquaintance(bond);
  const events = bond.events
    .slice(-10)
    .map((event) => {
      const delta = event.delta
        ? `${event.delta > 0 ? '+' : ''}${event.delta} `
        : '';
      return `- ${delta}${event.text}`;
    })
    .join('\n');

  const lines = [
    `${bond.name}｜好感 ${score}（${bondTier(score).label}）｜印象：${impression || '暂无'}`,
  ];
  if (narrative) lines.push(`相处：${narrative}`);
  if (events) lines.push(`事件：\n${events}`);
  return lines.join('\n');
}
```

- `impressions` 条目内容改为 `bonds.map(renderBondLine).join('\n\n')`。
- 加入常量：

```ts
const LEGACY_IMPRESSION_COMMENT = 'Mneme·角色印象';
```

- `buildWorldbookData` 的清理循环里，旧印象条目直接删除：

```ts
  for (const [comment, entryUid] of byComment) {
    if (!isManagedComment(comment) || desiredComments.has(comment)) continue;
    if (comment === LEGACY_IMPRESSION_COMMENT) {
      delete entries[entryUid];
      continue;
    }
    const entry = entries[entryUid];
    if (entry) entry.disable = true;
  }
```

- [ ] **Step 4: 帮助页条目列表**

HelpPanel 的「世界书注入」段落：`角色印象` → `羁绊`。

- [ ] **Step 5: 运行通过**  
Run: `node --test tests/worldbook.test.ts`、`npm run typecheck`。

---

### Task 3: 使用说明左侧目录

**Files:** Modify `src/ui/components/HelpPanel.vue`、`src/ui/styles.css`

- [ ] **Step 1: 重构模板**

把根节点改为：

```vue
<template>
  <div class="mneme-tab-body">
    <div class="mneme-help-layout">
      <aside class="mneme-help-toc">
        <div class="mneme-section-title">目录</div>
        <button
          v-for="item in toc"
          :key="item.id"
          class="mneme-help-toc-link"
          @click="jump(item.id)"
        >
          {{ item.label }}
        </button>
      </aside>

      <div class="mneme-help-content">
        <div class="mneme-section-title">使用说明</div>
        <!-- 原有各段放进这里 -->
      </div>
    </div>
  </div>
</template>
```

给每个 `<h3 class="mneme-help-title">` 加 id：

```
help-what / help-tabs / help-api / help-worldbook / help-send / help-opening / help-acquaintance / help-faq
```

- [ ] **Step 2: 脚本**

```ts
const toc = [
  { id: 'help-what', label: 'Mneme 是什么' },
  { id: 'help-tabs', label: '五个标签页' },
  { id: 'help-api', label: '副 API' },
  { id: 'help-worldbook', label: '世界书注入' },
  { id: 'help-send', label: '发给模型的内容' },
  { id: 'help-opening', label: '开场白' },
  { id: 'help-acquaintance', label: '相处相识经历' },
  { id: 'help-faq', label: '常见问题' },
];

function jump(id: string): void {
  const container = document.querySelector('.mneme-body');
  const target = document.getElementById(id);
  if (!container || !target) return;
  const top =
    target.getBoundingClientRect().top -
    container.getBoundingClientRect().top +
    container.scrollTop -
    8;
  container.scrollTo({ top, behavior: 'smooth' });
}
```

- [ ] **Step 3: 样式**

```css
.mneme-help-layout {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.mneme-help-toc {
  position: sticky;
  top: 0;
  flex: 0 0 96px;
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: calc(100vh - 140px);
  overflow: auto;
}

.mneme-help-toc-link {
  padding: 3px 4px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: inherit;
  text-align: left;
  font-size: 12px;
  opacity: 0.7;
  cursor: pointer;
}

.mneme-help-toc-link:hover {
  opacity: 1;
  color: var(--mneme-accent, #b08d57);
  background: rgba(255, 255, 255, 0.06);
}

.mneme-help-content {
  flex: 1;
  min-width: 0;
}
```

- [ ] **Step 4: 修正过时文案**

HelpPanel 副 API 段落里的「Hermes（跟随）」改为：

```
以及「Hermes API 列表」——在下方「新建」里选「酒馆连接配置」，
下拉会列出 Hermes API 管理里的全部配置，选中后可直接切换模型。
```

- [ ] **Step 5: 检查点**  
Run: `npm run typecheck`、`npm run build`。

---

### Task 4: 版本、文档与安装

**Files:** Modify `README.md`、`manifest.json`、`package.json`、`package-lock.json`

- [ ] **Step 1: README**

- 羁绊：开启「生成第一条记忆时解析羁绊」后，第一条记忆落账时会补全缺失羁绊；
- 世界书：`Mneme·羁绊` 替代 `Mneme·角色印象`，包含好感、印象、相处总述与最近事件；
- 帮助页左侧目录。

- [ ] **Step 2: 版本**

`manifest.json` 的 `version` 改为 `1.2.3`，`js`/`css` 的 `?ver=` 改为 `1.2.3-1`。  
`package.json` 与 `package-lock.json` 的两处 `version` 改为 `1.2.3`。

- [ ] **Step 3: 全量验收与安装**

Run: `npm test`、`npm run typecheck`、`npm run build`、`node scripts/install.mjs`

**不要提交。**
