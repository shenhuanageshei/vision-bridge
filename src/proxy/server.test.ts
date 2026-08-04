import { describe, it, expect, afterEach } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createProxyServer } from './server.js'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function listen(server: Server): Promise<number> {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const addr = server.address()
    resolve(typeof addr === 'object' && addr ? addr.port : 0)
  }))
}

async function post(port: number, body: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-key' },
    body: JSON.stringify(body),
  })
  return { status: res.status, text: await res.text() }
}

describe('createProxyServer', () => {
  const open: Server[] = []
  afterEach(() => { for (const s of open) s.close() })

  it('rewrites images and forwards to upstream, streaming the response', async () => {
    let receivedBody = ''
    const upstream = createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        receivedBody = raw
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: {"type":"response.output_text.delta","delta":"你好"}\n\n')
        res.end('data: [DONE]\n\n')
      })
    })
    const upstreamPort = await listen(upstream)
    open.push(upstream)

    const bridge = {
      analyze: async () => ({ notes: [{ note: '描述A', modelUsed: 'mock' }], cacheHit: [false] }),
    }
    const proxy = createProxyServer({
      upstream: `http://127.0.0.1:${upstreamPort}`,
      bridge: bridge as never,
    })
    const proxyPort = await listen(proxy)
    open.push(proxy)

    const { status, text } = await post(proxyPort, {
      input: [
        { role: 'user', content: [
          { type: 'input_text', text: '看这张图' },
          { type: 'input_image', image_url: PNG },
        ] },
      ],
    })
    expect(status).toBe(200)
    expect(text).toContain('[DONE]')
    const parsed = JSON.parse(receivedBody) as {
      input: Array<{ content: Array<{ type: string; text: string }> }>
    }
    expect(parsed.input[0].content[1]).toEqual({ type: 'input_text', text: '[图1] 描述A' })
  })

  it('returns 502 when the upstream is unreachable', async () => {
    const proxy = createProxyServer({
      upstream: 'http://127.0.0.1:1',
      bridge: { analyze: async () => ({ notes: [], cacheHit: [] }) } as never,
    })
    const proxyPort = await listen(proxy)
    open.push(proxy)
    const { status } = await post(proxyPort, { input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }] })
    expect(status).toBe(502)
  })
})
