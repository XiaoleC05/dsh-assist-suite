// Crisp module surface: the host entry this plugin dispatches to, and the browser
// half that stays uncomposed until the gate is turned on permanently.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";

const MODULE_DIR = fileURLToPath(new URL("..", import.meta.url));
const CLIENT_SOURCE = readFileSync(path.join(MODULE_DIR, "client.js"), "utf8");

test("the host module exports apply and keeps DSH imports dynamic", async () => {
  const host = await import("../index.js");
  assert.equal(typeof host.apply, "function");
  const files = ["index.js", "lib/config.js", "lib/crisp.js", "lib/gate.js", "lib/harness-critic.js", "lib/log.js", "lib/optimizer.js", "lib/status.js"];
  for (const rel of files) {
    const source = readFileSync(path.join(MODULE_DIR, rel), "utf8");
    assert.doesNotMatch(source, /^\s*import\s[^;]*?from\s+["']@deepseek-ai\//m, `${rel} must not statically import installation packages`);
    assert.doesNotMatch(source, /require\(\s*["']@deepseek-ai\//, `${rel} must not require installation packages`);
  }
  // The gate reaches the live model only through a dynamic import at call time.
  const gateSource = readFileSync(path.join(MODULE_DIR, "lib", "gate.js"), "utf8");
  assert.match(gateSource, /import\(\s*["']@deepseek-ai\/dsh-llm["']\s*\)/);
});

test("the browser half loads through the ModuleLoader and registers its page", () => {
  const captured = {};
  const window = { __ModuleLoader__: { load: (definition) => { captured.definition = definition; } } };
  runInContext(CLIENT_SOURCE, createContext({ window, console }), { filename: "crisp/client.js" });
  assert.ok(captured.definition !== undefined, "client.js must call window.__ModuleLoader__.load");
  assert.equal(captured.definition.id, "@local/crisp-quality-gate");
  assert.equal(typeof captured.definition.factory, "function");
  assert.match(CLIENT_SOURCE, /sidebar\.panellist/);
  assert.match(CLIENT_SOURCE, /name: "main"/);
  assert.match(CLIENT_SOURCE, /STATUS_PATH = "\/crisp\/status"/);
  assert.doesNotMatch(CLIENT_SOURCE, /^\s*import\s/m, "client.js is a plain browser module, not ESM imports");
});
