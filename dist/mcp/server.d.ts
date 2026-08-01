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
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { VisionBridgeConfig, VisionImage, VisionLLM } from '../types.js';
/** Read an image file from disk into a VisionImage (base64 data). */
export declare function imageToBase64(filePath: string): VisionImage;
export interface CreateVisionMcpServerOptions {
    /** LLM adapter (implements VisionLLM). If omitted, a default OpenAIVisionAdapter is used. */
    llm?: VisionLLM;
    /** VisionBridge config. visionCapabilitiesResolver may be auto-set from env. */
    config: VisionBridgeConfig;
    /** Transport to connect (e.g. InMemoryTransport for tests, StdioServerTransport for CLI). */
    transport?: Transport;
}
export interface VisionMcpServer {
    server: Server;
    /** Connect the server to its transport and start handling requests. */
    start: () => Promise<void>;
}
/**
 * Build a vision-bridge MCP server. The factory accepts an injectable LLM and
 * transport so tests can drive it without stdio or a real vision model.
 */
export declare function createVisionMcpServer(opts: CreateVisionMcpServerOptions): VisionMcpServer;
/**
 * CLI entrypoint: load .env, build config from env, start the stdio server.
 * Throws (and the process exits non-zero) when VISION_BRIDGE_API_KEY is unset.
 */
export declare function main(): Promise<void>;
//# sourceMappingURL=server.d.ts.map