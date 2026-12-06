<template>
  <div class="mneme-tab-body">
    <div class="mneme-row mneme-source-row">
      <div class="mneme-section-title">摘要来源</div>
      <button
        class="mneme-btn mneme-btn-sm mneme-mode-toggle"
        data-mneme="storage-mode"
        :title="
          settingsStore.injectionMode === 'worldbook'
            ? '当前：世界书存储，点击切回插件存储'
            : '当前：插件存储，点击切换到世界书存储'
        "
        @click="toggleStorageMode"
      >
        {{ storageModeLabel }}
      </button>
      <div class="mneme-segmented mneme-segmented-sm">
        <button
          class="mneme-seg"
          :class="{ active: settingsStore.aiSource === 'main' }"
          @click="setSource('main')"
        >
          主模型
        </button>
        <button
          class="mneme-seg"
          :class="{ active: settingsStore.aiSource === 'secondary' }"
          @click="setSource('secondary')"
        >
          副 API
        </button>
      </div>
    </div>
    <p v-if="settingsStore.aiSource === 'secondary' && !canUseSecondary" class="mneme-warn">
      当前没有启用中的副 API，插件会临时退回主模型写记录。
    </p>

    <div class="mneme-row">
      <input v-model="query" class="mneme-input" placeholder="搜索摘要、地点、时间" />
      <button class="mneme-btn mneme-btn-sm" @click="panelState.addMemoryOpen = true">新增</button>
      <button class="mneme-btn mneme-btn-sm" @click="panelState.activeTab = 'prompt'">
        提示词
      </button>
    </div>

    <p v-if="panelState.summaryRunning" class="mneme-muted">
      副 API 总结中 · {{ panelState.summaryStage }}
      <span v-if="panelState.summaryQueue"> · 排队 {{ panelState.summaryQueue }}</span>
    </p>
    <p v-if="panelState.summaryError" class="mneme-warn">{{ panelState.summaryError }}</p>
    <p v-if="panelState.rearchiveRunning" class="mneme-muted">
      重新归档中 · {{ panelState.rearchiveStage }}
    </p>
    <p v-if="panelState.rearchiveError" class="mneme-warn">{{ panelState.rearchiveError }}</p>

    <p v-if="openingStatus" class="mneme-muted">
      {{ openingStatus }}
      <button
        v-if="canRetryOpening && !panelState.openingStage"
        class="mneme-link"
        @click.prevent="retryOpeningRefine"
      >
        重新提炼
      </button>
    </p>
    <p v-if="panelState.openingError" class="mneme-warn">{{ panelState.openingError }}</p>

    <div v-if="!state" class="mneme-empty">当前没有打开的聊天。</div>

    <template v-else>
      <div class="mneme-section-title">当前卷 · {{ state.entries.length }}/{{ volumeSize }}</div>
      <div v-if="entries.length === 0" class="mneme-empty">
        还没有记录。开始对话后会自动生成。
      </div>

      <details
        v-for="item in entries"
        :key="item.entry.id"
        class="mneme-entry"
        :open="item.entry.id === latestId || item.entry.id === editingId"
      >
        <summary class="mneme-entry-summary">
          <div class="mneme-entry-headline">
            <span class="mneme-entry-number">#{{ item.number }}</span>
            <span class="mneme-floor">{{ floorLabel(item.entry) }}</span>
            <span class="mneme-chip" :class="`mneme-imp-${item.entry.importance}`">{{
              importanceLabel(item.entry.importance)
            }}</span>
            <span class="mneme-entry-actions">
              <button
                class="mneme-link"
                title="编辑这条摘要"
                @click.prevent.stop="startEdit(item.entry)"
              >
                编辑
              </button>
              <button
                class="mneme-link danger"
                title="删除这条摘要"
                @click.prevent.stop="remove(item.entry.id)"
              >
                删除
              </button>
            </span>
          </div>
          <div class="mneme-entry-meta">{{ meta(item.entry) }}</div>
        </summary>

        <div v-if="editingId === item.entry.id" class="mneme-entry-edit">
          <textarea v-model="draftEdit.summary" class="mneme-textarea" rows="4"></textarea>
          <div class="mneme-row">
            <input v-model="draftEdit.storyTime" class="mneme-input" placeholder="故事时间" />
            <input v-model="draftEdit.location" class="mneme-input" placeholder="地点" />
          </div>
          <div class="mneme-row">
            <select v-model="draftEdit.importance" class="mneme-input">
              <option value="normal">普通</option>
              <option value="major">重要</option>
              <option value="permanent">永久</option>
            </select>
            <button class="mneme-btn mneme-btn-sm" @click.prevent.stop="saveEdit(item.entry.id)">
              保存
            </button>
            <button class="mneme-btn mneme-btn-sm" @click.prevent.stop="cancelEdit">
              取消
            </button>
          </div>
          <div v-if="draftEdit.importance !== 'normal'" class="mneme-row">
            <input
              v-model="draftEdit.characters"
              class="mneme-input"
              placeholder="涉及角色，用逗号分隔"
            />
            <input v-model="draftEdit.anchor" class="mneme-input" placeholder="感知锚点" />
          </div>
        </div>

        <div v-else class="mneme-entry-content">
          <p class="mneme-entry-body">{{ item.entry.summary }}</p>
          <p
            v-if="item.entry.importance !== 'normal' && item.entry.characters.length"
            class="mneme-muted"
          >
            涉及：{{ item.entry.characters.join('、') }}
          </p>
          <p
            v-if="item.entry.importance !== 'normal' && item.entry.anchor"
            class="mneme-anchor"
          >
            锚点：{{ item.entry.anchor }}
          </p>
          <p v-if="item.entry.source === 'raw'" class="mneme-warn">
            格式未解析，已保存正文兜底；可用「新增」补录这一层。
          </p>
          <p v-if="item.entry.stale" class="mneme-warn">
            原消息已被编辑，摘要可能不再对应。
          </p>
        </div>
      </details>

      <div class="mneme-section-title">已封卷宗 · {{ state.volumes.length }}</div>
      <details
        v-for="volume in state.volumes.slice().reverse()"
        :key="volume.index"
        class="mneme-volume"
      >
        <summary>
          第{{ volume.index }}卷 · 【{{ volume.title }}】<span v-if="volume.timeRange"
            >【{{ volume.timeRange }}】</span
          ><span v-if="volume.auto" class="mneme-warn">（自动归档）</span>
        </summary>
        <div class="mneme-volume-recap">
          <button
            class="mneme-link mneme-rearchive"
            :disabled="!canUseSecondary || panelState.rearchiveRunning"
            :title="
              !canUseSecondary
                ? '需要先配置并启用副 API'
                : panelState.rearchiveRunning
                  ? '正在重新归档'
                  : '使用副 API 重新归档这一卷'
            "
            @click.prevent.stop="rearchive(volume)"
          >
            重新归档
          </button>
          <p class="mneme-entry-body">{{ volume.recap }}</p>
        </div>
        <details v-if="volume.entries.length" class="mneme-volume-entries">
          <summary>本卷 {{ volume.entries.length }} 条记录</summary>
          <p v-for="entry in volume.entries" :key="entry.id" class="mneme-muted">
            · {{ floorLabel(entry) }} · {{ entry.summary }}
          </p>
        </details>
      </details>

      <details class="mneme-retention-section">
        <summary class="mneme-section-title mneme-retention-summary">
          留存档案 · {{ retentionVolumes.length }} 卷
        </summary>
        <div v-if="retentionVolumes.length === 0" class="mneme-empty">
          封卷后会自动保存完整条目副本，不参与注入。
        </div>
        <details
          v-for="group in retentionGroups"
          :key="group.key"
          class="mneme-volume"
        >
          <summary>
            第 {{ group.from }}–{{ group.to }} 卷 · 共 {{ group.volumes.length }} 卷
          </summary>
          <details
            v-for="volume in group.volumes"
            :key="volume.index"
            class="mneme-volume-entries"
          >
            <summary>
              第{{ volume.index }}卷 · 【{{ volume.title }}】<span v-if="volume.timeRange"
                >【{{ volume.timeRange }}】</span
              >
            </summary>
            <p v-for="entry in volume.entries" :key="entry.id" class="mneme-muted">
              · {{ floorLabel(entry) }} · {{ importanceLabel(entry.importance) }} ·
              {{ entry.summary }}
            </p>
          </details>
        </details>
      </details>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import type { Importance, MemoryEntry, Volume } from '../../core/types.ts';
