/**
 * @ti-agent/vision-bridge — image file loading helpers.
 *
 * SDK-free module shared by the MCP server and the CLI. Kept separate from
 * mcp/server.ts so the CLI does not drag in @modelcontextprotocol/sdk
 * (an optional peer dependency) just to read an image file.
 */
import type { VisionImage } from './types.js';
/** Read an image file from disk into a VisionImage (base64 data). */
export declare function imageToBase64(filePath: string): VisionImage;
//# sourceMappingURL=image.d.ts.map