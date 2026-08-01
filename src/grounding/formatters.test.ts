import { describe, it, expect } from 'vitest'
import {
  normalizeBox,
  normalizePoint,
  normalizePrimitive,
  formatVisualPrimitives,
  formatStructuredVisionNote,
  formatInvalidStructuredNote,
} from './formatters.js'
import type { VisionCapabilities, VisionPrimitive } from '../types.js'

// ─── normalizeBox ───

describe('normalizeBox', () => {
  it('passes through valid xyxy, clamped', () => {
    expect(normalizeBox([100, 200, 300, 400])).toEqual([100, 200, 300, 400])
  })

  it('reorders yxyx → xyxy when boxOrder is yxyx (gemini)', () => {
    // gemini box_2d is [ymin, xmin, ymax, xmax] = [200, 100, 400, 300]
    const caps: VisionCapabilities = { boxOrder: 'yxyx' }
    expect(normalizeBox([200, 100, 400, 300], caps)).toEqual([100, 200, 300, 400])
  })

  it('treats input as xyxy when boxOrder is xyxy (qwen, default)', () => {
    expect(normalizeBox([100, 200, 300, 400], { boxOrder: 'xyxy' })).toEqual([100, 200, 300, 400])
    expect(normalizeBox([100, 200, 300, 400])).toEqual([100, 200, 300, 400])
  })

  it('swaps so left < right and top < bottom', () => {
    expect(normalizeBox([300, 400, 100, 200])).toEqual([100, 200, 300, 400])
  })

  it('clamps out-of-range values to 0-1000', () => {
    expect(normalizeBox([-50, 200, 1500, 400])).toEqual([0, 200, 1000, 400])
  })

  it('rejects zero-area boxes', () => {
    expect(normalizeBox([100, 200, 100, 400])).toBeNull() // left == right
    expect(normalizeBox([100, 200, 300, 200])).toBeNull() // top == bottom
  })

  it('returns null for non-array or wrong-length input', () => {
    expect(normalizeBox(null)).toBeNull()
    expect(normalizeBox('not a box')).toBeNull()
    expect(normalizeBox([1, 2, 3])).toBeNull()
  })

  it('returns null for non-finite values', () => {
    expect(normalizeBox([NaN, 2, 3, 4])).toBeNull()
    expect(normalizeBox([1, 2, 3, 'x'])).toBeNull()
  })

  it('rejects null/empty-string coordinates (no phantom 0)', () => {
    expect(normalizeBox([null, 2, 3, 4])).toBeNull()
    expect(normalizeBox([1, '', 3, 4])).toBeNull()
  })
})

// ─── normalizePoint ───

describe('normalizePoint', () => {
  it('passes through valid points, clamped', () => {
    expect(normalizePoint([200, 300])).toEqual([200, 300])
    expect(normalizePoint([-50, 1500])).toEqual([0, 1000])
  })

  it('returns null for invalid input', () => {
    expect(normalizePoint(null)).toBeNull()
    expect(normalizePoint([1])).toBeNull()
    expect(normalizePoint([NaN, 2])).toBeNull()
  })

  it('rejects null/empty-string coords (no phantom origin point)', () => {
    expect(normalizePoint([null, null])).toBeNull()
    expect(normalizePoint(['', ''])).toBeNull()
  })
})

// ─── normalizePrimitive ───

