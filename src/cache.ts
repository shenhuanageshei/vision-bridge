/**
 * @ti-agent/vision-bridge — LRU cache with optional disk persistence.
 *
 * Two-layer:
 *   Layer 1 (analysisByKey): SHA-256(image+request+model) → VisionAnalysis
 *   Layer 2 (noteByPath): imagePath → VisionAnalysis
 *
 * Disk persistence is opt-in: pass persistPath to the constructor.
 */

import { createHash } from 'crypto'
import { mkdirSync, readFileSync, writeFileSync, unlinkSync, readdirSync } from 'fs'
import { join } from 'path'
import type { VisionAnalysis } from './types.js'
import { DEFAULT_MAX_CACHE } from './types.js'

interface CacheEntry {
  note: VisionAnalysis
  key: string
  createdAt: number
  lastUsedAt: number
}

export class VisionCache {
  private analysis = new Map<string, CacheEntry>()
  private notes = new Map<string, CacheEntry>()
  private persistPath?: string
  private maxEntries: number
  private _hits = 0
  private _misses = 0

  constructor(opts?: { maxEntries?: number; persistPath?: string }) {
    this.maxEntries = opts?.maxEntries ?? DEFAULT_MAX_CACHE
    this.persistPath = opts?.persistPath
    if (this.persistPath) {
      mkdirSync(this.persistPath, { recursive: true })
      this._loadDisk()
    }
  }

  // ── Layer 1: content-addressed ──

  getAnalysis(key: string): VisionAnalysis | null {
    const e = this.analysis.get(key)
    if (e) { e.lastUsedAt = Date.now(); this._hits++; return e.note }
    this._misses++
    return null
  }

  setAnalysis(key: string, note: VisionAnalysis): void {
    this.analysis.set(key, { note, key, createdAt: Date.now(), lastUsedAt: Date.now() })
    this._trim(this.analysis)
    this._persist(key, note)
  }

  // ── Layer 2: path-addressed ──

  getNote(imagePath: string): VisionAnalysis | null {
    const e = this.notes.get(imagePath)
    if (e) { e.lastUsedAt = Date.now(); this._hits++; return e.note }
    this._misses++
    return null
  }

  setNote(imagePath: string, note: VisionAnalysis): void {
    this.notes.set(imagePath, { note, key: imagePath, createdAt: Date.now(), lastUsedAt: Date.now() })
    this._trim(this.notes)
  }

  // ── Key derivation (static, no state) ──

  static analysisKey(opts: {
    mimeType: string; imageData: string; userRequest: string; modelSignature: string
  }): string {
    const h = createHash('sha256')
    h.update(opts.mimeType); h.update('\0')
    h.update(opts.imageData); h.update('\0')
    h.update(opts.userRequest); h.update('\0')
    h.update(opts.modelSignature)
    return h.digest('hex')
  }

  static modelSignature(model: { provider?: string; model?: string }): string {
    return `${model.provider ?? ''}/${model.model ?? ''}`
  }

  // ── Stats ──

  stats(): { size: number; hits: number; misses: number } {
    return { size: this.analysis.size + this.notes.size, hits: this._hits, misses: this._misses }
  }

  clear(): void {
    this.analysis.clear()
    this.notes.clear()
    this._hits = 0; this._misses = 0
  }

  // ── Private ──

  private _trim(map: Map<string, CacheEntry>): void {
    if (map.size <= this.maxEntries) return
    const sorted = [...map.entries()].sort((a, b) => (a[1].lastUsedAt ?? 0) - (b[1].lastUsedAt ?? 0))
    for (const [k] of sorted.slice(0, map.size - this.maxEntries)) map.delete(k)
  }

  private _persist(key: string, note: VisionAnalysis): void {
    if (!this.persistPath) return
    try {
      const file = join(this.persistPath, `${key.slice(0, 16)}.json`)
      writeFileSync(file, JSON.stringify({ key, note, savedAt: Date.now() }) + '\n', 'utf-8')
    } catch { /* best-effort */ }
  }

  private _loadDisk(): void {
    if (!this.persistPath) return
    try {
      const now = Date.now()
      const maxAge = 7 * 24 * 60 * 60 * 1000
      for (const f of readdirSync(this.persistPath).filter((x: string) => x.endsWith('.json'))) {
        try {
          const d = JSON.parse(readFileSync(join(this.persistPath, f), 'utf-8'))
          if (d?.note && d?.key && d?.savedAt && now - d.savedAt < maxAge) {
            this.analysis.set(d.key, { note: d.note, key: d.key, createdAt: d.savedAt, lastUsedAt: now })
          } else {
            unlinkSync(join(this.persistPath, f))
          }
        } catch { /* skip corrupt */ }
      }
    } catch { /* skip unreadable dir */ }
  }
}
