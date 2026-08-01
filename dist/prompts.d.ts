/**
 * @ti-agent/vision-bridge — prompt templates.
 *
 * Pure functions, no side effects, no dependencies.
 */
import type { VisionCapabilities } from './types.js';
export declare function basicPrompt(userRequest: string): string;
/**
 * Structured prompt that asks the vision model for one JSON object. The
 * embedded `visual_primitives` example shape is selected by capabilities.
 *
 * Accepts either:
 *   - a VisionCapabilities object (preferred), where outputFormat selects the
 *     qwen / gemini / anchor / hanako JSON shape, OR
 *   - the legacy `{ boxes, points, boxOrder }` sugar (boxes/points are mapped
 *     onto the capability flags), for backward compatibility.
 *
 * NOTE: gemini outputFormat MUST be paired with boxOrder 'yxyx'.
 */
export declare function structuredPrompt(userRequest: string, opts?: VisionCapabilities | {
    boxes?: boolean;
    points?: boolean;
    boxOrder?: string;
}): string;
/**
 * Render a structured-analysis JSON payload into a note. When the payload
 * contains visual primitives (visual_primitives / visual_anchors / anchors),
 * they are normalized and appended as a `<visual-primitives>` block — this
 * fixes the original behavior where coordinates were requested but dropped.
 */
export declare function formatNote(analysis: Record<string, unknown>, capabilities?: VisionCapabilities): string;
export declare function formatErrorNote(raw: string, userRequest: string): string;
//# sourceMappingURL=prompts.d.ts.map