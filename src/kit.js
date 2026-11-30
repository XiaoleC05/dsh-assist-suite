// Small helpers shared by this bundle's host modules.
//
// Both the style module and the input-enhancement module need to read optional
// Cordis services after the fiber composed them and to log without depending on
// a logger being present. Keeping one copy here means the two modules cannot
// drift and the bundle carries one implementation instead of two.

/**
 * Read an optional service: `ctx.get` first (scoped lookup), then the property.
 * @param {object} ctx
 * @param {string} name
 * @returns {any} the service, or undefined when the profile does not provide it
 */
export function safeGet(ctx, name) {
  try {
    const value = ctx?.get?.(name)
    if (value !== undefined) return value
  } catch {
    // Optional service: absent in headless profiles.
  }
  try {
    return ctx?.[name]
  } catch {
    return undefined
  }
}

/**
 * Build a line logger for one module: ctx.logger when the host exposes one,
 * console otherwise. Detail is JSON-encoded and never contains a key.
 * @param {object} ctx
 * @param {string} tag - e.g. 'assist-style'
 * @returns {(level: 'info'|'warn'|'error', event: string, detail?: unknown) => void}
 */
export function createModuleLogger(ctx, tag) {
  return (level, event, detail) => {
    let line = '[' + tag + '] ' + event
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
