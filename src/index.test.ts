import { describe, it, expect, beforeEach } from 'vitest'
import { VisionBridge } from './index.js'
import { VisionCache } from './cache.js'
import { basicPrompt, structuredPrompt, formatNote, formatErrorNote } from './prompts.js'
import type { VisionImage, VisionLLM, VisionMessage, VisionLLMOptions } from './types.js'

// ─── Mock LLM ───

class MockLLM implements VisionLLM {
  calls: Array<{ messages: VisionMessage[]; options: VisionLLMOptions }> = []

  async complete(messages: VisionMessage[], options: VisionLLMOptions): Promise<string> {
    this.calls.push({ messages, options })
    return [
      'image_overview: a screenshot of a terminal',
      'visible_text: Error: ENOENT',
      'objects_and_layout: command line window',
      'charts_or_data: none',
      'user_request: what is this error?',
      'user_request_answer: file not found error',
      'evidence: error message shows ENOENT',
      'uncertainty: none',
    ].join('\n')
  }
}

class FailingLLM implements VisionLLM {
  async complete(): Promise<string> {
    throw new Error('API unavailable')
  }
}

// ─── Helpers ───

function img(data = 'AAAA', mime = 'image/png', path?: string): VisionImage {
  return { data, mimeType: mime, path }
}

const cfg = {
  visionModel: { provider: 'openai', model: 'gpt-4o' },
}

// ─── VisionCache ───

describe('VisionCache', () => {
  let cache: VisionCache

  beforeEach(() => { cache = new VisionCache({ maxEntries: 10 }) })

  it('stores and retrieves', () => {
    const key = VisionCache.analysisKey({
      mimeType: 'image/png', imageData: 'A', userRequest: 'x', modelSignature: 's',
    })
    cache.setAnalysis(key, { note: 'test', modelUsed: 'm' })
    expect(cache.getAnalysis(key)?.note).toBe('test')
  })

  it('returns null for missing', () => {
    expect(cache.getAnalysis('no')).toBeNull()
    expect(cache.getNote('/no')).toBeNull()
  })

  it('different data → different keys', () => {
    const k1 = VisionCache.analysisKey({ mimeType: 'a', imageData: '1', userRequest: 'x', modelSignature: 's' })
    const k2 = VisionCache.analysisKey({ mimeType: 'a', imageData: '2', userRequest: 'x', modelSignature: 's' })
    expect(k1).not.toBe(k2)
  })

  it('same data → same key', () => {
    const k1 = VisionCache.analysisKey({ mimeType: 'a', imageData: '1', userRequest: 'x', modelSignature: 's' })
    const k2 = VisionCache.analysisKey({ mimeType: 'a', imageData: '1', userRequest: 'x', modelSignature: 's' })
    expect(k1).toBe(k2)
  })

  it('LRU evicts oldest', () => {
    const c = new VisionCache({ maxEntries: 3 })
    for (let i = 0; i < 5; i++) {
      const k = VisionCache.analysisKey({ mimeType: 'a', imageData: String(i), userRequest: 'x', modelSignature: 's' })
      c.setAnalysis(k, { note: `n${i}`, modelUsed: 'm' })
    }
    expect(c.stats().size).toBe(3)
  })

  it('tracks hits and misses', () => {
    const key = VisionCache.analysisKey({ mimeType: 'a', imageData: '1', userRequest: 'x', modelSignature: 's' })
    cache.setAnalysis(key, { note: 't', modelUsed: 'm' })
    cache.getAnalysis(key)
    cache.getAnalysis(key)
    cache.getAnalysis('no')
    expect(cache.stats().hits).toBe(2)
    expect(cache.stats().misses).toBe(1)
  })

  it('modelSignature is stable', () => {
    expect(VisionCache.modelSignature({ provider: 'o', model: 'gpt' }))
      .toBe(VisionCache.modelSignature({ provider: 'o', model: 'gpt' }))
  })
})

// ─── Prompts ───

