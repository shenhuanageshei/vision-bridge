# vision-bridge Codex 视觉代理 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让 Codex 桌面端在纯文本模型（DeepSeek）下也能直接粘贴图片——本地代理把图片改写为「图N」文字描述后转发给上游，并在模型目录里声明 image 输入以解除粘贴拦截。

**Architecture:** 新增零依赖 Node HTTP 代理（`src/proxy/`）：请求体里最后一条用户消息的图片按顺序编号「图1..图10」并调用 vision-bridge 现有 `VisionBridge.analyze()` 转成结构化描述，其余位置的图片替换为「历史图片」描述，随后把文本请求透传给上游 DeepSeek、把响应（含 SSE 流）原样透传回 Codex。新增 `src/codex/` 配置补丁：自动备份并改写 `~/.codex/config.toml` 的 `base_url` 与模型目录（`input_modalities` 加 `image`、`supports_image_detail_original=true`），带一键回滚；`vision-bridge codex setup|rollback|status` 子命令与 start/stop 脚本负责安装与运维。

**Tech Stack:** TypeScript（ESM，Node ≥18，零新增运行时依赖）、node:http/https、node:child_process、vitest（测试）、现有 `VisionBridge`/`OpenAIVisionAdapter`/`VisionCache`。

**前置条件：** 仓库已 `npm install`；开发命令：`npm test`（vitest run）、`npm run build`（tsc → dist/）、`npm run typecheck`（tsc --noEmit）。所有新文件在 `src/` 下，编译产物在 `dist/`。

---

## 文件结构

| 文件 | 职责 |
|------|------|
| `src/proxy/rewrite.ts`（新建） | 纯函数：解析请求体、按顺序收集图片块、替换为「图N/历史图片」文字。无网络。 |
| `src/proxy/rewrite.test.ts`（新建） | rewrite 单测。 |
| `src/proxy/bridge.ts`（新建） | 从环境变量构建 `VisionBridge`，提供单图描述入口 `describeImage`。 |
| `src/proxy/server.ts`（新建） | HTTP 代理服务器：改写请求体 → 转发上游 → 流式透传响应；`--stop` 停止。 |
| `src/proxy/server.test.ts`（新建） | 代理端到端测试（本地假上游）。 |
| `src/proxy/runtime.ts`（新建） | 代理进程生命周期：`startProxy`/`stopProxy`/`statusProxy`/`portOpen`/`parseListen`。 |
| `src/proxy/runtime.test.ts`（新建） | runtime 单测（注入 spawn、临时状态文件）。 |
| `src/codex/config.ts`（新建） | Codex 配置解析/补丁/回滚/状态：`config.toml` 与模型目录。 |
| `src/codex/config.test.ts`（新建） | config 单测（临时目录 fixture）。 |
| `src/codex/cli.ts`（新建） | `codex setup/rollback/status` 命令实现。 |
| `src/codex/cli.test.ts`（新建） | codex CLI 单测（注入 startProxy）。 |
| `src/cli.ts`（修改） | 增加 `codex` 子命令解析与分发。 |
| `src/cli.test.ts`（修改） | 增加 codex 子命令解析用例。 |
| `scripts/start-codex-proxy.bat`、`scripts/stop-codex-proxy.bat`（新建） | Windows 启停脚本。 |
| `package.json`（修改） | bin 增加 `vision-bridge-codex-proxy`。 |
| `.env.example`（修改） | 增加 `VISION_BRIDGE_PROXY_*` 变量。 |
| `VERSION`、`CHANGELOG.md`、`README.md`、`QUICKSTART.md`（修改） | 版本与文档。 |

---

### Task 1: 请求体改写（rewrite.ts）

**Files:**
- Create: `src/proxy/rewrite.ts`
- Test: `src/proxy/rewrite.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/proxy/rewrite.test.ts`：

```ts
import { describe, it, expect } from 'vitest'
import { rewriteBody, lastUserContent, focusOf } from './rewrite.js'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

const body = (input: unknown[]): Buffer =>
  Buffer.from(JSON.stringify({ input }))

function userMessage(content: unknown[]): Record<string, unknown> {
  return { role: 'user', content }
}

describe('lastUserContent / focusOf', () => {
  it('finds the last user message and its text focus', () => {
    const payload = {
      input: [
        { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'ok' }] },
        userMessage([
          { type: 'input_text', text: '图2 是什么' },
          { type: 'input_image', image_url: PNG },
        ]),
      ],
    }
    expect(lastUserContent(payload)).toHaveLength(2)
    expect(focusOf(payload)).toBe('图2 是什么')
  })
})

describe('rewriteBody', () => {
  it('passes through non-JSON and JSON without images unchanged', async () => {
    const raw = Buffer.from('not json')
    expect((await rewriteBody(raw, async () => 'x')).body).toEqual(raw)

    const plain = body([userMessage([{ type: 'input_text', text: 'hi' }])])
    const out = await rewriteBody(plain, async () => 'x')
    expect(out.replaced).toBe(0)
    expect(out.body).toEqual(plain)
  })

  it('numbers images in the last user message as 图1, 图2 and keeps order', async () => {
    const calls: Array<{ mime: string; focus: string }> = []
    const req = body([
      userMessage([
        { type: 'input_text', text: '两张图分别是什么' },
        { type: 'input_image', image_url: PNG },
        { type: 'input_image', image_url: PNG },
      ]),
    ])
    const out = await rewriteBody(req, async (mime, _data, focus) => {
      calls.push({ mime, focus })
      return `描述${calls.length}`
    })
    expect(out.replaced).toBe(2)
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ type: string; text: string }> }>
    }
    const content = parsed.input[0].content
    expect(content[1]).toEqual({ type: 'input_text', text: '[图1] 描述1' })
    expect(content[2]).toEqual({ type: 'input_text', text: '[图2] 描述2' })
    expect(calls.map(c => c.focus)).toEqual(['两张图分别是什么', '两张图分别是什么'])
  })

  it('does not number images outside the last user message', async () => {
    const req = body([
      userMessage([{ type: 'input_image', image_url: PNG }]),
      { type: 'function_call_output', call_id: 'c1', output: [{ type: 'input_image', image_url: PNG }] },
      userMessage([{ type: 'input_text', text: '现在呢' }]),
    ])
    const out = await rewriteBody(req, async (_m, _d, _f) => '旧图')
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content?: Array<{ type: string; text: string }>; output?: Array<{ type: string; text: string }> }>
    }
    expect(parsed.input[0].content![0].text).toBe('[历史图片] 旧图')
    expect(parsed.input[1].output![0].text).toBe('[历史图片] 旧图')
    expect(parsed.input[2].content![0].type).toBe('input_text') // 图片已替换，无编号
  })

  it('caps numbered images at maxImages and marks the rest', async () => {
    const many = Array.from({ length: 12 }, () => ({ type: 'input_image', image_url: PNG }))
    const out = await rewriteBody(body([userMessage(many)]), async () => 'x', { maxImages: 10 })
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(parsed.input[0].content[0].text).toContain('[图1]')
    expect(parsed.input[0].content[9].text).toContain('[图10]')
    expect(parsed.input[0].content[10].text).toContain('超出单次上限')
    expect(parsed.input[0].content[11].text).toContain('超出单次上限')
  })

  it('marks oversized images and failed descriptions', async () => {
    const big = `data:image/png;base64,${'A'.repeat(20000)}`
    const out = await rewriteBody(
      body([userMessage([{ type: 'input_image', image_url: big }])]),
      async () => 'x',
      { maxImageBytes: 1024 },
    )
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(parsed.input[0].content[0].text).toContain('超出大小上限')

    const failed = await rewriteBody(
      body([userMessage([{ type: 'input_image', image_url: PNG }])]),
      async () => { throw new Error('boom') },
    )
    const failedParsed = JSON.parse(failed.body.toString('utf-8')) as {
      input: Array<{ content: Array<{ text: string }> }>
    }
    expect(failedParsed.input[0].content[0].text).toContain('分析失败')
    expect(failedParsed.input[0].content[0].text).toContain('boom')
  })

  it('uses text parts for Chat Completions messages', async () => {
    const req = Buffer.from(
      JSON.stringify({
        messages: [
          { role: 'user', content: [
            { type: 'text', text: '看看' },
            { type: 'image_url', image_url: { url: PNG } },
          ] },
        ],
      }),
    )
    const out = await rewriteBody(req, async () => 'chat描述')
    const parsed = JSON.parse(out.body.toString('utf-8')) as {
      messages: Array<{ content: Array<{ type: string; text: string }> }>
    }
    expect(parsed.messages[0].content[1]).toEqual({ type: 'text', text: '[图1] chat描述' })
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/proxy/rewrite.test.ts`
Expected: FAIL，`Cannot find module './rewrite.js'`（文件不存在）。

