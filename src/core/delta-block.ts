export interface DeltaBlock {
  kind: 'comment' | 'fence';
  start: number;
  end: number;
  inner: string;
  raw: string;
}

const COMMENT_START = /<!--\s*MNEME\b/gi;
const FENCE = /```(?:mneme|json)\s*([\s\S]*?)```/gi;

function looksLikeDelta(text: string): boolean {
  return /(?:["']?summary["']?\s*[:：]|摘要\s*[:：])/i.test(text);
}

/**
 * 找 HTML 注释块。宽进严出：
 * - 接受 `MNEME-->`、只有 `-->`、以及被截断没有结束标记的块；
 * - 只要块里像记忆内容就收下，具体能不能解析交给 parse.ts。
 */
function findCommentBlocks(text: string): DeltaBlock[] {
  const blocks: DeltaBlock[] = [];
  COMMENT_START.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = COMMENT_START.exec(text))) {
    const start = match.index;
    const innerStart = start + match[0].length;
    const rest = text.slice(innerStart);

    const wordClose = rest.search(/MNEME\s*-->/i);
    const plainClose = rest.search(/-->/);

    let innerEnd: number;
    let end: number;

    if (wordClose >= 0 && (plainClose < 0 || wordClose <= plainClose)) {
      const closeMatch = rest.slice(wordClose).match(/^MNEME\s*-->/i);
      innerEnd = innerStart + wordClose;
      end = innerStart + wordClose + (closeMatch?.[0].length ?? 0);
    } else if (plainClose >= 0) {
      innerEnd = innerStart + plainClose;
      end = innerStart + plainClose + 3;
    } else {
      // 输出被截断：把剩余全文当作块内容，尽量抢救
      innerEnd = text.length;
      end = text.length;
    }

    const inner = text.slice(innerStart, innerEnd);
    if (looksLikeDelta(inner) || inner.includes('{')) {
      blocks.push({
        kind: 'comment',
        start,
        end,
        inner,
        raw: text.slice(start, end),
      });
    }

    COMMENT_START.lastIndex = Math.max(COMMENT_START.lastIndex, end);
  }

  return blocks;
}

function findFenceBlocks(text: string): DeltaBlock[] {
  const blocks: DeltaBlock[] = [];
  FENCE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = FENCE.exec(text))) {
    const inner = match[1] ?? '';
    if (!looksLikeDelta(inner)) continue;

    const start = match.index;
    const end = start + match[0].length;
    blocks.push({ kind: 'fence', start, end, inner, raw: match[0] });
  }

  return blocks;
}

/** 返回文本里所有记忆块，按出现位置升序。注释块包住代码块时只保留外层注释块。 */
export function findDeltaBlocks(text: string): DeltaBlock[] {
  if (!text) return [];

  const comments = findCommentBlocks(text);
  const fences = findFenceBlocks(text).filter(
    (fence) =>
      !comments.some(
        (comment) => fence.start < comment.end && fence.end > comment.start,
      ),
  );

  return [...comments, ...fences].sort((a, b) => a.start - b.start);
}

export function findLastDeltaBlock(text: string): DeltaBlock | null {
  const blocks = findDeltaBlocks(text);
  return blocks.length > 0 ? blocks[blocks.length - 1] : null;
}
