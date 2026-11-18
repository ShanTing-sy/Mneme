<template>
  <div class="mneme-modal-mask" @click.self="close">
    <section class="mneme-modal" role="dialog" aria-modal="true" aria-label="新增记忆">
      <header class="mneme-modal-head">
        <span class="mneme-modal-title">新增记忆</span>
        <button class="mneme-icon-btn" title="关闭" @click="close">×</button>
      </header>

      <div class="mneme-row">
        <span class="mneme-muted">未整理 {{ floors.length }} 层 · 已选 {{ selected.length }} 层</span>
        <button class="mneme-link" :disabled="!floors.length" @click="selectAll">全选</button>
        <button class="mneme-link" :disabled="!selected.length" @click="clearAll">清空</button>
      </div>

      <p v-if="autoMode" class="mneme-muted">
        将通过副 API 逐层生成摘要，共 {{ selected.length }} 次请求。
      </p>
      <p v-else class="mneme-muted">副 API 不可用，已切换为手动填写。</p>

      <div v-if="floors.length === 0" class="mneme-empty">没有待补录的角色楼层。</div>

      <div v-else class="mneme-floor-list">
        <label v-for="floor in floors" :key="floor.messageId" class="mneme-floor-item">
          <input
            type="checkbox"
            :checked="selected.includes(floor.messageId)"
            @change="toggle(floor.messageId)"
          />
          <span class="mneme-floor-no">第 {{ floor.messageId + 1 }} 层</span>
          <span class="mneme-floor-preview">{{ floor.preview }}</span>
        </label>
      </div>

      <div v-if="!autoMode" class="mneme-manual-list">
        <div v-for="floor in selectedFloors" :key="floor.messageId" class="mneme-card">
          <div class="mneme-muted">第 {{ floor.messageId + 1 }} 层</div>
          <textarea
            v-model="draft(floor).summary"
            class="mneme-textarea"
            rows="3"
            placeholder="这一层的完整摘要"
          ></textarea>
          <div class="mneme-row">
            <input v-model="draft(floor).storyTime" class="mneme-input" placeholder="故事时间" />
            <input v-model="draft(floor).location" class="mneme-input" placeholder="地点" />
            <select v-model="draft(floor).importance" class="mneme-input">
              <option value="normal">普通</option>
              <option value="major">重要</option>
              <option value="permanent">永久</option>
            </select>
          </div>
        </div>
      </div>

      <footer class="mneme-modal-actions">
        <button class="mneme-btn mneme-btn-sm" @click="close">取消</button>
        <button
          v-if="autoMode"
          class="mneme-btn mneme-btn-sm"
          :disabled="!selected.length"
          @click="generateAuto"
        >
          生成 {{ selected.length }} 条摘要
        </button>
        <button
          v-else
          class="mneme-btn mneme-btn-sm"
          :disabled="!canSaveManual"
          @click="saveManual"
        >
          保存 {{ selected.length }} 条记忆
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { Importance, MemoryEntry } from '../../core/types.ts';
import {
  isFloorCovered,
  listUncoveredFloors,
  placeBackfilledEntry,
  type UncoveredFloor,
} from '../../core/floors.ts';
import { cloneData } from '../../core/clone.ts';
import { getActiveSecondaryApi } from '../../core/presets.ts';
import { getCtx } from '../../host/context.ts';
import { refreshInjection } from '../../host/events.ts';
import { enqueueSecondarySummary } from '../../host/summary-runner.ts';
import { store, commitState, flushState } from '../../store/chat-state.ts';
import { settingsStore } from '../../store/ui-settings.ts';
import { panelState } from '../panel-state.ts';

const chat = (getCtx()?.chat ?? []) as any[];
const selected = ref<number[]>([]);
const drafts = reactive<
  Record<
    number,
    { summary: string; storyTime: string; location: string; importance: Importance }
  >
>({});

const floors = computed(() =>
  store.state ? listUncoveredFloors(store.state, chat) : [],
);

const selectedFloors = computed(() =>
  floors.value.filter((floor) => selected.value.includes(floor.messageId)),
);

const autoMode = computed(
  () =>
    settingsStore.enabled &&
    settingsStore.aiSource === 'secondary' &&
    !!getActiveSecondaryApi(settingsStore),
);

function ensureDraft(floor: UncoveredFloor): void {
  if (!drafts[floor.messageId]) {
    drafts[floor.messageId] = {
      summary: floor.text.slice(0, 120),
      storyTime: '',
      location: '',
      importance: 'normal',
    };
  }
}

function draft(floor: UncoveredFloor) {
  ensureDraft(floor);
  return drafts[floor.messageId];
}

function toggle(messageId: number): void {
  const index = selected.value.indexOf(messageId);
  if (index >= 0) selected.value.splice(index, 1);
  else selected.value.push(messageId);

  if (!autoMode.value) {
    const floor = floors.value.find((item) => item.messageId === messageId);
    if (floor) ensureDraft(floor);
  }
}

function selectAll(): void {
  selected.value = floors.value.map((floor) => floor.messageId);
  if (!autoMode.value) floors.value.forEach(ensureDraft);
}

function clearAll(): void {
  selected.value = [];
}

const canSaveManual = computed(
  () =>
    selectedFloors.value.length > 0 &&
    selectedFloors.value.every(
      (floor) => (drafts[floor.messageId]?.summary ?? '').trim(),
    ),
);

function generateAuto(): void {
  for (const floor of selectedFloors.value) {
    enqueueSecondarySummary(floor.messageId, floor.text, { mode: 'backfill' });
  }
  close();
}

function saveManual(): void {
  const current = store.state;
  if (!current) return;

  const now = Date.now();
  const next = cloneData(current);
  let added = 0;

  for (const floor of selectedFloors.value) {
    if (isFloorCovered(next, floor.messageId)) continue;
    const input = drafts[floor.messageId];
    const summary = (input?.summary ?? '').trim();
    if (!summary) continue;

    const entry: MemoryEntry = {
      id: `manual-${now.toString(36)}-${floor.messageId}`,
      messageId: floor.messageId,
      swipeId: floor.swipeId,
      mesHash: floor.mesHash,
      at: now,
      storyTime: (input?.storyTime ?? '').trim(),
      location: (input?.location ?? '').trim(),
      summary,
      characters: [],
      result: '',
      importance: input?.importance ?? 'normal',
      volume: next.stats.sealedVolumes + 1,
      source: 'manual',
    };

    next.entries.push(entry);
    next.stats.totalEntries += 1;
    placeBackfilledEntry(next, entry.id, settingsStore.volumeSize);
    added += 1;
  }

  if (added > 0) {
    commitState(next);
    refreshInjection();
    void flushState();
  }
  close();
}

function close(): void {
  panelState.addMemoryOpen = false;
}
</script>