- [ ] **Step 3: 编写实现**

创建 `src/proxy/rewrite.ts`：

```ts
/**
 * vision-bridge 本地代理请求改写。
 *
 * 纯函数，不依赖网络：describe 由调用方注入。支持 Responses API（input）与
 * Chat Completions（messages）。只对最后一条用户消息里的图片编号「图1..图N」，
 * 其余位置的图片替换为「历史图片」描述。
 */

export interface DescribeImage {
  (mimeType: string, data: string, focus: string): Promise<string>
}

export interface RewriteOptions {
  /** 单条用户消息中参与编号的图片上限（默认 10） */
  maxImages?: number
  /** 单张图片大小上限，字节（默认 10MB） */
  maxImageBytes?: number
}

export interface ImageRef {
  container: unknown[]
  index: number
  part: Record<string, unknown>
  mimeType: string
  data: string
  /** 是否位于最后一条用户消息中（只有这里的图片参与 图N 编号） */
  numbered: boolean
  order: number
}

export interface RewriteResult {
  body: Buffer
  replaced: number
}

const DATA_URL_RE = /^data:(image\/[A-Za-z0-9.+-]+);base64,([\s\S]+)$/

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function imageUrlOf(part: Record<string, unknown>): unknown {
  const url = part.image_url ?? part.url
  return isRecord(url) ? url.url : url
}

export function decodeDataUrl(url: unknown): { mimeType: string; data: string } | null {
  if (typeof url !== 'string') return null
  const m = DATA_URL_RE.exec(url)
  if (!m) return null
  return { mimeType: m[1], data: m[2] }
}

function isImagePart(v: unknown): v is Record<string, unknown> {
  if (!isRecord(v)) return false
  const type = v.type
  if (type !== 'input_image' && type !== 'image_url') return false
  return typeof imageUrlOf(v) === 'string'
}

function isUserItem(item: unknown): boolean {
  if (!isRecord(item)) return false
  if (item.role === 'user' && Array.isArray(item.content)) return true
  return item.type === 'message' && item.role === 'user' && Array.isArray(item.content)
}

/** 找到最后一条用户消息的 content 数组（Responses 或 Chat），不存在则 null。 */
export function lastUserContent(payload: Record<string, unknown>): unknown[] | null {
  if (Array.isArray(payload.input)) {
    for (let i = payload.input.length - 1; i >= 0; i--) {
      const item = payload.input[i]
      if (isUserItem(item)) return item.content as unknown[]
    }
    return null
  }
  if (Array.isArray(payload.messages)) {
    for (let i = payload.messages.length - 1; i >= 0; i--) {
      const msg = payload.messages[i]
      if (isRecord(msg) && msg.role === 'user' && Array.isArray(msg.content)) {
        return msg.content as unknown[]
      }
    }
  }
  return null
}

/** 按出现顺序收集请求体中的所有图片块。 */
export function collectImageRefs(payload: Record<string, unknown>): ImageRef[] {
  const refs: ImageRef[] = []
  const numberedContent = lastUserContent(payload)
  let order = 0

  const visit = (value: unknown, container?: unknown[]): void => {
    if (Array.isArray(value)) {
      for (const item of value) visit(item, value)
      return
    }
    if (isRecord(value)) {
      if (container && isImagePart(value)) {
        const dec = decodeDataUrl(imageUrlOf(value))
        if (dec) {
          refs.push({
            container,
            index: container.indexOf(value),
            part: value,
            mimeType: dec.mimeType,
            data: dec.data,
            numbered: container === numberedContent,
            order: order++,
          })
        }
      }
      for (const v of Object.values(value)) visit(v)
    }
  }

  visit(payload)
  return refs
}

/** 最后一条用户消息中的纯文本（作为视觉模型 focus）。 */
export function focusOf(payload: Record<string, unknown>): string {
  const content = lastUserContent(payload)
  if (!content) return ''
  return content
    .filter(isRecord)
    .filter(p => p.type === 'text' && typeof p.text === 'string')
    .map(p => String(p.text))
    .join(' ')
    .trim()
}

function replacementType(payload: Record<string, unknown>): 'input_text' | 'text' {
  return Array.isArray(payload.input) ? 'input_text' : 'text'
}

export async function rewriteBody(
  body: Buffer,
  describe: DescribeImage,
  opts: RewriteOptions = {},
): Promise<RewriteResult> {
  const maxImages = opts.maxImages ?? 10
  const maxImageBytes = opts.maxImageBytes ?? 10 * 1024 * 1024

  let payload: unknown
  try {
    payload = JSON.parse(body.toString('utf-8'))
  } catch {
    return { body, replaced: 0 }
  }
  if (!isRecord(payload)) return { body, replaced: 0 }

  const refs = collectImageRefs(payload).sort((a, b) => a.order - b.order)
  if (refs.length === 0) return { body, replaced: 0 }

  const focus = focusOf(payload)
  const type = replacementType(payload)
  let numbered = 0
  let replaced = 0

  for (const ref of refs) {
    const bytes = Math.floor((ref.data.length * 3) / 4)
    let label: string
    let text: string

    if (ref.numbered) {
      numbered++
      label = `图${numbered}`
      if (numbered > maxImages) {
        text = `（${label}超出单次上限 ${maxImages} 张，未描述）`
      } else if (bytes > maxImageBytes) {
        text = `（${label}超出大小上限，未描述）`
      } else {
        try {
          const note = await describe(ref.mimeType, ref.data, focus)
          text = `[${label}] ${note}`
        } catch (err) {
          text = `（${label}分析失败：${err instanceof Error ? err.message : String(err)}）`
        }
      }
    } else {
      label = '历史图片'
      if (bytes > maxImageBytes) {
        text = `（${label}超出大小上限，未描述）`
      } else {
        try {
          const note = await describe(ref.mimeType, ref.data, focus)
          text = `[${label}] ${note}`
        } catch (err) {
          text = `（${label}分析失败：${err instanceof Error ? err.message : String(err)}）`
        }
      }
    }

    ref.container[ref.index] = { type, text }
    replaced++
  }

  if (replaced === 0) return { body, replaced }
  return { body: Buffer.from(JSON.stringify(payload)), replaced }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/proxy/rewrite.test.ts`
