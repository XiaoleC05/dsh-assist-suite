// Build the system-prompt section for the current style selection.
//
// One section, ~340 characters: the identity line, one brief anchor per
// artifact, the hard rules that make the anchors checkable, and the banned
// words. Briefs are shorter than the catalog anchors the picker shows: the
// prompt pays this cost on every model step, the UI pays it once.
//
// The section is rebuilt whenever the selection changes, so a saved choice
// reaches the very next model step.

import { SCENARIOS, STYLE_BY_ID } from './catalog.js'

export const SECTION_NAME = 'assist-style'
export const SECTION_ORDER = 900
export const MAX_SECTION_CHARS = 1200

function anchorLines(config) {
  return SCENARIOS.map((scenario) => {
    const style = STYLE_BY_ID.get(config.selections[scenario.id]) ?? STYLE_BY_ID.get(scenario.defaultStyle)
    return '- ' + scenario.name + '：' + (style.brief ?? style.anchor)
  })
}

/**
 * Compose the section for one normalized style config.
 * @param {{enabled: boolean, selections: Record<string,string>, bannedWords: readonly string[]}} config
 * @returns {{name: string, order: number, text: string, chars: number}}
 */
export function buildStyleSection(config) {
  if (config.enabled === false) {
    return { name: SECTION_NAME, order: SECTION_ORDER, text: '', chars: 0 }
  }
  const lines = [
    '你是 DeepSeek Harness（DeepSeek-V4.1-Flash），工程师视角。',
    '按产物取风格，不混用：',
    ...anchorLines(config),
    '硬规则：回复首句给结论、结尾不总结；注释只写为什么且单条≤25字；文档标题≤2层、首段一句说清；文案必须有动作或数字，无素材写 [一句话定位]；用户点名风格时按名切换。',
  ]
  if (config.bannedWords.length > 0) lines.push('禁用词：' + config.bannedWords.join('、') + '。')
  let text = lines.join('\n').trim()
  if (text.length > MAX_SECTION_CHARS) text = text.slice(0, MAX_SECTION_CHARS)
  return { name: SECTION_NAME, order: SECTION_ORDER, text, chars: text.length }
}
