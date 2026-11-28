import type { Volume } from '../core/types.ts';
import { cloneData } from '../core/clone.ts';
import { getActiveSecondaryApi, resolveRecapPrompt } from '../core/presets.ts';
import { buildRecapMessages, normalizeRecapText } from '../core/recap-request.ts';
import { getCtx } from './context.ts';
import { callSecondaryApi } from './secondary-api.ts';
import { commitState, ensureStateForChat, flushState } from '../store/chat-state.ts';
import { readSettings } from '../store/ui-settings.ts';
import { panelState } from '../ui/panel-state.ts';
import { refreshInjection } from './events.ts';
import { scheduleWorldbookSync } from './worldbook-sync.ts';

/** 重新归档只能用副 API；没有可用配置时按钮应禁用。 */
export function canRearchive(): boolean {
  return getActiveSecondaryApi(readSettings()) !== null;
}

function retentionVolume(index: number): Volume | null {
  const state = ensureStateForChat();
  if (!state) return null;
  const archived = state.retention.find((volume) => volume.index === index);
  if (archived) return archived;
  // 迁移前手工构造的旧数据可能没有留存档案，退回已封卷宗本身。
  return state.volumes.find((volume) => volume.index === index) ?? null;
}

export async function rearchiveVolume(index: number): Promise<boolean> {
  const ctx = getCtx();
  if (!ctx) return false;

  const settings = readSettings();
  const api = getActiveSecondaryApi(settings);
  if (!api) {
    panelState.rearchiveError = '没有可用的副 API，无法重新归档。';
    return false;
  }

  const source = retentionVolume(index);
  const state = ensureStateForChat();
  if (!source || !state) {
    panelState.rearchiveError = '找不到这一卷的留存档案。';
    return false;
  }
  const chatId = String(ctx.chatId ?? '');

  panelState.rearchiveRunning = true;
  panelState.rearchiveIndex = index;
  panelState.rearchiveError = '';
  panelState.rearchiveStage = `${api.name} · 第 ${index} 卷`;

  try {
    const messages = buildRecapMessages(source, source.entries, resolveRecapPrompt(settings));
    const raw = await callSecondaryApi(api, messages, { maxTokens: 800 });
    const recap = normalizeRecapText(raw);
    if (!recap) throw new Error('副 API 没有返回可用的复盘正文。');

    const latestCtx = getCtx();
    if (!latestCtx || String(latestCtx.chatId ?? '') !== chatId) {
      throw new Error('聊天已切换，已取消写入。');
    }

    const latest = ensureStateForChat();
    if (!latest) return false;

    const next = cloneData(latest);
    const volume = next.volumes.find((item) => item.index === index);
    if (!volume) throw new Error('目标卷宗已不存在。');

    volume.recap = recap;
    volume.auto = false;

    const archived = next.retention.find((item) => item.index === index);
    if (archived) {
      archived.recap = recap;
      archived.auto = false;
    }

    commitState(next);
    refreshInjection();
    scheduleWorldbookSync(true);
    await flushState();
    return true;
  } catch (error: any) {
    panelState.rearchiveError = String(error?.message ?? error);
    console.warn('[Mneme] 重新归档失败', error);
    return false;
  } finally {
    panelState.rearchiveRunning = false;
    panelState.rearchiveIndex = null;
    panelState.rearchiveStage = '';
  }
}