Expected: PASS（10 个用例）。

- [ ] **Step 5: 提交**

```bash
git add src/proxy/rewrite.ts src/proxy/rewrite.test.ts
git commit -m "feat(proxy): 请求体图片改写为 图N/历史图片 文字描述"
```

---

### Task 2: 视觉桥接（bridge.ts）

**Files:**
- Create: `src/proxy/bridge.ts`
- Test: `src/proxy/bridge.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/proxy/bridge.test.ts`：

```ts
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
    expect(llm.calls).toBe(1)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/proxy/bridge.test.ts`
Expected: FAIL，`Cannot find module './bridge.js'`。

- [ ] **Step 3: 编写实现**

创建 `src/proxy/bridge.ts`：

```ts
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
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/proxy/bridge.test.ts`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/proxy/bridge.ts src/proxy/bridge.test.ts
git commit -m "feat(proxy): 环境变量构建 VisionBridge 与单图描述入口"
```

---

### Task 3: HTTP 代理服务器（server.ts）

**Files:**
- Create: `src/proxy/server.ts`
- Test: `src/proxy/server.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/proxy/server.test.ts`：

```ts
import { describe, it, expect, afterEach } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { createProxyServer } from './server.js'

const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

function listen(server: Server): Promise<number> {
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const addr = server.address()
    resolve(typeof addr === 'object' && addr ? addr.port : 0)
  }))
}

async function post(port: number, body: unknown): Promise<{ status: number; text: string }> {
  const res = await fetch(`http://127.0.0.1:${port}/v1/responses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-key' },
    body: JSON.stringify(body),
  })
  return { status: res.status, text: await res.text() }
}

describe('createProxyServer', () => {
  const open: Server[] = []
  afterEach(() => { for (const s of open) s.close() })

  it('rewrites images and forwards to upstream, streaming the response', async () => {
    let receivedBody = ''
    const upstream = createServer((req, res) => {
      let raw = ''
      req.on('data', c => { raw += c })
      req.on('end', () => {
        receivedBody = raw
        res.writeHead(200, { 'Content-Type': 'text/event-stream' })
        res.write('data: {"type":"response.output_text.delta","delta":"你好"}\n\n')
        res.end('data: [DONE]\n\n')
      })
    })
    const upstreamPort = await listen(upstream)
    open.push(upstream)

    const bridge = {
      analyze: async () => ({ notes: [{ note: '描述A', modelUsed: 'mock' }], cacheHit: [false] }),
    }
    const proxy = createProxyServer({
      upstream: `http://127.0.0.1:${upstreamPort}`,
      bridge: bridge as never,
    })
    const proxyPort = await listen(proxy)
    open.push(proxy)

    const { status, text } = await post(proxyPort, {
      input: [
        { role: 'user', content: [
          { type: 'input_text', text: '看这张图' },
          { type: 'input_image', image_url: PNG },
        ] },
      ],
    })
    expect(status).toBe(200)
    expect(text).toContain('[DONE]')
    const parsed = JSON.parse(receivedBody) as {
      input: Array<{ content: Array<{ type: string; text: string }> }>
    }
    expect(parsed.input[0].content[1]).toEqual({ type: 'input_text', text: '[图1] 描述A' })
  })

  it('returns 502 when the upstream is unreachable', async () => {
    const proxy = createProxyServer({
      upstream: 'http://127.0.0.1:1',
      bridge: { analyze: async () => ({ notes: [], cacheHit: [] }) } as never,
    })
    const proxyPort = await listen(proxy)
    open.push(proxy)
    const { status } = await post(proxyPort, { input: [{ role: 'user', content: [{ type: 'input_text', text: 'hi' }] }] })
    expect(status).toBe(502)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/proxy/server.test.ts`
Expected: FAIL，`Cannot find module './server.js'`。

- [ ] **Step 3: 编写实现**

创建 `src/proxy/server.ts`：

```ts
#!/usr/bin/env node
/**
 * vision-bridge 本地视觉代理。
 *
 * 监听 127.0.0.1:19100（VISION_BRIDGE_PROXY_LISTEN 可覆盖），把请求里的图片
 * 改写为文字描述后转发到上游（VISION_BRIDGE_PROXY_UPSTREAM），响应（含 SSE）
 * 原样透传。
 *
 * 用法：
 *   node dist/proxy/server.js        # 启动代理
 *   node dist/proxy/server.js --stop # 停止代理
 */

import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { URL } from 'node:url'
import { pathToFileURL } from 'node:url'
import { rewriteBody } from './rewrite.js'
import { createVisionBridge, describeImage } from './bridge.js'
import { stopProxy } from './runtime.js'
import { loadEnvFile } from '../mcp/env.js'
import type { VisionBridge } from '../index.js'

export interface ProxyServerOptions {
  upstream: string
  maxImages?: number
  maxImageBytes?: number
  bridge?: VisionBridge
}

const HOP_BY_HOP = new Set([
  'host', 'content-length', 'connection', 'transfer-encoding',
  'keep-alive', 'upgrade', 'proxy-authenticate', 'proxy-authorization', 'te',
])

function passthroughHeaders(
  src: IncomingMessage | ServerResponse,
): Record<string, string | string[] | undefined> {
  const out: Record<string, string | string[] | undefined> = {}
  for (const [key, value] of Object.entries(src.headers)) {
    if (!HOP_BY_HOP.has(key.toLowerCase())) out[key] = value
  }
  return out
}

export function createProxyServer(opts: ProxyServerOptions) {
  const bridge = opts.bridge ?? createVisionBridge()
  const upstream = new URL(opts.upstream)
  const maxImages = opts.maxImages
  const maxImageBytes = opts.maxImageBytes

  return createServer((req, res) => {
    void handle(req, res)
  })

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const raw = Buffer.concat(chunks)

      let body = raw
      if (raw.length > 0) {
        const result = await rewriteBody(
          raw,
          (mime, data, focus) => describeImage(bridge, mime, data, focus),
          {
            ...(maxImages !== undefined ? { maxImages } : {}),
            ...(maxImageBytes !== undefined ? { maxImageBytes } : {}),
          },
        )
        body = result.body
      }

      const target = new URL(req.url ?? '/', upstream.origin)
      const requester = upstream.protocol === 'https:' ? httpsRequest : httpRequest
      const outReq = requester(
        target,
        { method: req.method, headers: passthroughHeaders(req) },
        outRes => {
          res.writeHead(outRes.statusCode ?? 502, passthroughHeaders(outRes))
          outRes.pipe(res)
        },
      )
      outReq.on('error', err => {
        res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
        res.end(`vision-bridge proxy upstream error: ${err.message}`)
      })
      outReq.end(body)
    } catch (err) {
      res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end(`vision-bridge proxy error: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
}

export async function main(): Promise<void> {
  loadEnvFile()
  const listen = process.env.VISION_BRIDGE_PROXY_LISTEN ?? '127.0.0.1:19100'
  const upstream = process.env.VISION_BRIDGE_PROXY_UPSTREAM
  if (!upstream) throw new Error('VISION_BRIDGE_PROXY_UPSTREAM is not set (e.g. https://api.deepseek.com)')
  const idx = listen.lastIndexOf(':')
  const host = idx > 0 ? listen.slice(0, idx) : '127.0.0.1'
  const port = Number(listen.slice(idx + 1))
  const server = createProxyServer({ upstream })
  server.listen(port, host)
  console.error(`vision-bridge proxy listening on ${listen} -> ${upstream}`)
}

const isDirectRun =
  typeof process !== 'undefined' &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  if (process.argv.includes('--stop')) {
    stopProxy()
      .then(r => { console.error(`vision-bridge proxy ${r.status}`) })
      .catch(err => { console.error(String(err)); process.exitCode = 1 })
  } else {
    main().catch(err => {
      console.error(`[vision-bridge-proxy] fatal: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    })
  }
}
```

> 注：`runtime.ts`（Task 4）尚未创建，本任务先让 `server.ts` 的 `--stop` 分支指向待实现的 `stopProxy`；Task 4 完成后 `npm run typecheck` 才会全绿。测试仅覆盖 `createProxyServer`，不依赖 runtime。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/proxy/server.test.ts`
Expected: PASS（2 个用例）。

