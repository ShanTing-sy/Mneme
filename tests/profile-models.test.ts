import test from 'node:test';
import assert from 'node:assert/strict';

function installCtx(extra: Record<string, any> = {}) {
  const ctx: any = {
    extensionSettings: {
      connectionManager: {
        profiles: [
          {
            id: 'p1',
            name: 'API 1',
            model: 'm1',
            api: 'custom',
            'api-url': 'https://a/v1',
            'secret-id': 's1',
          },
          {
            id: 'p2',
            name: 'API 2',
            model: 'm2',
            api: 'openai',
            'secret-id': 's2',
          },
        ],
      },
    },
    getRequestHeaders: () => ({ 'X-Test': 'yes' }),
    ...extra,
  };
  (globalThis as any).SillyTavern = { getContext: () => ctx };
  return ctx;
}

test('listProfiles 读取连接管理器的全量配置', async () => {
  installCtx();
  const { listProfiles } = await import('../src/host/secondary-api.ts');
  const profiles = listProfiles();
  assert.deepEqual(profiles.map((profile) => profile.id), ['p1', 'p2']);
  assert.equal(profiles[0].model, 'm1');
  assert.equal(profiles[0].apiUrl, 'https://a/v1');
  assert.equal(profiles[0].hasSecret, true);
});

test('fetchProfileModels 走酒馆服务端并返回模型名', async () => {
  installCtx();

  const originalFetch = globalThis.fetch;
  let seenUrl = '';
  let seenBody = '';
  (globalThis as any).fetch = async (url: string, init: any) => {
    seenUrl = url;
    seenBody = init.body;
    return new Response(
      JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    const { fetchProfileModels } = await import('../src/host/secondary-api.ts');
    const models = await fetchProfileModels('p1');
    assert.deepEqual(models, ['m1', 'm2']);
    assert.equal(seenUrl, '/api/backends/chat-completions/status');
    assert.match(seenBody, /https:\/\/a\/v1/);
    assert.match(seenBody, /"secret_id":"s1"/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('profile 来源通过连接管理器发送并带上模型覆盖', async () => {
  let sentProfile = '';
  let sentOverride: any = null;

  installCtx({
    ConnectionManagerRequestService: {
      async sendRequest(
        profileId: string,
        _prompt: unknown,
        _maxTokens: number,
        _options: unknown,
        override: any,
      ) {
        sentProfile = profileId;
        sentOverride = override;
        return { content: '连接配置结果' };
      },
    },
  });

  const { callSecondaryApi } = await import('../src/host/secondary-api.ts');
  const raw = await callSecondaryApi(
    {
      id: 's1',
      name: 's',
      enabled: true,
      source: 'profile',
      profileId: 'p1',
      baseUrl: '',
      apiKey: '',
      model: 'm1',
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
    [{ role: 'user', content: 'hi' }],
  );

  assert.equal(raw, '连接配置结果');
  assert.equal(sentProfile, 'p1');
  assert.equal(sentOverride.model, 'm1');
});
