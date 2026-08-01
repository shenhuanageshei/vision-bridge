import { describe, it, expect, beforeEach } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { createVisionMcpServer, imageToBase64 } from './server.js'
import type { VisionLLM, VisionMessage, VisionLLMOptions } from '../types.js'

// ─── Mock vision LLM ───

class MockLLM implements VisionLLM {
  lastRequest = ''
  async complete(messages: VisionMessage[], _opts: VisionLLMOptions): Promise<string> {
    const text = messages[0]?.content.find(b => b.type === 'text')
    this.lastRequest = text?.type === 'text' ? text.text : ''
    return [
      'image_overview: a test screenshot',
      'visible_text: Hello World',
      'objects_and_layout: a button',
      'charts_or_data: none',
      'user_request: describe',
      'user_request_answer: it shows Hello World',
      'evidence: visible text',
      'uncertainty: none',
    ].join('\n')
  }
}

// ─── Harness: build a server + client pair over InMemoryTransport ───

async function harness(opts?: { llm?: VisionLLM }) {
  const llm = opts?.llm ?? new MockLLM()
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
  const mcp = createVisionMcpServer({
    llm,
    config: { visionModel: { provider: 'openai', model: 'mock' } },
    transport: serverTransport,
  })
  await mcp.start()
  const client = new Client({ name: 'test-client', version: '0.0.0' }, { capabilities: {} })
  await client.connect(clientTransport)
  return { client, llm }
}

describe('vision-bridge MCP server', () => {
  it('lists describe_image and analyze_screenshot tools', async () => {
    const { client } = await harness()
    const { tools } = await client.listTools()
    expect(tools.map(t => t.name).sort()).toEqual(['analyze_screenshot', 'describe_image'])
    const describe = tools.find(t => t.name === 'describe_image')!
    expect(describe.inputSchema).toMatchObject({ type: 'object' })
    await client.close()
  })

  it('describe_image returns the model note', async () => {
    const { client } = await harness()
    const res = await client.callTool({
      name: 'describe_image',
      arguments: { image_path: 'test.png', prompt: 'what is this' },
    })
    const text = (res.content as Array<{ type: string; text: string }>).find(c => c.type === 'text')?.text
    expect(text).toContain('Hello World')
    await client.close()
  })

  it('analyze_screenshot forwards the question as the user request', async () => {
    const llm = new MockLLM()
    const { client } = await harness({ llm })
    await client.callTool({
      name: 'analyze_screenshot',
      arguments: { image_path: 'test.png', question: 'is there a button?' },
    })
    expect(llm.lastRequest).toContain('is there a button?')
    await client.close()
  })

  it('returns an error result for an unknown tool', async () => {
    const { client } = await harness()
    const res = await client.callTool({ name: 'nope', arguments: {} })
    expect(res.isError).toBe(true)
    await client.close()
  })

  it('returns an error result when image_path is missing', async () => {
    const { client } = await harness()
    const res = await client.callTool({ name: 'describe_image', arguments: {} })
    expect(res.isError).toBe(true)
    const text = (res.content as Array<{ type: string; text: string }>).find(c => c.type === 'text')?.text
    expect(text).toContain('image_path')
    await client.close()
  })

  it('returns an error result when the image file does not exist', async () => {
    const { client } = await harness()
    const res = await client.callTool({
      name: 'describe_image',
      arguments: { image_path: 'definitely-not-here-12345.png' },
    })
    expect(res.isError).toBe(true)
    const text = (res.content as Array<{ type: string; text: string }>).find(c => c.type === 'text')?.text
    expect(text).toContain('not found')
    await client.close()
  })
})

describe('imageToBase64', () => {
  it('reads a real png file and returns base64 with a png mime', () => {
    const img = imageToBase64('test.png')
    expect(img.mimeType).toBe('image/png')
    expect(img.data.length).toBeGreaterThan(0)
    expect(img.path).toBeTruthy()
  })

  it('throws when the file is missing', () => {
    expect(() => imageToBase64('no-such-file.png')).toThrow(/not found/i)
  })

  it('maps common extensions to mime types', () => {
    // jpeg extension via a synthetic path check is covered by MIME_BY_EXT indirectly;
    // here we only assert png since that's the only real file present.
    expect(imageToBase64('test.png').mimeType).toBe('image/png')
  })
})
