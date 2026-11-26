# Mneme 聊天世界书自动绑定 实现计划

**Goal:** 世界书模式下打开聊天自动把 Mneme 聊天世界书绑定到 `chatMetadata.world_info`，并记住/恢复原聊天世界书。

**Tech Stack:** TypeScript、Vue 3、Vite、Node `node:test`。

## Global Constraints

- 禁止 `git commit` / `git push`。
- 禁止新增依赖。
- 只绑定聊天世界书，不动角色卡世界书。
- 命令在 `D:\AIRP\酒馆\插件\Mneme` 下执行。

---

### Task 1: 纯绑定/解绑决策

**Files:** Modify `src/core/worldbook.ts`；Test `tests/worldbook.test.ts`

- [x] 新增 `CHAT_PREVIOUS_WORLD_KEY = 'mneme_previous_world'`。
- [x] 新增 `planChatBinding`：总是绑定 `bookName`，原值非 Mneme 书时记入 previous。
- [x] 新增 `planChatUnbinding`：当前是 Mneme 书时还原 previous。
- [x] 测试四种绑定情况与三种解绑情况。

### Task 2: 宿主自动绑定与恢复

**Files:** Modify `src/host/worldbook-sync.ts`、`src/ui/panel-state.ts`

- [x] `syncOnce` 总是写 `chatMetadata.world_info = bookName`，并维护 `mneme_previous_world`。
- [x] `ensureWorldbookOffForCurrentChat` 切回提示词时恢复原书。
- [x] `deactivateInternal(true)` 解除绑定时恢复原书。
- [x] `panelState.worldbookPrevious` 新增并在重置时清空。

### Task 3: 设置页文案与按钮

**Files:** Modify `src/ui/components/SettingsPanel.vue`

- [x] 文案改为「打开聊天自动绑定为该聊天的世界书；原书解除绑定但保留」。
- [x] 显示原聊天世界书；按钮改为「恢复原世界书 / 解除绑定」。
- [x] 移除「替换绑定」按钮与冲突警告。

### Task 4: 版本、文档与安装

**Files:** Modify `README.md`、`src/ui/components/HelpPanel.vue`、`manifest.json`、`package.json`、`package-lock.json`

- [x] 帮助页世界书段落说明自动绑定与恢复。
- [x] README 增加自动绑定说明。
- [x] 版本 `1.2.3`，缓存 `?ver=1.2.3-1`。
- [x] `npm test`（148 项）、`npm run typecheck`、`npm run build` 通过。
- [x] `node scripts/install.mjs` 安装。

**不要提交。**
