import type { Delta } from '../core/types.ts';
import { parseDelta, rawSummary } from '../core/parse.ts';
import { hashText } from '../core/hash.ts';
import { stripDelta } from '../core/strip.ts';
import { applyDelta } from '../core/reduce.ts';
import { buildSummaryMessages, trimConversation, type ConversationLine } from '../core/summary-request.ts';
import {
  isFloorCovered,
  locateFloorVolume,
  placeBackfilledEntry,
} from '../core/floors.ts';
import { getActiveSecondaryApi, resolvePromptForApi } from '../core/presets.ts';
import { getCtx } from './context.ts';
import {
  ensureStateForChat,
  commitState,
  flushState,
  chatStorageKey,
} from '../store/chat-state.ts';
import { readSettings } from '../store/ui-settings.ts';
import { panelState } from '../ui/panel-state.ts';
import { setWandDot } from './wand.ts';
import { callSecondaryApi } from './secondary-api.ts';
import { scheduleWorldbookSync } from './worldbook-sync.ts';
import { maybeScheduleBondsOnFirstMemory } from './init-parse.ts';

interface QueueItem {
  messageId: number;
  swipeId: number;
  text: string;
  mode: 'auto' | 'backfill';
}

let queue: QueueItem[] = [];
let running = false;
let abortController: AbortController | null = null;
let notifyRefresh: (() => void) | null = null;

export function setSummaryRefreshHandler(handler: () => void): void {
  notifyRefresh = handler;
}

export function enqueueSecondarySummary(
  messageId: number,
  text: string,
  options: { mode?: 'auto' | 'backfill' } = {},
): void {
  const body = String(text ?? '').trim();
  if (!body) return;
  const mode = options.mode === 'backfill' ? 'backfill' : 'auto';

  const state = ensureStateForChat();
  if (!state) return;
  if (mode === 'backfill' && isFloorCovered(state, messageId)) return;

  const ctx = getCtx();
  const message = ctx?.chat?.[messageId];
  const swipeId = Number.isInteger(message?.swipe_id) ? Number(message.swipe_id) : 0;
  const hash = hashText(stripDelta(body).text);

  // 同一条消息同一 swipe 已经有对应摘要，不重复烧 API
  if (
    state.entries.some(
      (entry) =>
        entry.messageId === messageId && entry.swipeId === swipeId && entry.mesHash === hash,
    )
  ) {
    return;
  }

  if (
    queue.some(
      (item) =>
        item.messageId === messageId && item.swipeId === swipeId && item.text === body,
    )
  ) {
    return;
  }

  queue.push({ messageId, swipeId, text: body, mode });
  panelState.summaryQueue = queue.length;
  void pump();
}

function buildConversation(messageId: number): ConversationLine[] {
  const ctx = getCtx();
  const chat = Array.isArray(ctx?.chat) ? ctx.chat : [];
  const lines: ConversationLine[] = [];

  for (let index = 0; index <= messageId && index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_system) continue;
    // 副 API 也不该看到聊天里的原始记忆块
    const text = stripDelta(String(message.mes ?? '')).text.trim();
    if (!text) continue;
    lines.push({ role: message.is_user ? 'user' : 'assistant', text });
  }

  return trimConversation(lines);
}

async function pump(): Promise<void> {
  if (running) return;
  running = true;

  try {
    while (queue.length > 0) {
      const item = queue.shift()!;
      panelState.summaryQueue = queue.length;

      const ctx = getCtx();
      if (!ctx) continue;

      const settings = readSettings();
      if (!settings.enabled || settings.aiSource !== 'secondary') continue;

      const state = ensureStateForChat();
      if (!state) continue;
      const chatKey = chatStorageKey(ctx);

      const message = ctx.chat?.[item.messageId];
      if (!message || message.is_user) continue;
      const backfill = item.mode === 'backfill';
      const placement = locateFloorVolume(state, item.messageId);
      const placeByFloor = backfill || placement.kind === 'volume';
      const allowSeal = !placeByFloor;

      const currentText = String(message.mes ?? '').trim();
      if (currentText !== item.text) continue;

      const api = getActiveSecondaryApi(settings);
      if (!api) {
        panelState.summaryError = '没有可用的副 API，请先在副 API 面板启用并选择一条配置。';
        continue;
      }

      panelState.summaryRunning = true;
      panelState.summaryError = '';
      panelState.summaryStage = `${api.name} · 第 ${item.messageId + 1} 楼`;
      const controller = new AbortController();
      abortController = controller;

      try {
        const promptText = resolvePromptForApi(settings, api);
        const messages = buildSummaryMessages(
          state,
          settings,
          promptText,
          buildConversation(item.messageId),
          {
            targetMessageId: item.messageId,
            allowSeal,
          },
        );
        const raw = await callSecondaryApi(api, messages, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) break;

        // 请求期间可能切了聊天：绝不能把旧聊天的摘要写进新聊天。
        if (chatStorageKey(getCtx()) !== chatKey) break;

        // 请求期间消息可能被删除或编辑，落账前再校验一次
        const latestMessage = ctx.chat?.[item.messageId];
        if (!latestMessage || String(latestMessage.mes ?? '').trim() !== item.text) continue;
        const latestState = ensureStateForChat();
        if (!latestState) continue;

        const parsed = parseDelta(raw);
        const delta: Delta =
          parsed.ok && parsed.delta
            ? parsed.delta
            : {
                summary: `（副 API 原始记录）${rawSummary(raw)}`,
                importance: 'normal',
              };

        const result = applyDelta(latestState, delta, {
          messageId: item.messageId,
          swipeId: item.swipeId,
          mesHash: hashText(stripDelta(item.text).text),
          volumeSize: settings.volumeSize,
          allowSeal,
        });

        if (!result.sealed) {
          placeBackfilledEntry(result.state, result.entry.id, settings.volumeSize);
          if (result.state.stats.sealedVolumes > latestState.stats.sealedVolumes) {
            panelState.lastSealed = result.state.stats.sealedVolumes;
            setWandDot(true);
            panelState.ballDot = true;
          }
        }

        if (!parsed.ok) {
          result.entry.source = 'raw';
          panelState.raw += 1;
          panelState.missing += 1;
          setWandDot(true);
          panelState.ballDot = true;
        }

        if (result.sealed) {
          panelState.lastSealed = result.sealed.index;
          setWandDot(true);
          panelState.ballDot = true;
        }

        commitState(result.state);
        if (item.mode === 'auto') {
          maybeScheduleBondsOnFirstMemory(latestState, settings);
        }
        notifyRefresh?.();
        scheduleWorldbookSync(true);
        await flushState();
      } catch (error: any) {
        if (controller.signal.aborted) break;
        panelState.missing += 1;
        panelState.summaryError = String(error?.message ?? error);
        setWandDot(true);
        panelState.ballDot = true;
        console.warn('[Mneme] 副 API 摘要失败', error);
      } finally {
        abortController = null;
        panelState.summaryRunning = false;
        panelState.summaryStage = '';
      }
    }
  } finally {
    running = false;
    panelState.summaryRunning = false;
    panelState.summaryStage = '';
    panelState.summaryQueue = queue.length;
  }
}

export function abortSecondarySummary(): void {
  queue = [];
  panelState.summaryQueue = 0;
  panelState.summaryRunning = false;
  panelState.summaryStage = '';
  panelState.summaryError = '';
  try {
    abortController?.abort();
  } catch {
    // ignore
  }
  abortController = null;
}

export function getQueuedSummaryCount(): number {
  return queue.length + (running ? 1 : 0);
}
