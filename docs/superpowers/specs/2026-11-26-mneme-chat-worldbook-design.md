# Mneme · 聊天世界书自动绑定 设计规格

- 版本：V1.2.3
- 日期：2026-11-26

## 1. 目标

在「世界书」注入模式下，打开某次聊天时，自动把 `Mneme·角色·聊天` 绑定为该聊天的世界书（`chatMetadata.world_info`），让 Tavern 打开聊天即加载；不绑定到角色卡世界书。

被替换掉的原聊天世界书记在聊天元数据 `mneme_previous_world` 里，切回「扩展提示词」或手动恢复时还原，文件不删除。

## 2. 纯函数

`src/core/worldbook.ts`：

```ts
export const CHAT_PREVIOUS_WORLD_KEY = 'mneme_previous_world';

export function planChatBinding(
  current: string,
  bookName: string,
  managedPrefix: string,
  existingPrevious = '',
): { worldInfo: string; previous: string };

export function planChatUnbinding(
  current: string,
  bookName: string,
  managedPrefix: string,
  existingPrevious = '',
): { worldInfo: string | null; previous: string };
```

- 绑定：总是返回 `worldInfo = bookName`；原值不是 Mneme 书时记入 previous，已是 Mneme 书时不记。
- 解绑：当前是 Mneme 书时还原 previous（没有则清空）；当前是用户自己的书时不动。

## 3. 宿主行为

`src/host/worldbook-sync.ts`：

- `syncOnce`：建好书后总是调用 `planChatBinding` 并写入 `chatMetadata.world_info`；写回 `mneme_previous_world`；`panelState.worldbookPrevious` 显示原书。
- `ensureWorldbookOffForCurrentChat`：切回提示词模式时，禁用 Mneme 条目并用 `planChatUnbinding` 恢复原聊天世界书。
- `deactivateInternal(true)`：停用/解除绑定时同样恢复原书。
- 自动绑定只在 `injectionMode === 'worldbook'` 时发生；「扩展提示词」模式不写世界书。

## 4. UI

设置 → 记忆注入：

- 文案：「世界书按当前聊天 + 角色自动创建，并在打开聊天时自动绑定为该聊天的世界书；原聊天世界书会被解除绑定（文件保留），切回扩展提示词时会恢复。」
- 世界书卡片显示绑定状态；若有原聊天世界书，显示「已自动替换原聊天世界书 X（文件保留，可恢复）」。
- 「恢复原世界书 / 解除绑定」按钮切换回提示词模式并解绑。
- 移除「替换绑定」按钮与冲突警告（现在始终自动绑定）。

## 5. 测试

- `tests/worldbook.test.ts`：`planChatBinding` 四种情况、`planChatUnbinding` 三种情况。
- 现有测试保持通过。

## 6. 验收

- 世界书模式下打开聊天，`chatMetadata.world_info` 自动指向 `Mneme·角色·聊天`。
- 原聊天世界书被替换时记入 `mneme_previous_world`；切回提示词模式后恢复。
- 角色卡绑定世界书不受影响。
- `npm test`、`npm run typecheck`、`npm run build` 通过。
