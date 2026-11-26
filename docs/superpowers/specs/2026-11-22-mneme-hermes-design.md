# Mneme · Hermes API 列表与模型切换 设计规格

- 版本：V1.2.2
- 日期：2026-11-22
- 开发目录：`D:\AIRP\酒馆\插件\Mneme`
- 目标安装位置：`D:\sl\SillyTavern\data\default-user\extensions\Mneme`

---

## 1. 背景

Hermessenge（下称 Hermes）的「API 管理」直接读取酒馆连接管理器里的全部配置：

- 列表：`extension_settings.connectionManager.profiles`
- 当前选中：`connectionManager.selectedProfile`
- 拉取到的模型缓存：`hermes_api_models`（profileId → 模型名数组）
- 收藏：`hermes_api_favorites`（profileId → 模型名数组）

Mneme 原来的「酒馆连接配置」来源走 `getSupportedProfiles()`，可能比 Hermes 少；模型只能手填覆盖，没有下拉。本轮把 Mneme 的该来源扩展到与 Hermes 同源的全量列表，并加入模型下拉。

## 2. 目标

- Mneme 的「酒馆连接配置」下拉列出 Hermes API 管理里的全部配置。
- 选中配置后，可直接从下拉切换模型；模型来源包括 Hermes 的收藏、Hermes 的拉取缓存、Mneme 自己拉取的结果、连接配置当前模型。
- 右上角 ⇄ 面板保留 Hermes 的插件说明与安装指南。
- 不新增来源类型；不复制 Hermes 的密钥。

## 3. 非目标

- 不跟随 Hermes 的「当前副 API」单一选择。
- 不复制 Hermes 的密钥或模型状态。
- 不新增依赖。
- 不自动提交代码。

---

## 4. 数据与读取

### 4.1 连接配置列表

`src/host/secondary-api.ts` 的 `listProfiles()`：

1. 优先读 `ctx.extensionSettings.connectionManager.profiles`（全量）；
2. 只有该列表为空时，才回退到 `ConnectionManagerRequestService.getSupportedProfiles()`；
3. 映射 `id / name / model / api-url`，过滤掉无 id 的项。

### 4.2 Hermes 模型缓存

`src/host/hermes.ts`：

```ts
export function getHermesStore(): Record<string, any> | null;
export function isHermesInstalled(): boolean;
export function readHermesModelCache(): Record<string, string[]>;
export function readHermesFavoriteModels(): Record<string, string[]>;
export function isSecondaryApiReady(api: SecondaryApiConfig | null): boolean;
export function hasReadySecondaryApi(settings: MnemeSettings): boolean;
```

- `isHermesInstalled`：存在 `hermes_brew` 或 DOM `#hermes_brew_menu_item`。
- `readHermesModelCache`：读 `extension_settings.hermes_api_models`。
- `readHermesFavoriteModels`：读 `extension_settings.hermes_api_favorites`。
- `isSecondaryApiReady`：profile 要求 `profileId` 非空；custom 要求地址与模型非空。

### 4.3 拉取模型

`src/host/secondary-api.ts` 新增：

```ts
export async function fetchProfileModels(profileId: string): Promise<string[]>;
```

- 找 `connectionManager.profiles` 中的配置；
- 向酒馆服务端 `/api/backends/chat-completions/status` 发 `chat_completion_source / secret_id / custom_url / 反向代理`；
- 解析 `data[].id`；失败抛出明确错误。

与 Hermes 的「拉取模型」同源，密钥由酒馆服务端解出，扩展不接触明文。

---

## 5. UI

### 5.1 副 API 编辑器的「酒馆连接配置」来源

- 连接配置下拉：`profiles`（全量）。
- 模型下拉：
  - 空选项「沿用连接配置」；
  - 选项 = 当前值 + 连接配置模型 + Hermes 收藏 + Hermes 缓存 + Mneme 本次拉取结果；
- 「拉取模型」按钮：调用 `fetchProfileModels`，结果写入 `draft.availableModels`。
- 切换连接配置时，默认把模型设为该配置的模型。

### 5.2 右上角 ⇄ 面板顶部

可折叠「Hermes 联动与安装」：

- 插件说明：Hermessenge 是运行时提示词注入框架（API 管理、防路由、动态调整、roll 优化、判定与悬浮球）。
- 状态：已检测到 / 未检测到 Hermes；「刷新状态与 API 列表」按钮会重读连接配置与 Hermes 模型缓存。
- 安装指南：
  1. 酒馆 → 扩展 → 安装扩展；
  2. 填 `https://github.com/ShanTing-sy/hermes-dynamic`；
  3. 安装后硬刷新 `Ctrl+Shift+R`；
  4. 在下方「新建」里选「酒馆连接配置」，下拉即 Hermes API 管理里的全部配置。
- 说明模型下拉会读取 Hermes 的拉取缓存。

### 5.3 兼容

旧版短暂的 `source: 'hermes'` 配置在 `normalizeSecondaryApi` 中迁移为 `profile`，用户重选一条连接配置即可。

---

## 6. 可用性判断

`events.ts`、`worldbook-sync.ts`、`ApiPanel.vue` 使用 `hasReadySecondaryApi`：

- 副 API 未就绪时，主模型重新自己写 MNEME 块；
- profile 缺 `profileId`、custom 缺地址或模型时不再被视为可用。

---

## 7. 测试

- `tests/profile-models.test.ts`：
  - `listProfiles` 读取 `connectionManager.profiles` 全量列表；
  - `fetchProfileModels` 请求酒馆服务端并解析模型。
- `tests/presets.test.ts`：旧 `hermes` 来源迁移为 `profile`。
- 现有测试保持通过。

## 8. 验收标准

- Mneme 的「酒馆连接配置」下拉列出 Hermes API 管理里的全部配置。
- 选中配置后可直接从模型下拉切换；Hermes 拉取过的模型无需再次拉取即可选。
- 「拉取模型」可用，失败有明确提示。
- 右上角 ⇄ 面板有 Hermes 插件说明与安装指南。
- `npm test`、`npm run typecheck`、`npm run build` 全部通过。
