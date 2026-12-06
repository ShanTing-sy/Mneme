import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';

class MemoryStorage {
  private data = new Map<string, string>();
  get length(): number {
    return this.data.size;
  }
  clear(): void {
    this.data.clear();
  }
  getItem(key: string): string | null {
    return this.data.has(key) ? this.data.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
  key(index: number): string | null {
    return [...this.data.keys()][index] ?? null;
  }
}

function installEnvironment() {
  const ls = new MemoryStorage();
  (globalThis as any).localStorage = ls;

  const chats: Record<string, { chatMetadata: any; chatId: string }> = {
    A: { chatMetadata: { integrity: 'a' }, chatId: 'A' },
    B: { chatMetadata: { integrity: 'b' }, chatId: 'B' },
  };

  const ctx: any = {
    chatId: 'A',
    chatMetadata: chats.A.chatMetadata,
    characterId: 0,
    characters: [{ name: '甲', avatar: 'jia.png' }],
    extensionSettings: {},
    async saveMetadata() {},
    saveSettingsDebounced() {},
  };
  (globalThis as any).SillyTavern = { getContext: () => ctx };

  return { ctx, chats, ls };
}

function stateWithVolume(): any {
  const state = createEmptyState();
  state.entries = [];
  state.volumes = [
    {
      index: 1,
      title: '第一卷',
      timeRange: '',
      recap: '封卷复盘',
      entries: [],
      sealedAt: 1,
      auto: true,
    },
  ];
  state.retention = JSON.parse(JSON.stringify(state.volumes));
  state.stats = { totalEntries: 10, sealedVolumes: 1 };
  return state;
}

test('聊天元数据未加载时，不读取也不写入空账本', async () => {
  const { ctx } = installEnvironment();
  ctx.chatMetadata = {};
  ctx.chatId = 'A';

  const { store, loadFromChat, commitState } = await import(
    '../src/store/chat-state.ts'
  );

  assert.equal(loadFromChat(), null);
  assert.equal(store.state, null);

  commitState(createEmptyState());
  assert.equal(ctx.chatMetadata.mneme, undefined);
});

test('聊天存档丢失 mneme 时，从本地镜像恢复并写回', async () => {
  const { ctx } = installEnvironment();
  const { loadFromChat, commitState } = await import('../src/store/chat-state.ts');

  loadFromChat();
  commitState(stateWithVolume());
  assert.equal(ctx.chatMetadata.mneme.volumes.length, 1);

  // 模拟聊天文件被旧快照覆盖：mneme 整个消失，但仍是同一场聊天
  ctx.chatMetadata = { integrity: 'a' };

  const recovered = loadFromChat();
  assert.equal(recovered?.volumes.length, 1);
  assert.equal(ctx.chatMetadata.mneme.volumes.length, 1);
});

test('聊天存档比镜像旧时，用镜像的已封卷宗恢复', async () => {
  const { ctx } = installEnvironment();
  const { loadFromChat, commitState } = await import('../src/store/chat-state.ts');

  loadFromChat();
  commitState(stateWithVolume());

  const stale = createEmptyState() as any;
  stale.updatedAt = Date.now() - 5000;
  ctx.chatMetadata = { integrity: 'a', mneme: stale };

  const recovered = loadFromChat();
  assert.equal(recovered?.volumes.length, 1);
});

test('用户恢复很旧的检查点时，不用镜像覆盖', async () => {
  const { ctx } = installEnvironment();
  const { loadFromChat, commitState } = await import('../src/store/chat-state.ts');

  loadFromChat();
  commitState(stateWithVolume());

  const checkpoint = createEmptyState() as any;
  checkpoint.updatedAt = Date.now() - 60 * 60 * 1000;
  ctx.chatMetadata = { integrity: 'a', mneme: checkpoint };

  const restored = loadFromChat();
  assert.equal(restored?.volumes.length, 0);
  assert.equal(ctx.chatMetadata.mneme.volumes.length, 0);
});

test('初始化解析期间切换聊天，不会把旧账本写进新聊天', async () => {
  const { ctx } = installEnvironment();
  const { loadFromChat } = await import('../src/store/chat-state.ts');
  const { runInitParse } = await import('../src/host/init-parse.ts');

  loadFromChat();
  ctx.generateRaw = async () => {
    // 模拟请求期间用户切到另一场聊天
    ctx.chatId = 'B';
    ctx.chatMetadata = { integrity: 'b' };
    return '{"bonds":[{"name":"甲","initialScore":50,"impression":"来自旧聊天"}],"timeline":[]}';
  };

  await runInitParse({ bonds: true, timeline: false });
  assert.equal(ctx.chatMetadata.mneme, undefined);
});

test('不同聊天各自使用自己的镜像，互不串档', async () => {
  const { ctx, chats } = installEnvironment();
  const { loadFromChat, commitState } = await import('../src/store/chat-state.ts');

  loadFromChat();
  commitState(stateWithVolume());

  // 切到 B：B 是空聊天
  ctx.chatId = 'B';
  ctx.chatMetadata = chats.B.chatMetadata;
  const b = loadFromChat();
  assert.equal(b?.volumes.length, 0);

  const bState = createEmptyState() as any;
  bState.stats.totalEntries = 3;
  commitState(bState);
  assert.equal(chats.B.chatMetadata.mneme.volumes.length, 0);

  // 切回 A：A 的已封卷宗还在
  ctx.chatId = 'A';
  ctx.chatMetadata = chats.A.chatMetadata;
  const a = loadFromChat();
  assert.equal(a?.volumes.length, 1);
});
