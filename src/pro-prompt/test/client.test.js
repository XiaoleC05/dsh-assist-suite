import assert from 'node:assert/strict';
import { test } from 'node:test';

import { AGENT_CONSTRAINTS as HOST_CONSTRAINTS } from '../lib/prompts.js';

// A minimal React stand-in: element objects plus a sequential hook runtime, so
// one render pass through the real components can be inspected without a DOM.
const hooks = { values: [], index: 0 };
const ReactStub = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    const merged = { ...(props || {}) };
    if (children.length === 1) merged.children = children[0];
    else if (children.length > 1) merged.children = children;
    return { type, props: merged, children };
  },
  useState(initial) {
    const slot = hooks.index;
    hooks.index += 1;
    if (!(slot in hooks.values)) hooks.values[slot] = typeof initial === 'function' ? initial() : initial;
    const setter = (next) => { hooks.values[slot] = typeof next === 'function' ? next(hooks.values[slot]) : next; };
    return [hooks.values[slot], setter];
  },
  useRef(initial) {
    const slot = hooks.index;
    hooks.index += 1;
    if (!(slot in hooks.values)) hooks.values[slot] = { current: initial };
    return hooks.values[slot];
  },
  useEffect() {},
  useCallback(callback) { return callback; },
  useSyncExternalStore(_subscribe, getSnapshot) { return getSnapshot(); },
};
const ReactDomStub = { createPortal() { return null; } };

function resetHooks() {
  hooks.values = [];
  hooks.index = 0;
}

function walk(node, visit) {
  if (node === null || node === undefined || node === false) return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node === 'string' || typeof node === 'number') {
    visit({ text: String(node) });
    return;
  }
  if (typeof node.type === 'function') {
    if (node.type === ReactStub.Fragment) {
      walk(node.children, visit);
      return;
    }
    visit(node);
    walk(node.type(node.props || {}), visit);
    return;
  }
  visit(node);
  walk(node.children, visit);
}

let captured = null;
globalThis.window = {
  __ModuleLoader__: { load(definition) { captured = definition; } },
  isSecureContext: true,
  localStorage: { removeItem() {} },
};
globalThis.document = {
  querySelector() { return null; },
  createElement() { return { dataset: {}, textContent: '' }; },
  head: { appendChild() {} },
};
await import('../client.js');

const plugin = captured.factory(function requireStub(name) {
  if (name === 'react') return ReactStub;
  if (name === 'react-dom') return ReactDomStub;
  throw new Error('unexpected module: ' + name);
});
const browser = plugin.__test;

function jsonResponse(data) {
  return new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
}

function keyView(patch) {
  return {
    ref: 'SILICONFLOW_API_KEY',
    available: true,
    canSave: true,
    writable: true,
    stored: false,
    masked: '',
    configured: false,
    source: 'none',
    sourceLabel: '未配置',
    asrConfigured: false,
    asrSource: 'none',
    asrSourceLabel: '未配置',
    ...patch,
  };
}

test('the browser half keeps the Chinese copy and the host constraint titles in sync', () => {
  assert.equal(captured.id, 'pro-prompt');
  assert.equal(browser.STRINGS.panelTitle, '输入增强');
  assert.equal(browser.STRINGS.sectionKey, '连接与密钥');
  assert.equal(browser.STRINGS.keySave, '保存并验证');
  assert.equal(browser.STRINGS.keyClearConfirm, '确认清除');
  assert.equal(browser.MODES[0].name, '结构优化');
  assert.equal(browser.MODES[1].name, '保真润色');
  assert.equal(browser.AGENT_CONSTRAINTS.length, 9);
  assert.deepEqual(
    browser.AGENT_CONSTRAINTS.map(function (item) { return item[0]; }),
    HOST_CONSTRAINTS.map(function (item) { return item.title; }),
    'client and host constraint titles must stay in sync',
  );
});

test('encodeWav emits a canonical 16 kHz mono PCM16 header', () => {
  const wav = browser.encodeWav(new Float32Array([0, 0.5, -0.5, 1]), 16000);
  const view = new DataView(wav);
  assert.equal(wav.byteLength, 44 + 8);
  assert.equal(String.fromCharCode(...new Uint8Array(wav, 0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...new Uint8Array(wav, 8, 4)), 'WAVE');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint16(22, true), 1);
  assert.equal(view.getUint16(34, true), 16);
  assert.equal(view.getUint32(40, true), 8);
});

test('formatElapsed renders a compact timer', () => {
  assert.equal(browser.formatElapsed(0), '0:00');
  assert.equal(browser.formatElapsed(65_400), '1:05');
});

