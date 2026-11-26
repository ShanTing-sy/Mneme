# Mneme Hermes API 列表与模型切换 实现计划（修订版）

> 本计划最初设计为「跟随 Hermes 单一副 API」，实现后按用户反馈修订为「列出 Hermes 全部 API + 模型下拉」。以下为最终实际执行步骤。

**Goal:** Mneme 的「酒馆连接配置」来源列出 Hermes 的全部 API，并支持直接切换模型；⇄ 面板保留 Hermes 安装指南与插件说明。

**Architecture:** `listProfiles()` 改读 `connectionManager.profiles`；新增 `fetchProfileModels()` 走酒馆服务端拉模型；`host/hermes.ts` 读取 Hermes 的模型缓存与收藏；`ApiPanel` 加模型下拉与 Hermes 指南。

**Tech Stack:** TypeScript、Vue 3、Vite、Node `node:test`。

## Global Constraints

- 禁止 `git commit` / `git push`。
- 禁止新增依赖。
- 不复制 Hermes 密钥。
- 所有命令在 `D:\AIRP\酒馆\插件\Mneme` 下执行。

---

### Task 1: 全量连接配置与拉取模型

**Files:** Modify `src/host/secondary-api.ts`；Create `tests/profile-models.test.ts`

- [x] `listProfiles()` 优先读 `ctx.extensionSettings.connectionManager.profiles`，为空才回退 `getSupportedProfiles()`。
- [x] 新增 `fetchProfileModels(profileId)`：向 `/api/backends/chat-completions/status` 发送 `chat_completion_source / secret_id / custom_url / reverse_proxy`，解析 `data[].id`。
- [x] 测试：全量列表；拉取模型请求体与返回解析。

### Task 2: Hermes 模型缓存与就绪判断

**Files:** Modify `src/host/hermes.ts`；Modify `src/host/events.ts`、`src/host/worldbook-sync.ts`

- [x] `readHermesModelCache()` 读 `extension_settings.hermes_api_models`。
- [x] `readHermesFavoriteModels()` 读 `extension_settings.hermes_api_favorites`。
- [x] `isHermesInstalled()` 检查 `hermes_brew` 或 DOM `#hermes_brew_menu_item`。
- [x] `isSecondaryApiReady()`：profile 要求 profileId，custom 要求地址与模型。
- [x] 宿主侧 `hasReadySecondaryApi` 用于参考注入与副 API 回退。

### Task 3: 放弃单一跟随来源

**Files:** Modify `src/core/types.ts`、`src/core/presets.ts`、`src/host/secondary-api.ts`；Delete `src/core/hermes.ts`、`tests/hermes.test.ts`、`tests/hermes-call.test.ts`

- [x] 移除 `SecondaryApiSource = 'hermes'` 与调用分支。
- [x] `normalizeSecondaryApi` 将旧 `hermes` 迁移为 `profile`。
- [x] 更新 `tests/presets.test.ts` 为迁移用例。

### Task 4: ⇄ 面板模型下拉与 Hermes 指南

**Files:** Modify `src/ui/components/ApiPanel.vue`、`src/ui/styles.css`

- [x] 「连接配置」下拉使用全量 `profiles`。
- [x] 模型改为下拉：当前值 / 配置模型 / Hermes 收藏 / Hermes 缓存 / 本次拉取。
- [x] 「拉取模型」按钮调用 `fetchProfileModels`。
- [x] 切换连接配置时默认填入该配置模型。
- [x] 顶部 Hermes 指南：插件说明、安装 Git URL、硬刷新、状态检测、刷新按钮。
- [x] 列表来源标签恢复为「连接配置 / 自定义」。

### Task 5: 版本、文档与安装

**Files:** Modify `README.md`、`src/ui/components/HelpPanel.vue`、`manifest.json`、`package.json`、`package-lock.json`

- [x] README 描述 Hermes 全量 API 列表与模型下拉。
- [x] 帮助页说明三种副 API 来源。
- [x] 版本 `1.2.2`，缓存 `?ver=1.2.2-2`。
- [x] `npm test`（142 项）、`npm run typecheck`、`npm run build` 通过。
- [x] `node scripts/install.mjs` 安装。

**不要提交。**
