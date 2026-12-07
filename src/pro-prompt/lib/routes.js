// pro-prompt — same-origin JSON routes on the existing DSH web server.
//
// The browser half has no generic host RPC in this build, so it uses the same
// narrow route pattern as other DSH plugins. There are five paths:
//
//   GET    /pro-prompt/status         key status + models + current mode
//   POST   /pro-prompt/optimize       one prompt rewrite (SiliconFlow chat)
//   POST   /pro-prompt/voice/process  transcribe + polish one WAV
//   POST   /pro-prompt/default-mode   persist the UI's default mode
//   GET    /pro-prompt/key            where the key comes from (masked preview)
//   POST   /pro-prompt/key            save a key pasted into the sidebar
//   DELETE /pro-prompt/key            remove the sidebar-saved key
//
// There is deliberately no template route and no history route. Guards: method
// allow-list, same-origin check, optional connection fence, bounded body,
// no-store responses, and errors that never carry a credential or a filesystem
// path. No route returns the key itself.

import { MODES, MODE_LABELS, normalizeMode } from './prompts.js';
import { ProPromptError } from './errors.js';
import { normalizeKeyInput } from './keyring.js';

export const ROUTE_PREFIX = '/pro-prompt';
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_VOICE_BODY_BYTES = 12 * 1024 * 1024;
const MAX_MODE_BODY_BYTES = 64 * 1024;
const MAX_KEY_BODY_BYTES = 4 * 1024;
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

function headerValue(req, name) {
  if (req === null || typeof req !== 'object' || req.headers === null || typeof req.headers !== 'object') return '';
  const value = req.headers[name];
  if (Array.isArray(value)) return typeof value[0] === 'string' ? value[0] : '';
  return typeof value === 'string' ? value : '';
}

/** Reject an explicitly cross-site request; missing headers are fine for local tools. */
function originProblem(req, webServer) {
  const site = headerValue(req, 'sec-fetch-site');
  if (site !== '' && site !== 'same-origin' && site !== 'none') return { status: 403, code: 'FOREIGN_ORIGIN' };
  const origin = headerValue(req, 'origin').trim();
  if (origin === '') return null;
  let originHost = '';
  try {
    originHost = new URL(origin).host;
  } catch {
    return { status: 403, code: 'FOREIGN_ORIGIN' };
  }
  const host = headerValue(req, 'host');
  if (host !== '') return originHost === host ? null : { status: 403, code: 'FOREIGN_ORIGIN' };
  try {
    const expected = typeof webServer?.getOrigin === 'function' ? new URL(webServer.getOrigin()) : undefined;
    if (expected !== undefined && originHost === expected.host) return null;
  } catch {
    // getOrigin may throw before the listener binds; reject below.
  }
  return { status: 403, code: 'FOREIGN_ORIGIN' };
}

/** Run the optional connection fence, if this host exposes one. */
function rejectedByConnection(ctx, req, res) {
  let connection;
  try {
    connection = typeof ctx?.get === 'function' ? ctx.get('connection') : undefined;
  } catch {
    connection = undefined;
  }
  if (connection === null || typeof connection !== 'object' || typeof connection.requestRejection !== 'function') return false;
  let rejection;
  try {
    rejection = connection.requestRejection(req);
  } catch {
    return false;
  }
  if (rejection === undefined || rejection === null || rejection === false) return false;
  const status = typeof rejection === 'number' ? rejection : typeof rejection.status === 'number' ? rejection.status : 403;
  res.statusCode = status;
  res.setHeader('cache-control', 'no-store');
  res.end();
  return true;
}

function sendJson(req, res, status, payload) {
  const text = JSON.stringify(payload);
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('content-length', String(Buffer.byteLength(text, 'utf8')));
  if (req.method === 'HEAD') res.end();
  else res.end(text);
}

function sendError(req, res, status, code, message) {
  sendJson(req, res, status, { ok: false, error: { code, message } });
}

/** Read a bounded JSON body from a Node request stream. */
async function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  if (req.body !== undefined && req.body !== null && typeof req.body === 'object') return req.body;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
    size += buffer.length;
    if (size > maxBytes) throw new HttpError(413, 'BODY_TOO_LARGE', 'request body is too large');
    chunks.push(buffer);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  if (text.trim() === '') return {};
  try {
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new HttpError(400, 'INVALID_BODY', 'request body must be a JSON object');
    }
    return parsed;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'INVALID_JSON', 'request body is not valid JSON');
  }
}

