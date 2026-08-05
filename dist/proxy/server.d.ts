#!/usr/bin/env node
/**
 * vision-bridge local vision proxy.
 *
 * Listens on 127.0.0.1:19100 (override with VISION_BRIDGE_PROXY_LISTEN),
 * rewrites image content parts to text descriptions, forwards the request to
 * the upstream (VISION_BRIDGE_PROXY_UPSTREAM), and relays the response
 * (including SSE) as-is.
 *
 * Usage:
 *   node dist/proxy/server.js        # start the proxy
 *   node dist/proxy/server.js --stop # stop the proxy
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { VisionBridge } from '../index.js';
export interface ProxyServerOptions {
    upstream: string;
    maxImages?: number;
    maxImageBytes?: number;
    bridge?: VisionBridge;
}
export declare function createProxyServer(opts: ProxyServerOptions): import("http").Server<typeof IncomingMessage, typeof ServerResponse>;
export declare function main(): Promise<void>;
//# sourceMappingURL=server.d.ts.map