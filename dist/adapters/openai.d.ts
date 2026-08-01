/**
 * @ti-agent/vision-bridge/adapters/openai — OpenAI-compatible Vision adapter.
 *
 * Works with any provider that exposes an OpenAI-compatible /chat/completions
 * endpoint (OpenAI, Groq, Ollama, vLLM, localai, etc.).
 */
import type { VisionLLM, VisionMessage, VisionLLMOptions } from '../types.js';
export declare class OpenAIVisionAdapter implements VisionLLM {
    complete(messages: VisionMessage[], options: VisionLLMOptions): Promise<string>;
}
//# sourceMappingURL=openai.d.ts.map