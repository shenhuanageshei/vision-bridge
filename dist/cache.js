/**
 * @ti-agent/vision-bridge — LRU cache with optional disk persistence.
 *
 * Two-layer:
 *   Layer 1 (analysisByKey): SHA-256(image+request+model) → VisionAnalysis
 *   Layer 2 (noteByPath): imagePath → VisionAnalysis
 *
 * Disk persistence is opt-in: pass persistPath to the constructor.
 */
import { createHash } from 'crypto';
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'fs';
import { join } from 'path';
import { DEFAULT_MAX_CACHE } from './types.js';
export class VisionCache {
    analysis = new Map();
    notes = new Map();
    persistPath;
    maxEntries;
    _hits = 0;
    _misses = 0;
    constructor(opts) {
        this.maxEntries = opts?.maxEntries ?? DEFAULT_MAX_CACHE;
        this.persistPath = opts?.persistPath;
        if (this.persistPath) {
            mkdirSync(this.persistPath, { recursive: true });
            this._loadDisk();
        }
    }
    // ── Layer 1: content-addressed ──
    getAnalysis(key) {
        const e = this.analysis.get(key);
        if (e) {
            e.lastUsedAt = Date.now();
            this._hits++;
            return e.note;
        }
        this._misses++;
        return null;
    }
    setAnalysis(key, note) {
        this.analysis.set(key, { note, key, createdAt: Date.now(), lastUsedAt: Date.now() });
        this._trim(this.analysis);
        this._persist(key, note);
    }
    // ── Layer 2: path-addressed ──
    getNote(imagePath) {
        const e = this.notes.get(imagePath);
        if (e) {
            e.lastUsedAt = Date.now();
            this._hits++;
            return e.note;
        }
        this._misses++;
        return null;
    }
    setNote(imagePath, note) {
        this.notes.set(imagePath, { note, key: imagePath, createdAt: Date.now(), lastUsedAt: Date.now() });
        this._trim(this.notes);
    }
    // ── Key derivation (static, no state) ──
    static analysisKey(opts) {
        const h = createHash('sha256');
        h.update(opts.mimeType);
        h.update('\0');
        h.update(opts.imageData);
        h.update('\0');
        h.update(opts.userRequest);
        h.update('\0');
        h.update(opts.modelSignature);
        return h.digest('hex');
    }
    static modelSignature(model) {
        return `${model.provider ?? ''}/${model.model ?? ''}`;
    }
    // ── Stats ──
    stats() {
        return { size: this.analysis.size + this.notes.size, hits: this._hits, misses: this._misses };
    }
    clear() {
        this.analysis.clear();
        this.notes.clear();
        this._hits = 0;
        this._misses = 0;
    }
    // ── Private ──
    _trim(map) {
        if (map.size <= this.maxEntries)
            return;
        const sorted = [...map.entries()].sort((a, b) => (a[1].lastUsedAt ?? 0) - (b[1].lastUsedAt ?? 0));
        for (const [k] of sorted.slice(0, map.size - this.maxEntries))
            map.delete(k);
    }
    _persist(key, note) {
        if (!this.persistPath)
            return;
        try {
            const file = join(this.persistPath, `${key.slice(0, 16)}.json`);
            writeFileSync(file, JSON.stringify({ key, note, savedAt: Date.now() }) + '\n', 'utf-8');
        }
        catch { /* best-effort */ }
    }
    _loadDisk() {
        if (!this.persistPath)
            return;
        try {
            const now = Date.now();
            const maxAge = 7 * 24 * 60 * 60 * 1000;
            for (const f of readdirSync(this.persistPath).filter((x) => x.endsWith('.json'))) {
                try {
                    const d = JSON.parse(readFileSync(join(this.persistPath, f), 'utf-8'));
                    if (d?.note && d?.key && d?.savedAt && now - d.savedAt < maxAge) {
                        this.analysis.set(d.key, { note: d.note, key: d.key, createdAt: d.savedAt, lastUsedAt: now });
                    }
                    else {
                        unlinkSync(join(this.persistPath, f));
                    }
                }
                catch { /* skip corrupt */ }
            }
        }
        catch { /* skip unreadable dir */ }
    }
}
//# sourceMappingURL=cache.js.map