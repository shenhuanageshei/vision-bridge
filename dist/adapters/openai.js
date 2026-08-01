/**
 * @ti-agent/vision-bridge/adapters/openai — OpenAI-compatible Vision adapter.
 *
 * Works with any provider that exposes an OpenAI-compatible /chat/completions
 * endpoint (OpenAI, Groq, Ollama, vLLM, localai, etc.).
 */
export class OpenAIVisionAdapter {
    async complete(messages, options) {
        const base = (options.baseURL ?? 'https://api.openai.com/v1').replace(/\/+$/, '');
        const endpoint = `${base}/chat/completions`;
        const body = {
            model: options.model,
            max_tokens: options.maxTokens ?? 1100,
            temperature: 0.3,
            messages: messages.map(m => ({
                role: m.role,
                content: m.content.map(block => {
                    if (block.type === 'text')
                        return { type: 'text', text: block.text };
                    return {
                        type: 'image_url',
                        image_url: { url: `data:${block.mimeType};base64,${block.data}`, detail: 'auto' },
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
                ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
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
            throw new Error(`Vision model API error${detail}`);
        }
        const data = (await res.json());
        const text = data?.choices?.[0]?.message?.content;
        if (!text)
            throw new Error('Vision model returned empty response');
        return text.trim();
    }
}
//# sourceMappingURL=openai.js.map