import { findDeltaBlocks } from './delta-block.ts';

/**
 * 从正文里移除所有记忆块。
 * 和 parse.ts 共用同一套块识别，坏块、缺结束词、被截断的块也能剥掉。
 */
export function stripDelta(text: string): { text: string; removed: boolean } {
  const blocks = findDeltaBlocks(text);
  if (blocks.length === 0) return { text, removed: false };

  let output = text;
  // 从后往前删，避免前面的删除影响后面的下标
  for (const block of [...blocks].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, block.start) + output.slice(block.end);
  }

  output = output
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { text: output, removed: true };
}

/**
 * 带护栏的剥离：如果原文有内容、剥离后却为空，除非原文本来就只是一个
 * Mneme 块，否则保留原文。宁可让 JSON 块留在正文里，也不整条吞掉。
 */
export function stripDeltaSafely(
  text: string,
  block: string | undefined,
  ok: boolean,
): { text: string; removed: boolean } {
  const original = String(text ?? '');
  if (!original.trim()) return { text: '', removed: false };

  const stripped = stripDelta(original);
  if (stripped.text.trim()) return stripped;

  const onlyBlock = !!block && original.trim() === block.trim();
  const isHtmlBlock = !!block && block.trim().startsWith('<!--');
  if (onlyBlock && (ok || isHtmlBlock)) {
    return { text: '', removed: true };
  }

  return { text: original, removed: false };
}