- [ ] **Step 5: 提交**

```bash
git add src/proxy/server.ts src/proxy/server.test.ts
git commit -m "feat(proxy): HTTP 代理服务器，图片改写后转发并流式透传响应"
```

---

### Task 4: 代理进程管理（runtime.ts）

**Files:**
- Create: `src/proxy/runtime.ts`
- Test: `src/proxy/runtime.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/proxy/runtime.test.ts`：

```ts
import { describe, it, expect, afterEach } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseListen, portOpen, statusProxy, startProxy, stopProxy } from './runtime.js'

function tempState(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-proxy-'))
  return join(dir, 'state.json')
}

describe('parseListen / portOpen', () => {
  it('parses host and port', () => {
    expect(parseListen('127.0.0.1:19100')).toEqual({ host: '127.0.0.1', port: 19100 })
    expect(parseListen('localhost:9000')).toEqual({ host: 'localhost', port: 9000 })
  })

  it('reports an open port', async () => {
    const server = createServer()
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    expect(await portOpen(`127.0.0.1:${port}`)).toBe(true)
    expect(await portOpen('127.0.0.1:1')).toBe(false)
    server.close()
  })
})

describe('startProxy / stopProxy / statusProxy', () => {
  const stateFile = tempState()
  afterEach(() => { rmSync(join(stateFile, '..'), { recursive: true, force: true }) })

  it('writes state and spawns when the port is closed', async () => {
    const spawned: string[] = []
    const proc = { pid: 4242, unref() {} }
    const result = await startProxy('127.0.0.1:19990', 'https://api.deepseek.com', {
      stateFile,
      waitTimeoutMs: 100,
      spawnImpl: ((_cmd: string, args: string[]) => { spawned.push(args[0]); return proc }) as never,
    })
    expect(result.status).toBe('started_not_ready')
    expect(spawned).toHaveLength(1)
    const state = JSON.parse(readFileSync(stateFile, 'utf-8')) as { pid: number; listen: string }
    expect(state.pid).toBe(4242)
    expect(state.listen).toBe('127.0.0.1:19990')

    expect((await statusProxy({ stateFile })).running).toBe(false) // pid 不存在
    await stopProxy({ stateFile })
    expect(existsSync(stateFile)).toBe(false)
  })

  it('reports already_running when the port is open', async () => {
    const server: Server = createServer()
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const spawned: string[] = []
    const result = await startProxy(`127.0.0.1:${port}`, 'https://api.deepseek.com', {
      stateFile,
      waitTimeoutMs: 100,
      spawnImpl: ((_cmd: string, args: string[]) => { spawned.push(args[0]); return { pid: 1, unref() {} } }) as never,
    })
    expect(result.status).toBe('already_running')
    expect(spawned).toHaveLength(0)
    server.close()
  })

  it('stop removes a stale state file even without a live pid', async () => {
    writeFileSync(stateFile, JSON.stringify({ pid: 999999, listen: '127.0.0.1:19991' }))
    await stopProxy({ stateFile })
    expect(existsSync(stateFile)).toBe(false)
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/proxy/runtime.test.ts`
Expected: FAIL，`Cannot find module './runtime.js'`。

- [ ] **Step 3: 编写实现**

创建 `src/proxy/runtime.ts`：

```ts
/**
 * vision-bridge 本地代理进程管理（start/stop/status）。
 * 状态文件默认 ~/.codex/vision-bridge-proxy.json，日志同目录。
 */

import { spawn } from 'node:child_process'
import type { ChildProcess } from 'node:child_process'
import { existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { createConnection } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export interface ProxyState {
  pid?: number
  listen?: string
  upstream?: string
  startedAt?: string
}

export function parseListen(listen: string): { host: string; port: number } {
  const idx = listen.lastIndexOf(':')
  return { host: idx > 0 ? listen.slice(0, idx) : '127.0.0.1', port: Number(listen.slice(idx + 1)) }
}

export function proxyStatePath(codexDir = join(homedir(), '.codex')): string {
  return join(codexDir, 'vision-bridge-proxy.json')
}

export function readProxyState(file: string): ProxyState {
  try {
    const d = JSON.parse(readFileSync(file, 'utf-8')) as unknown
    return d && typeof d === 'object' ? (d as ProxyState) : {}
  } catch {
    return {}
  }
}

export async function portOpen(listen: string): Promise<boolean> {
  const { host, port } = parseListen(listen)
  return new Promise<boolean>(resolve => {
    const sock = createConnection({ host, port })
    sock.setTimeout(800)
    sock.once('connect', () => { sock.destroy(); resolve(true) })
    sock.once('timeout', () => { sock.destroy(); resolve(false) })
    sock.once('error', () => resolve(false))
  })
}

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function waitPort(listen: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await portOpen(listen)) return true
    await new Promise(r => setTimeout(r, 250))
  }
  return false
}

export interface StartProxyDeps {
  stateFile?: string
  logFile?: string
  waitTimeoutMs?: number
  spawnImpl?: (cmd: string, args: string[]) => ChildProcess
}

export async function startProxy(
  listen: string,
  upstream: string,
  deps: StartProxyDeps = {},
): Promise<{ status: string; pid?: number; listen: string; upstream: string }> {
  const stateFile = deps.stateFile ?? proxyStatePath()
  const state = readProxyState(stateFile)
  if (state.pid && pidAlive(state.pid)) {
    return { status: 'already_running', pid: state.pid, listen, upstream }
  }
  if (await portOpen(listen)) return { status: 'already_running', listen, upstream }

  const serverJs = fileURLToPath(new URL('./server.js', import.meta.url))
  const logFile = deps.logFile ?? join(dirname(stateFile), 'vision-bridge-proxy.log')
  const log = openSync(logFile, 'a')
  const spawnImpl = deps.spawnImpl ?? ((cmd: string, args: string[]) => spawn(cmd, args, {
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  }))
  const proc = spawnImpl(process.execPath, [serverJs])
  proc.unref?.()

  writeFileSync(
    stateFile,
    JSON.stringify({ pid: proc.pid, listen, upstream, startedAt: new Date().toISOString() }, null, 2),
  )
  const ready = await waitPort(listen, deps.waitTimeoutMs ?? 8000)
  return { status: ready ? 'started' : 'started_not_ready', pid: proc.pid, listen, upstream }
}

export async function stopProxy(
  deps: { stateFile?: string } = {},
): Promise<{ status: string }> {
  const stateFile = deps.stateFile ?? proxyStatePath()
  const state = readProxyState(stateFile)
  if (state.pid && pidAlive(state.pid)) {
    try { process.kill(state.pid) } catch { /* ignore */ }
  }
  if (existsSync(stateFile)) unlinkSync(stateFile)
  return { status: 'stopped' }
}

export async function statusProxy(
  deps: { stateFile?: string } = {},
): Promise<{ running: boolean; pid?: number; listen?: string; upstream?: string }> {
  const stateFile = deps.stateFile ?? proxyStatePath()
  const state = readProxyState(stateFile)
  const alive = state.pid ? pidAlive(state.pid) : false
  const open = state.listen ? await portOpen(state.listen) : false
  return {
    running: alive || open,
    pid: alive ? state.pid : undefined,
    listen: state.listen,
    upstream: state.upstream,
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/proxy/runtime.test.ts`
Expected: PASS（5 个用例）。

