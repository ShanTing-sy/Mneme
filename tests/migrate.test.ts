import test from 'node:test';
import assert from 'node:assert/strict';
import { migrateState } from '../src/core/migrate.ts';
import { createEmptyState } from '../src/core/schema.ts';

test('null returns empty state', () => {
  const r = migrateState(null);
  assert.equal(r.status, 'empty');
  assert.equal(r.state.version, 1);
  assert.deepEqual(r.state.entries, []);
});

test('valid v1 state passes through', () => {
  const s = createEmptyState();
  s.stats.totalEntries = 3;
  const r = migrateState(JSON.parse(JSON.stringify(s)));
  assert.equal(r.status, 'ok');
  assert.equal(r.state.stats.totalEntries, 3);
});

test('state without version is repaired', () => {
  const s: any = createEmptyState();
  delete s.version;
  const r = migrateState(s);
  assert.equal(r.status, 'repaired');
  assert.equal(r.state.version, 1);
});

test('garbage returns failed and empty', () => {
  const r = migrateState({ version: 1, entries: 'not-an-array' });
  assert.equal(r.status, 'failed');
  assert.deepEqual(r.state.entries, []);
});

test('旧状态缺少 opening 时补 null', () => {
  const s: any = createEmptyState();
  delete s.opening;
  const r = migrateState(s);
  assert.equal(r.status, 'ok');
  assert.equal(r.state.opening, null);
});

test('opening 结构通过校验', () => {
  const s = createEmptyState();
  s.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    text: '开场白正文',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };
  const r = migrateState(JSON.parse(JSON.stringify(s)));
  assert.equal(r.status, 'ok');
  assert.equal(r.state.opening?.text, '开场白正文');
});

test('旧羁绊缺少相处经历时补默认值', () => {
  const s: any = createEmptyState();
  s.bonds['甲'] = {
    name: '甲',
    initialScore: 0,
    manualDelta: 0,
    impression: '',
    events: [],
    updatedAt: 0,
  };
  const r = migrateState(s);
  assert.equal(r.status, 'ok');
  assert.equal(r.state.bonds['甲'].acquaintance, '');
  assert.deepEqual(r.state.bonds['甲'].history, []);
});
