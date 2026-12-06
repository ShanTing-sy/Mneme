import { reactive } from 'vue';
import type { MnemeState } from '../core/types.ts';
import { migrateState } from '../core/migrate.ts';
import { getCtx } from '../host/context.ts';

export const store = reactive<{ state: MnemeState | null; status: string }>({
  state: null,
  status: 'empty',
});

const MIRROR_PREFIX = 'mneme.state.v1:';
const MIRROR_LIMIT = 24;
/**
 * 只补回「刚刚丢失」的写入。
 * 如果镜像比聊天存档新太多，更可能是用户主动恢复了旧检查点/旧存档，
 * 这时不能拿镜像硬盖回去。
 */
const MIRROR_RECENT_MS = 10 * 60 * 1000;

let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** 当前 store.state 对应的聊天；undefined 表示还没成功加载过。 */
let loadedChatKey: string | null | undefined = undefined;

/**
 * 宿主的 chat_metadata 是否已经装载完成。
 * 酒馆在切聊天时会先把 chat_metadata 置为 {}，随后再填入该聊天的存档；
 * 这个空窗期里如果按「空账本」处理并写回，会把尚未加载的旧存档覆盖掉。
 */
export function isChatMetadataReady(metadata: unknown): boolean {
  if (!metadata || typeof metadata !== 'object') return false;
  const obj = metadata as Record<string, unknown>;
  if (obj.mneme !== undefined) return true;
  // 真实酒馆加载完聊天后至少有 integrity；空对象只会在切换途中出现。
  return Object.keys(obj).length > 0;
}

function mirrorStorage(): Storage | null {
  try {
    const candidate = (globalThis as any).localStorage;
    if (!candidate || typeof candidate.getItem !== 'function') return null;
    return candidate as Storage;
  } catch {
    return null;
  }
}

/** 每场聊天一个稳定的键：角色头像（而非数组下标）或群组 id + 聊天文件名。 */
export function chatStorageKey(ctx: any): string {
  if (!ctx) return '';
  const chatId = String(ctx.chatId ?? '').trim();
  if (!chatId) return '';
  const owner = ctx.groupId
    ? `g:${ctx.groupId}`
    : `c:${
        ctx.characters?.[ctx.characterId]?.avatar ?? ctx.characterId ?? 'unknown'
      }`;
  return `${MIRROR_PREFIX}${owner}:${chatId}`;
}

export function currentChatKey(): string {
  return chatStorageKey(getCtx());
}

function pruneMirrors(ls: Storage, keep = MIRROR_LIMIT): void {
  const keys: string[] = [];
  for (let index = 0; index < ls.length; index += 1) {
    const key = ls.key(index);
    if (key && key.startsWith(MIRROR_PREFIX)) keys.push(key);
  }
  // 没超过上限时不做任何解析，避免每次提交都遍历/解析全部镜像。
  if (keys.length <= keep) return;

  const entries = keys.map((key) => {
    let savedAt = 0;
    try {
      const raw = ls.getItem(key);
      savedAt = Number(JSON.parse(raw ?? '{}')?.savedAt) || 0;
    } catch {
      savedAt = 0;
    }
    return { key, savedAt };
  });
  entries.sort((a, b) => a.savedAt - b.savedAt);
  for (const item of entries.slice(0, entries.length - keep)) {
    try {
      ls.removeItem(item.key);
    } catch {
      // ignore
    }
  }
}

function writeChatMirror(key: string, state: MnemeState): void {
  if (!key) return;
  const ls = mirrorStorage();
  if (!ls) return;
  const payload = JSON.stringify({ savedAt: Date.now(), state });
  try {
    ls.setItem(key, payload);
    pruneMirrors(ls);
  } catch {
    // 配额不足时先清掉一部分旧镜像再重试一次
    try {
      pruneMirrors(ls, Math.max(4, Math.floor(MIRROR_LIMIT / 3)));
      ls.setItem(key, payload);
    } catch {
      // 仍然写不进去就放弃镜像，聊天存档仍是主数据源
    }
  }
}

/** 读取本地镜像；存档结构不可用时返回 null。 */
export function readChatMirror(key: string): MnemeState | null {
  if (!key) return null;
  const ls = mirrorStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(key);
    if (!raw) return null;
    const entry = JSON.parse(raw);
    const result = migrateState(entry?.state);
    if (result.status === 'failed' || result.status === 'empty') return null;
    return result.state;
  } catch {
    return null;
  }
}

