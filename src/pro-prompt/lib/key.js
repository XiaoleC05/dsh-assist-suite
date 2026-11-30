// Resolve a configured API key from, in order: the key saved in the sidebar
// (credential store), the profile config, an optional env file, the process
// environment, and finally any ambient value the credential seam still sees.
//
// One probe per status: the credential store is read once (describe + resolve)
// and its facts are handed to the key card, so a status request no longer asks
// the provider once per client and once more for the view.
//
// The key never leaves the host process and is never logged.

import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { SOURCE_LABELS } from './keyring.js';

const MAX_KEY_CHARS = 512;
const EMPTY_STORE = Object.freeze({
  ref: '',
  available: false,
  canSave: false,
  writable: false,
  stored: false,
  masked: '',
});

/** Parse one KEY=value line from a dotenv file, including quotes and `export`. */
export function parseEnvValue(text, name) {
  if (typeof text !== 'string' || typeof name !== 'string' || name.trim() === '') return '';
  const escaped = name.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp('^\\s*(?:export\\s+)?' + escaped + '\\s*=\\s*(.*)$');
  const source = text.replace(/^\uFEFF/, '');
  for (const line of source.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (match === null) continue;
    let value = match[1].trim();
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const closing = value.indexOf(quote, 1);
      value = closing > 0 ? value.slice(1, closing) : value.slice(1);
    } else {
      const comment = value.search(/\s#/);
      if (comment >= 0) value = value.slice(0, comment).trim();
    }
    return value.trim().slice(0, MAX_KEY_CHARS);
  }
  return '';
}

/** A JSON form is accepted too, for a profile that already has one. */
function parseJsonValue(text, name) {
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== 'object') return '';
    const key = parsed[name] ?? parsed.siliconflowApiKey ?? parsed.apiKey;
    return typeof key === 'string' ? key.trim().slice(0, MAX_KEY_CHARS) : '';
  } catch {
    return '';
  }
}

/** One resolver over the credential store, an optional env file, and the env. */
export class KeyResolver {
  /**
   * @param {object} options
   * @param {object} options.config - resolved plugin config
   * @param {string} [options.home] - $DSH_HOME, used for relative paths
   * @param {object} [options.env] - environment seam
   * @param {object} [options.fs] - fs/promises seam
   * @param {object} [options.keyring] - Keyring written by the sidebar
   */
  constructor(options) {
    this.config = options.config;
    this.home = options.home || path.join(os.homedir(), '.dsh');
    this.env = options.env || process.env;
    this.fs = options.fs || fsPromises;
    this.inflightStatus = null;
    this.inflightSeam = 'none';
    this.keyring = options.keyring !== null && typeof options.keyring === 'object'
      && typeof options.keyring.probe === 'function' ? options.keyring : null;
  }

  /** Absolute path of the configured .env file, without exposing it in status. */
  envFile() {
    const configured = typeof this.config.apiKeyEnvFile === 'string' ? this.config.apiKeyEnvFile.trim() : '';
    if (configured === '') return '';
    const expanded = configured === '~' || configured.startsWith('~/') || configured.startsWith('~\\')
      ? path.join(os.homedir(), configured.slice(1))
      : configured;
    return path.isAbsolute(expanded) ? expanded : path.resolve(this.home, expanded);
  }

  /**
   * Resolve the key, its source layer, and the store facts the key card shows.
   * @returns {Promise<{key: string, source: 'keyring'|'config'|'env-file'|'env'|'none', store: object}>}
   */
  async resolveDetailed() {
    const probe = this.keyring !== null ? await this.keyring.probe() : null;
    const store = probe !== null && probe.facts !== null && typeof probe.facts === 'object'
      ? probe.facts
      : EMPTY_STORE;
    // A key saved in the sidebar is the most explicit statement the user made,
    // so it outranks the profile config; removing it restores the layers below.
    if (probe !== null && probe.stored && probe.key !== '') {
      return { key: probe.key.slice(0, MAX_KEY_CHARS), source: 'keyring', store };
    }

    const configured = typeof this.config.apiKey === 'string' ? this.config.apiKey.trim() : '';
    if (configured !== '') return { key: configured.slice(0, MAX_KEY_CHARS), source: 'config', store };

    const file = this.envFile();
    if (file !== '') {
      try {
        const text = await this.fs.readFile(file, 'utf8');
        const fromDotenv = parseEnvValue(text, this.config.apiKeyEnvName);
        const fromFile = fromDotenv !== ''
          ? fromDotenv
          : (text.trim().startsWith('{') ? parseJsonValue(text, this.config.apiKeyEnvName) : '');
        if (fromFile !== '') return { key: fromFile, source: 'env-file', store };
      } catch {
        // A missing or unreadable reference file falls through to the env.
      }
    }

    const fromEnv = this.env !== null && typeof this.env === 'object'
      ? this.env[this.config.apiKeyEnvName]
      : undefined;
    if (typeof fromEnv === 'string' && fromEnv.trim() !== '') {
      return { key: fromEnv.trim().slice(0, MAX_KEY_CHARS), source: 'env', store };
    }

    // Last layer: project / user `.env` files that the credential provider sees
    // but this process environment does not carry. The probe already read them.
    if (probe !== null && probe.ambient && probe.key !== '') {
      return { key: probe.key.slice(0, MAX_KEY_CHARS), source: 'env', store };
    }
    return { key: '', source: 'none', store };
  }

  /** The narrow view most callers want. */
  async resolve() {
    const detailed = await this.resolveDetailed();
    return { key: detailed.key, source: detailed.source };
  }

  /**
   * Status for the UI. The ASR and chat clients ask in the same tick, so their
   * two calls share one in-flight probe. Nothing is cached once it settles: a
   * credential seam that activates later is picked up by the next call.
   */
  async status() {
    const keyring = this.keyring;
    const seam = keyring !== null && keyring.seamToken !== undefined ? keyring.seamToken : 'none';
    if (this.inflightStatus === null || this.inflightSeam !== seam) {
      const pending = this.resolveDetailed();
      this.inflightStatus = pending;
      this.inflightSeam = seam;
      const clear = () => { if (this.inflightStatus === pending) this.inflightStatus = null; };
      pending.then(clear, clear);
    }
    const detailed = await this.inflightStatus;
    return {
      configured: detailed.key !== '',
      source: detailed.source,
      sourceLabel: SOURCE_LABELS[detailed.source] || SOURCE_LABELS.none,
      store: detailed.store,
    };
  }

  /** Drop the memo after a save or a clear. */
  invalidate() {
    this.inflightStatus = null;
    this.inflightSeam = 'none';
  }
}
