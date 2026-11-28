// Restart orchestration: the host only hands the job to a helper process.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { HELPER_PATH, isDesktopHost, relaunchDesktop, restartPlan } from '../src/restart.js'

test('the desktop host is recognised by ELECTRON_RUN_AS_NODE', () => {
  assert.equal(isDesktopHost({ ELECTRON_RUN_AS_NODE: '1' }), true)
  assert.equal(isDesktopHost({ ELECTRON_RUN_AS_NODE: '0' }), false)
  assert.equal(isDesktopHost({}), false)
})

test('a restart plan names the executable, the process and the helper', () => {
  const plan = restartPlan({ exe: 'C:/app/app.exe', pid: 4242 })
  assert.equal(plan.exe, 'C:/app/app.exe')
  assert.equal(plan.pid, 4242)
  assert.equal(plan.helper, HELPER_PATH)
  assert.equal(typeof plan.error, 'undefined')
  assert.equal(restartPlan({ exe: '' }).error, 'no-executable')
  assert.equal(restartPlan({ exe: 'x', pid: 0 }).error, 'no-process')
})

test('a profile without the desktop host refuses instead of killing anything', () => {
  const spawns = []
  const result = relaunchDesktop({ env: {}, spawnImpl: (...args) => { spawns.push(args); return {} } })
  assert.deepEqual(result, { ok: false, code: 'not-desktop' })
  assert.deepEqual(spawns, [])
})

test('the dry run reports success without spawning', () => {
  const spawns = []
  const result = relaunchDesktop({
    env: { ELECTRON_RUN_AS_NODE: '1' },
    exe: 'C:/app/app.exe',
    pid: 4242,
    dryRun: true,
    spawnImpl: (...args) => { spawns.push(args); return {} },
  })
  assert.deepEqual(result, { ok: true, dryRun: true })
  assert.deepEqual(spawns, [])
})

test('the real path spawns the helper detached with the payload in its environment', () => {
  const calls = []
  const unrefs = []
  const result = relaunchDesktop({
    env: { ELECTRON_RUN_AS_NODE: '1' },
    exe: 'C:/app/app.exe',
    pid: 4242,
    spawnImpl: (command, args, options) => {
      calls.push({ command, args, options })
      return { unref() { unrefs.push(true) } }
    },
  })
  assert.deepEqual(result, { ok: true })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].args, [HELPER_PATH])
  assert.equal(calls[0].options.detached, true)
  assert.equal(calls[0].options.stdio, 'ignore')
  assert.equal(calls[0].options.env.ELECTRON_RUN_AS_NODE, '1')
  const payload = JSON.parse(calls[0].options.env.ASSIST_RESTART)
  assert.equal(payload.exe, 'C:/app/app.exe')
  assert.equal(payload.pid, 4242)
  assert.deepEqual(unrefs, [true])
})
