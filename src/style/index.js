// Style presets — the module behind the「风格」tab.
//
// Responsibilities: compose the system-prompt section from the current selection,
// keep it in sync when the picker saves, and expose the catalog plus the current
// selection over one same-origin route. There is no per-session state here: the
// section is one host-level contribution, so every agent in this profile gets the
// same four anchors and the same override rule.

import { SCENARIOS, stylesByGroup } from './catalog.js'
import { DEFAULTS, normalizeStyleConfig, withSelections } from './config.js'
import { SECTION_NAME, buildStyleSection } from './text.js'
import { createCheckStats, findHits, recordHits, textOfStream } from './check.js'
import { guard, readJsonBody, sendError, sendJson } from '../web.js'

export const STYLE_PATH = '/assist-suite/style'

const MAX_BODY_BYTES = 16 * 1024

function safeGet(ctx, service) {
  try {
    const value = ctx?.get?.(service)
    if (value !== undefined) return value
  } catch {
    // Optional service: absent in headless profiles.
  }
  try {
    return ctx?.[service]
  } catch {
    return undefined
  }
}

function createLogger(ctx) {
  return (level, event, detail) => {
    let line = '[assist-style] ' + event
    if (detail !== undefined) {
      try {
        line += ' ' + JSON.stringify(detail)
      } catch {
        line += ' [unserializable detail]'
      }
    }
    try {
      const logger = ctx?.logger
      if (logger && typeof logger[level] === 'function') {
        logger[level](line)
        return
      }
    } catch {
      // Fall through to the console.
    }
    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.info(line)
  }
}

/** Persist the selection into the profile's existing config, when possible. */
async function persistSelections(ctx, selections, log) {
  let editor
  let entry
  try {
    editor = safeGet(ctx, 'configEditor')
    entry = ctx?.fiber !== undefined ? ctx.fiber.entry : undefined
  } catch {
    editor = undefined
    entry = undefined
  }
  if (editor === null || editor === undefined || typeof editor.edit !== 'function' || entry === undefined || entry === null) {
    return { persisted: false, warning: '当前 profile 不支持写入配置，选择已在本次运行生效。' }
  }
  try {
    await editor.edit(entry, current => ({
      ...(current || {}),
      style: {
        ...(current !== null && typeof current === 'object'
          && current.style !== null && typeof current.style === 'object' ? current.style : {}),
        selections,
      },
    }))
    return { persisted: true }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    log('warn', 'style.persist-failed', { message: detail.slice(0, 200) })
    return { persisted: false, warning: '写入配置失败，选择已在本次运行生效。' }
  }
}

function catalogView() {
  return {
    groups: stylesByGroup().map(group => ({
      id: group.id,
      name: group.name,
      description: group.description,
      styles: group.styles.map(style => ({ id: style.id, name: style.name, anchor: style.anchor })),
    })),
    scenarios: SCENARIOS.map(scenario => ({
      id: scenario.id,
      name: scenario.name,
      description: scenario.description,
      trigger: scenario.trigger,
      defaultStyle: scenario.defaultStyle,
    })),
  }
}

/**
 * Mount the style module.
 * @param {object} ctx - host plugin context
 * @param {object} [rawConfig] - the fused config's `style` section
 * @returns {{getState: Function}|undefined}
 */