import { entryFloorLabel } from '../../core/floors.ts';
import { removeEntry } from '../../core/reduce.ts';
import { cloneData } from '../../core/clone.ts';
import { store, commitState, flushState } from '../../store/chat-state.ts';
import { settingsStore, updateSettings } from '../../store/ui-settings.ts';
import { getActiveSecondaryApi } from '../../core/presets.ts';
import { refreshInjection } from '../../host/events.ts';
import { retryOpeningRefine } from '../../host/opening-runner.ts';
import { rearchiveVolume } from '../../host/rearchive.ts';
import { scheduleWorldbookSync } from '../../host/worldbook-sync.ts';
import { panelState } from '../panel-state.ts';

const state = computed(() => store.state);
const volumeSize = computed(() => settingsStore.volumeSize);
const query = ref('');

const canUseSecondary = computed(() => getActiveSecondaryApi(settingsStore) !== null);

const storageModeLabel = computed(() =>
  settingsStore.injectionMode === 'worldbook' ? '世界书存储' : '插件存储',
);

/** 摘要来源旁的小开关：插件存储（扩展提示词）⇄ 世界书存储。 */
function toggleStorageMode(): void {
  const next = settingsStore.injectionMode === 'worldbook' ? 'prompt' : 'worldbook';
  updateSettings({ injectionMode: next });
  refreshInjection();
  scheduleWorldbookSync(true);
}