describe('Prompts', () => {
  it('basicPrompt contains user request', () => {
    const p = basicPrompt('what is this?')
    expect(p).toContain('what is this?')
    expect(p).toContain('image_overview')
  })

  it('structuredPrompt contains coordinate format', () => {
    const p = structuredPrompt('find button', { boxes: true })
    expect(p).toContain('visual_primitives')
  })

  it('structuredPrompt qwen shape uses bbox_2d + xyxy', () => {
    const p = structuredPrompt('find button', { outputFormat: 'qwen', boxOrder: 'xyxy', points: true })
    expect(p).toContain('bbox_2d')
    expect(p).toContain('point_2d')
    expect(p).toContain('[x1, y1, x2, y2]')
  })

  it('structuredPrompt gemini shape uses box_2d + yxyx', () => {
    const p = structuredPrompt('find button', { outputFormat: 'gemini', boxOrder: 'yxyx' })
    expect(p).toContain('box_2d')
    expect(p).toContain('[ymin, xmin, ymax, xmax]')
  })

  it('formatNote joins all sections', () => {
    const n = formatNote({ image_overview: 'test', visible_text: 'hello' })
    expect(n).toContain('image_overview: test')
    expect(n).toContain('visible_text: hello')
  })

  it('formatNote uses fallback', () => {
    const n = formatNote({})
    expect(n).toContain('image_overview: none')
  })

  it('formatNote appends a visual-primitives block when primitives present', () => {
    const n = formatNote({
      image_overview: 'a screenshot',
      visual_primitives: [{ id: 'v1', label: 'btn', bbox_2d: [100, 200, 300, 400] }],
    }, { outputFormat: 'qwen', boxOrder: 'xyxy' })
    expect(n).toContain('<visual-primitives')
    expect(n).toContain('box: [100, 200, 300, 400]')
  })

  it('formatErrorNote includes excerpt', () => {
    const n = formatErrorNote('garbage response', 'test request')
    expect(n).toContain('garbage response')
    expect(n).toContain('test request')
  })
})

// ─── VisionBridge ───

describe('VisionBridge', () => {
  let llm: MockLLM
  let bridge: VisionBridge

  beforeEach(() => {
    llm = new MockLLM()
    bridge = new VisionBridge({ llm, config: cfg })
  })

  describe('needsBridge', () => {
    it('true for text-only model', () => {
      expect(bridge.needsBridge({ input: ['text'] })).toBe(true)
    })

    it('false for vision-capable model', () => {
      expect(bridge.needsBridge({ input: ['text', 'image'] })).toBe(false)
    })

    it('false for null/empty (pass-through)', () => {
      expect(bridge.needsBridge(null)).toBe(false)
      expect(bridge.needsBridge({})).toBe(false)
    })
  })

  describe('analyze', () => {
    it('calls LLM and returns notes', async () => {
      const r = await bridge.analyze({ images: [img()], userRequest: 'test' })
      expect(r.notes).toHaveLength(1)
      expect(r.notes[0].note).toContain('ENOENT')
      expect(llm.calls.length).toBeGreaterThan(0)
    })

    it('caches duplicate image+request', async () => {
      const i = img('unique-123')
      const r1 = await bridge.analyze({ images: [i], userRequest: 'test' })
      expect(r1.cacheHit).toEqual([false])
      const n = llm.calls.length

      const r2 = await bridge.analyze({ images: [i], userRequest: 'test' })
      expect(r2.cacheHit).toEqual([true])
      expect(llm.calls.length).toBe(n)
    })

    it('re-analyzes for different request', async () => {
      const i = img('unique-456')
      await bridge.analyze({ images: [i], userRequest: 'q1' })
      const n = llm.calls.length
      await bridge.analyze({ images: [i], userRequest: 'q2' })
      expect(llm.calls.length).toBeGreaterThan(n)
    })

    it('handles multiple images', async () => {
      const r = await bridge.analyze({ images: [img('a'), img('b'), img('c')], userRequest: 't' })
      expect(r.notes).toHaveLength(3)
    })

    it('respects maxImagesPerQuery', async () => {
      bridge = new VisionBridge({ llm, config: { ...cfg, maxImagesPerQuery: 2 } })
      const r = await bridge.analyze({ images: [img('a'), img('b'), img('c'), img('d')], userRequest: 't' })
      expect(r.notes).toHaveLength(2)
    })

    it('handles LLM failure gracefully', async () => {
      const failBridge = new VisionBridge({ llm: new FailingLLM(), config: cfg })
      const r = await failBridge.analyze({ images: [img()], userRequest: 't' })
      expect(r.notes[0].note).toContain('API unavailable')
      expect(r.notes[0].note).toContain('analysis failed')
    })
  })

  describe('injectNotes', () => {
    it('injects into user message with attached_image marker', async () => {
      await bridge.analyze({ images: [img('A', 'image/png', '/tmp/x.png')], userRequest: 't' })
      const msgs = [{ role: 'user', content: '[attached_image: /tmp/x.png]\nhello' }]
      const r = bridge.injectNotes(msgs)
      expect(r.injected).toBeGreaterThan(0)
      expect(r.messages[0].content).toContain('<image-description>')
      expect(r.messages[0].content).toContain('ENOENT')
    })

    it('skips if no image paths', () => {
      const r = bridge.injectNotes([{ role: 'user', content: 'hello' }])
      expect(r.injected).toBe(0)
    })

    it('skips non-user messages', () => {
      const r = bridge.injectNotes([{ role: 'assistant', content: '[attached_image: /x.png]' }])
      expect(r.injected).toBe(0)
    })

    it('skips if already injected', () => {
      const r = bridge.injectNotes([{ role: 'user', content: '<image-description>\ncached\n</image-description>\n[attached_image: /x.png]\nhi' }])
      expect(r.injected).toBe(0)
    })
  })

  describe('stats', () => {
    it('returns cache stats', () => {
      const s = bridge.stats()
      expect(s.size).toBeGreaterThanOrEqual(0)
    })
  })
})

