/**
 * @ti-agent/vision-bridge/grounding — coordinate-grounding helpers.
 *
 * Pure functions migrated from the published @magic9983j/vision-bridge core.
 * Only the subset needed for coordinate grounding is kept here; marker parsing,
 * cache keys and content-text helpers already live in the local core (index/cache).
 *
 * Zero external dependencies.
 */
import type { VisionCapabilities } from '../types.js';
/**
 * Clamp + round a single coordinate to the normalized 0-1000 range.
 * Returns null for non-finite input.
 */
export declare function clampNorm(value: number): number | null;
/**
 * Normalize a confidence value to [0, 1]. Returns null for empty/invalid input.
 * Precision is preserved (no rounding), matching the published implementation.
 */
export declare function normalizeConfidence(value: unknown): number | null;
/**
 * Pick a primitive's string-valued field, falling back when the raw value is
 * not a non-empty string. Guards against a model returning a non-string
 * (e.g. 0 / false / object) where a mode label is expected.
 */
export declare function pickString(value: unknown, fallback: string): string;
/**
 * Format a structured-note section value.
 * - Returns the fallback string when the value is missing or empty.
 * - Joins array entries with "; ".
 */
export declare function safeSection(value: string | string[] | undefined, fallback?: string): string;
/**
 * Truncate text to a maximum length, appending a "[truncated]" marker.
 * 20 characters are reserved for the marker itself.
 */
export declare function truncate(text: string, max?: number): string;
/**
 * Tolerantly extract a JSON object from a model response.
 *
 * Three-stage fallback:
 *   1. direct parse of the trimmed text
 *   2. parse inside a ```json fenced block
 *   3. slice from the first "{" to the last "}" and parse
 * Returns null when no object can be parsed.
 */
export declare function extractJsonObject(text: string): Record<string, unknown> | null;
export type { VisionCapabilities };
//# sourceMappingURL=utils.d.ts.map