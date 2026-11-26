import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDelta, rawSummary } from '../src/core/parse.ts';

test('parses a standard block', () => {
  const text = '正文。\n<!--MNEME\n{"summary":"他推门进来。","importance":"major"}\nMNEME-->';
  const r = parseDelta(text);
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '他推门进来。');
  assert.equal(r.delta?.importance, 'major');
});

test('repairs smart quotes and trailing commas', () => {
  const text = '<!--MNEME {“summary”:“测试。”,} MNEME-->';
  const r = parseDelta(text);
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '测试。');
});

test('reports no-block when absent', () => {
  const r = parseDelta('只有正文');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-block');
});

test('keeps the block when JSON is invalid', () => {
  const r = parseDelta('<!--MNEME {oops} MNEME-->');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'bad-json');
  assert.ok(r.block);
});

test('accepts fenced mneme fallback', () => {
  const text = '正文\n```mneme\n{"summary":"雨停了。"}\n```';
  const r = parseDelta(text);
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '雨停了。');
});

test('skips a non-summary fence and finds the real delta fence', () => {
  const text = [
    '正文',
    '```json',
    '{"foo":1}',
    '```',
    '中间正文',
    '```json',
    '{"summary":"真记录"}',
    '```',
    '结尾',
  ].join('\n');
  const r = parseDelta(text);
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '真记录');
  assert.match(r.block ?? '', /"summary"/);
  assert.doesNotMatch(r.block ?? '', /"foo"/);
});

test('rejects empty summary', () => {
  const r = parseDelta('<!--MNEME {"summary":""} MNEME-->');
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'invalid');
});

test('保留 summary 内的中文引号', () => {
  const r = parseDelta('<!--MNEME\n{"summary":"他说“走吧”。","importance":"normal"}\nMNEME-->');
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '他说“走吧”。');
});

test('修复字符串内未转义的英文双引号', () => {
  const r = parseDelta('<!--MNEME\n{"summary":"他说"走吧"。"}\nMNEME-->');
  assert.equal(r.ok, true);
  assert.match(r.delta?.summary ?? '', /走吧/);
});

test('修复字符串内字面换行', () => {
  const r = parseDelta('<!--MNEME\n{"summary":"第一行\n第二行"}\nMNEME-->');
  assert.equal(r.ok, true);
  assert.match(r.delta?.summary ?? '', /第一行/);
  assert.match(r.delta?.summary ?? '', /第二行/);
});

test('修复单引号 JSON', () => {
  const r = parseDelta("<!--MNEME\n{'summary':'走吧'}\nMNEME-->");
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '走吧');
});

test('尾逗号不会破坏字符串内容', () => {
  const r = parseDelta('<!--MNEME\n{"summary":"他说,}然后走了"}\nMNEME-->');
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '他说,}然后走了');
});

test('接受缺少 MNEME 结束词的块', () => {
  const r = parseDelta('正文\n<!--MNEME {"summary":"走吧"} -->');
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '走吧');
});

test('接受被截断的未闭合块', () => {
  const r = parseDelta('正文\n<!--MNEME\n{"summary":"雨夜，她推门进来');
  assert.equal(r.ok, true);
  assert.match(r.delta?.summary ?? '', /雨夜/);
});

test('多个块时优先使用最后一个可解析的块', () => {
  const text = [
    '<!--MNEME {"summary":"示例"} MNEME-->',
    '正文',
    '<!--MNEME {"summary":"真实记录"} MNEME-->',
  ].join('\n');
  const r = parseDelta(text);
  assert.equal(r.ok, true);
  assert.equal(r.delta?.summary, '真实记录');
});

test('rawSummary 从不合法块中提取正文', () => {
  const text = '正文\n<!--MNEME\n{"summary":"他说"走吧"。"}\nMNEME-->';
  const summary = rawSummary(text);
  assert.match(summary, /走吧/);
  assert.doesNotMatch(summary, /summary/);
});
