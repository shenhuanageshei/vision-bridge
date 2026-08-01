/**
 * @ti-agent/vision-bridge/adapters/anthropic — Anthropic Messages API adapter.
 *
 * Uses the native Anthropic Messages API (/v1/messages) with its
 * image source format for Claude vision models.
 */

import type { VisionLLM, VisionMessage, VisionLLMOptions } from '../types.js'

export class AnthropicVisionAdapter implements VisionLLM {
  async complete(messages: VisionMessage[], options: VisionLLMOptions): Promise<string> {
    const base = (options.baseURL ?? 'https://api.anthropic.com').replace(/\/+$/, '')
    const endpoint = `${base}/v1/messages`

    const body = {
      model: options.model,
      max_tokens: options.maxTokens ?? 1100,
      messages: messages.map(m => ({
        role: 'user' as const,
        content: m.content.map(block => {
          if (block.type === 'text') return { type: 'text' as const, text: block.text }
          return {
            type: 'image' as const,
            source: {
              type: 'base64' as const,
              media_type: block.mimeType,
              data: block.data,
            },
          }
        }),
      })),
    }

    const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000)
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
        ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
      },
      body: JSON.stringify(body),
      signal,
    })

    if (!res.ok) {
      let detail = ''
      try { detail = ': ' + (await res.text()).slice(0, 300) } catch { detail = `: HTTP ${res.status}` }
      throw new Error(`Anthropic vision API error${detail}`)
    }

    const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> }
    const text = (data?.content ?? [])
      .filter(c => c.type === 'text')
      .map(c => c.text ?? '')
      .join('\n')
      .trim()
    if (!text) throw new Error('Anthropic vision model returned empty response')
    return text
  }
}
