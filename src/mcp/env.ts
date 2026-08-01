/**
 * @ti-agent/vision-bridge/mcp/env — lightweight .env loader + vision config.
 *
 * Zero dependencies. Reads `KEY=VALUE` lines from `process.cwd()/.env` and
 * merges them under the existing `process.env` (env vars always win, so
 * Claude Code's injected `env` field takes precedence over a local .env file).
 *
 * We deliberately do NOT read `__dirname`/`import.meta.url`: the compiled
 * server lives in `dist/mcp/`, which is not where a user keeps their .env.
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { VisionCapabilities } from '../types.js'

export interface VisionEnvConfig {
  apiKey: string
  baseURL: string
  model: string
  capabilities: VisionCapabilities | null
}

/**
 * Parse a `.env` file into a key/value map. Lines without `=` or starting
 * with `#` are ignored. Surrounding quotes are stripped.
 */
export function parseEnvFile(content: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const eq = line.indexOf('=')
    if (eq === -1) continue
    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    out[key] = value
  }
  return out
}

/**
 * Load `.env` from `cwd` (or an explicit path) into `process.env` without
 * overriding existing values. Returns the parsed map.
 */
export function loadEnvFile(filePath?: string): Record<string, string> {
  const path = filePath ?? resolve(process.cwd(), '.env')
  let parsed: Record<string, string> = {}
  try {
    if (existsSync(path)) {
      parsed = parseEnvFile(readFileSync(path, 'utf-8'))
      for (const [k, v] of Object.entries(parsed)) {
        if (process.env[k] === undefined) process.env[k] = v
      }
    }
  } catch {
    // best-effort: a missing/unreadable .env is not fatal; env vars still apply.
  }
  return parsed
}

/**
 * Assemble the vision config from environment variables. `loadEnvFile` should
 * be called first so `.env` values are visible. Throws when the API key is
 * missing.
 *
 * gemini outputFormat auto-sets boxOrder 'yxyx' (its native box_2d order) when
 * the user did not specify one explicitly — this avoids the silent axis-swap
 * footgun documented in VisionCapabilities.
 */
export function getVisionConfigFromEnv(): VisionEnvConfig {
  const apiKey = process.env.VISION_BRIDGE_API_KEY ?? ''
  if (!apiKey) {
    throw new Error('VISION_BRIDGE_API_KEY is not set. Configure it via env var or .env file.')
  }
  const baseURL = process.env.VISION_BRIDGE_BASE_URL ?? 'https://api.openai.com/v1'
  const model = process.env.VISION_BRIDGE_MODEL ?? 'gpt-4o-mini'

  const format = (process.env.VISION_BRIDGE_OUTPUT_FORMAT ?? '').toLowerCase() as
    | VisionCapabilities['outputFormat'] | ''

  let capabilities: VisionCapabilities | null = null
  if (format) {
    let boxOrder = (process.env.VISION_BRIDGE_BOX_ORDER ?? '').toLowerCase()
    if (!boxOrder) boxOrder = format === 'gemini' ? 'yxyx' : 'xyxy'
    capabilities = {
      outputFormat: format,
      boxOrder: boxOrder === 'yxyx' ? 'yxyx' : 'xyxy',
      boxes: true,
      points: format === 'qwen' || format === 'anchor',
    }
  }

  return { apiKey, baseURL, model, capabilities }
}
