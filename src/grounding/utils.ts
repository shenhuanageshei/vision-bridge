/**
 * @ti-agent/vision-bridge/grounding — coordinate-grounding helpers.
 *
 * Pure functions migrated from the published @magic9983j/vision-bridge core.
 * Only the subset needed for coordinate grounding is kept here; marker parsing,
 * cache keys and content-text helpers already live in the local core (index/cache).
 *
 * Zero external dependencies.
 */

import type { VisionCapabilities } from '../types.js'

// ─── numeric normalization ───

/**
 * Clamp + round a single coordinate to the normalized 0-1000 range.
 * Returns null for non-finite input.
 */
export function clampNorm(value: number): number | null {
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(1000, Math.round(n)))
}

/**
 * Normalize a confidence value to [0, 1]. Returns null for empty/invalid input.
 * Precision is preserved (no rounding), matching the published implementation.
 */
export function normalizeConfidence(value: unknown): number | null {
  // Reject non-numeric JSON values (false, [], objects) that Number() would
  // coerce to 0/NaN. Only actual numbers or numeric strings are accepted.
  if (typeof value === 'boolean' || Array.isArray(value) || value === null || value === undefined || value === '') {
    return null
  }
  const n = Number(value)
  if (!Number.isFinite(n)) return null
  return Math.max(0, Math.min(1, n))
}

/**
 * Pick a primitive's string-valued field, falling back when the raw value is
 * not a non-empty string. Guards against a model returning a non-string
 * (e.g. 0 / false / object) where a mode label is expected.
 */
export function pickString(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.length > 0 ? value : fallback
}

// ─── text helpers ───

/**
 * Format a structured-note section value.
 * - Returns the fallback string when the value is missing or empty.
 * - Joins array entries with "; ".
 */
export function safeSection(
  value: string | string[] | undefined,
  fallback = 'none',
): string {
  if (value === undefined || value === null || value === '') return fallback
  if (Array.isArray(value)) return value.length ? value.join('; ') : fallback
  return String(value)
}

/**
 * Truncate text to a maximum length, appending a "[truncated]" marker.
 * 20 characters are reserved for the marker itself.
 */
export function truncate(text: string, max = 3200): string {
  const s = String(text || '').trim()
  if (s.length <= max) return s
  return `${s.slice(0, max - 20)}\n[truncated]`
}

// ─── JSON extraction ───

/**
 * Tolerantly extract a JSON object from a model response.
 *
 * Three-stage fallback:
 *   1. direct parse of the trimmed text
 *   2. parse inside a ```json fenced block
 *   3. slice from the first "{" to the last "}" and parse
 * Returns null when no object can be parsed.
 */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const raw = String(text || '').trim()
  if (!raw) return null
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i)
  const primary = fenced ? fenced[1].trim() : raw
  try {
    return JSON.parse(primary) as Record<string, unknown>
  } catch {
    const start = primary.indexOf('{')
    const end = primary.lastIndexOf('}')
    if (start === -1 || end <= start) return null
    try {
      return JSON.parse(primary.slice(start, end + 1)) as Record<string, unknown>
    } catch {
      return null
    }
  }
}

// Re-export the type for convenience so grounding callers don't need two imports.
export type { VisionCapabilities }
