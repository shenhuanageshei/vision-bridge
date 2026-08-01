import { describe, it, expect } from 'vitest'
import {
  clampNorm,
  normalizeConfidence,
  safeSection,
  truncate,
  extractJsonObject,
} from './utils.js'

// ─── clampNorm ───

describe('clampNorm', () => {
  it('passes through in-range values, rounded', () => {
    expect(clampNorm(0)).toBe(0)
    expect(clampNorm(500)).toBe(500)
    expect(clampNorm(1000)).toBe(1000)
    expect(clampNorm(123.6)).toBe(124)
  })

  it('clamps out-of-range values to 0-1000', () => {
    expect(clampNorm(-50)).toBe(0)
    expect(clampNorm(1500)).toBe(1000)
    expect(clampNorm(99999)).toBe(1000)
  })

  it('returns null for non-finite input', () => {
    expect(clampNorm(NaN)).toBeNull()
    expect(clampNorm(Infinity)).toBeNull()
    expect(clampNorm(-Infinity)).toBeNull()
  })
})

// ─── normalizeConfidence ───

describe('normalizeConfidence', () => {
  it('passes through in-range values without rounding', () => {
    expect(normalizeConfidence(0)).toBe(0)
    expect(normalizeConfidence(0.5)).toBe(0.5)
    expect(normalizeConfidence(1)).toBe(1)
    expect(normalizeConfidence(0.333333)).toBe(0.333333)
  })

  it('clamps out-of-range values to [0, 1]', () => {
    expect(normalizeConfidence(-0.2)).toBe(0)
    expect(normalizeConfidence(1.5)).toBe(1)
  })

  it('returns null for empty/invalid input', () => {
    expect(normalizeConfidence(undefined)).toBeNull()
    expect(normalizeConfidence(null)).toBeNull()
    expect(normalizeConfidence('')).toBeNull()
    expect(normalizeConfidence(NaN)).toBeNull()
    expect(normalizeConfidence('abc')).toBeNull()
  })

  it('rejects boolean/array coercion (Number(false)===0 trap)', () => {
    expect(normalizeConfidence(false)).toBeNull()
    expect(normalizeConfidence(true)).toBeNull()
    expect(normalizeConfidence([])).toBeNull()
    expect(normalizeConfidence([0.8])).toBeNull()
    expect(normalizeConfidence({})).toBeNull()
  })

  it('coerces numeric strings', () => {
    expect(normalizeConfidence('0.8')).toBe(0.8)
  })
})

// ─── safeSection ───

describe('safeSection', () => {
  it('returns the fallback for missing/empty values', () => {
    expect(safeSection(undefined)).toBe('none')
    expect(safeSection(null)).toBe('none')
    expect(safeSection('')).toBe('none')
    expect(safeSection(undefined, 'n/a')).toBe('n/a')
  })

  it('joins array entries with "; "', () => {
    expect(safeSection(['a', 'b', 'c'])).toBe('a; b; c')
    // An empty array is treated as missing → fallback.
    expect(safeSection([])).toBe('none')
  })

  it('stringifies scalars', () => {
    expect(safeSection('hello')).toBe('hello')
  })
})

// ─── truncate ───

describe('truncate', () => {
  it('returns short text unchanged', () => {
    expect(truncate('short', 100)).toBe('short')
  })

  it('trims before measuring', () => {
    expect(truncate('  hi  ', 100)).toBe('hi')
  })

  it('appends [truncated] marker, reserving 20 chars', () => {
    const out = truncate('x'.repeat(200), 100)
    expect(out.endsWith('[truncated]')).toBe(true)
    // (max-20) slice + "\n" + "[truncated]" = max - 8
    expect(out.length).toBe(92)
  })

  it('uses default max of 3200', () => {
    const out = truncate('y'.repeat(5000))
    expect(out.endsWith('[truncated]')).toBe(true)
    expect(out.length).toBe(3192)
  })
})

// ─── extractJsonObject ───

describe('extractJsonObject', () => {
  it('parses bare JSON', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 })
  })

  it('parses a ```json fenced block', () => {
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  it('parses an unfenced code block', () => {
    expect(extractJsonObject('```\n{"a":1}\n```')).toEqual({ a: 1 })
  })

  it('extracts JSON from surrounding noise text', () => {
    expect(extractJsonObject('Here is the result: {"a":1,"b":2} done')).toEqual({ a: 1, b: 2 })
  })

  it('slices the outermost braces for nested objects', () => {
    expect(extractJsonObject('noise {"outer":{"inner":1}} tail')).toEqual({ outer: { inner: 1 } })
  })

  it('returns null for empty input', () => {
    expect(extractJsonObject('')).toBeNull()
    expect(extractJsonObject('   ')).toBeNull()
  })

  it('returns null when no object is parseable', () => {
    expect(extractJsonObject('no braces here')).toBeNull()
    expect(extractJsonObject('{invalid json}')).toBeNull()
  })
})
