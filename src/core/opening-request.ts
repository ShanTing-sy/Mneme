import type { SummaryMessage } from './types.ts';
import { OPENING_TEXT_LIMIT } from './opening.ts';
import { defaultSecondaryPreamble } from './presets.ts';

export function openingInstruction(): string {
  return [
    '<Mneme·开场记录要求>',
    '你正在为一段角色扮演的开场白建立第一条记忆。',
    '1. summary：40–80 字，必须写清时间、地点、在场人物、当前氛围、角色对用户的第一态度（能判断时才写）。',
    '2. storyTime / location：能从开场白直接判断才填，否则留空字符串。',
    '3. importance：只能是 normal 或 major；普通日常用 normal。',
    '4. bonds：只有开场白明确体现角色对用户的好感倾向时才写；delta 取 -10~10，event 写依据。',
    '5. items：只有开场白明确写到角色或用户持有、获得某物时才写。',
    '6. 不要复述原文，不要解释。',
    '只输出一个 HTML 注释块：',
    '<!--MNEME',
    '{"summary":"…","storyTime":"…","location":"…","characters":[],"importance":"normal","bonds":[],"items":[]}',
    'MNEME-->',
    '</Mneme·开场记录要求>',
  ].join('\n');
}

export function buildOpeningSummaryMessages(openingText: string): SummaryMessage[] {
  const text = String(openingText ?? '')
    .trim()
    .slice(0, OPENING_TEXT_LIMIT);

  return [
    {
      role: 'system',
      content: `${defaultSecondaryPreamble()}\n\n${openingInstruction()}`,
    },
    {
      role: 'user',
      content: ['【开场白】', text, '', '【任务】', '为这段开场白生成一条记忆记录。'].join('\n'),
    },
  ];
}