- [ ] **Step 5: 提交**

```bash
git add src/proxy/runtime.ts src/proxy/runtime.test.ts
git commit -m "feat(proxy): 代理进程 start/stop/status 与状态文件"
```

---

### Task 5: Codex 配置补丁（config.ts）

**Files:**
- Create: `src/codex/config.ts`
- Test: `src/codex/config.test.ts`

- [ ] **Step 1: 编写失败测试**

创建 `src/codex/config.test.ts`：

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexConfigManager } from './config.js'

const CONFIG = `model_provider = "deepseek"
model = "deepseek-v4-flash"
model_catalog_json = "models.json"
notify = [ "x" ]

[model_providers.deepseek]
name = "deepseek"
base_url = "https://api.deepseek.com/"
wire_api = "responses"
experimental_bearer_token = "sk-test"
`

const CATALOG = {
  models: [
    { slug: 'deepseek-v4-flash', input_modalities: ['text'], supports_image_detail_original: false },
  ],
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-codex-'))
  writeFileSync(join(dir, 'config.toml'), CONFIG, 'utf-8')
  writeFileSync(join(dir, 'models.json'), JSON.stringify(CATALOG), 'utf-8')
  return dir
}

describe('CodexConfigManager', () => {
  let dir: string
  beforeEach(() => { dir = fixture() })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('loads model, provider, base_url and catalog path', () => {
    const cfg = new CodexConfigManager(dir).loadConfig()
    expect(cfg.model).toBe('deepseek-v4-flash')
    expect(cfg.modelProvider).toBe('deepseek')
    expect(cfg.baseUrl).toBe('https://api.deepseek.com/')
    expect(cfg.wireApi).toBe('responses')
    expect(cfg.catalogPath).toBe(join(dir, 'models.json'))
  })

  it('setup patches base_url and declares image input, rollback restores', () => {
    const mgr = new CodexConfigManager(dir)
    const state = mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100', upstream: 'https://api.deepseek.com/' })
    expect(existsSync(state.backupDir)).toBe(true)

    const patched = readFileSync(join(dir, 'config.toml'), 'utf-8')
    expect(patched).toContain('base_url = "http://127.0.0.1:19100"')
    expect(patched).toContain('experimental_bearer_token = "sk-test"') // 其他字段不动

    const catalog = JSON.parse(readFileSync(join(dir, 'models.json'), 'utf-8')) as {
      models: Array<{ input_modalities: string[]; supports_image_detail_original: boolean }>
    }
    expect(catalog.models[0].input_modalities).toContain('image')
    expect(catalog.models[0].supports_image_detail_original).toBe(true)

    // 幂等：再次 setup 不报错
    const state2 = mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100', upstream: 'https://api.deepseek.com/' })
    expect(state2.backupDir).not.toBe(state.backupDir)

    const rolled = mgr.rollback()
    expect(rolled?.upstream).toBe('https://api.deepseek.com/')
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "https://api.deepseek.com/"')
    expect(readFileSync(join(dir, 'models.json'), 'utf-8')).not.toContain('"image"')
    expect(existsSync(mgr.statePath)).toBe(false)
  })

  it('status reports patch state', () => {
    const mgr = new CodexConfigManager(dir)
    const before = mgr.status()
    expect(before.patched).toBe(false)
    expect(before.catalogPatched).toBe(false)
    mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100/v1', upstream: 'https://api.deepseek.com/v1' })
    const after = mgr.status()
    expect(after.patched).toBe(true)
    expect(after.catalogPatched).toBe(true)
  })

  it('rollback without state returns null', () => {
    expect(new CodexConfigManager(dir).rollback()).toBeNull()
  })
})
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/codex/config.test.ts`
Expected: FAIL，`Cannot find module './config.js'`。

- [ ] **Step 3: 编写实现**

创建 `src/codex/config.ts`：

```ts
/**
 * vision-bridge Codex 配置补丁。
 *
 * 改写 ~/.codex/config.toml 中 active provider 的 base_url 指向本地代理，
 * 并在模型目录（model_catalog_json）里声明 image 输入；带备份与一键回滚。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface CodexModelConfig {
  model: string
  modelProvider: string
  baseUrl: string
  wireApi: string
  catalogPath: string | null
}

export interface CodexPatchState {
  version: string
  configPath: string
  catalogPath: string | null
  backupDir: string
  provider: string
  model: string
  upstream: string
  proxyBaseUrl: string
  patchedAt: string
}

const KEY_RE = /^\s*([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"\s*$/
const SECTION_RE = /^\[(.+)]\s*$/
export const PROXY_VERSION = '0.4.0'

export class CodexConfigManager {
  constructor(private codexDir = join(homedir(), '.codex')) {}

  get configPath(): string {
    return join(this.codexDir, 'config.toml')
  }

  get statePath(): string {
    return join(this.codexDir, 'vision-bridge-codex.json')
  }

  private topLevel(text: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      if (s.startsWith('[')) break
      const m = KEY_RE.exec(line)
      if (m) out[m[1]] = m[2]
    }
    return out
  }

  private providerTable(text: string, provider: string): Record<string, string> {
    const target = `model_providers.${provider}`
    const out: Record<string, string> = {}
    let inside = false
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      const sec = SECTION_RE.exec(s)
      if (sec) {
        inside = sec[1] === target
        continue
      }
      if (inside) {
        const m = KEY_RE.exec(line)
        if (m) out[m[1]] = m[2]
      }
    }
    return out
  }

  private readCatalogPath(): string | null {
    if (!existsSync(this.configPath)) return null
    const raw = this.topLevel(readFileSync(this.configPath, 'utf-8')).model_catalog_json
    if (!raw) return null
    return resolve(this.codexDir, raw)
  }

  loadConfig(): CodexModelConfig {
    if (!existsSync(this.configPath)) {
      throw new Error(`Codex config not found: ${this.configPath}`)
    }
    const text = readFileSync(this.configPath, 'utf-8')
    const top = this.topLevel(text)
    const provider = top.model_provider ?? ''
    if (!provider) throw new Error('model_provider not found in Codex config')
    const table = this.providerTable(text, provider)
    const baseUrl = table.base_url ?? ''
    if (!baseUrl) throw new Error(`base_url not found under [model_providers.${provider}]`)
    return {
      model: top.model ?? '',
      modelProvider: provider,
      baseUrl,
      wireApi: table.wire_api ?? '',
      catalogPath: this.readCatalogPath(),
    }
  }

  renderPatchedConfig(text: string, provider: string, proxyBaseUrl: string): string {
    const target = `model_providers.${provider}`
    const out: string[] = []
    let inside = false
    let replaced = false
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      const sec = SECTION_RE.exec(s)
      if (sec) inside = sec[1] === target
      if (inside) {
        const m = KEY_RE.exec(line)
        if (m && m[1] === 'base_url') {
          out.push(`base_url = "${proxyBaseUrl}"`)
          replaced = true
          continue
        }
      }
      out.push(line)
    }
    if (!replaced) throw new Error(`cannot locate base_url under [${target}]`)
    return out.join('\n')
  }

  catalogNeedsPatch(catalogPath: string, model: string): boolean {
    if (!existsSync(catalogPath)) return false
    try {
      const data = JSON.parse(readFileSync(catalogPath, 'utf-8')) as {
        models?: Array<Record<string, unknown>>
      }
      const entry = (data.models ?? []).find(e => e.slug === model)
      if (!entry) return false
      const mods = Array.isArray(entry.input_modalities)
        ? (entry.input_modalities as string[])
        : []
      return !mods.includes('image')
    } catch {
      return false
    }
  }

  renderCatalogPatch(
    data: { models: Array<Record<string, unknown>> },
    model: string,
  ): { models: Array<Record<string, unknown>> } {
    const patched = JSON.parse(JSON.stringify(data)) as { models: Array<Record<string, unknown>> }
    for (const entry of patched.models) {
      if (entry.slug === model) {
        const mods = Array.isArray(entry.input_modalities)
          ? (entry.input_modalities as string[])
          : []
        if (!mods.includes('image')) mods.push('image')
        entry.input_modalities = mods
        entry.supports_image_detail_original = true
        break
      }
    }
    return patched
  }

  backup(): string {
    const dir = join(
      this.codexDir,
      'vision-bridge-backups',
      new Date().toISOString().replace(/[:.]/g, '-'),
    )
    mkdirSync(dir, { recursive: true })
    if (existsSync(this.configPath)) copyFileSync(this.configPath, join(dir, 'config.toml'))
    const catalogPath = this.readCatalogPath()
    if (catalogPath && existsSync(catalogPath)) copyFileSync(catalogPath, join(dir, 'models.json'))
    return dir
  }

  setup(opts: { proxyBaseUrl: string; upstream: string }): CodexPatchState {
    const cfg = this.loadConfig()
    const backupDir = this.backup()

    const text = readFileSync(this.configPath, 'utf-8')
    const patched = this.renderPatchedConfig(text, cfg.modelProvider, opts.proxyBaseUrl)
    writeFileSync(this.configPath, patched + (patched.endsWith('\n') ? '' : '\n'), 'utf-8')

    if (cfg.catalogPath && this.catalogNeedsPatch(cfg.catalogPath, cfg.model)) {
      const data = JSON.parse(readFileSync(cfg.catalogPath, 'utf-8')) as {
        models: Array<Record<string, unknown>>
      }
      writeFileSync(
        cfg.catalogPath,
        JSON.stringify(this.renderCatalogPatch(data, cfg.model), null, 2) + '\n',
        'utf-8',
      )
    }

    const state: CodexPatchState = {
      version: PROXY_VERSION,
      configPath: this.configPath,
      catalogPath: cfg.catalogPath,
      backupDir,
      provider: cfg.modelProvider,
      model: cfg.model,
      upstream: opts.upstream,
      proxyBaseUrl: opts.proxyBaseUrl,
      patchedAt: new Date().toISOString(),
    }
    writeFileSync(this.statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8')
    return state
  }

  rollback(): CodexPatchState | null {
    if (!existsSync(this.statePath)) return null
    const state = JSON.parse(readFileSync(this.statePath, 'utf-8')) as CodexPatchState
    const configBackup = join(state.backupDir, 'config.toml')
    if (existsSync(configBackup)) copyFileSync(configBackup, this.configPath)
    if (state.catalogPath && existsSync(state.catalogPath)) {
      const catalogBackup = join(state.backupDir, 'models.json')
      if (existsSync(catalogBackup)) copyFileSync(catalogBackup, state.catalogPath)
    }
    rmSync(this.statePath, { force: true })
    return state
  }

  status(): {
    installed: boolean
    model: string
    provider: string
    baseUrl: string
    catalogPath: string | null
    patched: boolean
    catalogPatched: boolean
  } {
    if (!existsSync(this.configPath)) {
      return { installed: false, model: '', provider: '', baseUrl: '', catalogPath: null, patched: false, catalogPatched: false }
    }
    let cfg: CodexModelConfig
    try {
      cfg = this.loadConfig()
    } catch {
      return { installed: true, model: '', provider: '', baseUrl: '', catalogPath: this.readCatalogPath(), patched: false, catalogPatched: false }
    }
    const patched = /127\.0\.0\.1|localhost/.test(cfg.baseUrl)
    const catalogPatched = cfg.catalogPath ? !this.catalogNeedsPatch(cfg.catalogPath, cfg.model) : false
    return {
      installed: true,
      model: cfg.model,
      provider: cfg.modelProvider,
      baseUrl: cfg.baseUrl,
      catalogPath: cfg.catalogPath,
      patched,
      catalogPatched,
    }
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/codex/config.test.ts`
Expected: PASS（5 个用例）。

- [ ] **Step 5: 提交**

```bash
git add src/codex/config.ts src/codex/config.test.ts
git commit -m "feat(codex): config.toml base_url 改写与模型目录 image 声明，带备份回滚"
```

---

### Task 6: codex 子命令（codex/cli.ts + cli.ts 集成）

**Files:**
- Create: `src/codex/cli.ts`
- Test: `src/codex/cli.test.ts`
- Modify: `src/cli.ts`（parseArgs + runCli 分发）
- Modify: `src/cli.test.ts`（新增 codex 解析用例）

- [ ] **Step 1: 编写失败测试**

创建 `src/codex/cli.test.ts`：

```ts
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCodexCli } from './cli.js'

const CONFIG = `model_provider = "deepseek"
model = "deepseek-v4-flash"
model_catalog_json = "models.json"

[model_providers.deepseek]
name = "deepseek"
base_url = "https://api.deepseek.com/"
wire_api = "responses"
experimental_bearer_token = "sk-test"
`

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-codex-cli-'))
  writeFileSync(join(dir, 'config.toml'), CONFIG, 'utf-8')
  writeFileSync(join(dir, 'models.json'), JSON.stringify({ models: [{ slug: 'deepseek-v4-flash', input_modalities: ['text'] }] }), 'utf-8')
  return dir
}

describe('runCodexCli', () => {
  let dir: string
  let out: string[]
  let started: Array<{ listen: string; upstream: string }>
  beforeEach(() => {
    dir = fixture()
    out = []
    started = []
  })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('setup patches config/catalog and starts the proxy', async () => {
    const code = await runCodexCli(
      { action: 'setup', listen: '127.0.0.1:19100' },
      {
        codexDir: dir,
        stdout: s => out.push(s),
        startProxyImpl: async (listen, upstream) => { started.push({ listen, upstream }); return { status: 'started' } },
      },
    )
    expect(code).toBe(0)
    expect(started).toEqual([{ listen: '127.0.0.1:19100', upstream: 'https://api.deepseek.com/' }])
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "http://127.0.0.1:19100"')
    expect(readFileSync(join(dir, 'models.json'), 'utf-8')).toContain('"image"')
    expect(out.join('')).toContain('重启 Codex')
  })

  it('rollback restores the original config and stops the proxy', async () => {
    await runCodexCli({ action: 'setup' }, {
      codexDir: dir,
      stdout: () => {},
      startProxyImpl: async () => ({ status: 'started' }),
    })
    const code = await runCodexCli({ action: 'rollback' }, { codexDir: dir, stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "https://api.deepseek.com/"')
    expect(existsSync(join(dir, 'vision-bridge-codex.json'))).toBe(false)
    expect(out.join('')).toContain('Rolled back')
  })

  it('status prints model, patch state and proxy state', async () => {
    const code = await runCodexCli({ action: 'status' }, { codexDir: dir, stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(out.join('')).toContain('deepseek-v4-flash')
  })
})
```

同时修改 `src/cli.test.ts`，在 `describe('parseArgs')` 中追加：

```ts
  it('parses codex subcommands', () => {
    expect(parseArgs(['codex', 'setup', '--listen', '127.0.0.1:9999', '--upstream', 'https://x.com'])).toEqual({
      command: 'codex',
      codexArgs: { action: 'setup', listen: '127.0.0.1:9999', upstream: 'https://x.com' },
    })
    expect(parseArgs(['codex', 'status'])).toEqual({ command: 'codex', codexArgs: { action: 'status' } })
    expect(parseArgs(['codex', 'rollback'])).toEqual({ command: 'codex', codexArgs: { action: 'rollback' } })
  })

  it('throws on unknown codex action or flag', () => {
    expect(() => parseArgs(['codex', 'frobnicate'])).toThrow(/unknown codex action/i)
    expect(() => parseArgs(['codex', 'setup', '--nope'])).toThrow(/unknown codex flag/i)
  })
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/codex/cli.test.ts src/cli.test.ts`
Expected: FAIL，`Cannot find module './cli.js'`，且 `parseArgs(['codex', ...])` 报 unknown command。

- [ ] **Step 3: 编写实现**

创建 `src/codex/cli.ts`：

```ts
/**
 * vision-bridge codex 子命令：setup / rollback / status。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { CodexConfigManager } from './config.js'
import { parseListen, startProxy, stopProxy, statusProxy } from '../proxy/runtime.js'

export interface CodexCliArgs {
  action: 'setup' | 'rollback' | 'status'
  listen?: string
  upstream?: string
}

export interface StartProxyResult {
  status: string
  pid?: number
  listen?: string
  upstream?: string
}

export interface CodexCliDeps {
  codexDir?: string
  stdout?: (s: string) => void
  stderr?: (s: string) => void
  startProxyImpl?: (listen: string, upstream: string) => Promise<StartProxyResult>
}

export async function runCodexCli(args: CodexCliArgs, deps: CodexCliDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(s))
  const err = deps.stderr ?? ((s: string) => process.stderr.write(s))
  const codexDir = deps.codexDir ?? join(homedir(), '.codex')
  const manager = new CodexConfigManager(codexDir)
  const proxyStateFile = join(codexDir, 'vision-bridge-proxy.json')

  try {
    if (args.action === 'status') {
      const cfg = manager.status()
      const rt = await statusProxy({ stateFile: proxyStateFile })
      out(`Codex model:        ${cfg.model || '(unknown)'}\n`)
      out(`provider:           ${cfg.provider || '(unknown)'}\n`)
      out(`base_url:           ${cfg.baseUrl || '(unknown)'}\n`)
      out(`proxy patched:      ${cfg.patched ? 'yes' : 'no'}\n`)
      out(`catalog image:      ${cfg.catalogPatched ? 'yes' : 'no'}\n`)
      out(`proxy running:      ${rt.running ? 'yes' : 'no'}\n`)
      return 0
    }

    if (args.action === 'rollback') {
      const state = manager.rollback()
      if (!state) {
        out('No vision-bridge patch found for Codex.\n')
        return 0
      }
      await stopProxy({ stateFile: proxyStateFile })
      out(`Rolled back Codex config (restored from ${state.backupDir}).\n`)
      out('Restart Codex to apply the original model settings.\n')
      return 0
    }

    // setup
    const cfg = manager.loadConfig()
    const upstream = args.upstream ?? cfg.baseUrl
    const listen = args.listen ?? process.env.VISION_BRIDGE_PROXY_LISTEN ?? '127.0.0.1:19100'
    const { host, port } = parseListen(listen)
    const upstreamPath = new URL(upstream).pathname.replace(/\/+$/, '')
    const proxyBaseUrl = `http://${host}:${port}${upstreamPath}`

    manager.setup({ proxyBaseUrl, upstream })
    const start = deps.startProxyImpl ?? startProxy
    const result = await start(listen, upstream)
    out(`vision-bridge Codex proxy installed.\n`)
    out(`  upstream:   ${upstream}\n`)
    out(`  proxy:      ${listen} (${result.status})\n`)
    out(`  config:     ${manager.configPath}\n`)
    out(`  backup:     ${manager.statePath} (rollback: vision-bridge codex rollback)\n`)
    out('\n请重启 Codex（新开一个对话）让模型目录生效，然后直接粘贴图片即可。\n')
    return 0
  } catch (e) {
    err(`[vision-bridge codex] ${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
}
```

修改 `src/cli.ts`：

```diff
 import { VisionBridge } from './index.js'
 import { OpenAIVisionAdapter } from './adapters/openai.js'
 import { imageToBase64 } from './image.js'
 import { loadEnvFile, getVisionConfigFromEnv } from './mcp/env.js'
 import type { VisionBridgeConfig, VisionLLM } from './types.js'
+import { runCodexCli } from './codex/cli.js'
+import type { CodexCliArgs } from './codex/cli.js'

 export interface CliArgs {
-  command: 'analyze' | 'clip' | 'list' | 'help'
+  command: 'analyze' | 'clip' | 'list' | 'codex' | 'help'
   imagePath?: string
   question?: string
+  codexArgs?: CodexCliArgs
 }
```

`parseArgs` 中在 `if (cmd === 'list') return { command: 'list' }` 之后插入：

```ts
  if (cmd === 'codex') {
    const action = rest[0]
    if (action !== 'setup' && action !== 'rollback' && action !== 'status') {
      throw new Error(`Unknown codex action: ${action ?? ''}. Expected setup|rollback|status.\n\n${USAGE}`)
    }
    const codexArgs: CodexCliArgs = { action }
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--listen') codexArgs.listen = rest[++i]
      else if (rest[i] === '--upstream') codexArgs.upstream = rest[++i]
      else throw new Error(`Unknown codex flag: ${rest[i]}\n\n${USAGE}`)
    }
    return { command: 'codex', codexArgs }
  }
```

`runCli` 中在 help 分支之后、环境变量解析之前插入：

```ts
  if (args.command === 'codex') {
    return runCodexCli(args.codexArgs ?? { action: 'status' }, {
      stdout: out,
      stderr: err,
      ...(deps.codexDir ? { codexDir: deps.codexDir } : {}),
    })
  }
```

`USAGE` 文本追加两行：

```
  vision-bridge codex setup|rollback|status   安装/回滚/查看 Codex 本地视觉代理
```

`RunCliDeps` 接口追加可选字段：

```ts
  /** 测试用：覆盖 ~/.codex 目录 */
  codexDir?: string
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/codex/cli.test.ts src/cli.test.ts`
Expected: PASS。

- [ ] **Step 5: 全量校验与提交**

Run: `npm run typecheck && npm test`
Expected: 全部通过。

```bash
git add src/codex/cli.ts src/codex/cli.test.ts src/cli.ts src/cli.test.ts
git commit -m "feat(cli): vision-bridge codex setup/rollback/status 子命令"
```

---

### Task 7: 启停脚本、bin、环境变量与版本

**Files:**
- Create: `scripts/start-codex-proxy.bat`
- Create: `scripts/stop-codex-proxy.bat`
- Modify: `package.json`
- Modify: `.env.example`
- Modify: `VERSION`
- Modify: `CHANGELOG.md`

- [ ] **Step 1: 编写启停脚本**

创建 `scripts/start-codex-proxy.bat`（风格对齐 `scripts/start-clipboard-watch.bat`）：

```bat
@echo off
rem vision-bridge Codex 本地视觉代理（最小化后台运行）
setlocal
cd /d "%~dp0.."
start "" /min cmd /c "node dist\proxy\server.js > caps\proxy.log 2>&1"
echo vision-bridge proxy started (node dist\proxy\server.js)
```

创建 `scripts/stop-codex-proxy.bat`：

```bat
@echo off
rem 停止 vision-bridge Codex 本地视觉代理
cd /d "%~dp0.."
node dist\proxy\server.js --stop
echo vision-bridge proxy stopped
```

- [ ] **Step 2: 修改 package.json**

在 `bin` 中追加：

```json
    "vision-bridge-codex-proxy": "dist/proxy/server.js",
