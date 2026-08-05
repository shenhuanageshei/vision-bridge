/**
 * vision-bridge 本地代理 —— 视觉模型桥接。
 * 从环境变量构建 VisionBridge（复用 .env 与持久缓存），提供单图描述入口。
 */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { VisionBridge } from '../index.js';
import { OpenAIVisionAdapter } from '../adapters/openai.js';
import { loadEnvFile, getVisionConfigFromEnv } from '../mcp/env.js';
export function createVisionBridge() {
    loadEnvFile();
    const env = getVisionConfigFromEnv();
    const config = {
        visionModel: {
            provider: 'openai-compatible',
            model: env.model,
            apiKey: env.apiKey,
            baseURL: env.baseURL,
        },
        ...(env.capabilities ? { visionCapabilitiesResolver: () => env.capabilities } : {}),
        cache: {
            persistPath: process.env.VISION_BRIDGE_CACHE_DIR ?? join(homedir(), '.cache', 'vision-bridge'),
        },
    };
    return new VisionBridge({ llm: new OpenAIVisionAdapter(), config });
}
export async function describeImage(bridge, mimeType, data, focus) {
    const { notes } = await bridge.analyze({
        images: [{ mimeType, data }],
        userRequest: focus,
    });
    return notes[0]?.note ?? '';
}
//# sourceMappingURL=bridge.js.map