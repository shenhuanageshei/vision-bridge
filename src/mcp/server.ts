/**
 * @ti-agent/vision-bridge/mcp — MCP server exposing the VisionBridge as tools.
 *
 * Two tools:
 *   - describe_image(image_path, prompt?)        — describe an image file
 *   - analyze_screenshot(image_path, question)   — answer a question about an image
 *
 * Uses the low-level `Server` + `setRequestHandler` API (NOT McpServer) to
 * avoid the McpServer zod v3/v4 conflict already worked around elsewhere in
 * this repo. Tool input schemas are raw JSON schemas.
 *
 * The server imports `@modelcontextprotocol/sdk`, which is declared as an
 * optional peer dependency — only consumers that `import '@ti-agent/vision-bridge/mcp'`
 * need it installed. The core library stays zero-runtime-dependency.
 *
 * @modelcontextprotocol/sdk must be installed to use this module.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  ListToolsRequestSchema,
  CallToolRequestSchema,
  type ServerResult,
} from '@modelcontextprotocol/sdk/types.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { readFileSync, existsSync } from 'node:fs'
import { isAbsolute, resolve } from 'node:path'

import { VisionBridge } from '../index.js'
import { OpenAIVisionAdapter } from '../adapters/openai.js'
import type {
  VisionBridgeConfig,
  VisionCapabilities,
  VisionImage,
  VisionLLM,
} from '../types.js'
import { loadEnvFile, getVisionConfigFromEnv } from './env.js'

const SERVER_NAME = 'vision-bridge-mcp'
const SERVER_VERSION = '0.2.0'

// ─── Tool definitions ───

interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

const TOOLS: ToolDef[] = [
  {
    name: 'describe_image',
    description:
      'Describe an image using a vision model. Accepts a file path to an image file (PNG, JPG, WebP, GIF). Returns a text description.',
    inputSchema: {
      type: 'object',
      properties: {
        image_path: { type: 'string', description: 'Absolute or relative path to the image file' },
        prompt: {
          type: 'string',
          description: 'Optional prompt to guide the description (default: "Describe this image in detail")',
        },
      },
      required: ['image_path'],
    },
  },
  {
    name: 'analyze_screenshot',
    description:
      'Analyze a screenshot or UI image with a specific question or task. Useful for asking questions about what is visible in an image.',
    inputSchema: {
      type: 'object',
      properties: {
        image_path: { type: 'string', description: 'Absolute or relative path to the image file' },
        question: { type: 'string', description: 'The question or task related to the image' },
      },
      required: ['image_path', 'question'],
    },
  },
]

// ─── Image loading ───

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

// ─── Server factory ───

export interface CreateVisionMcpServerOptions {
  /** LLM adapter (implements VisionLLM). If omitted, a default OpenAIVisionAdapter is used. */
  llm?: VisionLLM
  /** VisionBridge config. visionCapabilitiesResolver may be auto-set from env. */
  config: VisionBridgeConfig
  /** Transport to connect (e.g. InMemoryTransport for tests, StdioServerTransport for CLI). */
  transport?: Transport
}

export interface VisionMcpServer {
  server: Server
  /** Connect the server to its transport and start handling requests. */
  start: () => Promise<void>
}

/**
 * Build a vision-bridge MCP server. The factory accepts an injectable LLM and
 * transport so tests can drive it without stdio or a real vision model.
 */
export function createVisionMcpServer(
  opts: CreateVisionMcpServerOptions,
): VisionMcpServer {
  const llm = opts.llm ?? new OpenAIVisionAdapter()
  const bridge = new VisionBridge({ llm, config: opts.config })

  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: TOOLS.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
  }))

  server.setRequestHandler(CallToolRequestSchema, async (req): Promise<ServerResult> => {
    const toolName = req.params.name
    const args = (req.params.arguments ?? {}) as Record<string, unknown>
    try {
      if (toolName === 'describe_image') {
        const text = await handleDescribe(bridge, args)
        return { content: [{ type: 'text', text }] }
      }
      if (toolName === 'analyze_screenshot') {
        const text = await handleAnalyze(bridge, args)
        return { content: [{ type: 'text', text }] }
      }
      return { content: [{ type: 'text', text: `Unknown tool: ${toolName}` }], isError: true }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      return { content: [{ type: 'text', text: `Error calling tool ${toolName}: ${msg}` }], isError: true }
    }
  })

  return {
    server,
    async start() {
      if (opts.transport) {
        await server.connect(opts.transport)
      } else {
        await server.connect(new StdioServerTransport())
      }
    },
  }
}

// ─── Tool handlers ───

async function handleDescribe(
  bridge: VisionBridge,
  args: Record<string, unknown>,
): Promise<string> {
  const imagePath = String(args.image_path ?? '')
  const prompt = args.prompt ? String(args.prompt) : 'Describe this image in detail'
  return runAnalyze(bridge, imagePath, prompt)
}

async function handleAnalyze(
  bridge: VisionBridge,
  args: Record<string, unknown>,
): Promise<string> {
  const imagePath = String(args.image_path ?? '')
  const question = String(args.question ?? '')
  if (!question) throw new Error('question is required for analyze_screenshot')
  return runAnalyze(bridge, imagePath, question)
}

async function runAnalyze(
  bridge: VisionBridge,
  imagePath: string,
  userRequest: string,
): Promise<string> {
  if (!imagePath) throw new Error('image_path is required')
  const img = imageToBase64(imagePath)
  const result = await bridge.analyze({ images: [img], userRequest })
  return result.notes[0]?.note ?? 'Image analysis returned no description.'
}

// ─── stdio entrypoint ───

/**
 * CLI entrypoint: load .env, build config from env, start the stdio server.
 * Throws (and the process exits non-zero) when VISION_BRIDGE_API_KEY is unset.
 */
export async function main(): Promise<void> {
  loadEnvFile()
  const env = getVisionConfigFromEnv()

  const config: VisionBridgeConfig = {
    visionModel: {
      provider: 'openai-compatible',
      model: env.model,
      apiKey: env.apiKey,
      baseURL: env.baseURL,
    },
  }
  if (env.capabilities) {
    const caps: VisionCapabilities = env.capabilities
    config.visionCapabilitiesResolver = () => caps
  }

  const mcp = createVisionMcpServer({ config })
  await mcp.start()
}

// Auto-start ONLY when this file is the Node entry point (node dist/mcp/server.js).
// Comparing resolved URLs avoids false positives where an unrelated consumer entry
// happens to be named server.js / server.mjs and imports this module.
import { pathToFileURL } from 'node:url'
const isDirectRun =
  typeof process !== 'undefined' &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  main().catch(err => {
    console.error(`[${SERVER_NAME}] fatal: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  })
}
