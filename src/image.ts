/**
 * @ti-agent/vision-bridge — image file loading helpers.
 *
 * SDK-free module shared by the MCP server and the CLI. Kept separate from
 * mcp/server.ts so the CLI does not drag in @modelcontextprotocol/sdk
 * (an optional peer dependency) just to read an image file.
 */

import { readFileSync, existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'
import type { VisionImage } from './types.js'

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
}

/** Read an image file from disk into a VisionImage (base64 data). */
export function imageToBase64(filePath: string): VisionImage {
  const resolved = isAbsolute(filePath) ? filePath : resolve(process.cwd(), filePath)
  if (!existsSync(resolved)) {
    throw new Error(`Image file not found: ${resolved}`)
  }
  const ext = resolved.split('.').pop()?.toLowerCase() ?? ''
  const mimeType = MIME_BY_EXT[ext] ?? 'image/png'
  const data = readFileSync(resolved).toString('base64')
  return { mimeType, data, path: resolved }
}
