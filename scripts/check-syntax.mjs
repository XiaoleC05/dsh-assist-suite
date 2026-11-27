#!/usr/bin/env node
/**
 * Syntax-check every JavaScript file this single plugin ships.
 *
 * The bundle has one manifest, one host entry and one browser module; the module
 * sources live under src/. There is no per-module package.json to run scripts
 * from, so this is the one place the whole runtime surface is parsed.
 *
 *   node scripts/check-syntax.mjs
 */
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const targets = ['index.js', 'client.js']

/** Collect every .js file below one directory, skipping dependency trees. */
function walk(directory) {
  const found = []
  for (const entry of readdirSync(directory)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    const full = join(directory, entry)
    if (statSync(full).isDirectory()) found.push(...walk(full))
    else if (entry.endsWith('.js')) found.push(full)
  }
  return found
}

walk(join(root, 'src')).forEach(file => targets.push(relative(root, file).replaceAll('\\', '/')))

const failures = []
for (const target of targets) {
  try {
    execFileSync(process.execPath, ['--check', join(root, target)], { stdio: 'pipe' })
  } catch (error) {
    failures.push({ target, output: String(error.stderr ?? error.message).trim() })
  }
}

if (failures.length > 0) {
  for (const failure of failures) process.stderr.write(`FAIL ${failure.target}\n${failure.output}\n`)
  process.exit(1)
}
process.stdout.write(`syntax ok — ${targets.length} files\n`)
