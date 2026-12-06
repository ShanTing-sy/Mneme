import test from 'node:test';
import assert from 'node:assert/strict';
import { hashText } from '../src/core/hash.ts';

function installFakeContext() {
  const handlers: Record<string, Function[]> = {};
  const ctx: any = {
    name1: 'user',
    chat: [],
    chatMetadata: { integrity: 'test' },
    extensionSettings: {},
    characters: [{ name: '甲' }],
    characterId: 0,
    eventTypes: {
      MESSAGE_RECEIVED: 'message_received',
      MESSAGE_EDITED: 'message_edited',
      MESSAGE_DELETED: 'message_deleted',
      MESSAGE_SWIPED: 'message_swiped',
      CHAT_CHANGED: 'chat_changed',
      GENERATION_STARTED: 'generation_started',
      GENERATE_AFTER_DATA: 'generate_after_data',
    },
    eventSource: {
      on(event: string, handler: Function) {
        (handlers[event] ??= []).push(handler);
      },
    },
    setExtensionPrompt(key: string, value: string) {
      ctx.injected = { key, value };
    },
    updateMessageBlock() {
      ctx.rendered = (ctx.rendered ?? 0) + 1;
    },
    async saveMetadata() {
      ctx.saved = (ctx.saved ?? 0) + 1;
    },
    saveSettingsDebounced() {
      ctx.settingsSaved = (ctx.settingsSaved ?? 0) + 1;
    },
  };
  (globalThis as any).SillyTavern = { getContext: () => ctx };
  return { ctx, handlers };
}

test('strips the block, records the entry and rebuilds the injection', async () => {
  const { ctx } = installFakeContext();
  const { onMessageReceived } = await import('../src/host/events.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  const body = '她抬头看了你一眼。';
  ctx.chat.push({
    mes: `${body}\n<!--MNEME\n{"summary":"她抬头看了你一眼。","bonds":[{"name":"甲","delta":2,"event":"对视"}]}\nMNEME-->`,
    is_user: false,
    swipe_id: 0,
    swipes: [],
  });

  await onMessageReceived(0, 'normal');

  // 聊天正文与记忆块都保留；只在发给模型时剔除
  assert.match(ctx.chat[0].mes, /MNEME/);
  assert.match(ctx.chat[0].mes, /她抬头看了你一眼/);
  assert.equal(ctx.chatMetadata.mneme.entries.length, 1);
  assert.equal(ctx.chatMetadata.mneme.entries[0].mesHash, hashText(body));
  assert.match(ctx.injected.value, /Mneme·记录要求/);
});

test('keeps a raw entry when JSON is broken but the block exists', async () => {
  const { ctx } = installFakeContext();
  const { onMessageReceived } = await import('../src/host/events.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '正文\n<!--MNEME {oops} MNEME-->', is_user: false, swipe_id: 0, swipes: [] });

  await onMessageReceived(0, 'normal');

  assert.match(ctx.chat[0].mes, /正文/);
  assert.match(ctx.chat[0].mes, /MNEME/);
  assert.equal(ctx.chatMetadata.mneme.entries.length, 1);
  assert.equal(ctx.chatMetadata.mneme.entries[0].source, 'raw');
});

test('记录裁剪条数并在切换聊天时重置会话计数', async () => {
  const { handlers } = installFakeContext();
  const { initHost } = await import('../src/host/events.ts');
  const { panelState } = await import('../src/ui/panel-state.ts');

  initHost();

  const prompt: Array<{ role: string; content: string }> = [
    { role: 'system', content: '<Mneme·记录要求>账本</Mneme·记录要求>' },
  ];
  for (let i = 1; i <= 15; i += 1) {
    prompt.push({ role: 'user', content: '问题' + i });
    prompt.push({ role: 'assistant', content: '回答' + i });
  }
  handlers['generate_after_data'][0]({ prompt });

  assert.equal(panelState.trimmedLast, 10);
  assert.ok(panelState.trimmedAt > 0);

  panelState.missing = 3;
  panelState.raw = 2;
  panelState.ballDot = true;
  await handlers['chat_changed'][0]();

  assert.equal(panelState.missing, 0);
  assert.equal(panelState.raw, 0);
  assert.equal(panelState.trimmedLast, 0);
  assert.equal(panelState.trimmedAt, 0);
  assert.equal(panelState.ballDot, false);
});

test('first_message 只采集开场白，不计入漏写', async () => {
  const { ctx } = installFakeContext();
  const { onMessageReceived } = await import('../src/host/events.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '开场白正文', is_user: false, is_system: false, swipe_id: 0 });

  await onMessageReceived(0, 'first_message');

  assert.equal(ctx.chatMetadata.mneme.opening.text, '开场白正文');
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
  assert.equal(ctx.chat[0].mes, '开场白正文');
});

test('切换开场白会移除旧的开场条目', async () => {
  const { ctx } = installFakeContext();
  const { captureOpeningForChat } = await import('../src/host/events.ts');
  const { store, loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '开场 A', is_user: false, is_system: false, swipe_id: 0 });
  captureOpeningForChat();

  store.state!.entries.push({
    id: 'opening-entry',
    messageId: 0,
    swipeId: 0,
    mesHash: 'h',
    at: 1,
    storyTime: '',
    location: '',
    summary: '旧开场摘要',
    characters: [],
    result: '',
    importance: 'normal',
    volume: 1,
    source: 'model',
  });
  store.state!.opening!.entryId = 'opening-entry';
  store.state!.opening!.summary = '旧开场摘要';

  ctx.chat[0].swipe_id = 1;
  ctx.chat[0].mes = '开场 B';
  captureOpeningForChat();

  assert.equal(ctx.chatMetadata.mneme.opening.text, '开场 B');
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
});

test('页面初始化不会在聊天元数据未加载时覆写 mneme', async () => {
  const { ctx } = installFakeContext();
  const { refreshInjection, onChatChanged } = await import('../src/host/events.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  loadFromChat();
  ctx.chat.push({ mes: '开场白', is_user: false, is_system: false, swipe_id: 0 });

  // 模拟切聊天途中：chat_metadata 被整体置空
  ctx.chatMetadata = {};
  refreshInjection();
  assert.equal(ctx.chatMetadata.mneme, undefined);

  // 目标聊天的元数据装载完成（有 integrity、但还没有 mneme）后，才允许采集
  ctx.chatMetadata = { integrity: 'loaded' };
  await onChatChanged();
  assert.equal(ctx.chatMetadata.mneme.opening.text, '开场白');
});
