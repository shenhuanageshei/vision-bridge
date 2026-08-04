import { describe, it, expect } from 'vitest'
import { VisionBridge } from '../index.js'
import { describeImage } from './bridge.js'
import type { VisionLLM, VisionMessage, VisionLLMOptions } from '../types.js'

class MockLLM implements VisionLLM {
  calls = 0
  async complete(_messages: VisionMessage[], _opts: VisionLLMOptions): Promise<string> {
    this.calls++
    return [
      'image_overview: 测试截图',
      'visible_text: 你好世界',
      'user_request_answer: 显示了 你好世界',
    ].join('\n')
  }
}

describe('describeImage', () => {
  it('returns the vision note for one image', async () => {
    const llm = new MockLLM()
    const bridge = new VisionBridge({
      llm,
      config: { visionModel: { provider: 'test', model: 'mock-vl' } },
    })
    const note = await describeImage(bridge, 'image/png', 'aGVsbG8=', '图里是什么')
    expect(note).toContain('你好世界')
    expect(llm.calls).toBe(2) // 结构化分支 + 基础回退（非 JSON 响应）
  })
})
