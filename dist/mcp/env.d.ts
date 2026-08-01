/**
 * @ti-agent/vision-bridge/mcp/env — lightweight .env loader + vision config.
 *
 * Zero dependencies. Reads `KEY=VALUE` lines from `process.cwd()/.env` and
 * merges them under the existing `process.env` (env vars always win, so
 * Claude Code's injected `env` field takes precedence over a local .env file).
 *
 * We deliberately do NOT read `__dirname`/`import.meta.url`: the compiled
 * server lives in `dist/mcp/`, which is not where a user keeps their .env.
 */
import type { VisionCapabilities } from '../types.js';
export interface VisionEnvConfig {
    apiKey: string;
    baseURL: string;
    model: string;
    capabilities: VisionCapabilities | null;
}
/**
 * Parse a `.env` file into a key/value map. Lines without `=` or starting
 * with `#` are ignored. Surrounding quotes are stripped.
 */
export declare function parseEnvFile(content: string): Record<string, string>;
/**
 * Load `.env` from `cwd` (or an explicit path) into `process.env` without
 * overriding existing values. Returns the parsed map.
 */
export declare function loadEnvFile(filePath?: string): Record<string, string>;
/**
 * Assemble the vision config from environment variables. `loadEnvFile` should
 * be called first so `.env` values are visible. Throws when the API key is
 * missing.
 *
 * gemini outputFormat auto-sets boxOrder 'yxyx' (its native box_2d order) when
 * the user did not specify one explicitly — this avoids the silent axis-swap
 * footgun documented in VisionCapabilities.
 */
export declare function getVisionConfigFromEnv(): VisionEnvConfig;
//# sourceMappingURL=env.d.ts.map