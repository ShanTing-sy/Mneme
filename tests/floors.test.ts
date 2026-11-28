import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';
import { hashText } from '../src/core/hash.ts';
import {
  entryFloorLabel,
  insertEntryByFloor,
  listUncoveredFloors,
  locateFloorVolume,
  placeBackfilledEntry,
} from '../src/core/floors.ts';
import type { MemoryEntry } from '../src/core/types.ts';

function entry(id: string, messageId: number, overrides: Partial<MemoryEntry> = {}): MemoryEntry {
  return {
    id,
    messageId,
    swipeId: 0,
    mesHash: id,
    at: 1,
    storyTime: `时间${messageId}`,
    location: '',
    summary: `摘要${id}`,
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
    ...overrides,
  };
}

test('只列出未整理的角色楼层', () => {
  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '开场白',
    summary: '',
    entryId: null,
    capturedAt: 0,
  };
  state.entries.push(entry('e2', 2));
  state.volumes.push({
    index: 1,
    title: '',
    timeRange: '',
    recap: '',
    entries: [entry('v1', 1)],
    sealedAt: 0,
    auto: true,
  });

  const chat = [
    { mes: '开场白', is_user: false },
    { mes: '旧记忆楼层', is_user: false },
    { mes: '已有记忆', is_user: false },
    { mes: '用户', is_user: true },
    { mes: '系统', is_system: true },
    { mes: '隐藏', is_hidden: true },
    { mes: '未整理正文', is_user: false, swipe_id: 1 },
    { mes: '   ', is_user: false },
  ];

  const floors = listUncoveredFloors(state, chat);
  assert.deepEqual(floors.map((floor) => floor.messageId), [6]);
  assert.equal(floors[0].text, '未整理正文');
  assert.equal(floors[0].swipeId, 1);
  assert.equal(floors[0].mesHash, hashText('未整理正文'));
});

test('locateFloorVolume 覆盖旧卷与当前卷边界', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  state.volumes.push({
    index: 1,
    title: '',
    timeRange: '',
    recap: '',
    entries: [entry('v1', 1), entry('v3', 3), entry('v5', 5)],
    sealedAt: 0,
    auto: true,
  });
  state.entries.push(entry('c9', 9));

  assert.deepEqual(locateFloorVolume(state, 0), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 2), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 4), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 8), { kind: 'volume', volumeIndex: 1 });
  assert.deepEqual(locateFloorVolume(state, 9), { kind: 'current' });
  assert.deepEqual(locateFloorVolume(state, 20), { kind: 'current' });
});

test('没有旧卷时归入当前卷', () => {
  const state = createEmptyState();
  state.entries.push(entry('c3', 3));
  assert.deepEqual(locateFloorVolume(state, 1), { kind: 'current' });
});

test('placeBackfilledEntry 插入旧卷并重算复盘', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  state.volumes.push({
    index: 1,
    title: '旧卷',
    timeRange: '旧时间',
    recap: '旧复盘',
    entries: [entry('v1', 1), entry('v3', 3)],
    sealedAt: 0,
    auto: false,
  });
  state.entries.push(entry('c9', 9), entry('new', 2));

  placeBackfilledEntry(state, 'new', 2);

  assert.deepEqual(state.volumes[0].entries.map((item) => item.messageId), [1, 2, 3]);
  assert.equal(state.entries.length, 1);
  assert.equal(state.entries[0].id, 'c9');
  assert.equal(
    state.volumes[0].recap,
    '[时间1] 摘要v1\n[时间2] 摘要new\n[时间3] 摘要v3',
  );
  assert.equal(state.volumes[0].auto, true);
});

test('补录进旧卷时同步补进留存副本', () => {
  const state = createEmptyState();
  state.stats.sealedVolumes = 1;
  const oldVolume = {
    index: 1,
    title: '旧卷',
    timeRange: '旧时间',
    recap: '旧复盘',
    entries: [entry('v1', 1), entry('v3', 3)],
    sealedAt: 0,
    auto: false,
  };
  state.volumes.push(oldVolume);
  state.retention.push({
    ...oldVolume,
    entries: oldVolume.entries.map((item) => ({ ...item })),
  });
  state.entries.push(entry('new', 2));

  placeBackfilledEntry(state, 'new', 2);

  assert.deepEqual(
    state.retention[0].entries.map((item) => item.messageId),
    [1, 2, 3],
  );
  assert.equal(state.retention[0].entries[1].summary, '摘要new');
  assert.notEqual(state.retention[0].entries[1], state.volumes[0].entries[1]);
});

test('placeBackfilledEntry 当前卷满员自动封卷', () => {
  const state = createEmptyState();
  state.entries.push(entry('c1', 1), entry('c2', 2), entry('new', 3));

  placeBackfilledEntry(state, 'new', 3);

  assert.equal(state.entries.length, 0);
  assert.equal(state.volumes.length, 1);
  assert.deepEqual(state.volumes[0].entries.map((item) => item.messageId), [1, 2, 3]);
  assert.equal(state.stats.sealedVolumes, 1);
});

test('insertEntryByFloor 与 entryFloorLabel', () => {
  const list = [entry('a', 1), entry('c', 5)];
  insertEntryByFloor(list, entry('b', 3));
  assert.deepEqual(list.map((item) => item.messageId), [1, 3, 5]);

  assert.equal(entryFloorLabel(entry('x', 4)), '第 5 层');
  assert.equal(entryFloorLabel(entry('x', 4), 'x'), '第 5 层 · 开场白');
  assert.equal(entryFloorLabel(entry('x', -1)), '未关联楼层');
});