describe('normalizePrimitive', () => {
  it('prefers box over point when both present', () => {
    const p = normalizePrimitive({ id: 'v1', box: [10, 20, 30, 40], point: [15, 25] }, 0)
    expect(p?.type).toBe('box')
    expect(p?.box).toEqual([10, 20, 30, 40])
  })

  it('falls back to point when box is missing/invalid', () => {
    const p = normalizePrimitive({ point_2d: [15, 25] }, 0, { points: true })
    expect(p?.type).toBe('point')
    expect(p?.point).toEqual([15, 25])
  })

  it('resolves qwen field aliases (bbox_2d, point_2d)', () => {
    const p = normalizePrimitive({ label: 'submit', bbox_2d: [100, 200, 300, 400] }, 0)
    expect(p?.type).toBe('box')
    expect(p?.box).toEqual([100, 200, 300, 400])
    expect(p?.ref).toBe('submit')
  })

  it('resolves gemini box_2d alias with yxyx reorder', () => {
    const caps: VisionCapabilities = { boxOrder: 'yxyx' }
    const p = normalizePrimitive({ label: 'btn', box_2d: [200, 100, 400, 300] }, 0, caps)
    expect(p?.box).toEqual([100, 200, 300, 400])
  })

  it('resolves ref aliases (ref/label/text/name)', () => {
    expect(normalizePrimitive({ name: 'n', box: [1, 2, 3, 4] }, 0)?.ref).toBe('n')
    expect(normalizePrimitive({ text: 't', box: [1, 2, 3, 4] }, 0)?.ref).toBe('t')
  })

  it('defaults id to v{index+1} and ref to element-{index}', () => {
    const p = normalizePrimitive({ box: [1, 2, 3, 4] }, 2)
    expect(p?.id).toBe('v3')
    expect(p?.ref).toBe('element-2')
  })

  it('defaults grounding to native', () => {
    expect(normalizePrimitive({ box: [1, 2, 3, 4] }, 0)?.grounding).toBe('native')
  })

  it('honors groundingMode from capabilities', () => {
    expect(normalizePrimitive({ box: [1, 2, 3, 4] }, 0, { groundingMode: 'qwen' })?.grounding).toBe('qwen')
  })

  it('skips box when boxes:false', () => {
    expect(normalizePrimitive({ box: [1, 2, 3, 4], point: [5, 6] }, 0, { boxes: false, points: true })?.type).toBe('point')
  })

  it('drops point primitives by default (points defaults to false)', () => {
    // no capabilities → points disabled per types.ts default; a stray point is dropped.
    expect(normalizePrimitive({ point: [5, 6] }, 0)).toBeNull()
    // explicit points:true keeps it
    expect(normalizePrimitive({ point: [5, 6] }, 0, { points: true })?.type).toBe('point')
  })

  it('returns null when no valid coordinate', () => {
    expect(normalizePrimitive({ ref: 'x' }, 0)).toBeNull()
    expect(normalizePrimitive({ box: [1, 2, 3] }, 0)).toBeNull()
  })

  it('normalizes confidence', () => {
    expect(normalizePrimitive({ box: [1, 2, 3, 4], confidence: 1.5 }, 0)?.confidence).toBe(1)
    expect(normalizePrimitive({ box: [1, 2, 3, 4], confidence: 'bad' }, 0)?.confidence).toBeNull()
  })
})

// ─── formatVisualPrimitives ───

describe('formatVisualPrimitives', () => {
  it('renders a header + one line per primitive', () => {
    const prims: VisionPrimitive[] = [
      { id: 'v1', type: 'box', ref: 'submit', box: [100, 200, 300, 400], confidence: 0.9, grounding: 'native' },
    ]
    const out = formatVisualPrimitives(prims, 'native')
    expect(out).toContain('<visual-primitives coord="norm-1000" box_order="xyxy" grounding="native">')
    expect(out).toContain('</visual-primitives>')
    expect(out).toContain('- v1 | type: box | box: [100, 200, 300, 400] | ref: submit | confidence: 0.9 | grounding: native')
  })

  it('renders point primitives', () => {
    const prims: VisionPrimitive[] = [
      { id: 'v2', type: 'point', ref: 'p', point: [50, 60], confidence: null, grounding: 'native' },
    ]
    expect(formatVisualPrimitives(prims, 'native')).toContain('point: [50, 60]')
  })

  it('omits confidence when null', () => {
    const prims: VisionPrimitive[] = [
      { id: 'v1', type: 'box', ref: 'x', box: [1, 2, 3, 4], confidence: null, grounding: 'native' },
    ]
    expect(formatVisualPrimitives(prims, 'native')).not.toContain('confidence')
  })

  it('marks unavailable when the list is empty', () => {
    const out = formatVisualPrimitives([], 'unavailable')
    expect(out).toContain('- unavailable | reason: no valid coordinates')
  })

  it('caps at 16 primitives', () => {
    const prims: VisionPrimitive[] = Array.from({ length: 20 }, (_, i) => ({
      id: `v${i}`, type: 'box', ref: 'r', box: [1, 2, 3, 4], confidence: null, grounding: 'native',
    }))
    const out = formatVisualPrimitives(prims, 'native')
    expect(out.match(/^- v/gm)?.length).toBe(16)
  })

  it('truncates ref longer than 96 chars', () => {
    const longRef = 'r'.repeat(120)
    const prims: VisionPrimitive[] = [
      { id: 'v1', type: 'box', ref: longRef, box: [1, 2, 3, 4], confidence: null, grounding: 'native' },
    ]
    expect(formatVisualPrimitives(prims, 'native')).toContain('r'.repeat(93) + '...')
  })
})

