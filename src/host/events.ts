import type { Delta } from '../core/types.ts';
import { parseDelta, rawSummary } from '../core/parse.ts';
import { stripDelta } from '../core/strip.ts';
import { hashText } from '../core/hash.ts';
import { applyDelta, removeEntry } from '../core/reduce.ts';
import { captureOpening } from '../core/opening.ts';
import { reconcileState } from '../core/reconcile.ts';
import { buildInjection } from '../core/inject.ts';
import { stripPromptDeltas, trimGenerateData } from '../core/trim-context.ts';
import { getCtx } from './context.ts';
import {
  store,
  loadFromChat,
  ensureStateForChat,
  commitState,
  flushState,
  isChatMetadataReady,
} from '../store/chat-state.ts';
import { readSettings, reloadSettings } from '../store/ui-settings.ts';
import { cloneData } from '../core/clone.ts';
import { hasReadySecondaryApi } from './hermes.ts';
import { panelState } from '../ui/panel-state.ts';
import { setWandDot } from './wand.ts';
import {
  maybeScheduleBondsOnFirstMemory,
  scheduleInitParse,
} from './init-parse.ts';
import {
  resetOpeningRunner,
  scheduleOpeningRefine,
  setOpeningRefreshHandler,
} from './opening-runner.ts';
import {
  abortSecondarySummary,
  enqueueSecondarySummary,
  setSummaryRefreshHandler,
} from './summary-runner.ts';
import {
  deactivateWorldbook,
  ensureWorldbookOffForCurrentChat,
  resetWorldbookForChat,
  scheduleWorldbookSync,
} from './worldbook-sync.ts';

let registered = false;

export function initHost(retries = 40): void {
  const ctx = getCtx();
  if (!ctx) {
    if (retries > 0) setTimeout(() => initHost(retries - 1), 250);
    return;
  }
  if (registered) return;
  registered = true;

  const events = ctx.eventTypes;
  ctx.eventSource.on(events.MESSAGE_RECEIVED, (id: number, type: string) => {
    void onMessageReceived(id, type);
  });
  ctx.eventSource.on(events.MESSAGE_EDITED, (id: number) => {
    void onMessageEdited(id);
  });
  ctx.eventSource.on(events.MESSAGE_DELETED, () => {
    void onMessageDeleted();
  });
  if (events.MESSAGE_SWIPED) {
    ctx.eventSource.on(events.MESSAGE_SWIPED, (id: number) => {
      const state = ensureStateForChat();
      if (state?.opening && id === state.opening.messageId) {
        captureOpeningForChat();
        return;
      }
      const settings = readSettings();
      if (
        settings.enabled &&
        settings.aiSource === 'secondary' &&
        hasReadySecondaryApi(settings)
      ) {
        // 切到的那条 swipe 如果带主模型记忆块，同样从正文里清掉
        stripMainBlock(id, ctx.chat?.[id]);
      }
    });
  }
  ctx.eventSource.on(events.CHAT_CHANGED, () => {
    void onChatChanged();
  });
  ctx.eventSource.on(events.GENERATION_STARTED, () => {
    refreshInjection();
  });
  ctx.eventSource.on(events.GENERATE_AFTER_DATA, (data: any) => {
    const settings = readSettings();
    if (!settings.enabled) return;
    // 只处理发给模型的内容：聊天记录本身不动
    const stripped = stripPromptDeltas(data);
    const removed = trimGenerateData(data, settings.keepRecentTurns);
    panelState.trimmedLast = removed;
    panelState.trimmedAt = Date.now();
    if (settings.debug) {
      console.info(
        '[Mneme] after data',
        JSON.stringify({
          isArray: Array.isArray(data?.prompt),
          length: Array.isArray(data?.prompt) ? data.prompt.length : null,
          stripped,
          removed,
        }),
      );
    }
  });
  if (events.GENERATION_STOPPED) {
    ctx.eventSource.on(events.GENERATION_STOPPED, () => {
      abortSecondarySummary();
    });
  }

  setSummaryRefreshHandler(() => refreshInjection());
  setOpeningRefreshHandler(() => refreshInjection());
  reloadSettings();
  loadFromChat();
  refreshInjection();
  scheduleInitParse();
}

