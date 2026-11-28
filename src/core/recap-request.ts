import type { MemoryEntry, SummaryMessage, Volume } from './types.ts';
import { renderEntryLine } from './inject.ts';
import { defaultSecondaryPreamble } from './presets.ts';

/** 用留存档案里的完整条目，让副 API 重新生成一卷的复盘。 */
export function buildRecapMessages(
  volume: Volume,
  entries: MemoryEntry[],
  promptText: string,
): SummaryMessage[] {
  const instruction = String(promptText ?? '').trim();
  const system = `${defaultSecondaryPreamble()}\n\n<Mneme·封装要求>\n${instruction}\n</Mneme·封装要求>`;

  const lines = entries
    .slice()
    .sort((a, b) => a.messageId - b.messageId)
    .map((entry, index) => `${index + 1}. ${renderEntryLine(entry)}`)
    .join('\n');

  const user = [
    `【第 ${volume.index} 卷】`,
    `卷名：${volume.title || '未命名'}`,
    volume.timeRange ? `时间跨度：${volume.timeRange}` : '',
    '',
    '【完整条目】',
    lines || '（无）',
    '',
    '【任务】',
    '把这一卷重新归档成一段 150–200 字的纯文本复盘，直接输出正文。',
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** 清掉模型可能带上的代码围栏、标签和包裹引号，只保留复盘正文。 */
export function normalizeRecapText(raw: unknown): string {
  let text = String(raw ?? '').trim();
  text = text.replace(/^```[\w-]*\s*\n?/, '').replace(/\n?```\s*$/, '').trim();
  text = text.replace(/^(复盘|卷宗复盘|总结)[：:]\s*/, '').trim();
  text = text.replace(/^["“「']([\s\S]*)["”」']$/, '$1').trim();
  return text.slice(0, 600);
}
