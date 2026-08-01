/**
 * @ti-agent/vision-bridge/adapters/anthropic — Anthropic Messages API adapter.
 *
 * Uses the native Anthropic Messages API (/v1/messages) with its
 * image source format for Claude vision models.
 */
import type { VisionLLM, VisionMessage, VisionLLMOptions } from '../types.js';
export declare class AnthropicVisionAdapter implements VisionLLM {
    complete(messages: VisionMessage[], options: VisionLLMOptions): Promise<string>;
}
//# sourceMappingURL=anthropic.d.ts.map