#!/usr/bin/env node
/**
 * Restart helper — the only process that outlives the desktop app it restarts.
 *
 * The plugin host runs as an Electron child process, so anything it kills or is
 * killed with takes the whole process tree down (Chromium's job object). The host
 * therefore never kills anything itself: it spawns this helper (detached, same
 * binary in ELECTRON_RUN_AS_NODE mode) and answers the HTTP request. The helper
 * then waits for that response to flush, stops the desktop main process, waits
 * for it to actually disappear, and launches a fresh instance.
 *
 * Payload (env ASSIST_RESTART, JSON): { exe, pid, graceMs?, timeoutMs? }
 *   exe  — desktop executable to launch again
 *   pid  — desktop main process id to stop
 */
import { spawn } from 'node:child_process'

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds))

function readPayload() {
  try {
    const parsed = JSON.parse(process.env.ASSIST_RESTART ?? '{}')
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

const payload = readPayload()
const exe = typeof payload.exe === 'string' ? payload.exe : ''
const pid = Number(payload.pid)
const graceMs = Number.isFinite(payload.graceMs) ? Math.max(0, payload.graceMs) : 1200
const timeoutMs = Number.isFinite(payload.timeoutMs) ? Math.max(1000, payload.timeoutMs) : 60000

if (exe === '' || !Number.isInteger(pid) || pid <= 0) {
  process.exit(2)
}

// Let the request that spawned us leave the socket before the app goes away.
await sleep(graceMs)

try {
  process.kill(pid, 'SIGTERM')
} catch {
  // Already gone: the relaunch below is still what the user asked for.
}

const deadline = Date.now() + timeoutMs
while (isAlive(pid) && Date.now() < deadline) await sleep(200)

const childEnv = { ...process.env }
delete childEnv.ELECTRON_RUN_AS_NODE
delete childEnv.ASSIST_RESTART

const argv = process.platform === 'win32' ? ['--updated'] : []
try {
  const child = spawn(exe, argv, {
    detached: true,
    stdio: 'ignore',
    env: childEnv,
    cwd: process.cwd(),
  })
  child.unref()
} catch {
  // Nothing else to try: the user can still open the app by hand.
}

await sleep(400)
process.exit(0)
