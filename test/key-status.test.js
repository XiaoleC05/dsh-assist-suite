// The key card must not cost a second provider round trip.
import assert from 'node:assert/strict'
import { test } from 'node:test'
test('one status call probes the store once and serves the key card', async () => {
  const { KeyResolver } = await import('../src/pro-prompt/lib/key.js')
  let probes = 0
  let describes = 0
  const keyring = {
    async probe() {
      probes += 1
      return {
        key: 'sk-test',
        stored: true,
        ambient: false,
        facts: { ref: 'SILICONFLOW_API_KEY', available: true, canSave: true, writable: true, stored: true, masked: 'sk-t•••est' },
      }
    },
    async describe() {
      describes += 1
      return { ref: 'SILICONFLOW_API_KEY', available: true, canSave: true, writable: true, stored: true, masked: 'sk-t•••est' }
    },
  }
  const resolver = new KeyResolver({ config: { apiKey: '', apiKeyEnvFile: '', apiKeyEnvName: 'SILICONFLOW_API_KEY' }, keyring })
  const [first, second] = await Promise.all([resolver.status(), resolver.status()])
  assert.equal(probes, 1, 'the two clients share one probe')
  assert.equal(describes, 0, 'the view reuses the probe facts')
  assert.equal(first.configured, true)
  assert.equal(first.store.masked, 'sk-t•••est')
  assert.deepEqual(first.store, second.store)

  await resolver.status()
  assert.equal(probes, 2, 'a settled probe is never reused')
  resolver.invalidate()
  await resolver.status()
  assert.equal(probes, 3, 'an explicit invalidation still starts a fresh probe')
})

