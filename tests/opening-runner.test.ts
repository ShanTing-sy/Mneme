import test from 'node:test';
import assert from 'node:assert/strict';
import { createEmptyState } from '../src/core/schema.ts';

function installFakeContext() {
  const ctx: any = {
    chatId: 'chat-1',
    chatMetadata: {},
    extensionSettings: {
      mneme: {
        enabled: true,
        aiSource: 'secondary',
        activeSecondaryApiId: 'a1',
        secondaryApis: [
          {
            id: 'a1',
            name: 'API',
            enabled: true,
            source: 'custom',
            profileId: '',
            baseUrl: 'https://api.example.com/v1',
            apiKey: '',
            model: 'm',
            availableModels: [],
            promptId: null,
            params: {
              temperature: 0.3,
              topP: 1,
              maxTokens: 800,
              timeoutMs: 30000,
              retries: 0,
            },
          },
        ],
      },
    },
    async saveMetadata() {
      ctx.saved = (ctx.saved ?? 0) + 1;
    },
    saveSettingsDebounced() {},
  };
  (globalThis as any).SillyTavern = { getContext: () => ctx };

  const state = createEmptyState();
  state.opening = {
    messageId: 0,
    swipeId: 0,
    mesHash: 'h0',
    text: '雨夜，她推门进来。',
    summary: '',
    entryId: null,
    capturedAt: 1,
  };
  ctx.chatMetadata.mneme = state;
  return { ctx };
}

function stubFetch(content: string, counter: { calls: number }) {
  const original = globalThis.fetch;
  (globalThis as any).fetch = async () => {
    counter.calls += 1;
    return new Response(
      JSON.stringify({ choices: [{ message: { content } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  return () => {
    globalThis.fetch = original;
  };
}

test('提炼成功后写入开场条目并置顶', async () => {
  const { ctx } = installFakeContext();
  const {
    resetOpeningRunner,
    runOpeningRefine,
    setOpeningRefreshHandler,
  } = await import('../src/host/opening-runner.ts');
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  let refreshed = 0;
  setOpeningRefreshHandler(() => {
    refreshed += 1;
  });

  const counter = { calls: 0 };
  const restore = stubFetch(
    '<!--MNEME\n{"summary":"雨夜里她推门进来，看见了你。","storyTime":"雨夜","location":"门口"}\nMNEME-->',
    counter,
  );

  try {
    loadFromChat();
    await runOpeningRefine();
  } finally {
    restore();
    resetOpeningRunner();
  }

  const state = ctx.chatMetadata.mneme;
  assert.equal(counter.calls, 1);
  assert.equal(state.entries.length, 1);
  assert.equal(state.opening.summary, '雨夜里她推门进来，看见了你。');
  assert.equal(state.opening.entryId, state.entries[0].id);
  assert.ok(refreshed > 0);
});

test('提炼返回坏内容时不建条目并记录错误', async () => {
  const { ctx } = installFakeContext();
  const { panelState } = await import('../src/ui/panel-state.ts');
  const { resetOpeningRunner, runOpeningRefine } = await import(
    '../src/host/opening-runner.ts'
  );
  const { loadFromChat } = await import('../src/store/chat-state.ts');

  const counter = { calls: 0 };
  const restore = stubFetch('这不是记忆块', counter);

  try {
    loadFromChat();
    await runOpeningRefine();
  } finally {
    restore();
  }

  const error = panelState.openingError;
  resetOpeningRunner();

  assert.equal(counter.calls, 1);
  assert.equal(ctx.chatMetadata.mneme.entries.length, 0);
  assert.match(error, /开场提炼失败/);
});
