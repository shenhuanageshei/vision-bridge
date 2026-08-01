#!/usr/bin/env node
/**
 * vision-bridge — cross-harness skill installer.
 *
 * Copies skills/screenshot-look/SKILL.md into every installed harness's
 * skills directory (Claude Code, Cline, Codex, .agents, Kiro — they all use
 * the same SKILL.md + YAML frontmatter convention) and substitutes the
 * {{VISION_BRIDGE_CLI}} placeholder with an absolute `node <path>` command.
 *
 * Usage:
 *   node scripts/install-skills.mjs          # install where missing
 *   node scripts/install-skills.mjs --force  # overwrite existing copies
 *
 * Harnesses without a filesystem skills dir (QAgent, OpenCode) are reported
 * as unsupported rather than silently skipped.
 */

import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const skillSrc = join(repoRoot, 'skills', 'screenshot-look', 'SKILL.md')
const cliPath = join(repoRoot, 'dist', 'cli.js').replace(/\\/g, '/')
const cliCmd = `node "${cliPath}"`
const force = process.argv.includes('--force')

const TARGETS = [
  { name: 'Claude Code', dir: join(homedir(), '.claude', 'skills') },
  { name: 'Cline', dir: join(homedir(), '.cline', 'skills') },
  { name: 'Codex', dir: join(homedir(), '.codex', 'skills') },
  { name: 'Codex / .agents', dir: join(homedir(), '.agents', 'skills') },
  { name: 'Kiro', dir: join(homedir(), '.kiro', 'skills') },
]

// Harnesses without a user-level skills dir (reported, not installed):
//   QAgent  (~/.qagent — no user skills dir, plugins live inside its sandbox)
//   OpenCode (~/.config/opencode — plugin mechanism only, no skills dir)

if (!existsSync(cliPath)) {
  console.error(`[install-skills] ${cliPath} not found — run "npm run build" first.`)
  process.exit(1)
}
if (!existsSync(skillSrc)) {
  console.error(`[install-skills] skill source not found: ${skillSrc}`)
  process.exit(1)
}

const template = readFileSync(skillSrc, 'utf-8')
const rows = []

for (const t of TARGETS) {
  if (!existsSync(t.dir)) {
    rows.push([t.name, 'skipped — skills dir missing'])
    continue
  }
  const dest = join(t.dir, 'screenshot-look', 'SKILL.md')
  if (existsSync(dest) && !force) {
    rows.push([t.name, 'skipped — already installed (--force to update)'])
    continue
  }
  const content = template.replaceAll('{{VISION_BRIDGE_CLI}}', cliCmd)
  mkdirSync(dirname(dest), { recursive: true })
  writeFileSync(dest, content, 'utf-8')
  rows.push([t.name, force ? 'updated (--force)' : 'installed'])
}

rows.push(['QAgent', 'unsupported — no user skills dir'])
rows.push(['OpenCode', 'unsupported — plugin mechanism only'])

const width = Math.max(...rows.map(r => r[0].length))
console.log('vision-bridge skill install report:')
for (const [name, status] of rows) {
  console.log(`  ${name.padEnd(width)}  ${status}`)
}
console.log(`CLI path embedded: ${cliCmd}`)
