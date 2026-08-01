/**
 * @ti-agent/vision-bridge/adapters/anthropic — Anthropic Messages API adapter.
 *
 * Uses the native Anthropic Messages API (/v1/messages) with its
 * image source format for Claude vision models.
 */
export class AnthropicVisionAdapter {
    async complete(messages, options) {
        const base = (options.baseURL ?? 'https://api.anthropic.com').replace(/\/+$/, '');
        const endpoint = `${base}/v1/messages`;
        const body = {
            model: options.model,
            max_tokens: options.maxTokens ?? 1100,
            messages: messages.map(m => ({
                role: 'user',
                content: m.content.map(block => {
                    if (block.type === 'text')
                        return { type: 'text', text: block.text };
                    return {
                        type: 'image',
                        source: {
                            type: 'base64',
                            media_type: block.mimeType,
                            data: block.data,
                        },
                    };
                }),
            })),
        };
        const timeout = AbortSignal.timeout(options.timeoutMs ?? 120_000);
        const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'anthropic-version': '2023-06-01',
                ...(options.apiKey ? { 'x-api-key': options.apiKey } : {}),
            },
            body: JSON.stringify(body),
            signal,
        });
        if (!res.ok) {
            let detail = '';
            try {
                detail = ': ' + (await res.text()).slice(0, 300);
            }
            catch {
                detail = `: HTTP ${res.status}`;
            }
            throw new Error(`Anthropic vision API error${detail}`);
        }
        const data = (await res.json());
        const text = (data?.content ?? [])
            .filter(c => c.type === 'text')
            .map(c => c.text ?? '')
            .join('\n')
            .trim();
        if (!text)
            throw new Error('Anthropic vision model returned empty response');
        return text;
    }
}
//# sourceMappingURL=anthropic.js.map