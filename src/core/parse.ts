import type { Delta, Importance } from './types.ts';
import { findDeltaBlocks, type DeltaBlock } from './delta-block.ts';

export interface ParseResult {
  ok: boolean;
  delta?: Delta;
  block?: string;
  inner?: string;
  reason?: string;
}

interface InnerResult {
  delta: Delta | null;
  reason: 'ok' | 'invalid' | 'bad-json' | 'no-json';
}

export function parseDelta(text: string): ParseResult {
  if (!text || typeof text !== 'string') {
    return { ok: false, reason: 'empty' };
  }

  const blocks = findDeltaBlocks(text);
  if (blocks.length === 0) {
    return { ok: false, reason: 'no-block' };
  }

  let last: DeltaBlock | null = null;
  let lastResult: InnerResult | null = null;

  // 从后往前试：模型通常把真正的记忆块放在最后
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    const parsed = parseInner(block.inner);
    last = block;
    lastResult = parsed;

    if (parsed.delta) {
      return {
        ok: true,
        delta: parsed.delta,
        block: block.raw,
        inner: block.inner,
      };
    }
  }

  return {
    ok: false,
    reason: lastResult?.reason ?? 'bad-json',
    block: last?.raw,
    inner: last?.inner,
  };
}

/**
 * 从任意文本里抢救出一条可读摘要，用于解析失败时的正文兜底。
 * 优先取块里的 summary 字段；取不到再清洗整段文本。
 */
export function rawSummary(text: string): string {
  const blocks = findDeltaBlocks(text);
  const inner = blocks.length > 0 ? blocks[blocks.length - 1].inner : text;

  const fields = extractDeltaFields(inner);
  if (fields?.summary) return fields.summary.slice(0, 500);

  const lines = parseLineFormat(inner);
  if (lines?.summary) return lines.summary.slice(0, 500);

  return inner
    .replace(/```[a-z]*|<!--|-->|MNEME/gi, ' ')
    .replace(/[{}[\]"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 500);
}

function parseInner(inner: string): InnerResult {
  const jsonText = extractObject(inner);

  if (jsonText) {
    const json = parseJsonLenient(jsonText);
    if (json.delta) return json;
    if (json.reason === 'invalid') return json;
  }

  const fields = extractDeltaFields(inner);
  if (fields) return { delta: fields, reason: 'ok' };

  const lines = parseLineFormat(inner);
  if (lines) return { delta: lines, reason: 'ok' };

  return { delta: null, reason: jsonText ? 'bad-json' : 'no-json' };
}

function parseJsonLenient(text: string): InnerResult {
  for (const candidate of buildCandidates(text)) {
    try {
      const raw = JSON.parse(candidate);
      const delta = normalizeDelta(raw);
      return delta
        ? { delta, reason: 'ok' }
        : { delta: null, reason: 'invalid' };
    } catch {
      // 继续尝试更宽松的修复
    }
  }

  return { delta: null, reason: 'bad-json' };
}

function buildCandidates(text: string): string[] {
  const result: string[] = [];
  const push = (value: string) => {
    if (value && !result.includes(value)) result.push(value);
  };

  // 最重要的一条：先原样解析。合法 JSON 里的中文引号不能被改坏。
  push(text);

  const repaired = repairJsonText(text);
  push(repaired);
  push(repairJsonText(completeJson(repaired)));

  const smart = repairJsonText(text.replace(/[“”]/g, '"'));
  push(smart);
  push(repairJsonText(completeJson(smart)));

  const single = repairJsonText(convertSingleQuotes(text));
  push(single);
  push(repairJsonText(completeJson(single)));

  return result;
}

/**
 * 字符串感知的修复：
 * - 字符串内未转义的 `"` 补成 `\"`；
 * - 字符串内字面换行 / 制表符转义；
 * - 只删除字符串外的尾逗号。
 */
function repairJsonText(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (inString) {
      if (escaped) {
        out += char;
        escaped = false;
        continue;
      }
      if (char === '\\') {
        out += char;
        escaped = true;
        continue;
      }
      if (char === '"') {
        let lookahead = index + 1;
        while (lookahead < input.length && /\s/.test(input[lookahead])) {
          lookahead += 1;
        }
        const next = input[lookahead];
        const closing =
          lookahead >= input.length || [':', ',', '}', ']'].includes(next);
        if (closing) {
          inString = false;
          out += '"';
        } else {
          out += '\\"';
        }
        continue;
      }
      if (char === '\n') {
        out += '\\n';
        continue;
      }
      if (char === '\r') {
        out += '\\r';
        continue;
      }
      if (char === '\t') {
        out += '\\t';
        continue;
      }
      out += char;
      continue;
    }

    if (char === '"') {
      inString = true;
      out += char;
      continue;
    }

    if (char === ',') {
      let lookahead = index + 1;
      while (lookahead < input.length && /\s/.test(input[lookahead])) {
        lookahead += 1;
      }
      if (input[lookahead] === '}' || input[lookahead] === ']') {
        continue;
      }
    }

    out += char;
  }

  return out;
}

/** 把单引号字符串转成双引号字符串；已经用双引号的区域不动。 */
function convertSingleQuotes(input: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  let escaped = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (inSingle) {
      if (escaped) {
        out += char;
        escaped = false;
        continue;
      }
      if (char === '\\') {
        out += char;
        escaped = true;
        continue;
      }
      if (char === "'") {
        inSingle = false;
        out += '"';
        continue;
      }
      if (char === '"') {
        out += '\\"';
        continue;
      }
      out += char;
      continue;
    }

    if (inDouble) {
      out += char;
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') inDouble = false;
      continue;
    }

    if (char === '"') {
      inDouble = true;
      out += char;
      continue;
    }
    if (char === "'") {
      inSingle = true;
      out += '"';
      continue;
    }
    out += char;
  }

  return out;
}