// ─── formatStructuredVisionNote ───

describe('formatStructuredVisionNote', () => {
  it('renders the 8 text sections + visual-primitives block', () => {
    const out = formatStructuredVisionNote({
      image_overview: 'a screenshot',
      visible_text: ['Click me', 'Submit'],
      objects_and_layout: 'a button',
      user_request_answer: 'top-right',
      visual_primitives: [{ id: 'v1', label: 'btn', bbox_2d: [100, 200, 300, 400] }],
    }, { outputFormat: 'qwen', boxOrder: 'xyxy' })
    expect(out).toContain('image_overview: a screenshot')
    expect(out).toContain('visible_text: Click me; Submit')
    expect(out).toContain('<visual-primitives')
    expect(out).toContain('box: [100, 200, 300, 400]')
  })

  it('uses "none" for missing sections', () => {
    const out = formatStructuredVisionNote({ image_overview: 'x' }, undefined)
    expect(out).toContain('charts_or_data: none')
    expect(out).toContain('user_request_answer: none')
  })

  it('marks grounding unavailable when no valid primitives', () => {
    const out = formatStructuredVisionNote({
      image_overview: 'x',
      visual_primitives: [{ ref: 'bad' }], // no coordinates → dropped
    }, { groundingMode: 'qwen' })
    expect(out).toContain('grounding="unavailable"')
    expect(out).toContain('unavailable | reason: no valid coordinates')
  })

  it('uses groundingMode when primitives exist', () => {
    const out = formatStructuredVisionNote({
      image_overview: 'x',
      visual_primitives: [{ label: 'b', box: [1, 2, 3, 4] }],
    }, { groundingMode: 'qwen' })
    expect(out).toContain('grounding="qwen"')
  })

  it('accepts visual_anchors / anchors as the primitive source', () => {
    const a = formatStructuredVisionNote({
      image_overview: 'x',
      visual_anchors: [{ label: 'b', center: [5, 6] }],
    }, { points: true })
    expect(a).toContain('point: [5, 6]')
    const b = formatStructuredVisionNote({
      image_overview: 'x',
      anchors: [{ label: 'b', box: [1, 2, 3, 4] }],
    })
    expect(b).toContain('box: [1, 2, 3, 4]')
  })

  it('falls through an empty visual_primitives to a populated visual_anchors', () => {
    const out = formatStructuredVisionNote({
      image_overview: 'x',
      visual_primitives: [], // empty must not shadow the anchors below
      visual_anchors: [{ label: 'b', box: [1, 2, 3, 4] }],
    })
    expect(out).toContain('box: [1, 2, 3, 4]')
    expect(out).not.toContain('unavailable | reason')
  })
})

// ─── formatInvalidStructuredNote ───

describe('formatInvalidStructuredNote', () => {
  it('keeps the raw text and marks the analysis unavailable', () => {
    const out = formatInvalidStructuredNote('the model said: not json at all')
    expect(out).toContain('structured vision analysis unavailable')
    expect(out).toContain('the model said: not json at all')
    expect(out).toContain('unavailable | reason: no valid coordinates')
  })

  it('truncates very long raw responses', () => {
    const out = formatInvalidStructuredNote('z'.repeat(10000))
    // The retained raw text is truncated (not the whole note, which has a
    // trailing <visual-primitives> block), so it contains the marker.
    expect(out).toContain('[truncated]')
  })
})
