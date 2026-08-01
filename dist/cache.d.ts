/**
 * @ti-agent/vision-bridge — LRU cache with optional disk persistence.
 *
 * Two-layer:
 *   Layer 1 (analysisByKey): SHA-256(image+request+model) → VisionAnalysis
 *   Layer 2 (noteByPath): imagePath → VisionAnalysis
 *
 * Disk persistence is opt-in: pass persistPath to the constructor.
 */
import type { VisionAnalysis } from './types.js';
export declare class VisionCache {
    private analysis;
    private notes;
    private persistPath?;
    private maxEntries;
    private _hits;
    private _misses;
    constructor(opts?: {
        maxEntries?: number;
        persistPath?: string;
    });
    getAnalysis(key: string): VisionAnalysis | null;
    setAnalysis(key: string, note: VisionAnalysis): void;
    getNote(imagePath: string): VisionAnalysis | null;
    setNote(imagePath: string, note: VisionAnalysis): void;
    static analysisKey(opts: {
        mimeType: string;
        imageData: string;
        userRequest: string;
        modelSignature: string;
    }): string;
    static modelSignature(model: {
        provider?: string;
        model?: string;
    }): string;
    stats(): {
        size: number;
        hits: number;
        misses: number;
    };
    clear(): void;
    private _trim;
    private _persist;
    private _loadDisk;
}
//# sourceMappingURL=cache.d.ts.map