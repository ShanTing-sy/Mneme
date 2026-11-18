import type { MemoryEntry, MnemeSettings, MnemeState, SummaryMessage } from './types.ts';
import { buildRecordInstruction, renderEntryLine } from './inject.ts';
import { locateFloorVolume } from './floors.ts';
import { defaultSecondaryPreamble } from './presets.ts';

export interface ConversationLine {
  role: 'user' | 'assistant';
  text: string;
}

export interface SummaryRequestOptions {
  targetMessageId?: number;
  allowSeal?: boolean;
}

export const SUMMARY_CONTEXT_MESSAGES = 10;
export const SUMMARY_CONTEXT_CHARS = 12000;
export const SUMMARY_LINE_CHARS = 2000;

function floorKey(entry: MemoryEntry): number {
  return entry.messageId < 0 ? -1 : entry.messageId;
}

function collectRecent(
  state: MnemeState,
  targetMessageId?: number,
): { text: string; label: string } {
  let source: MemoryEntry[] = state.entries;
  let label = '当前卷已有记录';

  if (targetMessageId !== undefined) {
    const placement = locateFloorVolume(state, targetMessageId);
    if (placement.kind === 'volume') {
      source =
        state.volumes.find((volume) => volume.index === placement.volumeIndex)?.entries ?? [];
      label = '目标卷已有记录';
    }
  }

  const text = source
    .filter(
      (entry) =>
        targetMessageId === undefined ||
        entry.messageId < 0 ||
        entry.messageId < targetMessageId,
    )
    .slice()
    .sort((a, b) => floorKey(a) - floorKey(b))
    .slice(-10)
    .map((entry, index) => `${index + 1}. ${renderEntryLine(entry)}`)
    .join('\n');

  return { text, label };
}

function collectRecaps(state: MnemeState, targetMessageId?: number): string {
  let volumes = state.volumes;

  if (targetMessageId !== undefined) {
    const placement = locateFloorVolume(state, targetMessageId);
    if (placement.kind === 'volume') {
      volumes = volumes.filter((volume) => volume.index < placement.volumeIndex);
    }
  }

  return volumes
    .slice(-3)
    .map(
      (volume) =>
        `第${volume.index}卷·【${volume.title || '未命名'}】${
          volume.timeRange ? `【${volume.timeRange}】` : ''
        }${volume.recap}`,
    )
    .join('\n');
}

export function buildSummaryMessages(
  state: MnemeState,
  settings: MnemeSettings,
  promptText: string,
  conversation: ConversationLine[],
  options: SummaryRequestOptions = {},
): SummaryMessage[] {
  const instruction = buildRecordInstruction(state, settings, promptText, {
    allowSeal: options.allowSeal !== false,
  });
  const system = `${defaultSecondaryPreamble()}\n\n${instruction}`;

  const dialog = conversation
    .filter((line) => line.text.trim())
    .map((line) => `${line.role === 'user' ? '用户' : '角色'}：${line.text.trim()}`)
    .join('\n');

  const recent = collectRecent(state, options.targetMessageId);
  const recaps = collectRecaps(state, options.targetMessageId);

  const user = [
    '【最近对话】',
    dialog || '（无）',
    '',
    `【${recent.label}】`,
    recent.text || '（无）',
    '',
    '【已封卷宗】',
    recaps || '（无）',
    '',
    '【任务】',
    '只为最后一条角色回复生成一条记忆记录。',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

export function trimConversation(lines: ConversationLine[]): ConversationLine[] {
  const sliced = lines.slice(-SUMMARY_CONTEXT_MESSAGES);
  const result: ConversationLine[] = [];
  let used = 0;

  for (let index = sliced.length - 1; index >= 0; index -= 1) {
    const line = sliced[index];
    const text = String(line.text ?? '').slice(0, SUMMARY_LINE_CHARS).trim();
    if (!text) continue;
    if (used + text.length > SUMMARY_CONTEXT_CHARS) break;
    used += text.length;
    result.unshift({ role: line.role, text });
  }

  return result;
}
