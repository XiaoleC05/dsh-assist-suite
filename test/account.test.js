// The account probe behind the panel's balance line.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CONSOLE_URL, DOCS_URL, SITE_URL, fetchAccount, fetchBalance } from '../src/pro-prompt/lib/account.js'

function response(status, body) {
  return {
    status,
    async text() { return typeof body === 'string' ? body : JSON.stringify(body) },
  }
}

test('a live account returns the three balances', async () => {
  const seen = []
  const result = await fetchBalance({
    apiBase: 'https://api.siliconflow.cn/v1',
    key: 'sk-test',
    fetchImpl: async (url, options) => {
      seen.push({ url, auth: options.headers.authorization })
      return response(200, { data: { balance: '0.88', chargeBalance: '88.00', totalBalance: '88.88', status: 'normal' } })
    },
  })
  assert.deepEqual(result, { available: true, total: '88.88', charge: '88.00', gift: '0.88', status: 'normal' })
  assert.equal(seen[0].url, 'https://api.siliconflow.cn/v1/user/info')
  assert.equal(seen[0].auth, 'Bearer sk-test')
})

test('the retired endpoint is reported as such, not as zero', async () => {
  const balance = await fetchBalance({ apiBase: 'https://api.siliconflow.cn/v1', key: 'sk-test', fetchImpl: async () => response(410, '') })
  assert.deepEqual(balance, { available: false, reason: 'retired' })
})

test('a rejected key and a broken answer stay distinguishable', async () => {
  const unauthorized = await fetchBalance({ apiBase: 'https://api.siliconflow.cn/v1', key: 'sk-bad', fetchImpl: async () => response(401, {}) })
  assert.equal(unauthorized.reason, 'unauthorized')
  const broken = await fetchBalance({ apiBase: 'https://api.siliconflow.cn/v1', key: 'sk-test', fetchImpl: async () => response(200, { data: {} }) })
  assert.equal(broken.reason, 'invalid-response')
  const offline = await fetchBalance({
    apiBase: 'https://api.siliconflow.cn/v1',
    key: 'sk-test',
    fetchImpl: async () => { throw new Error('ECONNRESET') },
  })
  assert.equal(offline.reason, 'network')
})

test('a profile without a key never calls the provider', async () => {
  let calls = 0;
  const balance = await fetchBalance({ apiBase: 'https://api.siliconflow.cn/v1', key: '', fetchImpl: async () => { calls += 1; return response(200, {}) } })
  assert.equal(balance.reason, 'no-key')
  assert.equal(calls, 0)
})

test('the panel gets provider links with every answer', async () => {
  const account = await fetchAccount({ apiBase: 'https://api.siliconflow.cn/v1', key: 'sk-test', fetchImpl: async () => response(410, '') })
  assert.equal(account.site, SITE_URL)
  assert.equal(account.console, CONSOLE_URL)
  assert.equal(account.docs, DOCS_URL)
  assert.equal(account.balance.reason, 'retired')
})