export function clearChatMirror(key = ''): void {
  const ls = mirrorStorage();
  if (!ls) return;
  try {
    if (key) {
      ls.removeItem(key);
      return;
    }
    for (let index = ls.length - 1; index >= 0; index -= 1) {
      const name = ls.key(index);
      if (name && name.startsWith(MIRROR_PREFIX)) ls.removeItem(name);
    }
  } catch {
    // ignore
  }
}

/**
 * 从聊天元数据加载账本。
 * - 元数据尚未装载：返回 null，并且不锁定 chatId，等下一个事件重试；
 * - 存档缺失/损坏：回退到本地镜像，并顺手把镜像写回聊天存档；
 * - 存档比镜像旧（保存被旧快照覆盖）：同样用镜像恢复。
 */
export function loadFromChat(): MnemeState | null {
  const ctx = getCtx();
  if (!ctx || !ctx.chatMetadata) {
    loadedChatKey = undefined;
    store.state = null;
    store.status = 'no-chat';
    return null;
  }

  if (!isChatMetadataReady(ctx.chatMetadata)) {
    loadedChatKey = undefined;
    store.state = null;
    store.status = 'loading';
    return null;
  }

  loadedChatKey = ctx.chatId ?? null;

  const raw = ctx.chatMetadata.mneme;
  const result = migrateState(raw);

  if (result.status === 'failed' && raw) {
    try {
      ctx.chatMetadata.mneme_backup = raw;
    } catch (error) {
      console.warn('[Mneme] backup failed', error);
    }
  }

  const key = chatStorageKey(ctx);
  const mirrored = readChatMirror(key);
  let state = result.state;
  let status: string = result.status;
  let recovered = false;

  if (raw === undefined || result.status === 'failed') {
    if (mirrored) {
      state = mirrored;
      status = 'recovered';
      recovered = true;
    }
  } else if (mirrored) {
    const mirroredAt = Number(mirrored.updatedAt) || 0;
    const chatAt = Number((raw as any)?.updatedAt) || 0;
    // 存档本身没有时间戳（旧版本写入）时不做“新旧”判断：
    // 无法区分「保存丢了一次」和「用户回滚了旧检查点」。
    if (
      chatAt > 0 &&
      mirroredAt > chatAt &&
      mirroredAt - chatAt <= MIRROR_RECENT_MS
    ) {
      state = mirrored;
      status = 'recovered';
      recovered = true;
    }
  }

  store.state = state;
  store.status = status;

  if (recovered) {
    try {
      ctx.chatMetadata.mneme = JSON.parse(JSON.stringify(state));
    } catch (error) {
      console.warn('[Mneme] 写回镜像失败', error);
    }
    console.info('[Mneme] 已从本地镜像恢复这一聊天的记忆');
    try {
      void ctx.saveMetadata?.();
    } catch (error) {
      console.warn('[Mneme] 恢复后保存失败', error);
    }
  } else if (key) {
    // 主存档正常时同步镜像，避免镜像与聊天存档漂移。
    writeChatMirror(key, state);
  }

  return state;
}

/** 当前聊天变了就重载，防止切角色/切聊天后沿用上一份记忆。 */
export function ensureStateForChat(): MnemeState | null {
  const ctx = getCtx();
  const chatId = ctx?.chatId ?? null;
  if (loadedChatKey === undefined || chatId !== loadedChatKey) {
    return loadFromChat();
  }
  return store.state;
}

export function commitState(next: MnemeState): void {
  const ctx = getCtx();
  if (!ctx || !ctx.chatMetadata) return;
  if (!isChatMetadataReady(ctx.chatMetadata)) {
    // 宁可不写，也不能把空账本写进还在加载的聊天存档。
    console.warn('[Mneme] 聊天元数据尚未加载，已取消这次写入');
    return;
  }

  const stamped: MnemeState = { ...next, updatedAt: Date.now() };
  store.state = stamped;
  ctx.chatMetadata.mneme = JSON.parse(JSON.stringify(stamped));

  const key = chatStorageKey(ctx);
  if (key) writeChatMirror(key, stamped);

  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      void ctx.saveMetadata?.();
    } catch (error) {
      console.warn('[Mneme] save failed', error);
    }
  }, 400);
}

export async function flushState(): Promise<void> {
  if (!saveTimer) return;
  clearTimeout(saveTimer);
  saveTimer = null;
  const ctx = getCtx();
  try {
    await ctx?.saveMetadata?.();
  } catch (error) {
    console.warn('[Mneme] save failed', error);
  }
}