```

（现有 `"vision-bridge": "dist/cli.js"` 保留。）

- [ ] **Step 3: 修改 .env.example**

追加：

```ini
# ---- Codex 本地视觉代理（可选）----
# 代理监听地址（默认 127.0.0.1:19100）
# VISION_BRIDGE_PROXY_LISTEN=127.0.0.1:19100
# 上游 DeepSeek（含路径，例如 https://api.deepseek.com 或 https://api.deepseek.com/v1）；
# 未设置时 `vision-bridge codex setup` 会自动从 Codex 配置读取原 base_url。
# VISION_BRIDGE_PROXY_UPSTREAM=https://api.deepseek.com
# 单次请求图片上限（默认 10）
# VISION_BRIDGE_PROXY_MAX_IMAGES=10
```

- [ ] **Step 4: 更新 VERSION 与 CHANGELOG**

`VERSION` 内容改为 `0.4.0`（先 `Get-Content VERSION` 确认当前值）。

`CHANGELOG.md` 顶部追加：

```markdown
## 0.4.0

- 新增 Codex 本地视觉代理：纯文本模型（DeepSeek）可直接粘贴图片，按顺序编号
  「图1..图10」引用，`view_image` 工具图片同样改写。
- 新增 `vision-bridge codex setup|rollback|status`：自动改写 Codex provider
  base_url 指向本地代理，并在模型目录声明 image 输入；带备份与一键回滚。
