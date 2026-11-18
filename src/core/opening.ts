import type { MemoryEntry, MnemeState } from './types.ts';
import { cloneData } from './clone.ts';
import { hashText } from './hash.ts';
import { stripDelta } from './strip.ts';

export const OPENING_TEXT_LIMIT = 4000;
export const OPENING_INJECT_LIMIT = 800;

export interface OpeningChatMessage {
  mes?: unknown;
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

/** 找到聊天里的第一条角色开场白（跳过 system 与 user）。 */
export function findOpeningMessage(
  chat: OpeningChatMessage[],
): OpeningSource | null {
  if (!Array.isArray(chat)) return null;

  for (let index = 0; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_system || message.is_user) continue;

    // 指纹必须和 reconcile.ts 的算法一致：对 stripDelta 的结果原样哈希
    const stripped = stripDelta(String(message.mes ?? '')).text;
    const text = stripped.trim().slice(0, OPENING_TEXT_LIMIT);
    if (!text) continue;

    return {
      messageId: index,
      swipeId: Number.isInteger(message.swipe_id) ? Number(message.swipe_id) : 0,
      text,
      mesHash: hashText(stripped),
    };
  }

  return null;
}

/**
 * 把当前开场白写进 state。
 * 返回 null 表示没有开场白或与现有记录完全一致，调用方不需要写库。
 */
export function captureOpening(
  state: MnemeState,
  chat: OpeningChatMessage[],
  now = Date.now(),
): MnemeState | null {
  const source = findOpeningMessage(chat);
  if (!source) return null;

  const previous = state.opening;
  if (
    previous &&
    previous.mesHash === source.mesHash &&
    previous.swipeId === source.swipeId &&
    previous.text === source.text
  ) {
    return null;
  }

  const next = cloneData(state);
  next.opening = {
    messageId: source.messageId,
    swipeId: source.swipeId,
    mesHash: source.mesHash,
    text: source.text,
    summary: '',
    entryId: null,
    capturedAt: now,
  };
  return next;
}

/** 按 entryId 在未封卷条目与已封卷宗里找开场条目。 */
export function findOpeningEntry(state: MnemeState): MemoryEntry | null {
  const id = state.opening?.entryId;
  if (!id) return null;

  const active = state.entries.find((entry) => entry.id === id);
  if (active) return active;

  for (const volume of state.volumes) {
    const archived = volume.entries.find((entry) => entry.id === id);
    if (archived) return archived;
  }

  return null;
}

/**
 * 开场白最终注入文本：
 * 1. 已提炼条目（带时间地点前缀）；
 * 2. opening.summary；
 * 3. 原文截断。
 */
export function resolveOpeningText(state: MnemeState): string {
  const opening = state.opening;
  if (!opening) return '';

  const entry = findOpeningEntry(state);
  if (entry) {
    const meta = [entry.storyTime, entry.location].filter(Boolean).join('·');
    return `${meta ? `[${meta}] ` : ''}${entry.summary}`;
  }

  const summary = opening.summary.trim();
  if (summary) return summary;

  return opening.text.slice(0, OPENING_INJECT_LIMIT).trim();
}
