import test from 'node:test';
import assert from 'node:assert/strict';
import { OPENING_TEXT_LIMIT } from '../src/core/opening.ts';
import { buildOpeningSummaryMessages } from '../src/core/opening-request.ts';

test('开场请求包含专用要求与原文', () => {
  const messages = buildOpeningSummaryMessages('雨夜，她推门进来。');

  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, 'system');
  assert.match(messages[0].content, /开场记录要求/);
  assert.match(messages[0].content, /40–80 字/);
  assert.match(messages[0].content, /MNEME/);

  assert.equal(messages[1].role, 'user');
  assert.match(messages[1].content, /雨夜，她推门进来/);
  assert.match(messages[1].content, /【任务】/);
});

test('开场白超过 4000 字时截断', () => {
  const messages = buildOpeningSummaryMessages('甲'.repeat(OPENING_TEXT_LIMIT + 100));
  const body = messages[1].content;
  assert.ok(body.length < OPENING_TEXT_LIMIT + 200);
  assert.ok(body.includes('甲'.repeat(100)));
  assert.ok(!body.includes('甲'.repeat(OPENING_TEXT_LIMIT + 1)));
});
