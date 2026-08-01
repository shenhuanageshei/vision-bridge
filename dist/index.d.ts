/**
 * @ti-agent/vision-bridge — core VisionBridge class.
 *
 * Usage:
 *   import { VisionBridge } from '@ti-agent/vision-bridge'
 *   import { OpenAIVisionAdapter } from '@ti-agent/vision-bridge/adapters/openai'
 *
 *   const bridge = new VisionBridge({
 *     llm: new OpenAIVisionAdapter(),
 *     config: {
 *       visionModel: { provider: 'openai', model: 'gpt-4o', apiKey: 'sk-...' },
 *     },
 *   })
 *
 *   const result = await bridge.analyze({ images, userRequest: 'what is this?' })
 *   const { messages } = bridge.injectNotes(messages)
 */
import { VisionCache } from './cache.js';
import type { VisionImage, VisionAnalysis, VisionBridgeConfig, VisionLLM } from './types.js';
export declare class VisionBridge {
    private llm;
    private cache;
    private config;
    constructor(opts: {
        llm: VisionLLM;
        config: VisionBridgeConfig;
        cache?: VisionCache;
    });
    /**
     * Check whether a target model needs Vision Bridge.
     * @param modelInfo  { input: string[] } from the model definition.
     *                   `input` lists supported modalities (e.g. ["text"] or ["text","image"]).
     */
    needsBridge(modelInfo: {
        input?: string[];
    } | null | undefined): boolean;
    /**
     * Phase 1: Analyze images via the vision model.
     * Caches results; subsequent calls with identical image+request return cached notes.
     */
    analyze(params: {
        images: VisionImage[];
        userRequest: string;
        sessionId?: string;
        targetModel?: {
            provider?: string;
            model?: string;
        };
    }): Promise<{
        notes: VisionAnalysis[];
        cacheHit: boolean[];
    }>;
    /**
     * Phase 2: Inject cached vision notes into user messages.
     * Scans for [attached_image: path] markers and prepends <image-description> blocks.
     */
    injectNotes(messages: Array<{
        role: string;
        content: string;
    }>): {
        messages: Array<{
            role: string;
            content: string;
        }>;
        injected: number;
    };
    /** Cache statistics. */
    stats(): ReturnType<VisionCache['stats']>;
    private _analyze;
    private _extractPaths;
}
//# sourceMappingURL=index.d.ts.map