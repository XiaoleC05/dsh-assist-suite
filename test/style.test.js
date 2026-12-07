// Style presets: catalog shape, config bounds, section text, and the picker route.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { SCENARIOS, STYLES, STYLE_BY_ID, stylesByGroup } from '../src/style/catalog.js'
import { DEFAULTS, normalizeStyleConfig, withSelections } from '../src/style/config.js'
import { MAX_SECTION_CHARS, SECTION_NAME, buildStyleSection } from '../src/style/text.js'
import { STYLE_PATH, apply } from '../src/style/index.js'

function fakeHost(options = {}) {
  const routes = new Map()
  const sections = []
  const services = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => routes.delete(route.path)
      },
    },
    systemPrompt: {
      section(definition) {
        sections.push(definition)
        return () => {}
      },
    },
    connection: { requestRejection: () => undefined },
    ...(options.services ?? {}),
  }
  const handlers = new Map()
  const ctx = {
    ...services,
    get: name => services[name],
    effect: fn => fn(),
    on(event, handler) {
      if (!handlers.has(event)) handlers.set(event, [])
      handlers.get(event).push(handler)
      return () => {}
    },
    logger: { info() {}, warn() {}, error() {} },
    fiber: { entry: { id: 'assist-core' } },
  }
  return { ctx, routes, sections, services, handlers }
}

function mockResponse() {
  return {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(text) { if (typeof text === 'string') this.body += text },
  }
}

function request(method, body) {
  const chunks = body === undefined ? [] : [Buffer.from(JSON.stringify(body))]
  return {
    method,
    headers: {},
    async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk },
  }
}

test('the catalog carries five groups, fifteen styles and four scenarios', () => {
  assert.equal(STYLES.length, 15)
  assert.equal(SCENARIOS.length, 4)
  assert.equal(stylesByGroup().length, 5)
  assert.equal(new Set(STYLES.map(style => style.id)).size, 15)
  for (const style of STYLES) {
    assert.ok(style.anchor.length >= 10, style.id + ' anchor too short')
    assert.ok(style.rules.length >= 1, style.id + ' needs a checkable rule')
    assert.ok(stylesByGroup().some(group => group.id === style.group))
  }
  for (const scenario of SCENARIOS) {
    assert.ok(STYLE_BY_ID.has(scenario.defaultStyle), scenario.id + ' default must exist')
  }
})

test('an empty or broken config falls back to the documented defaults', () => {
  const clean = normalizeStyleConfig(undefined)
  assert.deepEqual(clean.config.selections, { ...DEFAULTS.selections })
  assert.deepEqual(clean.warnings, [])
  assert.equal(clean.config.enabled, true)
  assert.equal(clean.config.enforce, 'flag')

  const broken = normalizeStyleConfig({
    enabled: 'no',
    enforce: 'rewrite',
    selections: { reply: 'nope', unknown: 'im-peer', code: 'manual' },
    bannedWords: [' 赋能 ', '赋能', 42, 'x'.repeat(40)],
  })
  assert.equal(broken.config.enabled, false)
  assert.equal(broken.config.enforce, 'rewrite')
  assert.equal(broken.config.selections.reply, DEFAULTS.selections.reply)
  assert.equal(broken.config.selections.code, 'manual')
  assert.equal(broken.config.selections.unknown, undefined)
  assert.deepEqual(broken.config.bannedWords, ['赋能', 'x'.repeat(12)])
  assert.ok(broken.warnings.length >= 2)
})

test('selections merge without dropping untouched scenarios', () => {
  const base = normalizeStyleConfig({}).config
  const merged = withSelections(base, { docs: 'feynman' })
  assert.equal(merged.config.selections.docs, 'feynman')
  assert.equal(merged.config.selections.reply, base.selections.reply)
  assert.deepEqual(merged.warnings, [])
  const rejected = withSelections(base, { docs: 'missing' })
  assert.equal(rejected.config.selections.docs, base.selections.docs)
  assert.equal(rejected.warnings.length, 1)
})

