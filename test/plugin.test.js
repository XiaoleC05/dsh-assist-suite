// Fused-entry integration: one plugin, three modules, one registration surface.
//
// Runs the real root entry with a service double, so a restructured tree that
// loses a module, a tool, a route or the runtime skill fails here first.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import * as plugin from '../index.js'

function fakeContext(serviceOverrides = {}) {
  const tools = new Map()
  const skills = []
  const events = []
  const handlers = new Map()
  const routes = new Map()
  const sections = []
  const services = {
    tools: {
      register(definition) {
        const name = definition.name ?? definition.id ?? 'tool-' + String(tools.size)
        tools.set(name, definition)
        return () => tools.delete(name)
      },
    },
    webServer: {
      getOrigin: () => 'http://127.0.0.1:1',
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    skills: {
      register(definition) {
        skills.push(definition)
        return () => {}
      },
    },
    connection: { requestRejection: () => undefined },
    systemPrompt: {
      section(definition) {
        sections.push(definition)
        return () => {}
      },
      context() {
        return () => {}
      },
    },
    ...serviceOverrides,
  }
  // A real Cordis context exposes services both as properties and through get().
  const ctx = {
    ...services,
    get: (name) => services[name],
    on(event, handler) {
      events.push(event)
      if (typeof handler === 'function') {
        if (!handlers.has(event)) handlers.set(event, [])
        handlers.get(event).push(handler)
      }
      return () => {}
    },
    effect: (fn) => fn(),
    logger: { info() {}, warn() {}, error() {} },
    fiber: { entry: { id: 'assist-core' } },
  }
  return { ctx, tools, skills, events, handlers, routes, sections, services }
}

test('the fused entry registers the memory tools, panel routes, input routes and restart routes', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })

  const toolNames = [...harness.tools.keys()].sort()
  assert.equal(toolNames.length, 8, 'the memory module owns eight tools: ' + toolNames.join(', '))
  for (const name of ['confluence_board', 'confluence_context', 'confluence_inbox', 'confluence_memory', 'confluence_profile', 'confluence_recall', 'confluence_send', 'confluence_style']) {
    assert.ok(toolNames.includes(name), 'missing tool ' + name)
  }

  for (const path of [
    '/confluence/panel/ping',
    '/pro-prompt/status',
    '/pro-prompt/optimize',
    '/pro-prompt/voice/process',
    '/pro-prompt/default-mode',
    '/pro-prompt/key',
    '/assist-suite/restart/status',
    '/assist-suite/restart',
    '/assist-suite/style',
  ]) {
    assert.ok(harness.routes.has(path), 'missing route ' + path)
  }

  const styleSection = harness.sections.find(section => section.name === 'assist-style')
  assert.ok(styleSection !== undefined, 'the style section must be mounted')
  assert.match(styleSection.text, /DeepSeek Harness/)
  assert.ok(styleSection.text.length <= 1600)

  assert.deepEqual(harness.skills.map(skill => skill.name), ['output-quality', 'grilling', 'grill-me'])
  const grilling = harness.skills.find(skill => skill.name === 'grilling')
  assert.match(grilling.content, /设计树/)
  assert.match(grilling.content, /前沿/)
  assert.match(grilling.content, /ask_user_question/)
  assert.match(grilling.content, /推荐答案/)
  const wrapper = harness.skills.find(skill => skill.name === 'grill-me')
  assert.equal(wrapper.invocation.modelInvocable, false, 'the wrapper is user-invoked only')
  assert.match(wrapper.content, /grilling/)
  assert.equal(harness.events.includes('llm/stream'), false, 'no model-stream hook is registered')
})

test('the input-enhancement status route answers with the current version and key view', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  const route = harness.routes.get('/pro-prompt/status')
  const request = { method: 'GET', headers: {} }
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  await route.handler(request, response)
  assert.equal(response.statusCode, 200)
  const payload = JSON.parse(response.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.data.version, '1.5.0')
  assert.equal(payload.data.quickPrompts.length, 5, 'the composer gets the preset prompts')
  assert.equal(typeof payload.data.quickPrompts[0].text, 'string')
  assert.equal(payload.data.key.ref, 'SILICONFLOW_API_KEY')
  assert.equal(typeof payload.data.key.canSave, 'boolean')
  assert.equal(JSON.stringify(payload).includes('sk-'), false, 'the status must never carry a key')
})

test('the restart status route answers desktop facts through the resource handler', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  const route = harness.routes.get('/assist-suite/restart/status')
  const response = await route.resource(new Request('http://127.0.0.1:1/assist-suite/restart/status'))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.ok, true)
  assert.equal(typeof payload.desktop, 'boolean')
  assert.equal(typeof payload.platform, 'string')
})