- 新增 `VISION_BRIDGE_PROXY_LISTEN` / `VISION_BRIDGE_PROXY_UPSTREAM` /
  `VISION_BRIDGE_PROXY_MAX_IMAGES` 环境变量与启停脚本。
```

- [ ] **Step 5: 构建验证并提交**

Run: `npm run build && npm run typecheck && npm test`
Expected: 构建成功、类型检查通过、全部测试通过。

```bash
git add package.json .env.example VERSION CHANGELOG.md scripts/start-codex-proxy.bat scripts/stop-codex-proxy.bat
git commit -m "chore: 0.4.0 — Codex 代理启停脚本、bin、环境变量与变更日志"
```

---

### Task 8: 文档（README / QUICKSTART）

**Files:**
- Modify: `README.md`
- Modify: `QUICKSTART.md`

- [ ] **Step 1: README 新增 Codex 章节**

在 README「跨工具安装 Skill」之后追加：

```markdown
### Codex + 纯文本模型（DeepSeek）—— 直接粘贴图片

Codex 桌面端默认只允许把图片粘贴给声明了多模态输入的模型；切换到 DeepSeek 等
纯文本模型时粘贴会被拦截。用 vision-bridge 的本地视觉代理即可解除限制：

```bash
npm run build
node dist/cli.js codex setup
# 按提示重启 Codex，然后直接 Ctrl+V 粘贴图片（最多 10 张）
```

