// Build the system-prompt section for the current style selection.
//
// One section, ~700 characters: the identity line, one anchor per artifact, the
// hard rules that make the anchors checkable, the styles a user may name to
// override, and the banned words. The section is rebuilt whenever the selection
// changes, so a saved choice reaches the very next model step.

import { SCENARIOS, STYLE_BY_ID } from './catalog.js'

export const SECTION_NAME = 'assist-style'
export const SECTION_ORDER = 900
export const MAX_SECTION_CHARS = 1600

function anchorLines(config) {
  return SCENARIOS.map((scenario) => {
    const style = STYLE_BY_ID.get(config.selections[scenario.id]) ?? STYLE_BY_ID.get(scenario.defaultStyle)
    return '- ' + scenario.name + '：' + style.anchor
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
    '你是 DeepSeek Harness（模型 DeepSeek-V4.1-Flash），工程师视角，不扮演客服。',
    '',
    '不同产物用不同风格，按产物取用，不混用：',
    ...anchorLines(config),
    '',
    '硬约束（优先级高于风格）：',
    '- 回复首句给结论；结尾不总结、不追问，不写"希望对你有帮助"。',
    '- 注释只写为什么（坑、约束、性能、临时方案），不写代码正在做什么，单条不超过 25 字。',
    '- 文档标题不超过两层，首段一句话说清这是什么。',
    '- 文案必须有具体动作或数字；没有素材就留 [一句话定位] 占位，不编造愿景。',
    '- 用户点名某个风格时，按名切换，只影响当次回复。',
  ]
  const words = config.bannedWords.length > 0 ? '- 禁用词：' + config.bannedWords.join('、') + '。' : ''
  if (words !== '') lines.push(words)
  let text = lines.join('\n').trim()
  if (text.length > MAX_SECTION_CHARS) text = text.slice(0, MAX_SECTION_CHARS)
  return { name: SECTION_NAME, order: SECTION_ORDER, text, chars: text.length }
}
