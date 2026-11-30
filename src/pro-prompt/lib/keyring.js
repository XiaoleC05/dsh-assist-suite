// pro-prompt — key ring for the SiliconFlow API key.
//
// The sidebar key form writes here. The preferred sink is the harness
// credential seam (`ctx.credentials`): it keeps the secret out of the profile
// configuration, reports a masked preview, restricts the file to the OS user,
// and re-resolves per request, so a key saved in the sidebar reaches the very
// next transcription without a restart. A profile without that service falls
// back to the config editor, the only other supported write path.
//
// The value never leaves this process through a response, a log line, or an
// error message; callers only see a masked preview and a source label.

import { safeMessage } from './errors.js';

export const DEFAULT_KEY_REF = 'SILICONFLOW_API_KEY';
export const MIN_KEY_CHARS = 8;
export const MAX_KEY_CHARS = 512;

const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_IN_KEY = /[\u0000-\u0020\u007f]/;

/** One key-ring failure with a stable code and an HTTP status. */
export class KeyringError extends Error {
  constructor(message, code = 'KEYRING_FAILED', status = 502) {
    super(message);
    this.name = 'KeyringError';
    this.code = code;
    this.status = status;
  }
}

/** Accept a shell-identifier reference name, else the documented default. */
export function resolveKeyRef(name) {
  const candidate = typeof name === 'string' ? name.trim() : '';
  return REF_PATTERN.test(candidate) ? candidate : DEFAULT_KEY_REF;
}

/**
 * Normalize one pasted key.
 * @param {unknown} value - raw form value
 * @returns {{ok: true, key: string}|{ok: false, error: string}}
 */
export function normalizeKeyInput(value) {
  if (typeof value !== 'string') return { ok: false, error: '密钥必须是文本' };
  const key = value.trim();
  if (key === '') return { ok: false, error: '请先粘贴或输入密钥' };
  if (key.length < MIN_KEY_CHARS) return { ok: false, error: '密钥不足 ' + MIN_KEY_CHARS + ' 位，请检查是否只粘贴了一部分' };
  if (key.length > MAX_KEY_CHARS) return { ok: false, error: '密钥过长，最多 ' + MAX_KEY_CHARS + ' 个字符' };
  if (FORBIDDEN_IN_KEY.test(key)) return { ok: false, error: '密钥不能包含空格、换行或控制字符' };
  return { ok: true, key };
}

/** Masked preview for display; too few characters to reconstruct the key. */
export function maskKey(value) {
  const characters = Array.from(typeof value === 'string' ? value.trim() : '');
  if (characters.length === 0) return '';
  if (characters.length <= 12) return '•'.repeat(characters.length);
  return characters.slice(0, 6).join('') + '…' + characters.slice(-4).join('');
}

/** Source labels shared by the resolver and the key view. */
export const SOURCE_LABELS = Object.freeze({
  keyring: '凭据存储',
  config: '插件配置',
  'env-file': '配置文件',
  env: '环境变量',
  none: '未配置',
});

/**
 * Read/write access to the credential store, plus the config-editor fallback.
 *
 * `fallback` may be null when the profile exposes neither mechanism; the key
 * view then reports `canSave: false`, so the sidebar explains the situation
 * instead of offering a dead button.
 */
export class Keyring {
  /**
   * @param {object} [options]
   * @param {object|null|Function} [options.credentials] - ctx.credentials, or a getter re-read per call
   * @param {string} [options.refName] - configured reference name
   * @param {{save: Function, clear: Function, has?: Function}} [options.fallback] - config-editor port
   * @param {Function} [options.log]
   */
  constructor(options) {
    const source = options !== null && typeof options === 'object' ? options : {};
    // The credential seam is resolved per call, never captured: Cordis activates
    // service fibers asynchronously, so a plugin applied in the same pass can see
    // `ctx.get('credentials')` as undefined and would otherwise lose the store for
    // the whole process lifetime (that race is what made the panel report a
    // missing key while the store held it).
    this.credentialsOf = typeof source.credentials === 'function'
      ? source.credentials
      : () => (source.credentials !== null && typeof source.credentials === 'object' ? source.credentials : null);
    this.ref = resolveKeyRef(source.refName);
    this.fallback = source.fallback !== null && typeof source.fallback === 'object' ? source.fallback : null;
    this.log = typeof source.log === 'function' ? source.log : () => {};
  }

  /** The credential seam as it exists right now, or null when it is not mounted. */
  get credentials() {
    const current = this.credentialsOf();
    return current !== null && typeof current === 'object' ? current : null;
  }

  /** Whether the credential seam can store and describe this reference. */
  /**
   * Identity of the seam this keyring reads. The resolver coalesces concurrent
   * probes, and an identity change means the seam appeared or was replaced, so
   * a probe started before it must not answer for it.
   */
  get seamToken() {
    return this.credentials === null ? 'none' : this.credentials;
  }

  get available() {
    return this.credentials !== null
      && typeof this.credentials.set === 'function'
      && typeof this.credentials.unset === 'function'
      && typeof this.credentials.describe === 'function'
      && typeof this.credentials.resolve === 'function';
  }

  /** Whether any write path exists at all. */
  get canSave() {
    return this.available || this.fallbackWritable();
  }

  fallbackWritable() {
    return this.fallback !== null && typeof this.fallback.save === 'function';
  }

