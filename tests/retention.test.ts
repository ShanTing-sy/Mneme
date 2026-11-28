import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';
import { migrateState, backfillRetention } from '../src/core/migrate.ts';
import { sealVolume } from '../src/core/seal.ts';
import { buildRecapMessages, normalizeRecapText } from '../src/core/recap-request.ts';
import {
  createPresetFromCurrent,
  defaultRecapPrompt,
  resolveRecapPrompt,
} from '../src/core/presets.ts';
import { defaultSettings } from '../src/store/ui-settings.ts';
import {
  buildWorldbookData,
  buildWorldbookEntries,
} from '../src/core/worldbook.ts';
import type { MemoryEntry, Volume } from '../src/core/types.ts';

function entry(id: string, messageId = 1): MemoryEntry {
  return {
    id,
    messageId,
    swipeId: 0,
    mesHash: id,
    at: 0,
    storyTime: '傍晚',
    location: '旧书店',
    summary: `摘要-${id}`,
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  };
}

function volume(index: number, entries: MemoryEntry[]): Volume {
  return {
    index,
    title: `第${index}卷`,
    timeRange: '第一日',
    recap: `复盘-${index}`,
    entries,
    sealedAt: 0,
    auto: true,
  };
}

test('封卷时留存完整条目副本，且与已封卷宗互不影响', () => {
  const state = createEmptyState();
  state.entries = [entry('a', 1), entry('b', 2)];

  const sealed = sealVolume(state, undefined, 10);
  assert.equal(state.retention.length, 1);
  assert.equal(state.retention[0].entries.length, 2);
  assert.equal(state.retention[0].entries[0].summary, '摘要-a');

  const originalRecap = sealed.recap;
  sealed.recap = '重新归档后的复盘';
  assert.equal(state.retention[0].recap, originalRecap, '留存副本与卷宗对象应相互独立');
});

test('封卷大卷时，留存档案不会压缩条目', () => {
  const state = createEmptyState();
  state.entries = Array.from({ length: 25 }, (_, index) => entry(`e${index}`, index));
  sealVolume(state, undefined, 10);

  const retained = state.retention[0];
  assert.equal(retained.entries.length, 25);
  assert.equal(retained.entries[24].summary, '摘要-e24');
});

test('旧存档用已封卷宗补留存档案', () => {
  const raw = createEmptyState() as any;
  delete raw.retention;
  raw.volumes = [volume(1, [entry('a')]), volume(2, [entry('b')])];
  raw.stats.sealedVolumes = 2;

  const result = migrateState(raw);
  assert.equal(result.status, 'ok');
  assert.equal(result.state.retention.length, 2);
  assert.deepEqual(
    result.state.retention.map((item) => item.index),
    [1, 2],
  );
  assert.equal(result.state.retention[0].entries[0].summary, '摘要-a');
});

test('已存在的留存档案不会被迁移覆盖', () => {
  const state = createEmptyState();
  state.volumes = [volume(1, [entry('a')])];
  state.retention = [volume(1, [entry('old')])];
  state.retention[0].recap = '用户保留的留存';

  backfillRetention(state);
  assert.equal(state.retention.length, 1);
  assert.equal(state.retention[0].recap, '用户保留的留存');
});

test('重新归档请求包含完整条目与自定义封装提示词', () => {
  const messages = buildRecapMessages(
    volume(3, [entry('a'), entry('b')]),
    [entry('a'), entry('b')],
    '只写一段简短复盘。',
  );

  assert.match(messages[0].content, /只写一段简短复盘/);
  assert.match(messages[1].content, /第 3 卷/);
  assert.match(messages[1].content, /摘要-a/);
  assert.match(messages[1].content, /摘要-b/);
  assert.match(messages[1].content, /150–200 字/);
});

test('封装结果会清掉代码围栏、标签与包裹引号', () => {
  assert.equal(normalizeRecapText('```text\n复盘：这一卷发生了很多事。\n```'), '这一卷发生了很多事。');
  assert.equal(normalizeRecapText('「两人终于和解。」'), '两人终于和解。');
  assert.equal(normalizeRecapText('  纯文本复盘  '), '纯文本复盘');
});

test('世界书留存档案默认关闭，用户开启后同步保持开启', () => {
  const state = createEmptyState();
  state.volumes = [volume(1, [entry('a'), entry('b')])];
  state.retention = [volume(1, [entry('a'), entry('b')])];
  const binding = { charId: 0, chatId: '聊天', charName: '甲' };

  const desired = buildWorldbookEntries(state, defaultSettings(), {
    includeInstruction: false,
  });
  const retention = desired.find((item) => item.key === 'retention');
  assert.match(retention?.content ?? '', /摘要-a/);
  assert.match(retention?.content ?? '', /摘要-b/);

  const first = buildWorldbookData({}, desired, binding);
  const uid = Object.keys(first.entries).find(
    (key) => first.entries[key].comment === 'Mneme·留存档案',
  );
  assert.ok(uid);
  assert.equal(first.entries[uid!].disable, true, '新建时默认关闭');

  // 模拟用户在酒馆里手动开启
  first.entries[uid!].disable = false;
  const second = buildWorldbookData(first, desired, binding);
  assert.equal(second.entries[uid!].disable, false, '开启状态应保留');

  // 用户再手动关闭，也应保留
  second.entries[uid!].disable = true;
  const third = buildWorldbookData(second, desired, binding);
  assert.equal(third.entries[uid!].disable, true);
});

test('封装提示词跟随当前生效配置，留空落回内置默认', () => {
  const settings = defaultSettings();
  assert.equal(resolveRecapPrompt(settings), defaultRecapPrompt());

  const custom = createPresetFromCurrent(settings, '自定义', 'p1');
  custom.recapPrompt = '按我的格式写';
  settings.summaryPresets = [custom];
  settings.activePresetId = 'p1';
  assert.equal(resolveRecapPrompt(settings), '按我的格式写');

  settings.summaryPresets = [{ ...custom, recapPrompt: '   ' }];
  assert.equal(resolveRecapPrompt(settings), defaultRecapPrompt());
});
