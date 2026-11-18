import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';
import { hashText } from '../src/core/hash.ts';
import {
  OPENING_INJECT_LIMIT,
  OPENING_TEXT_LIMIT,
  captureOpening,
  findOpeningMessage,
  resolveOpeningText,
} from '../src/core/opening.ts';

test('findOpeningMessage 跳过 system/user 并剥离记忆块', () => {
  const chat = [
    { mes: '系统消息', is_system: true },
    { mes: '用户先手', is_user: true },
    {
      mes: '  \n开场白正文\n<!--MNEME {"summary":"x"} MNEME-->',
      is_user: false,
      is_system: false,
      swipe_id: 1,
    },
  ];

  const found = findOpeningMessage(chat);
  assert.equal(found?.messageId, 2);
  assert.equal(found?.swipeId, 1);
  assert.equal(found?.text, '开场白正文');
  assert.equal(found?.mesHash, hashText('开场白正文'));
});

test('开场白原文超过上限时截断', () => {
  const chat = [{ mes: '甲'.repeat(OPENING_TEXT_LIMIT + 50), is_user: false }];
  assert.equal(findOpeningMessage(chat)?.text.length, OPENING_TEXT_LIMIT);
});

test('相同 mesHash 与 swipeId 不重复采集', () => {
  const state = createEmptyState();
  const chat = [{ mes: '开场', is_user: false, swipe_id: 0 }];

  const once = captureOpening(state, chat, 1);
  assert.equal(once?.opening?.text, '开场');

  const again = captureOpening(once!, chat, 2);
  assert.equal(again, null);
});

test('开场白变化时清空摘要与条目并更新 swipe', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'old',
    text: '旧开场',
    summary: '旧摘要',
    entryId: 'e1',
    capturedAt: 1,
  };

  const next = captureOpening(
    state,
    [{ mes: '新开场', is_user: false, swipe_id: 1 }],
    2,
  );

  assert.equal(next?.opening?.text, '新开场');
  assert.equal(next?.opening?.swipeId, 1);
  assert.equal(next?.opening?.summary, '');
  assert.equal(next?.opening?.entryId, null);
  assert.equal(next?.opening?.capturedAt, 2);
});

test('resolveOpeningText 优先条目，其次摘要，最后原文', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    text: '甲'.repeat(OPENING_INJECT_LIMIT + 10),
    summary: '',
    entryId: null,
    capturedAt: 1,
  };

  assert.equal(resolveOpeningText(state).length, OPENING_INJECT_LIMIT);

  state.opening.summary = '摘要版';
  assert.equal(resolveOpeningText(state), '摘要版');

  state.entries.push({
    id: 'e1',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    at: 1,
    storyTime: '清晨',
    location: '车站',
    summary: '条目版',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  state.opening.entryId = 'e1';

  assert.equal(resolveOpeningText(state), '[清晨·车站] 条目版');
});
