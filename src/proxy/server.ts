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
    // 动态导入：避免测试加载 server.js 时依赖尚未创建的 runtime.js。
    import('./runtime.js')
      .then(({ stopProxy }) => stopProxy())
      .then(r => { console.error(`vision-bridge proxy ${r.status}`) })
      .catch(err => { console.error(String(err)); process.exitCode = 1 })
  } else {
    main().catch(err => {
      console.error(`[vision-bridge-proxy] fatal: ${err instanceof Error ? err.message : String(err)}`)
      process.exit(1)
    })
  }
}
