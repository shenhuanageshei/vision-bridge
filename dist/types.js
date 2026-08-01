/**
 * @ti-agent/vision-bridge — type definitions.
 *
 * Zero external dependencies. These types are the public API surface.
 */
// ─── Constants ───
export const DEFAULT_MAX_NOTE_CHARS = 3200;
export const DEFAULT_MAX_IMAGES = 5;
export const DEFAULT_MAX_CACHE = 256;
export const DEFAULT_TIMEOUT_MS = 120_000;
export const VISION_CONTEXT_START = '<image-description>';
export const VISION_CONTEXT_END = '</image-description>';
/** Start of the coordinate-grounding block embedded inside a vision note. */
export const VISUAL_PRIMITIVES_START = '<visual-primitives';
/** End of the coordinate-grounding block embedded inside a vision note. */
export const VISUAL_PRIMITIVES_END = '</visual-primitives>';
//# sourceMappingURL=types.js.map