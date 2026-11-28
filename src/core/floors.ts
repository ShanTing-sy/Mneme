import type { MemoryEntry, MnemeState } from './types.ts';
import { hashText } from './hash.ts';
import { stripDelta } from './strip.ts';
import { cloneData } from './clone.ts';
import { deriveTimeRange, mechanicalRecap, sealVolume } from './seal.ts';

export interface FloorChatMessage {
  mes?: unknown;
  is_user?: boolean;
  is_system?: boolean;
  is_hidden?: boolean;
  swipe_id?: number;
}

export interface UncoveredFloor {
  messageId: number;
  swipeId: number;
  text: string;
  preview: string;
  mesHash: string;
}

export type FloorPlacement =
  | { kind: 'volume'; volumeIndex: number }
  | { kind: 'current' };

function previewOf(text: string): string {
  const line = text.split('\n').find((part) => part.trim()) ?? text;
  const clean = line.trim();
  return clean.length > 80 ? `${clean.slice(0, 80)}…` : clean;
}

export function isFloorCovered(state: MnemeState, messageId: number): boolean {
  if (state.entries.some((entry) => entry.messageId === messageId)) return true;
  return state.volumes.some((volume) =>
    volume.entries.some((entry) => entry.messageId === messageId),
  );
}

export function listUncoveredFloors(
  state: MnemeState,
  chat: FloorChatMessage[],
): UncoveredFloor[] {
  if (!state || !Array.isArray(chat)) return [];

  const covered = new Set<number>();
  for (const entry of state.entries) {
    if (entry.messageId >= 0) covered.add(entry.messageId);
  }
  for (const volume of state.volumes) {
    for (const entry of volume.entries) {
      if (entry.messageId >= 0) covered.add(entry.messageId);
    }
  }

  const openingId = state.opening?.messageId ?? -1;
  const result: UncoveredFloor[] = [];

  for (let index = 0; index < chat.length; index += 1) {
    const message = chat[index];
    if (!message || message.is_system || message.is_hidden || message.is_user) continue;
    if (index === openingId || covered.has(index)) continue;

    const stripped = stripDelta(String(message.mes ?? '')).text;
    const text = stripped.trim();
    if (!text) continue;

    result.push({
      messageId: index,
      swipeId: Number.isInteger(message.swipe_id) ? Number(message.swipe_id) : 0,
      text,
      preview: previewOf(text),
      mesHash: hashText(stripped),
    });
  }

  return result;
}

export function locateFloorVolume(
  state: MnemeState,
  messageId: number,
): FloorPlacement {
  const sealed: Array<{ messageId: number; volumeIndex: number }> = [];
  for (const volume of state.volumes) {
    for (const entry of volume.entries) {
      if (entry.messageId >= 0) {
        sealed.push({ messageId: entry.messageId, volumeIndex: volume.index });
      }
    }
  }
  sealed.sort((a, b) => a.messageId - b.messageId);
  if (sealed.length === 0) return { kind: 'current' };

  if (messageId < sealed[0].messageId) {
    return { kind: 'volume', volumeIndex: sealed[0].volumeIndex };
  }

  let previous: { messageId: number; volumeIndex: number } | null = null;
  for (const item of sealed) {
    if (item.messageId <= messageId) previous = item;
    else break;
  }
  if (!previous) {
    return { kind: 'volume', volumeIndex: sealed[0].volumeIndex };
  }

  const currentIds = state.entries
    .filter((entry) => entry.messageId >= 0)
    .map((entry) => entry.messageId)
    .sort((a, b) => a - b);

  if (currentIds.length > 0 && messageId >= currentIds[0]) {
    return { kind: 'current' };
  }
  if (
    currentIds.length === 0 &&
    previous.messageId < messageId &&
    previous === sealed[sealed.length - 1]
  ) {
    return { kind: 'current' };
  }

  return { kind: 'volume', volumeIndex: previous.volumeIndex };
}

export function insertEntryByFloor(entries: MemoryEntry[], entry: MemoryEntry): void {
  const index = entries.findIndex((item) => {
    if (item.messageId < 0 || entry.messageId < 0) return false;
    if (item.messageId > entry.messageId) return true;
    if (item.messageId === entry.messageId) return item.swipeId > entry.swipeId;
    return false;
  });
  if (index === -1) entries.push(entry);
  else entries.splice(index, 0, entry);
}

export function moveEntryToFloorOrder(entries: MemoryEntry[], entryId: string): void {
  const index = entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return;
  const [entry] = entries.splice(index, 1);
  insertEntryByFloor(entries, entry);
}

export function placeBackfilledEntry(
  state: MnemeState,
  entryId: string,
  volumeSize: number,
): void {
  const index = state.entries.findIndex((entry) => entry.id === entryId);
  if (index < 0) return;

  const [entry] = state.entries.splice(index, 1);
  const placement = locateFloorVolume(state, entry.messageId);

  if (placement.kind === 'volume') {
    const volume = state.volumes.find((item) => item.index === placement.volumeIndex);
    if (volume) {
      entry.volume = volume.index;
      insertEntryByFloor(volume.entries, entry);
      volume.recap = mechanicalRecap(volume.entries);
      volume.timeRange = deriveTimeRange(volume.entries) || volume.timeRange;
      volume.auto = true;

      // 补录也补进留存副本，保证重新归档时拿到的是完整条目。
      const archived = state.retention?.find((item) => item.index === volume.index);
      if (archived && !archived.entries.some((item) => item.id === entry.id)) {
        insertEntryByFloor(archived.entries, cloneData(entry));
        archived.timeRange = deriveTimeRange(archived.entries) || archived.timeRange;
      }
      return;
    }
  }

  insertEntryByFloor(state.entries, entry);
  if (state.entries.length >= volumeSize) {
    sealVolume(state, undefined, volumeSize);
  }
}

export function entryFloorLabel(
  entry: MemoryEntry,
  openingEntryId?: string | null,
): string {
  if (entry.messageId < 0) return '未关联楼层';
  const floor = `第 ${entry.messageId + 1} 层`;
  return entry.id === openingEntryId ? `${floor} · 开场白` : floor;
}