/** 补齐被截断的引号与括号。 */
function completeJson(input: string): string {
  let out = input;
  let inString = false;
  let escaped = false;
  const stack: string[] = [];

  for (let index = 0; index < out.length; index += 1) {
    const char = out[index];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') inString = false;
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{' || char === '[') stack.push(char);
    if (char === '}' || char === ']') stack.pop();
  }

  if (inString) out += '"';
  while (stack.length > 0) {
    const open = stack.pop();
    out += open === '{' ? '}' : ']';
  }

  return out;
}

function extractObject(text: string): string | null {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : null;
}

const FIELD_NAMES =
  'summary|摘要|storyTime|story_time|时间|location|地点|characters|result|importance|重要度|anchor|bonds|items|plot|seal';

function extractField(text: string, names: string[]): string {
  for (const name of names) {
    const keyRe = new RegExp(`["']?${name}["']?\\s*[:：]\\s*`, 'i');
    const match = keyRe.exec(text);
    if (!match) continue;

    let value = text.slice(match.index + match[0].length);
    const nextKey = new RegExp(
      `,\\s*["']?(?:${FIELD_NAMES})["']?\\s*[:：]|}\\s*$`,
      'i',
    ).exec(value);
    if (nextKey) value = value.slice(0, nextKey.index);

    value = value
      .replace(/^["'\s]+/, '')
      .replace(/["'\s,}]+$/, '')
      .replace(/\\n/g, '\n')
      .replace(/\\"/g, '"')
      .replace(/\r/g, '')
      .trim();

    if (value) return value.slice(0, 500);
  }

  return '';
}

/** JSON 修不好时的字段级抢救。 */
function extractDeltaFields(inner: string): Delta | null {
  const summary = extractField(inner, ['summary', '摘要']);
  if (!summary) return null;

  const storyTime = extractField(inner, ['storyTime', 'story_time', '时间']);
  const location = extractField(inner, ['location', '地点']);
  const importanceRaw = extractField(inner, ['importance', '重要度']);
  const importance: Importance = ['normal', 'major', 'permanent'].includes(
    importanceRaw,
  )
    ? (importanceRaw as Importance)
    : 'normal';

  return {
    summary,
    storyTime,
    location,
    characters: [],
    importance,
  };
}

/** 支持 `summary: ...` / `摘要：...` 这类行格式。 */
function parseLineFormat(inner: string): Delta | null {
  const data: Record<string, string> = {};

  for (const line of inner.split(/\r?\n/)) {
    const match = line.match(
      /^\s*["']?(summary|摘要|storyTime|story_time|时间|location|地点|importance|重要度)["']?\s*[:：]\s*(.+)$/i,
    );
    if (match) data[match[1].toLowerCase()] = match[2].trim();
  }

  const summary = (data.summary ?? data['摘要'] ?? '').replace(
    /^["']|["']$/g,
    '',
  );
  if (!summary) return null;

  const importanceRaw = data.importance ?? data['重要度'] ?? '';

  return {
    summary,
    storyTime: data.storytime ?? data.story_time ?? data['时间'] ?? '',
    location: data.location ?? data['地点'] ?? '',
    importance: ['normal', 'major', 'permanent'].includes(importanceRaw)
      ? (importanceRaw as Importance)
      : 'normal',
    characters: [],
  };
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeDelta(raw: unknown): Delta | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;

  const summary = asString(obj.summary);
  if (!summary) return null;

  const importance: Importance = ['normal', 'major', 'permanent'].includes(obj.importance)
    ? obj.importance
    : 'normal';

  return {
    summary,
    storyTime: asString(obj.storyTime) || asString(obj.story_time) || asString(obj.time),
    location: asString(obj.location) || asString(obj.place),
    characters: Array.isArray(obj.characters)
      ? obj.characters.filter((x: unknown) => typeof x === 'string').slice(0, 12)
      : [],
    result: asString(obj.result),
    importance,
    anchor: asString(obj.anchor) || undefined,
    bonds: Array.isArray(obj.bonds)
      ? obj.bonds.filter((b: any) => b && typeof b.name === 'string')
      : [],
    items: Array.isArray(obj.items)
      ? obj.items.filter((i: any) => i && typeof i.name === 'string')
      : [],
    plot: obj.plot && typeof obj.plot === 'object' ? obj.plot : undefined,
    seal: obj.seal && typeof obj.seal === 'object' ? obj.seal : undefined,
  };
}