test('the section text carries the identity, all four briefs and the banned words', () => {
  const { config } = normalizeStyleConfig({})
  const section = buildStyleSection(config)
  assert.equal(section.name, SECTION_NAME)
  assert.ok(section.chars > 200 && section.chars <= MAX_SECTION_CHARS)
  assert.match(section.text, /DeepSeek Harness/)
  assert.match(section.text, /DeepSeek-V4\.1-Flash/)
  for (const scenario of SCENARIOS) {
    assert.ok(section.text.includes(scenario.name), 'missing scenario ' + scenario.id)
    const style = STYLE_BY_ID.get(scenario.defaultStyle)
    assert.ok(section.text.includes(style.brief ?? style.anchor), 'missing brief ' + scenario.id)
  }
  assert.match(section.text, /禁用词/)
  assert.match(section.text, /不要.*说得|不写代码正在做什么|不总结/)
})

test('a switched-off config injects nothing', () => {
  const { config } = normalizeStyleConfig({ enabled: false })
  const section = buildStyleSection(config)
  assert.equal(section.text, '')
  assert.equal(section.chars, 0)
})

test('GET /assist-suite/style returns the catalog and the current selection', async () => {
  const host = fakeHost()
  apply(host.ctx, { selections: { reply: 'socratic' } })
  const route = host.routes.get(STYLE_PATH)
  assert.ok(route, 'style route must be registered')
  const response = mockResponse()
  await route.handler(request('GET'), response)
  assert.equal(response.statusCode, 200)
  const payload = JSON.parse(response.body)
  assert.equal(payload.ok, true)
  assert.equal(payload.data.selections.reply, 'socratic')
  assert.equal(payload.data.catalog.styles ?? payload.data.catalog.groups.length, 5)
  assert.equal(payload.data.catalog.scenarios.length, 4)
  assert.ok(payload.data.section.text.includes('DeepSeek Harness'))
})

test('POST /assist-suite/style saves through the config editor and remounts the section', async () => {
  const edits = []
  const host = fakeHost({
    services: {
      configEditor: {
        async edit(entry, change) { edits.push({ entry, next: change({ confluence: {} }) }) },
      },
    },
  })
  apply(host.ctx, {})
  const route = host.routes.get(STYLE_PATH)
  const response = mockResponse()
  await route.handler(request('POST', { selections: { docs: 'feynman' } }), response)
  assert.equal(response.statusCode, 200)
  const payload = JSON.parse(response.body)
  assert.equal(payload.data.selections.docs, 'feynman')
  assert.equal(payload.data.persisted, true)
  assert.equal(edits.length, 1)
  assert.equal(edits[0].next.style.selections.docs, 'feynman')
  assert.equal(host.sections.length, 2, 'the section is remounted with the new text')
  assert.ok(host.sections[1].text.includes('用生活比喻'), 'the feynman brief must reach the new section')
})

test('POST rejects an unknown style with 400 and keeps the old selection', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const route = host.routes.get(STYLE_PATH)
  const response = mockResponse()
  await route.handler(request('POST', { selections: { reply: 'not-a-style' } }), response)
  assert.equal(response.statusCode, 400)
  assert.equal(JSON.parse(response.body).error.code, 'SELECTION_INVALID')
})

test('a profile without a system prompt still serves the picker', async () => {
  const host = fakeHost({ services: { systemPrompt: undefined } })
  const mounted = apply(host.ctx, {})
  assert.equal(host.sections.length, 0)
  const route = host.routes.get(STYLE_PATH)
  const response = mockResponse()
  await route.handler(request('GET'), response)
  assert.equal(response.statusCode, 200)
  assert.equal(mounted.getState().selections.reply, DEFAULTS.selections.reply)
})

