/**
 * vision-bridge 本地代理 —— 视觉模型桥接。
 * 从环境变量构建 VisionBridge（复用 .env 与持久缓存），提供单图描述入口。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { VisionBridge } from '../index.js'
import { OpenAIVisionAdapter } from '../adapters/openai.js'
import { loadEnvFile, getVisionConfigFromEnv } from '../mcp/env.js'
import type { VisionBridgeConfig } from '../types.js'

export function createVisionBridge(): VisionBridge {
  loadEnvFile()
  const env = getVisionConfigFromEnv()
  const config: VisionBridgeConfig = {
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
  }
  return new VisionBridge({ llm: new OpenAIVisionAdapter(), config })
}

export async function describeImage(
  bridge: VisionBridge,
  mimeType: string,
  data: string,
  focus: string,
): Promise<string> {
  const { notes } = await bridge.analyze({
    images: [{ mimeType, data }],
    userRequest: focus,
  })
  return notes[0]?.note ?? ''
}
