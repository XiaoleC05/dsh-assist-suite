// Style preset configuration: four scenario slots, bounded banned words.
//
// Unknown style ids fall back to the scenario default instead of failing, so a
// stale profile or a removed catalog entry can never block plugin activation.

import { SCENARIOS, SCENARIO_BY_ID, STYLE_BY_ID } from './catalog.js'

export const DEFAULT_BANNED_WORDS = Object.freeze([
  '赋能',
  '闭环',
  '一站式',
  '极致体验',
  '重塑',
  '抓手',
  '矩阵',
  '不仅',
  '总而言之',
  '希望这能帮到你',
])

const MAX_BANNED = 24
const MAX_WORD_CHARS = 12

function defaultSelections() {
  return Object.fromEntries(SCENARIOS.map(scenario => [scenario.id, scenario.defaultStyle]))
}

export const DEFAULTS = Object.freeze({
  enabled: true,
  selections: Object.freeze(defaultSelections()),
  bannedWords: DEFAULT_BANNED_WORDS,
  enforce: 'flag',
})

function asBoolean(value, fallback) {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const text = value.trim().toLowerCase()
    if (text === 'true' || text === '1' || text === 'on' || text === 'yes') return true
    if (text === 'false' || text === '0' || text === 'off' || text === 'no') return false
  }
  return fallback
}

function normalizeSelections(raw, warnings) {
  const selections = defaultSelections()
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return selections
  for (const [scenarioId, styleId] of Object.entries(raw)) {
    if (!SCENARIO_BY_ID.has(scenarioId)) {
      warnings.push('忽略未知场景：' + scenarioId)
      continue
    }
    if (typeof styleId !== 'string' || !STYLE_BY_ID.has(styleId)) {
      warnings.push('场景 ' + scenarioId + ' 的风格无效，已回退默认')
      continue
    }
    selections[scenarioId] = styleId
  }
  return selections
}

function normalizeBanned(raw, warnings) {
  if (!Array.isArray(raw)) return [...DEFAULT_BANNED_WORDS]
  const words = []
  for (const entry of raw) {
    if (typeof entry !== 'string') continue
    const word = entry.trim().slice(0, MAX_WORD_CHARS)
    if (word === '' || words.includes(word)) continue
    words.push(word)
    if (words.length >= MAX_BANNED) break
  }
  if (words.length === 0) {
    warnings.push('禁用词为空，已回退默认列表')
    return [...DEFAULT_BANNED_WORDS]
  }
  return words
}

/**
 * Normalize one raw `style` config section.
 * @param {unknown} raw
 * @returns {{config: {enabled: boolean, selections: Record<string,string>, bannedWords: string[], enforce: string}, warnings: string[]}}
 */
export function normalizeStyleConfig(raw) {
  const input = raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const warnings = []
  const enforce = input.enforce === 'rewrite' ? 'rewrite' : 'flag'
  const config = Object.freeze({
    enabled: asBoolean(input.enabled, DEFAULTS.enabled),
    selections: Object.freeze(normalizeSelections(input.selections, warnings)),
    bannedWords: Object.freeze(normalizeBanned(input.bannedWords, warnings)),
    enforce,
  })
  return { config, warnings }
}

/** Apply one selection patch on top of a normalized config. */
export function withSelections(config, patch) {
  const warnings = []
  const merged = { ...config.selections }
  if (patch !== null && typeof patch === 'object' && !Array.isArray(patch)) {
    for (const [scenarioId, styleId] of Object.entries(patch)) {
      if (!SCENARIO_BY_ID.has(scenarioId)) {
        warnings.push('未知场景：' + scenarioId)
        continue
      }
      if (typeof styleId !== 'string' || !STYLE_BY_ID.has(styleId)) {
        warnings.push('场景 ' + scenarioId + ' 的风格无效')
        continue
      }
      merged[scenarioId] = styleId
    }
  }
  return { config: Object.freeze({ ...config, selections: Object.freeze(merged) }), warnings }
}