test('the checker reads assistant text and ignores code spans', async () => {
  const { compileMatcher, stripCode, textOfStream, recordHits, createCheckStats } = await import('../src/style/check.js')

  const stream = [
    { type: 'text-delta', index: 0, text: '这套方案' },
    { type: 'text-delta', index: 0, text: '可以赋能团队。' },
    { type: 'text-delta', index: 1, text: '\n再补一句闭环。' },
  ]
  assert.equal(textOfStream(stream), '这套方案可以赋能团队。\n再补一句闭环。')
  assert.equal(textOfStream([{ type: 'block-end', index: 0, block: { type: 'text', text: '兜底文本' } }]), '兜底文本')
  assert.equal(textOfStream(undefined), '')

  assert.equal(stripCode('看 `赋能` 这个词'), '看   这个词')
  assert.equal(stripCode('```js\nconst a = 1 // 赋能\n```\n正文'), ' \n正文')
  assert.deepEqual(compileMatcher(['赋能', '闭环', '抓手'])('这套方案可以赋能团队，形成闭环。'), ['赋能', '闭环'])
  assert.deepEqual(compileMatcher(['赋能'])('示例：`赋能` 出现在代码里'), [])
  assert.deepEqual(compileMatcher(['赋能'])('clean prose'), [])

  const stats = createCheckStats()
  for (let index = 0; index < 25; index += 1) recordHits(stats, ['赋能'], index)
  assert.equal(stats.hits, 25)
  assert.equal(stats.byWord['赋能'], 25)
  assert.equal(stats.recent.length, 20)
  assert.equal(stats.recent.at(-1).at, 24)
})

test('the compiled matcher scans once and keeps config order', async () => {
  const { compileMatcher } = await import('../src/style/check.js')
  const words = ['赋能', '闭环', '抓手']
  const match = compileMatcher(words)
  const text = '闭环先做，再谈赋能。'
  assert.deepEqual(match(text), ['赋能', '闭环'], 'result follows the configured order')
  assert.deepEqual([...match(text)].sort(), [...words].filter(word => text.includes(word)).sort(), 'same words as a straight scan')
  assert.deepEqual(match('`赋能` 在代码里'), [])
  assert.deepEqual(compileMatcher([])('赋能'), [])
})

test('the style section stays inside its token budget', async () => {
  const { normalizeStyleConfig } = await import('../src/style/config.js')
  const { buildStyleSection } = await import('../src/style/text.js')
  const section = buildStyleSection(normalizeStyleConfig({}).config)
  assert.ok(section.chars <= 420, 'section grew past the budget: ' + section.chars)
  assert.match(section.text, /按产物取风格/)
  assert.match(section.text, /禁用词/)
})

test('comment noise is counted inside code fences only', async () => {
  const { findCommentHits, createCheckStats, recordComments } = await import('../src/style/check.js')
  const block = [
    '```js',
    '// 获取用户列表',
    'const users = await api.get("/users")',
    '// 这里必须跳过空 id，否则下游会崩',
    '```',
  ].join('\n')
  assert.deepEqual(findCommentHits(block), ['获取用户列表'])
  assert.deepEqual(findCommentHits(['```ts', '// get the user list', '```'].join('\n')), ['get the user list'])
  assert.deepEqual(findCommentHits('// 获取用户列表'), [], 'prose is not code')
  assert.deepEqual(findCommentHits(['```js', '// 看起来像 what 但超过三十个字所以不算的注释很长很长很长很长很长', '```'].join('\n')), [])
  const stats = createCheckStats()
  recordComments(stats, ['获取用户列表', 'set state'])
  assert.equal(stats.commentHits, 2)
  assert.deepEqual(stats.recentComments, ['获取用户列表', 'set state'])
})

test('the route reports comment noise next to banned words', async () => {
  const host = fakeHost()
  apply(host.ctx, {})
  const handlers = host.handlers.get('session/event') ?? []
  assert.ok(handlers.length > 0)
  const message = (stream) => ({ type: 'assistant/message', data: { turn: 1, step: 1, stream } })
  const code = ['```js', '// 初始化状态', 'const s = 0', '```'].join('\n')
  for (const handler of handlers) handler({}, message([{ type: 'text-delta', index: 0, text: code }]))
  const response = { statusCode: 0, headers: {}, body: '', setHeader(n, v) { this.headers[n.toLowerCase()] = v }, end(t) { if (typeof t === 'string') this.body += t } }
  await host.routes.get(STYLE_PATH).handler({ method: 'GET', headers: {} }, response)
  const payload = JSON.parse(response.body)
  assert.equal(payload.data.check.commentHits, 1)
  assert.deepEqual(payload.data.check.recentComments, ['初始化状态'])
})