export function refreshInjection(): void {
  const ctx = getCtx();
  if (!ctx) return;

  // 页面加载时没有聊天会导致 state 为 null；切角色后也不一定补发 CHAT_CHANGED
  ensureStateForChat();
  // 聊天元数据还没加载时，绝对不能采集开场白：
  // 那会把空账本写回聊天，覆盖掉尚未加载的旧存档。
  if (isChatMetadataReady(ctx.chatMetadata)) captureOpeningForChat();

  const settings = readSettings();
  const includeInstruction =
    settings.aiSource !== 'secondary' || !hasReadySecondaryApi(settings);

  if (!settings.enabled || !store.state) {
    abortSecondarySummary();
    try {
      ctx.setExtensionPrompt('mneme', '', 1, 1, false, 0);
    } catch (error) {
      console.warn('[Mneme] clear injection failed', error);
    }
    if (!settings.enabled) {
      if (panelState.worldbookActive) void deactivateWorldbook();
      else void ensureWorldbookOffForCurrentChat();
    }
    return;
  }

  const text = buildInjection(
    store.state,
    settings,
    {
      userName: ctx.name1 || 'user',
      charName: ctx.characters?.[ctx.characterId]?.name || 'char',
    },
    { includeInstruction },
  );

  if (settings.debug) {
    console.info(
      '[Mneme] refresh',
      JSON.stringify({
        enabled: settings.enabled,
        hasState: !!store.state,
        length: text.length,
        keepRecentTurns: settings.keepRecentTurns,
        injectionMode: settings.injectionMode,
        aiSource: settings.aiSource,
        includeInstruction,
      }),
    );
  }

  if (settings.injectionMode === 'worldbook') {
    // 世界书尚未就绪时先用扩展提示词兜底，成功后由同步器清空
    try {
      ctx.setExtensionPrompt(
        'mneme',
        panelState.worldbookReady ? '' : text,
        1,
        1,
        false,
        0,
      );
    } catch (error) {
      console.warn('[Mneme] inject fallback failed', error);
    }
    scheduleWorldbookSync();
    return;
  }

  try {
    ctx.setExtensionPrompt('mneme', text, 1, 1, false, 0);
  } catch (error) {
    console.warn('[Mneme] inject failed', error);
  }
  if (panelState.worldbookActive) {
    void deactivateWorldbook();
  } else {
    void ensureWorldbookOffForCurrentChat();
  }
}

/**
 * 副 API 模式：主模型不该写 MNEME 块。
 * 如果写了，就从 mes 与当前 swipe 里删掉，重绘并保存，返回清理后的正文。
 */
function stripMainBlock(messageId: number, message: any): string {
  const original = String(message?.mes ?? '');
  if (!message || !original) return original;

  const parsed = parseDelta(original);
  if (!parsed.block) return original;

  const stripped = stripDelta(original).text;
  message.mes = stripped;

  const swipeId = Number.isInteger(message.swipe_id) ? Number(message.swipe_id) : 0;
  if (
    Array.isArray(message.swipes) &&
    swipeId >= 0 &&
    swipeId < message.swipes.length &&
    typeof message.swipes[swipeId] === 'string'
  ) {
    message.swipes[swipeId] = stripped;
  }

  const ctx = getCtx();
  try {
    ctx?.updateMessageBlock?.(messageId, message);
  } catch (error) {
    console.warn('[Mneme] 重绘消息失败', error);
  }
  try {
    void ctx?.saveChat?.();
  } catch (error) {
    console.warn('[Mneme] 保存清理后的消息失败', error);
  }
  return stripped;
}

/** 消息被编辑后，旧摘要可能不再对应；只更新指纹并标记过期。 */
async function markEntryStale(
  messageId: number,
  swipeId: number,
  text: string,
): Promise<void> {
  if (!store.state) return;
  const target = store.state.entries.find(
    (entry) => entry.messageId === messageId && entry.swipeId === swipeId,
  );
  if (!target) return;

  const next = cloneData(store.state);
  const entry = next.entries.find((item) => item.id === target.id);
  if (!entry) return;
  entry.mesHash = hashText(stripDelta(text).text);
  entry.stale = true;
  commitState(next);
  refreshInjection();
  scheduleWorldbookSync(true);
  await flushState();
}

