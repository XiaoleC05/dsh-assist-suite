// Deterministic style check — the part of the old quality gate that survives.
//
// A prompt only steers; this module decides. It reads the finished assistant text
// from the durable `assistant/message` event, drops fenced and inline code (a
// banned word inside code is not the model's prose), and counts the banned words.
// It never rewrites anything and never stores the text: counts and the offending
// words are enough to see whether the preset is holding.

export const MAX_RECENT = 20

/** Join the visible text of one assistant settlement stream. */
export function textOfStream(stream) {
  if (!Array.isArray(stream)) return ''
  const blocks = new Map()
  const slotFor = (index) => {
    const key = Number.isInteger(index) && index >= 0 ? index : 0
    let slot = blocks.get(key)
    if (slot === undefined) {
      slot = { parts: [], fallback: '' }
      blocks.set(key, slot)
    }
    return slot
  }
  for (const chunk of stream) {
    if (chunk === null || typeof chunk !== 'object') continue
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
      slotFor(chunk.index).parts.push(chunk.text)
      continue
    }
    if (chunk.type === 'block-end') {
      const block = chunk.block
      if (block !== null && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') {
        const slot = slotFor(chunk.index)
        if (slot.parts.length === 0) slot.fallback = block.text
      }
    }
  }
  return [...blocks.keys()]
    .sort((left, right) => left - right)
    .map(index => {
      const slot = blocks.get(index)
      return slot.parts.length > 0 ? slot.parts.join('') : slot.fallback
    })
    .join('')
}

/** Remove fenced code blocks and inline code spans before scanning prose. */
export function stripCode(text) {
  return String(text ?? '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
}

/**
 * Find banned words in one piece of prose.
 * @param {string} text
 * @param {readonly string[]} words
 * @returns {string[]} the words that hit, in config order
 */
export function findHits(text, words) {
  const prose = stripCode(text)
  if (prose === '') return []
  const hits = []
  for (const word of words) {
    if (typeof word !== 'string' || word === '') continue
    if (prose.includes(word)) hits.push(word)
  }
  return hits
}

export function createCheckStats() {
  return { checked: 0, hits: 0, byWord: {}, recent: [] }
}

/** Fold one hit set into the counters and the bounded recent list. */
export function recordHits(stats, words, at = Date.now()) {
  stats.hits += 1
  for (const word of words) stats.byWord[word] = (stats.byWord[word] ?? 0) + 1
  stats.recent.push({ at, words: words.slice(0, 5) })
  if (stats.recent.length > MAX_RECENT) stats.recent.splice(0, stats.recent.length - MAX_RECENT)
  return stats
}