// ─── VisionBridge coordinate grounding ───

/** Returns a qwen-shaped structured-analysis JSON payload. */
class MockGroundingLLM implements VisionLLM {
  calls = 0
  async complete(): Promise<string> {
    this.calls++
    return JSON.stringify({
      image_overview: 'a screenshot',
      visible_text: ['Click me'],
      objects_and_layout: 'a button',
      charts_or_data: 'none',
      user_request: 'find the button',
      user_request_answer: 'top-right',
      evidence: 'red button',
      uncertainty: 'none',
      visual_primitives: [
        { id: 'v1', label: 'submit', bbox_2d: [100, 200, 300, 400], point_2d: [200, 300], confidence: 0.9 },
      ],
    })
  }
}

/** Returns a gemini-shaped payload whose box_2d is in yxyx order. */
class MockGeminiLLM implements VisionLLM {
  async complete(): Promise<string> {
    return JSON.stringify({
      image_overview: 'a screenshot',
      visual_primitives: [
        { id: 'v1', label: 'btn', box_2d: [200, 100, 400, 300], confidence: 0.8 },
      ],
    })
  }
}

class NonJsonLLM implements VisionLLM {
  async complete(): Promise<string> {
    return 'the model refused to produce JSON; here is plain text instead'
  }
}

describe('VisionBridge grounding', () => {
  it('renders qwen bbox_2d as xyxy (no reorder) when capabilities set', async () => {
    const llm = new MockGroundingLLM()
    const bridge = new VisionBridge({
      llm,
      config: {
        visionModel: { provider: 'openai', model: 'qwen-vl-plus' },
        visionCapabilitiesResolver: () => ({ outputFormat: 'qwen', boxOrder: 'xyxy', boxes: true, points: true }),
      },
    })
    const r = await bridge.analyze({ images: [img('q1')], userRequest: 'find the button' })
    expect(r.notes[0].note).toContain('<visual-primitives')
    // bbox_2d is preferred over point_2d (box-first), so the box renders.
    expect(r.notes[0].note).toContain('box: [100, 200, 300, 400]')
  })

  it('reorders gemini box_2d from yxyx to xyxy', async () => {
    const llm = new MockGeminiLLM()
    const bridge = new VisionBridge({
      llm,
      config: {
        visionModel: { provider: 'google', model: 'gemini-2.0' },
        visionCapabilitiesResolver: () => ({ outputFormat: 'gemini', boxOrder: 'yxyx', boxes: true, points: false }),
      },
    })
    const r = await bridge.analyze({ images: [img('g1')], userRequest: 'find it' })
    // [200,100,400,300] yxyx → [100,200,300,400] xyxy
    expect(r.notes[0].note).toContain('box: [100, 200, 300, 400]')
  })

  it('falls back to plain-text branch when resolver returns null', async () => {
    const llm = new MockGroundingLLM() // returns JSON, but resolver → null
    const bridge = new VisionBridge({
      llm,
      config: {
        visionModel: { provider: 'openai', model: 'gpt-4o' },
        visionCapabilitiesResolver: () => null,
      },
    })
    const r = await bridge.analyze({ images: [img('p1')], userRequest: 'describe' })
    // null → plain branch; formatNote still keeps primitives the model returned.
    expect(r.notes[0].note).toContain('image_overview: a screenshot')
  })

  it('keeps raw text via invalid-note when JSON parse fails', async () => {
    const llm = new NonJsonLLM()
    const bridge = new VisionBridge({
      llm,
      config: {
        visionModel: { provider: 'openai', model: 'qwen' },
        visionCapabilitiesResolver: () => ({ outputFormat: 'qwen', boxOrder: 'xyxy' }),
      },
    })
    const r = await bridge.analyze({ images: [img('n1')], userRequest: 'x' })
    expect(r.notes[0].note).toContain('structured vision analysis unavailable')
    expect(r.notes[0].note).toContain('plain text instead')
    expect(r.notes[0].note).toContain('unavailable | reason: no valid coordinates')
  })

  it('caches grounding results (cacheHit on second identical call)', async () => {
    const llm = new MockGroundingLLM()
    const bridge = new VisionBridge({
      llm,
      config: {
        visionModel: { provider: 'openai', model: 'qwen-vl-plus' },
        visionCapabilitiesResolver: () => ({ outputFormat: 'qwen', boxOrder: 'xyxy' }),
      },
    })
    const i = img('cache-qwen')
    const r1 = await bridge.analyze({ images: [i], userRequest: 'find' })
    expect(r1.cacheHit).toEqual([false])
    expect(llm.calls).toBe(1)
    const r2 = await bridge.analyze({ images: [i], userRequest: 'find' })
    expect(r2.cacheHit).toEqual([true])
    expect(llm.calls).toBe(1) // no second LLM call
  })
})