export function apply(ctx, rawConfig) {
  const log = createLogger(ctx)
  const normalized = normalizeStyleConfig(rawConfig ?? {})
  for (const warning of normalized.warnings) log('warn', 'style.config-warning', { warning })
  let config = normalized.config

  const systemPrompt = safeGet(ctx, 'systemPrompt')
  let section = buildStyleSection(config)
  let disposeSection = null
  const mountSection = () => {
    if (section.text === '') return
    try {
      disposeSection = systemPrompt.section({ name: section.name, order: section.order, text: section.text })
      if (typeof ctx.effect === 'function') ctx.effect(() => () => { try { disposeSection?.() } catch { /* already gone */ } }, 'assist-style:section')
      log('info', 'style.section-mounted', { name: section.name, chars: section.chars, order: section.order })
    } catch (error) {
      log('error', 'style.section-failed', { message: error instanceof Error ? error.message : String(error) })
    }
  }
  if (systemPrompt !== null && systemPrompt !== undefined && typeof systemPrompt.section === 'function') {
    mountSection()
  } else {
    log('warn', 'style.no-system-prompt')
  }

  // The quality check that replaces the removed gate: deterministic, text-only.
  const stats = createCheckStats()
  const onSessionEvent = (session, event) => {
    if (config.enabled === false) return
    if (event === null || typeof event !== 'object' || event.type !== 'assistant/message') return
    const text = textOfStream(event.data?.stream)
    if (text === '') return
    stats.checked += 1
    const hits = findHits(text, config.bannedWords)
    if (hits.length === 0) return
    recordHits(stats, hits)
    log('warn', 'style.banned-words', { words: hits.slice(0, 5), turn: event.data?.turn ?? null })
  }
  if (typeof ctx.on === 'function') {
    ctx.effect(() => ctx.on('session/event', onSessionEvent), 'assist-style:check')
  } else {
    log('warn', 'style.no-event-bus')
  }

  let persisted = true
  const state = () => ({
    enabled: config.enabled,
    selections: { ...config.selections },
    bannedWords: [...config.bannedWords],
    enforce: config.enforce,
    persisted,
    section: { name: SECTION_NAME, order: section.order, chars: section.text.length, text: section.text },
    check: {
      enabled: config.enabled,
      checked: stats.checked,
      hits: stats.hits,
      byWord: { ...stats.byWord },
      recent: stats.recent.slice(-10),
    },
    catalog: catalogView(),
  })

  /** Swap the section text in place — a saved choice must reach the next step. */
  const remountSection = () => {
    if (disposeSection !== null) {
      try { disposeSection() } catch { /* already disposed */ }
      disposeSection = null
    }
    section = buildStyleSection(config)
    if (systemPrompt !== null && systemPrompt !== undefined && typeof systemPrompt.section === 'function') mountSection()
  }

  const webServer = safeGet(ctx, 'webServer')
  if (webServer === null || webServer === undefined || typeof webServer.register !== 'function') {
    log('warn', 'style.no-web-server')
    return { getState: state }
  }

  const handler = async (req, res) => {
    const method = typeof req?.method === 'string' ? req.method.toUpperCase() : 'GET'
    if (method !== 'GET' && method !== 'HEAD' && method !== 'POST') {
      res.statusCode = 405
      res.setHeader('allow', 'GET, HEAD, POST')
      res.setHeader('cache-control', 'no-store')
      res.end()
      return
    }
    const rejection = guard(ctx, req)
    if (rejection) {
      sendError(req, res, rejection.status, rejection.code, rejection.code)
      return
    }
    if (method === 'GET' || method === 'HEAD') {
      sendJson(req, res, 200, { ok: true, data: state() })
      return
    }
    let body
    try {
      body = await readJsonBody(req, MAX_BODY_BYTES)
    } catch (error) {
      const tooLarge = error instanceof Error && error.message === 'body-too-large'
      sendError(req, res, tooLarge ? 413 : 400, tooLarge ? 'BODY_TOO_LARGE' : 'INVALID_BODY', tooLarge ? '请求体过大' : '请求体必须是 JSON 对象')
      return
    }
    const applied = withSelections(config, body.selections)
    for (const warning of applied.warnings) log('warn', 'style.selection-warning', { warning })
    if (applied.warnings.length > 0 && Object.keys(body.selections ?? {}).length !== 0) {
      sendError(req, res, 400, 'SELECTION_INVALID', applied.warnings[0])
      return
    }
    config = applied.config
    remountSection()
    const saved = await persistSelections(ctx, config.selections, log)
    persisted = saved.persisted !== false
    sendJson(req, res, 200, { ok: true, data: { ...state(), persisted, ...(saved.warning ? { warning: saved.warning } : {}) } })
  }

  try {
    const register = () => webServer.register({ kind: 'exact', path: STYLE_PATH, handler })
    const dispose = typeof ctx.effect === 'function' ? ctx.effect(register, 'assist-style:route') : register()
    if (typeof dispose === 'function') log('info', 'style.routes-ready', { path: STYLE_PATH })
  } catch (error) {
    log('error', 'style.route-register-failed', { message: error instanceof Error ? error.message : String(error) })
  }

  return { getState: state }
}