test('applyComposerText replaces, inserts at the cursor, and falls back to appending', () => {
  const replaced = [];
  assert.equal(browser.applyComposerText({ setDraft(value) { replaced.push(value); } }, 'old', 'new prompt', 'replace'), true);
  assert.deepEqual(replaced, ['new prompt']);

  const inserted = [];
  const cursorActions = {
    setDraft(value) { inserted.push(value); },
    captureInsertion() { return { start: 2, end: 2 }; },
    insertText(text, span) { inserted.push(text + '@' + span.start); return true; },
  };
  assert.equal(browser.applyComposerText(cursorActions, 'old', 'voice', 'insert'), true);
  assert.deepEqual(inserted, ['voice@2']);

  const appended = [];
  assert.equal(browser.applyComposerText({ setDraft(value) { appended.push(value); } }, 'old', 'voice', 'insert'), true);
  assert.deepEqual(appended, ['old\n\nvoice']);
  assert.equal(browser.applyComposerText(null, 'old', 'x', 'insert'), false);

  const busy = {
    setDraft() {},
    captureInsertion() { return { start: 0, end: 0 }; },
    insertText() { return false; },
  };
  assert.equal(browser.applyComposerText(busy, 'old', 'voice', 'insert'), false);
  assert.equal(browser.applyComposerText(busy, 'old', 'voice', 'replace'), true);
});

test('the studio loads the status, keeps the key view, and saves then clears a key', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    const path = String(url);
    calls.push({ path, options: options || {} });
    if (path.endsWith('/status')) {
      return jsonResponse({
        ok: true,
        data: {
          configured: false,
          source: 'none',
          sourceLabel: '未配置',
          asrConfigured: false,
          asrModel: 'Qwen/Qwen3-ASR-1.7B',
          polishModel: 'deepseek-ai/DeepSeek-V4.1-Flash',
          language: 'zh',
          maxSeconds: 60,
          defaultMode: 'structure',
          defaultPersisted: true,
          key: keyView({}),
        },
      });
    }
    if (path.endsWith('/key') && options.method === 'POST') {
      return jsonResponse({ ok: true, data: keyView({ stored: true, masked: 'sk-abc…3456', configured: true, source: 'keyring', sourceLabel: '凭据存储', asrConfigured: true, verified: true, sink: 'credentials' }) });
    }
    if (path.endsWith('/key') && options.method === 'DELETE') {
      return jsonResponse({ ok: true, data: { ...keyView({}), stored: false, cleared: ['credentials'] } });
    }
    if (path.endsWith('/default-mode')) {
      return jsonResponse({ ok: true, data: { mode: 'faithful', persisted: true } });
    }
    return jsonResponse({ ok: false, error: { code: 'UNEXPECTED', message: 'unexpected ' + path } });
  };

  const studio = browser.createStudio();
  await studio.ensureLoaded();
  let state = studio.getSnapshot();
  assert.equal(state.status, 'ready');
  assert.equal(state.server.configured, false);
  assert.equal(state.mode, 'structure');
  assert.equal(state.key.canSave, true);
  assert.equal(state.key.stored, false);
  assert.equal(calls[0].options.credentials, 'same-origin');

  const saved = await studio.saveKey('sk-abcdef123456');
  assert.equal(saved.verified, true);
  state = studio.getSnapshot();
  assert.equal(state.key.stored, true);
  assert.equal(state.key.masked, 'sk-abc…3456');
  assert.equal(state.server.configured, true);
  assert.equal(state.server.asrConfigured, true);
  assert.equal(state.server.sourceLabel, '凭据存储');

  const post = calls.find(call => call.path.endsWith('/key') && call.options.method === 'POST');
  assert.match(String(post.options.body), /"apiKey":"sk-abcdef123456"/);
  assert.match(String(post.options.body), /"verify":true/);

  const cleared = await studio.clearKey();
  assert.deepEqual(cleared.cleared, ['credentials']);
  state = studio.getSnapshot();
  assert.equal(state.key.stored, false);
  assert.equal(state.server.configured, false);

  const mode = await studio.setDefaultMode('faithful');
  assert.equal(mode.persisted, true);
  assert.equal(studio.getSnapshot().defaultMode, 'faithful');
});