`codex setup` 会备份并把 `~/.codex/config.toml` 的 provider `base_url` 指向本地
代理（127.0.0.1:19100），同时在模型目录里声明 `image` 输入。粘贴的图片会被
按顺序改写为「图1..图10」的文字描述（复用 VISION_BRIDGE_* 视觉模型配置与缓存），
再交给 DeepSeek 推理；`view_image` 工具调用同样生效。

```bash
node dist/cli.js codex status     # 查看补丁与代理状态
node dist/cli.js codex rollback   # 一键还原配置（自动停止代理）
scripts\start-codex-proxy.bat     # 手动启动代理
scripts\stop-codex-proxy.bat      # 手动停止代理
```

> 视觉模型失败时该图会替换为占位文本，不影响正常文字聊天；单次请求最多 10 张图，
> 超过部分标记「超出单次上限」。
```

- [ ] **Step 2: QUICKSTART 追加一行**

在快速开始清单中追加：

```markdown
- Codex 纯文本模型（DeepSeek）粘贴图片：`node dist/cli.js codex setup` 后重启 Codex
```

- [ ] **Step 3: 全量验证并提交**

Run: `npm run build && npm run typecheck && npm test`
Expected: 全部通过。

```bash
git add README.md QUICKSTART.md
git commit -m "docs: Codex 本地视觉代理安装与使用说明"
```

---

## 验收标准

1. `npm test`、`npm run build`、`npm run typecheck` 全部通过。
2. `node dist/cli.js codex setup` 后：`config.toml` 的 `base_url` 指向
   `http://127.0.0.1:19100`（保留原路径前缀，如 `/v1`），`models.json` 中
   `deepseek-v4-flash` 的 `input_modalities` 含 `image`。
3. 重启 Codex 后可直接粘贴图片；一条消息内多张图按「图1..图10」顺序生成描述，
   用户说“图2 里的报错是什么”能正确指代；`view_image` 工具图片同样被改写。
4. `vision-bridge codex rollback` 恢复原配置与模型目录；代理停止。