const retentionVolumes = computed<Volume[]>(() => {
  const list = state.value?.retention ?? state.value?.volumes ?? [];
  return list.slice().sort((a, b) => a.index - b.index);
});

const retentionGroups = computed(() => {
  const size = Math.max(
    1,
    settingsStore.retentionGroupSize > 0
      ? settingsStore.retentionGroupSize
      : volumeSize.value,
  );
  const list = retentionVolumes.value;
  const groups: Array<{ key: string; from: number; to: number; volumes: Volume[] }> = [];
  for (let index = 0; index < list.length; index += size) {
    const volumes = list.slice(index, index + size);
    const first = volumes[0];
    const last = volumes[volumes.length - 1];
    if (!first || !last) continue;
    groups.push({
      key: `${first.index}-${last.index}`,
      from: first.index,
      to: last.index,
      volumes,
    });
  }
  return groups.reverse();
});

function setSource(source: 'main' | 'secondary'): void {
  if (settingsStore.aiSource === source) return;
  updateSettings({ aiSource: source });
  refreshInjection();
  scheduleWorldbookSync(true);
}

async function rearchive(volume: Volume): Promise<void> {
  if (!canUseSecondary.value || panelState.rearchiveRunning) return;
  if (
    !window.confirm(
      `使用副 API 重新归档第 ${volume.index} 卷？将消耗一次副 API 请求。`,
    )
  ) {
    return;
  }
  panelState.rearchiveError = '';
  await rearchiveVolume(volume.index);
}

const editingId = ref('');
const draftEdit = reactive({
  summary: '',
  storyTime: '',
  location: '',
  importance: 'normal' as Importance,
  characters: '',
  anchor: '',
});

const numberedEntries = computed(() => {
  const list = state.value?.entries ?? [];
  return list.map((entry, index) => ({ entry, number: index + 1 }));
});

const entries = computed(() => {
  const keyword = query.value.trim();
  if (!keyword) return numberedEntries.value;
  return numberedEntries.value.filter(({ entry }) =>
    `${entry.summary}${entry.location}${entry.storyTime}`.includes(keyword),
  );
});

const latestId = computed(() => {
  const list = state.value?.entries ?? [];
  return list[list.length - 1]?.id ?? '';
});

function floorLabel(entry: MemoryEntry): string {
  return entryFloorLabel(entry, store.state?.opening?.entryId);
}

const openingStatus = computed(() => {
  const opening = store.state?.opening;
  if (!opening) return '未发现开场白';
  if (panelState.openingStage) return `开场提炼中 · ${panelState.openingStage}`;
  if (opening.summary) return '开场已提炼（原文仍会兜底注入）';
  return settingsStore.aiSource === 'secondary'
    ? '开场已收录 · 等待副 API 提炼'
    : '开场已收录 · 当前由主模型直接读取原文';
});

const canRetryOpening = computed(
  () =>
    settingsStore.aiSource === 'secondary' &&
    !!getActiveSecondaryApi(settingsStore) &&
    !!store.state?.opening &&
    !store.state?.opening?.summary,
);

function meta(entry: MemoryEntry): string {
  const clean = (value: string) => value.trim().replace(/[。.]$/, '');
  const time = entry.storyTime ? `${clean(entry.storyTime)}。` : '';
  const location = entry.location ? ` · ${clean(entry.location)}。` : '';
  return `${time}${location}` || '时间地点未记';
}

function importanceLabel(importance: Importance): string {
  return importance === 'permanent' ? '永久' : importance === 'major' ? '重要' : '普通';
}

function startEdit(entry: MemoryEntry): void {
  editingId.value = entry.id;
  draftEdit.summary = entry.summary;
  draftEdit.storyTime = entry.storyTime;
  draftEdit.location = entry.location;
  draftEdit.importance = entry.importance;
  draftEdit.characters = entry.characters.join('，');
  draftEdit.anchor = entry.anchor ?? '';
}

function saveEdit(entryId: string): void {
  if (!state.value) return;
  const summary = draftEdit.summary.trim();
  if (!summary) return;

  const next = cloneData(state.value);
  const entry = next.entries.find((item) => item.id === entryId);
  if (!entry) return;

  entry.summary = summary;
  entry.storyTime = draftEdit.storyTime.trim();
  entry.location = draftEdit.location.trim();
  entry.importance = draftEdit.importance;

  if (entry.importance === 'normal') {
    // 普通摘要不保留涉及与锚点
    entry.characters = [];
    delete entry.anchor;
  } else {
    entry.characters = draftEdit.characters
      .split(/[,，、]/)
      .map((name) => name.trim())
      .filter(Boolean);
    entry.anchor = draftEdit.anchor.trim() || undefined;
  }

  commitState(next);
  refreshInjection();
  void flushState();
  editingId.value = '';
}

function cancelEdit(): void {
  editingId.value = '';
}

function remove(entryId: string): void {
  if (!state.value) return;
  commitState(removeEntry(state.value, entryId));
  refreshInjection();
  void flushState();
}
</script>
