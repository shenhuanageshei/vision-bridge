/**
 * @ti-agent/vision-bridge — core VisionBridge class.
 *
 * Usage:
 *   import { VisionBridge } from '@ti-agent/vision-bridge'
 *   import { OpenAIVisionAdapter } from '@ti-agent/vision-bridge/adapters/openai'
 *
 *   const bridge = new VisionBridge({
 *     llm: new OpenAIVisionAdapter(),
 *     config: {
 *       visionModel: { provider: 'openai', model: 'gpt-4o', apiKey: 'sk-...' },
 *     },
 *   })
 *
 *   const result = await bridge.analyze({ images, userRequest: 'what is this?' })
 *   const { messages } = bridge.injectNotes(messages)
 */
import { VisionCache } from './cache.js';
import { basicPrompt, structuredPrompt, formatNote } from './prompts.js';
import { extractJsonObject, truncate } from './grounding/utils.js';
import { formatStructuredVisionNote, formatInvalidStructuredNote, } from './grounding/formatters.js';
import { VISION_CONTEXT_START, VISION_CONTEXT_END, DEFAULT_MAX_NOTE_CHARS, DEFAULT_MAX_IMAGES, DEFAULT_TIMEOUT_MS, } from './types.js';
// ─── Helpers ───
function normalize(text) {
    return String(text ?? '')
        .replace(/\[attached_image:\s*[^\]]+\]/g, '')
        .replace(/\s+/g, ' ').trim();
}
// ─── VisionBridge ───
export class VisionBridge {
    llm;
    cache;
    config;
    constructor(opts) {
        this.llm = opts.llm;
        this.config = opts.config;
        this.cache = opts.cache ?? new VisionCache({
            maxEntries: opts.config.cache?.maxEntries,
            persistPath: opts.config.cache?.persistPath,
        });
    }
    // ── Public API ──
    /**
     * Check whether a target model needs Vision Bridge.
     * @param modelInfo  { input: string[] } from the model definition.
     *                   `input` lists supported modalities (e.g. ["text"] or ["text","image"]).
     */
    needsBridge(modelInfo) {
        if (!modelInfo || !Array.isArray(modelInfo.input))
            return false;
        return !modelInfo.input.includes('image');
    }
    /**
     * Phase 1: Analyze images via the vision model.
     * Caches results; subsequent calls with identical image+request return cached notes.
     */
    async analyze(params) {
        const images = params.images.slice(0, this.config.maxImagesPerQuery ?? DEFAULT_MAX_IMAGES);
        const userRequest = normalize(params.userRequest);
        const modelSig = VisionCache.modelSignature(this.config.visionModel);
        const timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const maxChars = this.config.maxNoteChars ?? DEFAULT_MAX_NOTE_CHARS;
        const notes = [];
        const cacheHit = [];
        for (const img of images) {
            const cacheKey = VisionCache.analysisKey({
                mimeType: img.mimeType, imageData: img.data, userRequest, modelSignature: modelSig,
            });
            const cached = this.cache.getAnalysis(cacheKey);
            if (cached) {
                notes.push(cached);
                cacheHit.push(true);
                continue;
            }
            cacheHit.push(false);
            try {
                const note = await this._analyze(img, userRequest, timeoutMs, maxChars);
                this.cache.setAnalysis(cacheKey, note);
                if (img.path)
                    this.cache.setNote(img.path, note);
                notes.push(note);
            }
            catch (err) {
                notes.push({
                    note: `image_overview: analysis failed — ${err instanceof Error ? err.message : String(err)}\nvisible_text: none\nobjects_and_layout: none\ncharts_or_data: none\nuser_request: ${userRequest}\nuser_request_answer: vision model unavailable\nevidence: none\nuncertainty: analysis error`,
                    modelUsed: this.config.visionModel.model,
                });
            }
        }
        return { notes, cacheHit };
    }
    /**
     * Phase 2: Inject cached vision notes into user messages.
     * Scans for [attached_image: path] markers and prepends <image-description> blocks.
     */
    injectNotes(messages) {
        if (!Array.isArray(messages))
            return { messages, injected: 0 };
        let injected = 0;
        const next = messages.map(msg => {
            if (!msg?.content || msg.role !== 'user')
                return msg;
            if (msg.content.includes(VISION_CONTEXT_START))
                return msg;
            const paths = this._extractPaths(msg.content);
            if (!paths.length)
                return msg;
            const hits = paths
                .map(p => this.cache.getNote(p))
                .filter(Boolean);
            if (!hits.length)
                return msg;
            const block = `${VISION_CONTEXT_START}\n${hits.map((n, i) => `image_${i + 1}: ${n.note}`).join('\n\n')}\n${VISION_CONTEXT_END}\n\n`;
            injected += hits.length;
            return { ...msg, content: `${block}${msg.content}` };
        });
        return { messages: injected ? next : messages, injected };
    }
    /** Cache statistics. */
    stats() { return this.cache.stats(); }
    // ── Private ──
    async _analyze(img, userRequest, timeoutMs, maxChars) {
        const m = this.config.visionModel;
        const modelId = m.model;
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), timeoutMs);
        try {
            // Resolve optional coordinate-grounding capabilities for this model.
            const capabilities = this.config.visionCapabilitiesResolver?.(m) ?? null;
            if (capabilities) {
                // Structured JSON + coordinates branch: request one JSON object whose
                // primitive shape matches the model's outputFormat, then render the
                // note (with a <visual-primitives> block). JSON-parse failure keeps
                // the raw text via formatInvalidStructuredNote.
                const jsonText = await this.llm.complete([{ role: 'user', content: [
                            { type: 'text', text: structuredPrompt(userRequest, capabilities) },
                            { type: 'image', mimeType: img.mimeType, data: img.data },
                        ] }], { model: modelId, apiKey: m.apiKey, baseURL: m.baseURL, maxTokens: m.maxTokens ?? 1100, timeoutMs, signal: ctrl.signal });
                const parsed = extractJsonObject(jsonText);
                const note = parsed
                    ? formatStructuredVisionNote(parsed, capabilities)
                    : formatInvalidStructuredNote(jsonText);
                return { note: truncate(note, maxChars), modelUsed: modelId };
            }
            // Plain-text branch: structured attempt (formatNote now keeps any
            // primitives the model happens to return) → basic fallback.
            const jsonText = await this.llm.complete([{ role: 'user', content: [
                        { type: 'text', text: structuredPrompt(userRequest) },
                        { type: 'image', mimeType: img.mimeType, data: img.data },
                    ] }], { model: modelId, apiKey: m.apiKey, baseURL: m.baseURL, maxTokens: m.maxTokens ?? 1100, timeoutMs, signal: ctrl.signal });
            const parsed = extractJsonObject(jsonText);
            if (parsed)
                return { note: truncate(formatNote(parsed), maxChars), modelUsed: modelId };
            // Basic fallback
            const text = await this.llm.complete([{ role: 'user', content: [
                        { type: 'text', text: basicPrompt(userRequest) },
                        { type: 'image', mimeType: img.mimeType, data: img.data },
                    ] }], { model: modelId, apiKey: m.apiKey, baseURL: m.baseURL, maxTokens: 900, timeoutMs, signal: ctrl.signal });
            return { note: truncate(text, maxChars), modelUsed: modelId };
        }
        finally {
            clearTimeout(t);
        }
    }
    _extractPaths(text) {
        const paths = [];
        const re = /\[attached_image:\s*([^\]]+)\]/g;
        let m;
        while ((m = re.exec(text)))
            paths.push(m[1].trim());
        return paths;
    }
}
//# sourceMappingURL=index.js.map