export async function onMessageReceived(messageId: number, type: string): Promise<void> {
  const ctx = getCtx();
  if (!ctx || !ctx.chatMetadata) return;
  const state = ensureStateForChat();
  if (!state) return;

  // 角色开场白不是生成结果：只收录为记忆来源，不算「模型漏写记忆」
  if (type === 'first_message') {
    captureOpeningForChat();
    return;
  }
  if (type === 'command') return;

  const settings = readSettings();
  if (!settings.enabled) return;

  const message = ctx.chat?.[messageId];
  if (!message || message.is_user) return;

  // 副 API 模式始终由副 API 总结；主模型写的块只删除、不采信。
  if (settings.aiSource === 'secondary' && hasReadySecondaryApi(settings)) {
    const text = stripMainBlock(messageId, message);
    enqueueSecondarySummary(messageId, text);
    return;
  }

  const original = String(message.mes ?? '');
  const parsed = parseDelta(original);

  if (!parsed.ok && !parsed.block) {
    if (settings.showMissingBadge) {
      panelState.missing += 1;
      setWandDot(true);
      panelState.ballDot = true;
    }
    return;
  }

  // 只解析，不改写聊天正文：记忆块保留在聊天里，只在发给模型时剔除。
  const cleanText = stripDelta(original).text;
  const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;

  const delta: Delta =
    parsed.ok && parsed.delta
      ? parsed.delta
      : {
          summary: `（原始记录）${rawSummary(parsed.inner ?? original)}`,
          importance: 'normal',
        };

  const result = applyDelta(state, delta, {
    messageId,
    swipeId,
    mesHash: hashText(cleanText),
    volumeSize: settings.volumeSize,
  });

  if (!parsed.ok) {
    result.entry.source = 'raw';
    panelState.raw += 1;
    setWandDot(true);
    panelState.ballDot = true;
  }

  if (result.sealed) {
    panelState.lastSealed = result.sealed.index;
    setWandDot(true);
    panelState.ballDot = true;
  }

  commitState(result.state);
  maybeScheduleBondsOnFirstMemory(state, settings);
  refreshInjection();
  scheduleWorldbookSync(true);
  await flushState();
}

export async function onMessageEdited(messageId: number): Promise<void> {
  const ctx = getCtx();
  if (!ctx || !store.state) return;

  const openingState = ensureStateForChat();
  if (openingState?.opening && messageId === openingState.opening.messageId) {
    captureOpeningForChat();
    return;
  }

  const message = ctx.chat?.[messageId];
  if (!message || message.is_user) return;

  const settings = readSettings();
  const swipeId = Number.isInteger(message.swipe_id) ? message.swipe_id : 0;

  // 副 API 模式：清掉主模型可能留下的块，并提示旧摘要可能过期。
  if (
    settings.enabled &&
    settings.aiSource === 'secondary' &&
    hasReadySecondaryApi(settings)
  ) {
    const text = stripMainBlock(messageId, message);
    await markEntryStale(messageId, swipeId, text);
    return;
  }

  const parsed = parseDelta(String(message.mes ?? ''));

  if (!parsed.ok || !parsed.delta) {
    // 编辑后没有记忆块：保留摘要，只更新指纹并标记 stale，避免之后被误删
    await markEntryStale(messageId, swipeId, String(message.mes ?? ''));
    return;
  }

  // 同样不改写聊天正文；只把「去掉记忆块后的正文」用于指纹
  const cleanText = stripDelta(String(message.mes ?? '')).text;
  const result = applyDelta(store.state, parsed.delta, {
    messageId,
    swipeId,
    mesHash: hashText(cleanText),
    volumeSize: settings.volumeSize,
  });

  commitState(result.state);
  refreshInjection();
  scheduleWorldbookSync(true);
  await flushState();
}

export async function onMessageDeleted(): Promise<void> {
  const ctx = getCtx();
  if (!ctx || !store.state) return;

  const result = reconcileState(store.state, ctx.chat ?? []);
  if (result.dropped.length === 0 && result.remapped === 0) return;

  commitState(result.state);
  refreshInjection();
  scheduleWorldbookSync(true);
  await flushState();
}

export async function onChatChanged(): Promise<void> {
  abortSecondarySummary();
  resetOpeningRunner();
  panelState.addMemoryOpen = false;
  resetWorldbookForChat();
  panelState.missing = 0;
  panelState.raw = 0;
  panelState.trimmedLast = 0;
  panelState.trimmedAt = 0;
  panelState.ballDot = false;
  panelState.rearchiveRunning = false;
  panelState.rearchiveIndex = null;
  panelState.rearchiveStage = '';
  panelState.rearchiveError = '';
  loadFromChat();
  captureOpeningForChat();
  refreshInjection();
  scheduleInitParse();
}

/** 收录当前聊天的开场白；文本变化时清掉旧开场条目。 */
export function captureOpeningForChat(): void {
  const ctx = getCtx();
  if (!ctx) return;
  // 切聊天的空窗期里 chat_metadata 会被置空；此时写入等于用空账本覆盖旧存档。
  if (!isChatMetadataReady(ctx.chatMetadata)) return;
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
