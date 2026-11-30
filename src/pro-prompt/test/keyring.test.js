import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  Keyring,
  KeyringError,
  maskKey,
  normalizeKeyInput,
  resolveKeyRef,
} from '../lib/keyring.js';

function fakeCredentials(options = {}) {
  const state = { value: options.value || '', source: options.source || '' };
  return {
    state,
    setCalls: [],
    unsetCalls: [],
    async resolve() {
      if (state.value === '') return undefined;
      return { value: state.value, source: state.source };
    },
    async describe() {
      if (state.value === '') return { configured: false, writable: true };
      if (state.source === 'file') {
        return { configured: true, source: 'file', writable: true, masked: 'sk-abc…wxyz' };
      }
      return { configured: true, source: state.source, writable: true };
    },
    async set(ref, value) {
      this.setCalls.push([ref, value]);
      state.value = value;
      state.source = 'file';
    },
    async unset(ref) {
      this.unsetCalls.push(ref);
      state.value = '';
      state.source = '';
    },
  };
}

test('resolveKeyRef accepts shell identifiers and falls back to the default name', () => {
  assert.equal(resolveKeyRef('SILICONFLOW_API_KEY'), 'SILICONFLOW_API_KEY');
  assert.equal(resolveKeyRef('  MY_KEY  '), 'MY_KEY');
  assert.equal(resolveKeyRef('not a name'), 'SILICONFLOW_API_KEY');
  assert.equal(resolveKeyRef(''), 'SILICONFLOW_API_KEY');
  assert.equal(resolveKeyRef(undefined), 'SILICONFLOW_API_KEY');
});

test('normalizeKeyInput rejects empty, short, oversized, and whitespace-bearing keys', () => {
  assert.equal(normalizeKeyInput('').ok, false);
  assert.equal(normalizeKeyInput('   ').ok, false);
  assert.equal(normalizeKeyInput('sk-1234').ok, false);
  assert.equal(normalizeKeyInput('sk-' + 'a'.repeat(600)).ok, false);
  assert.equal(normalizeKeyInput('sk-abc def ghij').ok, false);
  assert.equal(normalizeKeyInput('sk-abc\ndefghij').ok, false);
  assert.equal(normalizeKeyInput(42).ok, false);
  assert.deepEqual(normalizeKeyInput('  sk-abcdef123456  '), { ok: true, key: 'sk-abcdef123456' });
});

test('maskKey never exposes enough to reconstruct a key', () => {
  assert.equal(maskKey(''), '');
  assert.equal(maskKey('short'), '•••••');
  assert.equal(maskKey('sk-abcdef123456'), 'sk-abc…3456');
  assert.equal(maskKey('sk-abcdef123456').includes('def123'), false);
});

test('without a credential service the key ring keeps the config fallback writable', async () => {
  const saved = [];
  const keyring = new Keyring({
    refName: 'SILICONFLOW_API_KEY',
    fallback: {
      async save(value) { saved.push(value); return { saved: true }; },
      async clear() { return { saved: true }; },
      has() { return false; },
    },
  });
  const view = await keyring.describe();
  assert.equal(view.available, false);
  assert.equal(view.canSave, true);
  assert.equal(view.stored, false);
  assert.equal((await keyring.probe()).stored, false);
  assert.deepEqual(await keyring.save('sk-fallback-123456'), { sink: 'config', warning: undefined });
  assert.deepEqual(saved, ['sk-fallback-123456']);
});

test('the credential service stores the key, reports it masked, and clears it', async () => {
  const credentials = fakeCredentials();
  const keyring = new Keyring({ credentials, refName: 'SILICONFLOW_API_KEY' });
  assert.equal(keyring.available, true);

  const before = await keyring.describe();
  assert.equal(before.stored, false);
  assert.equal(before.masked, '');

  const result = await keyring.save('sk-stored-123456');
  assert.deepEqual(result, { sink: 'credentials' });
  assert.deepEqual(credentials.setCalls, [['SILICONFLOW_API_KEY', 'sk-stored-123456']]);

  const after = await keyring.describe();
  assert.equal(after.stored, true);
  assert.equal(after.masked, 'sk-abc…wxyz');
  assert.equal(await (async () => { const probed = await keyring.probe(); return probed.stored ? probed.key : '' })(), 'sk-stored-123456');

  const cleared = await keyring.clear();
  assert.deepEqual(cleared, { cleared: ['credentials'] });
  assert.deepEqual(credentials.unsetCalls, ['SILICONFLOW_API_KEY']);
  assert.equal((await keyring.probe()).stored, false);
});

test('an environment-sourced credential is ambient, not sidebar-stored', async () => {
  const credentials = fakeCredentials({ value: 'sk-from-env-123456', source: 'env' });
  const keyring = new Keyring({ credentials });
  const view = await keyring.describe();
  assert.equal(view.stored, false);
  assert.equal(view.masked, '');
  assert.equal((await keyring.probe()).stored, false);
  assert.equal(await (async () => { const probed = await keyring.probe(); return probed.ambient ? probed.key : '' })(), 'sk-from-env-123456');
});

test('a key ring with no write path refuses the save with a stable code', async () => {
  const keyring = new Keyring({});
  assert.equal(keyring.canSave, false);
  await assert.rejects(
    () => keyring.save('sk-nowhere-123456'),
    error => error instanceof KeyringError && error.code === 'KEY_STORE_UNAVAILABLE' && error.status === 409,
  );
  await assert.rejects(
    () => keyring.save('short'),
    error => error instanceof KeyringError && error.code === 'KEY_INVALID' && error.status === 400,
  );
});

test('a credential service that activates late is picked up on the next call', async () => {
  let current = null;
  const keyring = new Keyring({ credentials: () => current });
  const before = await keyring.describe();
  assert.equal(before.available, false);
  assert.equal((await keyring.probe()).stored, false);

  // Cordis activates service fibers asynchronously: the seam appears after apply.
  current = fakeCredentials({ value: 'sk-late-123456', source: 'file' });
  const after = await keyring.describe();
  assert.equal(after.available, true);
  assert.equal(after.stored, true);
  assert.equal(await (async () => { const probed = await keyring.probe(); return probed.stored ? probed.key : '' })(), 'sk-late-123456');
});