  /**
   * Store facts for the UI: never the value, never the file path.
   * @returns {Promise<{ref: string, available: boolean, canSave: boolean, writable: boolean, stored: boolean, masked: string}>}
   */
  async describe() {
    const base = {
      ref: this.ref,
      available: this.available,
      canSave: this.canSave,
      writable: this.available || this.fallbackWritable(),
      stored: false,
      masked: '',
    };
    const credentials = this.credentials;
    if (credentials === null || !this.available) return base;
    try {
      const info = await credentials.describe(this.ref);
      if (info === null || typeof info !== 'object') return base;
      const stored = info.source === 'file' || typeof info.masked === 'string';
      return {
        ...base,
        writable: info.writable !== false,
        stored,
        // The provider owns the preview; without one the UI shows a generic
        // "已保存" state instead of guessing from a value this process never holds.
        masked: stored && typeof info.masked === 'string' ? info.masked : '',
      };
    } catch (error) {
      this.log('warn', 'pro-prompt.keyring-describe-failed', { message: safeMessage(error instanceof Error ? error.message : error) });
      return base;
    }
  }

  /**
   * One read of the store: the value, whether the sidebar saved it, and the
   * display facts for the key card. One describe plus at most one resolve — the
   * resolver calls this once per status instead of describe/resolve per client.
   * @returns {Promise<{key: string, stored: boolean, ambient: boolean, facts: {ref: string, available: boolean, canSave: boolean, writable: boolean, stored: boolean, masked: string}}>}
   */
  async probe() {
    const facts = { ref: this.ref, available: this.available, canSave: this.available || this.fallbackWritable(), writable: this.available || this.fallbackWritable(), stored: false, masked: '' };
    const credentials = this.credentials;
    if (credentials === null || !this.available) return { key: '', stored: false, ambient: false, facts };
    try {
      const info = await credentials.describe(this.ref);
      if (info === null || typeof info !== 'object' || info.configured !== true) return { key: '', stored: false, ambient: false, facts };
      const stored = info.source === 'file' || typeof info.masked === 'string';
      const resolved = await credentials.resolve(this.ref);
      const key = resolved !== null && typeof resolved === 'object' && typeof resolved.value === 'string'
        ? resolved.value.trim().slice(0, MAX_KEY_CHARS)
        : '';
      return {
        key,
        stored,
        ambient: !stored,
        facts: {
          ref: this.ref,
          available: true,
          canSave: true,
          writable: info.writable !== false,
          stored,
          masked: stored && typeof info.masked === 'string' ? info.masked : '',
        },
      };
    } catch (error) {
      this.log('warn', 'pro-prompt.keyring-read-failed', { message: safeMessage(error instanceof Error ? error.message : error) });
      return { key: '', stored: false, ambient: false, facts };
    }
  }


  /**
   * Persist one key. The credential seam wins; the config editor is the
   * fallback. An empty key belongs to {@link clear}.
   * @param {string} value - key as typed or pasted
   */
  async save(value) {
    const normalized = normalizeKeyInput(value);
    if (!normalized.ok) throw new KeyringError(normalized.error, 'KEY_INVALID', 400);
    const credentials = this.credentials;
    if (this.available && credentials !== null) {
      try {
        await credentials.set(this.ref, normalized.key);
        this.log('info', 'pro-prompt.keyring-saved', { ref: this.ref, sink: 'credentials' });
        return { sink: 'credentials' };
      } catch (error) {
        const detail = safeMessage(error instanceof Error ? error.message : error);
        this.log('warn', 'pro-prompt.keyring-save-failed', { sink: 'credentials', message: detail });
        if (!this.fallbackWritable()) throw new KeyringError('写入凭据存储失败：' + detail, 'KEY_STORE_WRITE_FAILED', 502);
      }
    }
    if (this.fallbackWritable()) {
      const result = await this.fallback.save(normalized.key);
      if (result !== null && typeof result === 'object' && result.saved === false) {
        throw new KeyringError(result.warning || '写入插件配置失败', 'KEY_CONFIG_WRITE_FAILED', 502);
      }
      this.log('info', 'pro-prompt.keyring-saved', { ref: this.ref, sink: 'config' });
      return {
        sink: 'config',
        warning: result !== null && typeof result === 'object' && typeof result.warning === 'string' ? result.warning : undefined,
      };
    }
    throw new KeyringError('当前 profile 没有可用的密钥写入通道', 'KEY_STORE_UNAVAILABLE', 409);
  }

  /** Remove the key from every writable layer this process owns. */
  async clear() {
    const cleared = [];
    const credentials = this.credentials;
    if (this.available && credentials !== null) {
      try {
        await credentials.unset(this.ref);
        cleared.push('credentials');
      } catch (error) {
        const detail = safeMessage(error instanceof Error ? error.message : error);
        this.log('warn', 'pro-prompt.keyring-clear-failed', { sink: 'credentials', message: detail });
        throw new KeyringError('移除凭据失败：' + detail, 'KEY_STORE_CLEAR_FAILED', 502);
      }
    }
    if (this.fallback !== null && typeof this.fallback.clear === 'function') {
      let present = true;
      try {
        if (typeof this.fallback.has === 'function') present = this.fallback.has() === true;
      } catch {
        present = true;
      }
      if (present) {
        const result = await this.fallback.clear();
        if (result !== null && typeof result === 'object' && result.saved === false) {
          throw new KeyringError(result.warning || '移除插件配置中的密钥失败', 'KEY_CONFIG_WRITE_FAILED', 502);
        }
        cleared.push('config');
      }
    }
    if (cleared.length === 0 && !this.canSave && !this.available) {
      throw new KeyringError('当前 profile 没有可用的密钥存储', 'KEY_STORE_UNAVAILABLE', 409);
    }
    return { cleared };
  }
}