test('apply publishes the hub page, the right tab, and the composer controls', async () => {
  globalThis.fetch = async () => jsonResponse({ ok: true, data: { configured: false, defaultMode: 'structure', key: keyView({}) } });
  const tabs = [];
  const registrations = [];
  const injections = [];
  const ctx = {
    locale: { register() {}, bind() { return function () { return undefined; }; } },
    slots: {
      inject(key, callback) {
        injections.push(key);
        return callback();
      },
      register(definition, component) {
        registrations.push({ definition, component });
        return function () {};
      },
    },
    sidebarRightTabs: {
      register(definition) {
        tabs.push(definition);
        return function () {};
      },
    },
    effect(callback) { return callback(); },
  };
  await plugin.apply(ctx);
  assert.equal(plugin.pages.length, 1);
  assert.equal(plugin.pages[0].id, 'pro-prompt');
  assert.equal(plugin.pages[0].labelKey, 'panelTitle');
  assert.equal(typeof plugin.pages[0].component, 'function');
  assert.equal(typeof plugin.pages[0].props().studio, 'object');

  assert.equal(tabs.length, 1);
  assert.equal(tabs[0].id, 'pro-prompt');
  assert.equal(tabs[0].kind, 'proPrompt');
  assert.equal(tabs[0].title(), '增强');
  assert.deepEqual(injections, ['sidebar.right.pane.tab', 'conversation.input.left']);
  assert.equal(registrations.length, 2);
  assert.equal(registrations[0].definition.name, 'sidebar.right.pane.tab');
  assert.equal(registrations[0].definition.key, 'pro-prompt');
  assert.equal(registrations[1].definition.name, 'conversation.input.left');
  assert.equal(registrations[1].definition.order, 20);
});

test('the panel renders the key card first, then mode, voice, and optimize cards', async () => {
  globalThis.fetch = async () => jsonResponse({
    ok: true,
    data: {
      configured: false,
      asrConfigured: false,
      asrModel: 'Qwen/Qwen3-ASR-1.7B',
      polishModel: 'deepseek-ai/DeepSeek-V4.1-Flash',
      language: 'zh',
      maxSeconds: 60,
      defaultMode: 'structure',
      defaultPersisted: true,
      key: keyView({}),
    },
  });
  const ctx = {
    locale: { register() {}, bind() { return function (key) { return browser.STRINGS[key]; }; } },
    slots: { inject(key, callback) { return callback(); }, register() { return function () {}; } },
    effect(callback) { return callback(); },
  };
  await plugin.apply(ctx);
  const page = plugin.pages[plugin.pages.length - 1];
  const studio = page.props().studio;
  await studio.ensureLoaded();
  resetHooks();
  const tree = ReactStub.createElement(page.component, { studio, t: key => browser.STRINGS[key] || key });

  const texts = [];
  const elements = [];
  walk(tree, node => { if (node.text !== undefined) texts.push(node.text); else elements.push(node); });

  const cardTitles = elements
    .filter(node => node.type === 'h2' && (node.props.className === 'pp-card-title'))
    .map(node => node.children.join(''));
  assert.deepEqual(cardTitles, ['连接与密钥', '优化模式', '语音输入', '提示词优化']);

  const cards = elements.filter(node => node.type === 'section'
    && typeof node.props.className === 'string'
    && node.props.className.split(' ').includes('pp-card'));
  assert.equal(cards.length, 4);

  const passwordInput = elements.find(node => node.type === 'input');
  assert.equal(passwordInput.props.type, 'password');
  assert.equal(passwordInput.props.placeholder, browser.STRINGS.keyPlaceholder);

  const chips = elements.filter(node => typeof node.props.className === 'string' && node.props.className.startsWith('pp-chip '));
  assert.ok(chips.length >= 1, 'the header keeps one status chip');

  assert.ok(texts.includes('保存并验证'), 'the save action is visible');
  assert.ok(texts.includes('来源：未配置'), 'the translator interpolates the source placeholder');
  assert.ok(texts.includes('凭据名：SILICONFLOW_API_KEY'));
  assert.ok(texts.includes('连接与密钥'));
  assert.ok(texts.includes('一个 SiliconFlow 密钥同时用于语音识别与提示词优化，保存后立即生效。'));
});

test('a preset prompt is sent on an empty draft and never sends a live draft', async () => {
  const replaced = [];
  const submitted = [];
  const empty = {
    setDraft(value) { replaced.push(value); },
    submit() { submitted.push(true); },
  };
  assert.equal(browser.sendQuickPrompt(empty, '', '没有看懂你的回答，用大白话直观的语言再讲一遍。'), 'sent');
  assert.deepEqual(replaced, ['没有看懂你的回答，用大白话直观的语言再讲一遍。']);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(submitted.length, 1, 'submit runs after the draft is written');

  const inserted = [];
  const busyDraft = {
    setDraft(value) { inserted.push(value); },
    captureInsertion() { return { start: 2, end: 2 }; },
    insertText(text, span) { inserted.push(text + '@' + span.start); return true; },
    submit() { submitted.push(true); },
  };
  assert.equal(browser.sendQuickPrompt(busyDraft, '我自己的半句话', '给个例子'), 'inserted');
  assert.deepEqual(inserted, ['给个例子@2']);
  assert.equal(submitted.length, 1, 'a live draft is never submitted');

  assert.equal(browser.sendQuickPrompt(empty, '', '   '), 'failed');
  assert.equal(browser.sendQuickPrompt(null, '', '给个例子'), 'failed');
  assert.equal(browser.STRINGS.composerQuick, '预设提问（点击选择，直接发送）');
});