test('a credential seam that activates after the plugin still reaches the status route', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })

  // Cordis activates service fibers asynchronously, so the seam can appear after
  // the plugin was applied; the key ring resolves it per call instead of capturing it.
  harness.services.credentials = {
    async describe() { return { configured: true, source: 'file', writable: true, masked: 'sk-abc…3456' } },
    async resolve() { return { value: 'sk-live-key-123456', source: 'file' } },
    async set() {},
    async unset() {},
  }

  const route = harness.routes.get('/pro-prompt/status')
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  await route.handler({ method: 'GET', headers: {} }, response)
  const payload = JSON.parse(response.body)
  assert.equal(payload.data.configured, true, 'the key must resolve through the late seam')
  assert.equal(payload.data.key.stored, true)
  assert.equal(payload.data.key.available, true)
  assert.equal(payload.data.key.sourceLabel, '凭据存储')
  assert.equal(response.body.includes('sk-live-key-123456'), false, 'the status must not leak the key')
})

test('the style checker listens to committed messages and counts banned words', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  assert.ok(harness.events.includes('session/event'), 'the style check must subscribe to session events')
  assert.equal(harness.events.includes('llm/stream'), false, 'no model-stream rewriting remains')

  const handlers = harness.handlers.get('session/event') ?? []
  assert.ok(handlers.length > 0)
  const settle = text => ({
    type: 'assistant/message',
    data: { turn: 1, step: 1, stream: [{ type: 'text-delta', index: 0, text }] },
  })
  for (const handler of handlers) {
    handler({}, settle('这套方案可以赋能团队，形成闭环。'))
    handler({}, settle('先改配置，再跑一次测试。'))
    handler({}, settle('示例：`赋能` 出现在代码里不算。'))
  }

  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  await harness.routes.get('/assist-suite/style').handler({ method: 'GET', headers: {} }, response)
  const payload = JSON.parse(response.body)
  assert.equal(payload.data.check.checked, 3, 'three settled messages were inspected')
  assert.equal(payload.data.check.hits, 1, 'only the prose with two banned words counts')
  assert.equal(payload.data.check.byWord['赋能'], 1)
  assert.equal(payload.data.check.byWord['闭环'], 1)
})

test('modules tolerate a profile without a web server, tools or skills service', () => {
  const ctx = { get: () => undefined, on: () => () => {}, effect: (fn) => fn(), logger: { info() {}, warn() {}, error() {} } }
  assert.doesNotThrow(() => plugin.apply(ctx, { confluence: {}, proPrompt: {} }))
})

test('POST /assist-suite/restart hands the restart to the helper instead of killing the host', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  const route = harness.routes.get('/assist-suite/restart')
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    resume() {},
    async *[Symbol.asyncIterator]() {},
  }
  const previousNode = process.env.ELECTRON_RUN_AS_NODE
  const previousDryRun = process.env.ASSIST_SUITE_RESTART_DRY_RUN
  process.env.ELECTRON_RUN_AS_NODE = '1'
  process.env.ASSIST_SUITE_RESTART_DRY_RUN = '1'
  try {
    await route.handler(request, response)
  } finally {
    if (previousNode === undefined) delete process.env.ELECTRON_RUN_AS_NODE
    else process.env.ELECTRON_RUN_AS_NODE = previousNode
    if (previousDryRun === undefined) delete process.env.ASSIST_SUITE_RESTART_DRY_RUN
    else process.env.ASSIST_SUITE_RESTART_DRY_RUN = previousDryRun
  }
  assert.equal(response.statusCode, 202)
  assert.deepEqual(JSON.parse(response.body), { ok: true })
})

test('POST /assist-suite/restart explains a non-desktop host with 409', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  const route = harness.routes.get('/assist-suite/restart')
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  const request = { method: 'POST', headers: {}, resume() {}, async *[Symbol.asyncIterator]() {} }
  const previous = process.env.ELECTRON_RUN_AS_NODE
  delete process.env.ELECTRON_RUN_AS_NODE
  try {
    await route.handler(request, response)
  } finally {
    if (previous !== undefined) process.env.ELECTRON_RUN_AS_NODE = previous
  }
  assert.equal(response.statusCode, 409)
  assert.equal(JSON.parse(response.body).error.code, 'not-desktop')
})

test('the account route asks for a key instead of calling the provider', async () => {
  const harness = fakeContext()
  await plugin.apply(harness.ctx, { confluence: {}, proPrompt: {} })
  const route = harness.routes.get('/pro-prompt/account')
  assert.ok(route !== undefined, 'the account route must be registered')
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
  await route.handler({ method: 'GET', headers: {} }, response)
  assert.equal(response.statusCode, 409)
  assert.equal(JSON.parse(response.body).error.code, 'KEY_REQUIRED')
})

