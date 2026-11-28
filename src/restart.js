// Restart orchestration for the fused plugin.
//
// The host must never stop the desktop app itself: a plugin host is one of the
// desktop's child processes, so killing the app kills the host before it can
// relaunch anything (Chromium reaps the tree through a job object). Instead the
// host hands the job to a detached helper process and answers the request; the
// helper survives, stops the app, waits for it to disappear, and starts a new
// instance. This mirrors what the bundled desktop build does for its own
// "restart" menu item.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/** Absolute path of the helper script shipped with this bundle. */
export const HELPER_PATH = fileURLToPath(
  new URL('../scripts/relaunch-desktop.mjs', import.meta.url),
)

/** Whether this Host runs as the Electron Desktop Host. */
export function isDesktopHost(env = process.env) {
  return env !== null && typeof env === 'object' && env.ELECTRON_RUN_AS_NODE === '1'
}

/**
 * Describe the relaunch without performing it.
 * @param {{exe?: string, pid?: number, argv?: string[]}} [options]
 * @returns {{exe: string, pid: number, helper: string}|{error: string}}
 */
export function restartPlan(options = {}) {
  const exe = typeof options.exe === 'string' ? options.exe : process.execPath
  const pid = Number.isInteger(options.pid) ? options.pid : process.ppid
  if (typeof exe !== 'string' || exe === '') return { error: 'no-executable' }
  if (!Number.isInteger(pid) || pid <= 0) return { error: 'no-process' }
  return { exe, pid, helper: HELPER_PATH }
}

/**
 * Spawn the detached helper that stops and relaunches the desktop app.
 * @param {object} [options]
 * @param {string} [options.exe] - desktop executable to relaunch
 * @param {number} [options.pid] - desktop main process id to stop
 * @param {Function} [options.spawnImpl] - spawn seam for tests
 * @param {object} [options.env] - environment seam
 * @param {boolean} [options.dryRun] - describe only, never spawn
 * @returns {{ok: true, dryRun?: boolean}|{ok: false, code: string, message?: string}}
 */
export function relaunchDesktop(options = {}) {
  const env = options.env !== null && typeof options.env === 'object' ? options.env : process.env
  if (!isDesktopHost(env)) return { ok: false, code: 'not-desktop' }
  const plan = restartPlan(options)
  if ('error' in plan) return { ok: false, code: plan.error }
  if (!existsSync(plan.helper)) return { ok: false, code: 'helper-missing' }
  const dryRun = options.dryRun === true || env.ASSIST_SUITE_RESTART_DRY_RUN === '1'
  if (dryRun) return { ok: true, dryRun: true }
  const spawnImpl = typeof options.spawnImpl === 'function' ? options.spawnImpl : spawn
  const childEnv = {
    ...env,
    ELECTRON_RUN_AS_NODE: '1',
    ASSIST_RESTART: JSON.stringify({
      exe: plan.exe,
      pid: plan.pid,
      ...(Number.isFinite(options.graceMs) ? { graceMs: options.graceMs } : {}),
      ...(Number.isFinite(options.timeoutMs) ? { timeoutMs: options.timeoutMs } : {}),
    }),
  }
  try {
    const child = spawnImpl(process.execPath, [plan.helper], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: childEnv,
    })
    if (child !== null && typeof child === 'object' && typeof child.unref === 'function')
      child.unref()
    return { ok: true }
  } catch (error) {
    return {
      ok: false,
      code: 'spawn-failed',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
