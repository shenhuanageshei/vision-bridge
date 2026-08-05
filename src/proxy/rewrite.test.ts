import { describe, it, expect } from 'vitest'
import { rewriteBody, lastUserContent, focusOf } from './rewrite.js'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const body = (input: unknown[]): Buffer =>
  Buffer.from(JSON.stringify({ input }))

function userMessage(content: unknown[]): Record<string, unknown> {
  return { role: 'user', content }
}

describe('lastUserContent / focusOf', () => {
  it('finds the last user message and its text focus', () => {
    const payload = {
      input: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] },
        userMessage([
          { type: 'input_text', text: '图2 是什么' },
          { type: 'input_image', image_url: PNG },
        ]),
      ],
    }
    expect(lastUserContent(payload)).toHaveLength(2)
    expect(focusOf(payload)).toBe('图2 是什么')
  })
})

describe('rewriteBody', () => {
  it('passes through non-JSON and JSON without images unchanged', async () => {
    const raw = Buffer.from('not json')
    expect((await rewriteBody(raw, async () => 'x')).body).toEqual(raw)

    const plain = body([userMessage([{ type: 'input_text', text: 'hi' }])])
    const out = await rewriteBody(plain, async () => 'x')
    expect(out.replaced).toBe(0)
    expect(out.body).toEqual(plain)
  })

  it('numbers images in the last user message as 图1, 图2 and keeps order', async () => {
    const calls: Array<{ mime: string; focus: string }> = []
    const req = body([
      userMessage([
        { type: 'input_text', text: '两张图分别是什么' },
        { type: 'input_image', image_url: PNG },
        { type: 'input_image', image_url: PNG },
      ]),
    ])
    const out = await rewriteBody(req, async (mime, _data, focus) => {
      calls.push({ mime, focus })
      return `描述${calls.length}`
    })
    expect(out.replaced).toBe(2)
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ type: string; text: string }> }>
    }
    const content = parsed.input[0].content
    expect(content[1]).toEqual({ type: 'input_text', text: '[图1] 描述1' })
    expect(content[2]).toEqual({ type: 'input_text', text: '[图2] 描述2' })
    expect(calls.map(c => c.focus)).toEqual(['两张图分别是什么', '两张图分别是什么'])
  })

  it('does not number images outside the last user message', async () => {
    const req = body([
      userMessage([{ type: 'input_image', image_url: PNG }]),
      { type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: PNG }] },
      userMessage([{ type: 'input_text', text: '现在呢' }]),
    ])
    const out = await rewriteBody(req, async (_m, _d, _f) => '旧图')
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content?: Array<{ type: string; text: string }>; output?: Array<{ type: string; text: string }> }>
    }
    expect(parsed.input[0].content![0].text).toBe('[历史图片] 旧图')
    expect(parsed.input[1].output![0].text).toBe('[历史图片] 旧图')
    expect(parsed.input[2].content![0].type).toBe('input_text') // 图片已替换，无编号
  })

  it('caps numbered images at maxImages and marks the rest', async () => {
    const many = Array.from({ length: 12 }, () => ({ type: 'input_image', image_url: PNG }))
    const out = await rewriteBody(body([userMessage(many)]), async () => 'x', { maxImages: 10 })
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(parsed.input[0].content[0].text).toContain('[图1]')
    expect(parsed.input[0].content[9].text).toContain('[图10]')
    expect(parsed.input[0].content[10].text).toContain('超出单次上限')
    expect(parsed.input[0].content[11].text).toContain('超出单次上限')
  })

  it('marks oversized images and failed descriptions', async () => {
    const big = `data:image/png;base64,${'A'.repeat(20000)}`
    const out = await rewriteBody(
      body([userMessage([{ type: 'input_image', image_url: big }])]),
      async () => 'x',
      { maxImageBytes: 1024 },
    )
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(parsed.input[0].content[0].text).toContain('超出大小上限')

    const failed = await rewriteBody(
      body([userMessage([{ type: 'input_image', image_url: PNG }])]),
      async () => { throw new Error('boom') },
    )
    const failedParsed = JSON.parse(failed.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(failedParsed.input[0].content[0].text).toContain('分析失败')
    expect(failedParsed.input[0].content[0].text).toContain('boom')
  })

  it('uses text parts for Chat Completions messages', async () => {
    const req = Buffer.from(
      JSON.stringify({
        messages: [
          { role: 'user', content: [
            { type: 'text', text: '看看' },
            { type: 'image_url', image_url: { url: PNG } },
          ] },
        ],
      }),
    )
    const out = await rewriteBody(req, async () => 'chat描述')
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      messages: Array<{ content: Array<{ type: string; text: string }> }>
    }
    expect(parsed.messages[0].content[1]).toEqual({ type: 'text', text: '[图1] chat描述' })
  })
})