/** Map a thrown error to a safe envelope; never leak a stack or a path. */
function mapError(error) {
  if (error instanceof HttpError) return { status: error.status, code: error.code, message: error.message };
  if (error instanceof ProPromptError) {
    if (error.code === 'ABORTED') return { status: 499, code: 'ABORTED', message: '请求已取消' };
    return { status: error.status, code: error.code, message: error.message };
  }
  if (error !== null && typeof error === 'object' && typeof error.code === 'string' && typeof error.status === 'number') {
    return { status: error.status, code: error.code, message: error.message };
  }
  const message = error instanceof Error ? error.message : String(error);
  return { status: 500, code: 'INTERNAL', message: message.length > 300 ? message.slice(0, 300) : message };
}

/** Remove a path-looking prefix from an error message before it reaches the browser. */
function safeMessage(value) {
  return String(value ?? '').replace(/[A-Za-z]:[\\/][^\s'"]+/g, '[path]').slice(0, 300);
}

function buildStatus(voiceStatus, context) {
  return {
    ...voiceStatus,
    defaultMode: context.getDefaultMode(),
    defaultPersisted: context.getDefaultPersisted ? context.getDefaultPersisted() : true,
    modes: MODES.map(id => ({ id, label: MODE_LABELS[id] })),
    quickPrompts: Array.isArray(context.config.quickPrompts) ? context.config.quickPrompts : [],
    version: context.version,
  };
}

/**
 * The key card's data: overall presence, the source layer, and what the store
 * itself holds. One key serves both ASR and chat, so the presence facts come
 * from the voice status while the masked preview and the "saved here" flag come
 * from the key ring. The value is never part of this view.
 */
async function buildKeyView(voiceStatus, context) {
  const status = voiceStatus !== null && typeof voiceStatus === 'object' ? voiceStatus : {};
  let store = { ref: '', available: false, canSave: false, writable: false, stored: false, masked: '' };
  // The status call already probed the store; only a status without facts falls
  // back to a second describe.
  if (status.store !== null && typeof status.store === 'object') {
    store = { ...store, ...status.store };
  } else {
    const keyring = context.keyring;
    if (keyring !== null && typeof keyring === 'object' && typeof keyring.describe === 'function') {
      try {
        store = { ...store, ...(await keyring.describe()) };
      } catch {
        // A store that cannot describe itself degrades to the read-only view.
      }
    }
  }
  return {
    ref: typeof store.ref === 'string' ? store.ref : '',
    available: store.available === true,
    canSave: store.canSave === true,
    writable: store.writable === true,
    stored: store.stored === true,
    masked: typeof store.masked === 'string' ? store.masked : '',
    configured: status.configured === true,
    source: status.source,
    sourceLabel: status.sourceLabel,
    asrConfigured: status.asrConfigured === true,
    asrSource: status.asrSource,
    asrSourceLabel: status.asrSourceLabel,
  };
}

/** Methods one route answers; GET implicitly answers HEAD. */
const ACCOUNT_TTL_MS = 60 * 1000;
let accountCache = null;
function methodList(route) {
  if (Array.isArray(route.methods) && route.methods.length > 0) {
    const allowed = [];
    for (const entry of route.methods) {
      const method = String(entry).toUpperCase();
      if (!allowed.includes(method)) allowed.push(method);
      if (method === 'GET' && !allowed.includes('HEAD')) allowed.push('HEAD');
    }
    return allowed;
  }
  return route.method === 'GET' ? ['GET', 'HEAD'] : [String(route.method).toUpperCase()];
}

/** Build one route handler. */
function createHandler(route, context) {
  return function handler(req, res) {
    const method = typeof req.method === 'string' ? req.method.toUpperCase() : 'GET';
    const allowed = methodList(route);
    if (!allowed.includes(method)) {
      res.statusCode = 405;
      res.setHeader('allow', allowed.join(', '));
      res.setHeader('cache-control', 'no-store');
      res.end();
      return undefined;
    }
    if (rejectedByConnection(context.ctx, req, res)) return undefined;
    const origin = originProblem(req, context.webServer);
    if (origin !== null) {
      sendError(req, res, origin.status, origin.code, '跨站请求被拒绝');
      return undefined;
    }
    const run = async () => {
      try {
        const payload = await route.run({ ...context, req, method });
        sendJson(req, res, 200, { ok: true, data: payload });
      } catch (error) {
        const mapped = mapError(error);
        sendError(req, res, mapped.status, mapped.code, mapped.status >= 500 ? safeMessage(mapped.message) : mapped.message);
      }
    };
    return run().catch((error) => {
      try {
        sendError(req, res, 500, 'INTERNAL', safeMessage(error instanceof Error ? error.message : error));
      } catch {
        // The socket is already gone.
      }
    });
  };
}

/**
 * Register every route on the optional web server.
 * @param {object} ctx - host plugin context
 * @param {object} options - { voice, optimizer, config, keyring, verifyKey, getDefaultMode, setDefaultMode, version, log }
 * @returns {() => void} disposer
 */
export function registerRoutes(ctx, options) {
  const { voice, optimizer } = options;
  const log = typeof options.log === 'function' ? options.log : () => {};
  let webServer;
  try {
    webServer = typeof ctx?.get === 'function' ? ctx.get('webServer') : undefined;
  } catch {
    webServer = undefined;
  }
  if (webServer === undefined) {
    try {
      webServer = ctx?.webServer;
    } catch {
      webServer = undefined;
    }
  }
  if (webServer === null || webServer === undefined || typeof webServer.register !== 'function') {
    log('warn', 'pro-prompt.no-web-server');
    return () => {};
  }
  const context = {
    ctx,
    webServer,
    voice,
    optimizer,
    config: options.config,
    keyring: options.keyring !== null && typeof options.keyring === 'object' ? options.keyring : null,
    verifyKey: typeof options.verifyKey === 'function' ? options.verifyKey : null,
    getDefaultMode: options.getDefaultMode,
    getDefaultPersisted: options.getDefaultPersisted,
    setDefaultMode: options.setDefaultMode,
    invalidateKeyStatus: typeof options.invalidateKeyStatus === 'function' ? options.invalidateKeyStatus : () => {},
    version: options.version,
  };

  const routes = [
    {
      name: 'status', method: 'GET', path: ROUTE_PREFIX + '/status',
      async run() {
        const voiceStatus = await voice.status();
        return { ...buildStatus(voiceStatus, context), key: await buildKeyView(voiceStatus, context) };
      },
    },
    {
      name: 'optimize', method: 'POST', path: ROUTE_PREFIX + '/optimize',
      async run({ req }) {
        const body = await readJsonBody(req);
        const text = typeof body.text === 'string' ? body.text.replace(CONTROL_CHARS, ' ').trim() : '';
        if (text === '') throw new HttpError(400, 'TEXT_REQUIRED', '请先输入要优化的内容');
        if (text.length > context.config.maxPromptChars) {
          throw new HttpError(413, 'TEXT_TOO_LARGE', '输入内容过长，最多 ' + context.config.maxPromptChars + ' 个字符');
        }
        return await optimizer.optimize({ text, mode: body.mode });
      },
    },
    {
      name: 'voice-process', method: 'POST', path: ROUTE_PREFIX + '/voice/process',
      async run({ req }) {
        const body = await readJsonBody(req, MAX_VOICE_BODY_BYTES);
        if (typeof body.audio !== 'string' || body.audio.trim() === '') {
          throw new HttpError(400, 'VOICE_AUDIO_REQUIRED', '缺少录音数据');
        }
        return await voice.process({
          audioBase64: body.audio,
          mode: body.mode,
          language: body.language,
        });
      },
    },
    {
      name: 'account', method: 'GET', path: ROUTE_PREFIX + '/account',
      async run() {
        const resolved = typeof context.resolveKey === 'function' ? await context.resolveKey() : { key: '' };
        if (typeof resolved.key !== 'string' || resolved.key === '') {
          throw new HttpError(409, 'KEY_REQUIRED', '还没有可用的密钥，先填入密钥再查询余额');
        }
        // One probe per minute per key: the panel may refresh on every open.
        const stamp = Date.now();
        const fingerprint = resolved.key.slice(-8);
        if (accountCache !== null && accountCache.fingerprint === fingerprint && stamp - accountCache.at < ACCOUNT_TTL_MS) {
          return accountCache.value;
        }
        const value = await context.fetchAccount({ apiBase: context.config.apiBase, key: resolved.key });
        accountCache = { at: stamp, fingerprint, value };
        return value;
      },
    },
    {
      name: 'default-mode', method: 'POST', path: ROUTE_PREFIX + '/default-mode',
      async run({ req }) {
        const body = await readJsonBody(req, MAX_MODE_BODY_BYTES);
        const requested = typeof body.mode === 'string' ? body.mode.trim() : '';
        const known = requested === 'faithful' || requested === 'structure'
          || requested === '保真润色' || requested === '结构优化';
        if (!known) throw new HttpError(400, 'MODE_INVALID', '模式只能是保真润色或结构优化');
        return await context.setDefaultMode(normalizeMode(requested));
      },
    },
    {
      name: 'key', methods: ['GET', 'POST', 'DELETE'], path: ROUTE_PREFIX + '/key',
      async run({ req, method }) {
        if (method === 'GET' || method === 'HEAD') {
          return await buildKeyView(await voice.status(), context);
        }
        const keyring = context.keyring;
        if (keyring === null || typeof keyring.save !== 'function' || typeof keyring.clear !== 'function') {
          throw new HttpError(409, 'KEY_STORE_UNAVAILABLE', '当前 profile 没有可用的密钥存储；请在 profile 配置里设置 apiKey');
        }
        if (method === 'DELETE') {
          const result = await keyring.clear();
          context.invalidateKeyStatus();
          const view = await buildKeyView(await voice.status(), context);
          return {
            ...view,
            cleared: result !== null && typeof result === 'object' && Array.isArray(result.cleared) ? result.cleared : [],
          };
        }

        const body = await readJsonBody(req, MAX_KEY_BODY_BYTES);
        const normalized = normalizeKeyInput(body.apiKey);
        if (!normalized.ok) throw new HttpError(400, 'KEY_INVALID', normalized.error);

        const warnings = [];
        let verified = null;
        if (body.verify !== false && context.verifyKey !== null) {
          const verification = await context.verifyKey(normalized.key);
          if (verification !== null && typeof verification === 'object') {
            verified = verification.verified === true ? true : verification.verified === false ? false : null;
            if (verification.verified === false) {
              throw new HttpError(
                400,
                'KEY_REJECTED',
                typeof verification.message === 'string' && verification.message !== ''
                  ? verification.message
                  : '密钥校验未通过，请检查后重试',
              );
            }
            if (typeof verification.message === 'string' && verification.message !== '') warnings.push(verification.message);
          }
        }

        const saved = await keyring.save(normalized.key);
        if (saved !== null && typeof saved === 'object' && typeof saved.warning === 'string' && saved.warning !== '') {
          warnings.push(saved.warning);
        }

        context.invalidateKeyStatus();
        const view = await buildKeyView(await voice.status(), context);
        return {
          ...view,
          verified,
          sink: saved !== null && typeof saved === 'object' && typeof saved.sink === 'string' ? saved.sink : null,
          ...(warnings.length > 0 ? { warning: warnings.join('；') } : {}),
        };
      },
    },
  ];

  const disposers = [];
  for (const route of routes) {
    const handler = createHandler(route, context);
    const register = () => webServer.register({ kind: 'exact', path: route.path, handler });
    try {
      const dispose = typeof ctx?.effect === 'function'
        ? ctx.effect(register, 'pro-prompt:route:' + route.name)
        : register();
      if (typeof dispose === 'function') disposers.push(dispose);
    } catch (error) {
      log('error', 'pro-prompt.route-register-failed', {
        path: route.path,
        message: safeMessage(error instanceof Error ? error.message : error),
      });
    }
  }
  if (disposers.length > 0) log('info', 'pro-prompt.routes-ready', { count: disposers.length });
  return () => {
    for (const dispose of disposers.splice(0)) {
      try {
        dispose();
      } catch {
        // Teardown must never throw.
      }
    }
  };
}

export const internals = { originProblem, readJsonBody, mapError, safeMessage, buildKeyView, methodList, MAX_BODY_BYTES, MAX_VOICE_BODY_BYTES, MAX_KEY_BODY_BYTES };



