import assert from 'node:assert/strict';
import { test } from 'node:test';

import { modelsUrlFor, probeKey } from '../lib/keycheck.js';

function response(status) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() { return ''; },
  };
}

test('modelsUrlFor derives the model list from a chat endpoint', () => {
  assert.equal(modelsUrlFor('https://api.siliconflow.cn/v1/chat/completions'), 'https://api.siliconflow.cn/v1/models');
  assert.equal(modelsUrlFor('https://api.siliconflow.cn/v1/'), 'https://api.siliconflow.cn/v1/models');
  assert.equal(modelsUrlFor('https://example.test/v1/responses'), 'https://example.test/v1/models');
  assert.equal(modelsUrlFor('https://example.test'), 'https://example.test/v1/models');
  assert.equal(modelsUrlFor('http://insecure.test/v1/chat/completions'), 'https://api.siliconflow.cn/v1/models');
  assert.equal(modelsUrlFor('not a url'), 'https://api.siliconflow.cn/v1/models');
});

test('probeKey reports an accepted key', async () => {
  const calls = [];
  const result = await probeKey({
    apiKey: 'sk-good-123456',
    apiBase: 'https://api.siliconflow.cn/v1/chat/completions',
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return response(200);
    },
  });
  assert.deepEqual(result, { verified: true, message: '' });
  assert.equal(calls[0].url, 'https://api.siliconflow.cn/v1/models');
  assert.equal(calls[0].options.headers.authorization, 'Bearer sk-good-123456');
});

test('probeKey rejects a refused key without echoing it', async () => {
  const result = await probeKey({ apiKey: 'sk-bad-12345678', fetchImpl: async () => response(401) });
  assert.equal(result.verified, false);
  assert.match(result.message, /拒绝/);
  assert.equal(result.message.includes('sk-bad-12345678'), false);
});

test('probeKey treats an undecidable upstream answer as unverified, not failed', async () => {
  const serverError = await probeKey({ apiKey: 'sk-key-1234567', fetchImpl: async () => response(500) });
  assert.equal(serverError.verified, null);
  assert.match(serverError.message, /HTTP 500/);

  const throttled = await probeKey({ apiKey: 'sk-key-1234567', fetchImpl: async () => response(429) });
  assert.equal(throttled.verified, null);
  assert.match(throttled.message, /限流/);
});

test('probeKey survives a network failure and a missing fetch', async () => {
  const failure = await probeKey({
    apiKey: 'sk-key-1234567',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.equal(failure.verified, null);
  assert.match(failure.message, /无法连接 SiliconFlow/);

  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = undefined;
    const noFetch = await probeKey({ apiKey: 'sk-key-1234567' });
    assert.equal(noFetch.verified, null);
    assert.match(noFetch.message, /无法联网校验/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
