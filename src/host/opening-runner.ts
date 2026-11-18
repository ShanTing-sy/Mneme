import { applyOpeningDelta } from '../core/reduce.ts';
import { parseDelta } from '../core/parse.ts';
import { buildOpeningSummaryMessages } from '../core/opening-request.ts';
import { getActiveSecondaryApi } from '../core/presets.ts';
import { getCtx } from './context.ts';
import { callSecondaryApi } from './secondary-api.ts';
import { ensureStateForChat, commitState, flushState } from '../store/chat-state.ts';
import { readSettings } from '../store/ui-settings.ts';
import { panelState } from '../ui/panel-state.ts';
import { scheduleWorldbookSync } from './worldbook-sync.ts';

const REFINE_DELAY = 2000;

let timer: ReturnType<typeof setTimeout> | null = null;
let running = false;
let notifyRefresh: (() => void) | null = null;
const failedHashes = new Set<string>();

export function setOpeningRefreshHandler(handler: () => void): void {
  notifyRefresh = handler;
}

export function resetOpeningRunner(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  failedHashes.clear();
  panelState.openingStage = '';
  panelState.openingError = '';
}

export function retryOpeningRefine(): void {
  failedHashes.clear();
  panelState.openingError = '';
  scheduleOpeningRefine(true);
}

export function scheduleOpeningRefine(immediate = false): void {
  const settings = readSettings();
  if (!settings.enabled || settings.aiSource !== 'secondary') return;

  if (timer) {
    clearTimeout(timer);
    timer = null;
  }

  if (immediate) {
    void runOpeningRefine();
    return;
  }

  timer = setTimeout(() => {
    timer = null;
    void runOpeningRefine();
  }, REFINE_DELAY);
}

export async function runOpeningRefine(): Promise<void> {
  if (running) return;

  const ctx = getCtx();
  if (!ctx) return;

  const settings = readSettings();
  if (!settings.enabled || settings.aiSource !== 'secondary') return;

  const state = ensureStateForChat();
  const opening = state?.opening;
  if (!state || !opening || !opening.text.trim() || opening.summary) return;
  if (failedHashes.has(opening.mesHash)) return;

  const api = getActiveSecondaryApi(settings);
  if (!api) return;

  const chatId = ctx.chatId ?? null;
  const hash = opening.mesHash;
  running = true;
  panelState.openingStage = `${api.name} · 提炼开场白`;
  panelState.openingError = '';

  try {
    const raw = await callSecondaryApi(api, buildOpeningSummaryMessages(opening.text));

    if ((getCtx()?.chatId ?? null) !== chatId) return;

    const latest = ensureStateForChat();
    if (!latest?.opening || latest.opening.mesHash !== hash) return;

    const parsed = parseDelta(raw);
    if (!parsed.ok || !parsed.delta) {
      failedHashes.add(hash);
      panelState.openingError = `开场提炼失败：${parsed.reason ?? '未返回记忆块'}`;
      return;
    }

    const result = applyOpeningDelta(latest, parsed.delta, {
      messageId: latest.opening.messageId,
      swipeId: latest.opening.swipeId,
      mesHash: latest.opening.mesHash,
      volumeSize: settings.volumeSize,
    });

    if (result.state.opening) {
      result.state.opening.entryId = result.entry.id;
      result.state.opening.summary = result.entry.summary;
    }

    commitState(result.state);
    notifyRefresh?.();
    scheduleWorldbookSync(true);
    await flushState();
  } catch (error: any) {
    failedHashes.add(hash);
    panelState.openingError = `开场提炼失败：${String(error?.message ?? error)}`;
    console.warn('[Mneme] 开场白提炼失败', error);
  } finally {
    running = false;
    panelState.openingStage = '';
  }
}
