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
/** Label for the box-coordinate order shown in the prompt. */
export function primitiveBoxOrderLabel(visionCapabilities) {
    return visionCapabilities?.boxOrder === 'yxyx'
        ? '[ymin, xmin, ymax, xmax]'
        : '[x1, y1, x2, y2]';
}
/**
 * Returns a 3-element array: [example-property-line, closing ']', explanation].
 * The caller splices the first two into the JSON template and appends the third
 * as the model-specific instruction.
 */
export function primitivePromptShape(visionCapabilities) {
    const format = visionCapabilities?.outputFormat || 'hanako';
    if (format === 'gemini') {
        return [
            '  "visual_primitives": [\n    {"id":"v1","type":"box","label":"short label","box_2d":[0,0,0,0],"confidence":0.0}',
            '  ]',
            'For Gemini-family models, use box_2d with the native [ymin, xmin, ymax, xmax] order normalized to 0-1000.',
        ];
    }
    if (format === 'qwen') {
        return [
            '  "visual_primitives": [\n    {"id":"v1","label":"short label","bbox_2d":[0,0,0,0],"point_2d":[0,0],"confidence":0.0}',
            '  ]',
            'For Qwen-family models, use bbox_2d as [x1, y1, x2, y2] and point_2d as [x, y], normalized to 0-1000.',
        ];
    }
    if (format === 'anchor') {
        return [
            '  "visual_anchors": [\n    {"id":"v1","label":"short label","role":"button|text|object|region","center":[0,0],"box":[0,0,0,0],"confidence":0.0}',
            '  ]',
            'For computer-use style models, prefer visual_anchors with center [x, y] for clickable or salient targets, plus box [x1, y1, x2, y2] when visible.',
        ];
    }
    return [
        '  "visual_primitives": [\n    {"id":"v1","type":"box","ref":"short label","box":[0,0,0,0],"confidence":0.0}',
        '  ]',
        `For boxes, output the box array as ${primitiveBoxOrderLabel(visionCapabilities)} normalized to 0-1000.`,
    ];
}
//# sourceMappingURL=prompts-shape.js.map