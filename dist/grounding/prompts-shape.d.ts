/**
 * @ti-agent/vision-bridge/grounding/prompts-shape — select the JSON example shape
 * embedded in the structured prompt, based on the vision model's outputFormat.
 *
 * Migrated from the published @magic9983j/vision-bridge core/prompts.ts.
 *
 * CRITICAL: gemini outputFormat emits box_2d in native [ymin, xmin, ymax, xmax]
 * order. It MUST be paired with capabilities.boxOrder === 'yxyx' so normalizeBox
 * reorders the axes. qwen uses bbox_2d as xyxy and pairs with boxOrder 'xyxy'.
 */
import type { VisionCapabilities } from '../types.js';
/** Label for the box-coordinate order shown in the prompt. */
export declare function primitiveBoxOrderLabel(visionCapabilities?: VisionCapabilities): string;
/**
 * Returns a 3-element array: [example-property-line, closing ']', explanation].
 * The caller splices the first two into the JSON template and appends the third
 * as the model-specific instruction.
 */
export declare function primitivePromptShape(visionCapabilities?: VisionCapabilities): string[];
//# sourceMappingURL=prompts-shape.d.ts.map