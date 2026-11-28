import type { MnemeState } from './types.ts';
import { createEmptyState, normalizeState } from './schema.ts';
import { cloneData } from './clone.ts';

export type MigrationStatus = 'empty' | 'ok' | 'repaired' | 'failed';

export interface MigrationResult {
  state: MnemeState;
  status: MigrationStatus;
}

/**
 * V1.2.4 之前没有留存档案。
 * 用现有已封卷宗原样补一份留存副本，不覆盖已经存在的同卷留存。
 */
export function backfillRetention(state: MnemeState): MnemeState {
  if (!Array.isArray(state.retention)) state.retention = [];
  const existing = new Set(state.retention.map((volume) => volume.index));
  for (const volume of state.volumes) {
    if (existing.has(volume.index)) continue;
    state.retention.push(cloneData(volume));
    existing.add(volume.index);
  }
  state.retention.sort((a, b) => a.index - b.index);
  return state;
}

export function migrateState(raw: unknown): MigrationResult {
  if (!raw || typeof raw !== 'object') {
    return { state: createEmptyState(), status: 'empty' };
  }

  const obj = raw as Record<string, unknown>;

  if (obj.version === 1) {
    const state = normalizeState(obj);
    return state
      ? { state: backfillRetention(state), status: 'ok' }
      : { state: createEmptyState(), status: 'failed' };
  }

  const patched = { ...obj, version: 1 };
  const state = normalizeState(patched);
  return state
    ? { state: backfillRetention(state), status: 'repaired' }
    : { state: createEmptyState(), status: 'failed' };
}
