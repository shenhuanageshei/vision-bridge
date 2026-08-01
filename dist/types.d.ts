/**
 * @ti-agent/vision-bridge — type definitions.
 *
 * Zero external dependencies. These types are the public API surface.
 */
export interface VisionImage {
    mimeType: string;
    data: string;
    path?: string;
}
export interface VisionAnalysis {
    note: string;
    modelUsed: string;
}
/**
 * Coordinate-grounding capabilities of a vision model.
 *
 * When `visionCapabilitiesResolver` (in the config) returns a non-null
 * VisionCapabilities for the active model, the bridge switches to the
 * structured (JSON + coordinates) analysis branch; otherwise it uses the
 * plain-text branch.
 *
 * CRITICAL: outputFormat 'gemini' emits box_2d in native [ymin, xmin, ymax,
 * xmax] order, so it MUST be paired with boxOrder 'yxyx'. 'qwen' uses xyxy
 * and pairs with boxOrder 'xyxy'. Without the matching boxOrder the axes are
 * silently swapped during normalization.
 */
export interface VisionCapabilities {
    /** Emit/accept bounding boxes (default true) */
    boxes?: boolean;
    /** Emit/accept point primitives (default false) */
    points?: boolean;
    /** Coordinate order of the model's box output (default 'xyxy') */
    boxOrder?: 'xyxy' | 'yxyx';
    /** Per-model JSON shape (default 'hanako') */
    outputFormat?: 'qwen' | 'gemini' | 'anchor' | 'hanako';
    /** Grounding label written into the <visual-primitives> block (default 'native') */
    groundingMode?: string;
}
/**
 * Decide whether/how to ground a given vision model. Return null to use the
 * plain-text branch. The argument mirrors the configured visionModel fields.
 */
export type VisionCapabilitiesResolver = (model: {
    provider?: string;
    model?: string;
}) => VisionCapabilities | null;
/** A normalized visual primitive (box or point with 0-1000 coordinates). */
export interface VisionPrimitive {
    id: string;
    type: 'box' | 'point';
    ref: string;
    box?: number[];
    point?: number[];
    confidence: number | null;
    grounding: string;
}
/** Raw structured-analysis payload returned by a vision model. */
export interface StructuredAnalysis {
    image_overview?: string;
    visible_text?: string | string[];
    objects_and_layout?: string;
    charts_or_data?: string;
    user_request?: string;
    user_request_answer?: string;
    evidence?: string;
    uncertainty?: string;
    visual_primitives?: Record<string, unknown>[];
    visual_anchors?: Record<string, unknown>[];
    anchors?: Record<string, unknown>[];
}
export interface VisionBridgeConfig {
    /** Visual model to use for analysis */
    visionModel: {
        provider: string;
        model: string;
        apiKey?: string;
        baseURL?: string;
        maxTokens?: number;
    };
    /**
     * Optional coordinate-grounding resolver. When it returns a non-null
     * VisionCapabilities for the active model, analyze() switches to the
     * structured (JSON + coordinates) branch. Default (unset) → plain text.
     */
    visionCapabilitiesResolver?: VisionCapabilitiesResolver;
    /** Max characters in the generated description (default 3200) */
    maxNoteChars?: number;
    /** Max images per analysis call (default 5) */
    maxImagesPerQuery?: number;
    /** Timeout per vision model call in ms (default 120000) */
    timeoutMs?: number;
    /** Cache settings */
    cache?: {
        maxEntries?: number;
        /** Absolute path to a directory for on-disk persistence */
        persistPath?: string;
    };
}
export interface VisionMessage {
    role: 'user';
    content: Array<{
        type: 'text';
        text: string;
    } | {
        type: 'image';
        mimeType: string;
        data: string;
    }>;
}
/**
 * The VisionBridge needs exactly one thing from the outside world:
 * the ability to call a vision-capable model and get text back.
 *
 * Each integration target (ti-agent, Claude Code, OpenCode, etc.)
 * implements this interface using its own LLM stack.
 */
export interface VisionLLM {
    complete(messages: VisionMessage[], options: VisionLLMOptions): Promise<string>;
}
export interface VisionLLMOptions {
    model: string;
    apiKey?: string;
    baseURL?: string;
    maxTokens?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
}
export declare const DEFAULT_MAX_NOTE_CHARS = 3200;
export declare const DEFAULT_MAX_IMAGES = 5;
export declare const DEFAULT_MAX_CACHE = 256;
export declare const DEFAULT_TIMEOUT_MS = 120000;
export declare const VISION_CONTEXT_START = "<image-description>";
export declare const VISION_CONTEXT_END = "</image-description>";
/** Start of the coordinate-grounding block embedded inside a vision note. */
export declare const VISUAL_PRIMITIVES_START = "<visual-primitives";
/** End of the coordinate-grounding block embedded inside a vision note. */
export declare const VISUAL_PRIMITIVES_END = "</visual-primitives>";
//# sourceMappingURL=types.d.ts.map