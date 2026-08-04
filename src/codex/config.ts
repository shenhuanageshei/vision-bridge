/**
 * vision-bridge Codex 配置补丁。
 *
 * 改写 ~/.codex/config.toml 中 active provider 的 base_url 指向本地代理，
 * 并在模型目录（model_catalog_json）里声明 image 输入；带备份与一键回滚。
 */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

export interface CodexModelConfig {
  model: string
  modelProvider: string
  baseUrl: string
  wireApi: string
  catalogPath: string | null
}

export interface CodexPatchState {
  version: string
  configPath: string
  catalogPath: string | null
  backupDir: string
  provider: string
  model: string
  upstream: string
  proxyBaseUrl: string
  patchedAt: string
}

const KEY_RE = /^\s*([A-Za-z0-9_.-]+)\s*=\s*"([^"]*)"\s*$/
const SECTION_RE = /^\[(.+)]\s*$/
export const PROXY_VERSION = '0.4.0'

export class CodexConfigManager {
  constructor(private codexDir = join(homedir(), '.codex')) {}

  get configPath(): string {
    return join(this.codexDir, 'config.toml')
  }

  get statePath(): string {
    return join(this.codexDir, 'vision-bridge-codex.json')
  }

  private topLevel(text: string): Record<string, string> {
    const out: Record<string, string> = {}
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      if (s.startsWith('[')) break
      const m = KEY_RE.exec(line)
      if (m) out[m[1]] = m[2]
    }
    return out
  }

  private providerTable(text: string, provider: string): Record<string, string> {
    const target = `model_providers.${provider}`
    const out: Record<string, string> = {}
    let inside = false
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      const sec = SECTION_RE.exec(s)
      if (sec) {
        inside = sec[1] === target
        continue
      }
      if (inside) {
        const m = KEY_RE.exec(line)
        if (m) out[m[1]] = m[2]
      }
    }
    return out
  }

  private readCatalogPath(): string | null {
    if (!existsSync(this.configPath)) return null
    const raw = this.topLevel(readFileSync(this.configPath, 'utf-8')).model_catalog_json
    if (!raw) return null
    return resolve(this.codexDir, raw)
  }

  private readState(): CodexPatchState | null {
    if (!existsSync(this.statePath)) return null
    try {
      return JSON.parse(readFileSync(this.statePath, 'utf-8')) as CodexPatchState
    } catch {
      return null
    }
  }

  loadConfig(): CodexModelConfig {
    if (!existsSync(this.configPath)) {
      throw new Error(`Codex config not found: ${this.configPath}`)
    }
    const text = readFileSync(this.configPath, 'utf-8')
    const top = this.topLevel(text)
    const provider = top.model_provider ?? ''
    if (!provider) throw new Error('model_provider not found in Codex config')
    const table = this.providerTable(text, provider)
    const baseUrl = table.base_url ?? ''
    if (!baseUrl) throw new Error(`base_url not found under [model_providers.${provider}]`)
    return {
      model: top.model ?? '',
      modelProvider: provider,
      baseUrl,
      wireApi: table.wire_api ?? '',
      catalogPath: this.readCatalogPath(),
    }
  }

  renderPatchedConfig(text: string, provider: string, proxyBaseUrl: string): string {
    const target = `model_providers.${provider}`
    const out: string[] = []
    let inside = false
    let replaced = false
    for (const line of text.split(/\r?\n/)) {
      const s = line.trim()
      const sec = SECTION_RE.exec(s)
      if (sec) inside = sec[1] === target
      if (inside) {
        const m = KEY_RE.exec(line)
        if (m && m[1] === 'base_url') {
          out.push(`base_url = "${proxyBaseUrl}"`)
          replaced = true
          continue
        }
      }
      out.push(line)
    }
    if (!replaced) throw new Error(`cannot locate base_url under [${target}]`)
    return out.join('\n')
  }

  catalogNeedsPatch(catalogPath: string, model: string): boolean {
    if (!existsSync(catalogPath)) return false
    try {
      const data = JSON.parse(readFileSync(catalogPath, 'utf-8')) as {
        models?: Array<Record<string, unknown>>
      }
      const entry = (data.models ?? []).find(e => e.slug === model)
      if (!entry) return false
      const mods = Array.isArray(entry.input_modalities)
        ? (entry.input_modalities as string[])
        : []
      return !mods.includes('image')
    } catch {
      return false
    }
  }

  renderCatalogPatch(
    data: { models: Array<Record<string, unknown>> },
    model: string,
  ): { models: Array<Record<string, unknown>> } {
    const patched = JSON.parse(JSON.stringify(data)) as { models: Array<Record<string, unknown>> }
    for (const entry of patched.models) {
      if (entry.slug === model) {
        const mods = Array.isArray(entry.input_modalities)
          ? (entry.input_modalities as string[])
          : []
        if (!mods.includes('image')) mods.push('image')
        entry.input_modalities = mods
        entry.supports_image_detail_original = true
        break
      }
    }
    return patched
  }

  backup(): string {
    const dir = join(
      this.codexDir,
      'vision-bridge-backups',
      new Date().toISOString().replace(/[:.]/g, '-'),
    )
    mkdirSync(dir, { recursive: true })
    if (existsSync(this.configPath)) copyFileSync(this.configPath, join(dir, 'config.toml'))
    const catalogPath = this.readCatalogPath()
    if (catalogPath && existsSync(catalogPath)) copyFileSync(catalogPath, join(dir, 'models.json'))
    return dir
  }

  setup(opts: { proxyBaseUrl: string; upstream: string }): CodexPatchState {
    const cfg = this.loadConfig()
    // 幂等：若已有备份则复用（保持“备份 = 原始配置”的不变式），
    // 避免重复 setup 后 rollback 恢复到中间态。
    const existing = this.readState()
    const backupDir =
      existing?.backupDir && existsSync(existing.backupDir)
        ? existing.backupDir
        : this.backup()

    const text = readFileSync(this.configPath, 'utf-8')
    const patched = this.renderPatchedConfig(text, cfg.modelProvider, opts.proxyBaseUrl)
    writeFileSync(this.configPath, patched + (patched.endsWith('\n') ? '' : '\n'), 'utf-8')

    if (cfg.catalogPath && this.catalogNeedsPatch(cfg.catalogPath, cfg.model)) {
      const data = JSON.parse(readFileSync(cfg.catalogPath, 'utf-8')) as {
        models: Array<Record<string, unknown>>
      }
      writeFileSync(
        cfg.catalogPath,
        JSON.stringify(this.renderCatalogPatch(data, cfg.model), null, 2) + '\n',
        'utf-8',
      )
    }

    const state: CodexPatchState = {
      version: PROXY_VERSION,
      configPath: this.configPath,
      catalogPath: cfg.catalogPath,
      backupDir,
      provider: cfg.modelProvider,
      model: cfg.model,
      upstream: opts.upstream,
      proxyBaseUrl: opts.proxyBaseUrl,
      patchedAt: new Date().toISOString(),
    }
    writeFileSync(this.statePath, JSON.stringify(state, null, 2) + '\n', 'utf-8')
    return state
  }

  rollback(): CodexPatchState | null {
    if (!existsSync(this.statePath)) return null
    const state = JSON.parse(readFileSync(this.statePath, 'utf-8')) as CodexPatchState
    const configBackup = join(state.backupDir, 'config.toml')
    if (existsSync(configBackup)) copyFileSync(configBackup, this.configPath)
    if (state.catalogPath && existsSync(state.catalogPath)) {
      const catalogBackup = join(state.backupDir, 'models.json')
      if (existsSync(catalogBackup)) copyFileSync(catalogBackup, state.catalogPath)
    }
    rmSync(this.statePath, { force: true })
    return state
  }

  status(): {
    installed: boolean
    model: string
    provider: string
    baseUrl: string
    catalogPath: string | null
    patched: boolean
    catalogPatched: boolean
  } {
    if (!existsSync(this.configPath)) {
      return { installed: false, model: '', provider: '', baseUrl: '', catalogPath: null, patched: false, catalogPatched: false }
    }
    let cfg: CodexModelConfig
    try {
      cfg = this.loadConfig()
    } catch {
      return { installed: true, model: '', provider: '', baseUrl: '', catalogPath: this.readCatalogPath(), patched: false, catalogPatched: false }
    }
    const patched = /127\.0\.0\.1|localhost/.test(cfg.baseUrl)
    const catalogPatched = cfg.catalogPath ? !this.catalogNeedsPatch(cfg.catalogPath, cfg.model) : false
    return {
      installed: true,
      model: cfg.model,
      provider: cfg.modelProvider,
      baseUrl: cfg.baseUrl,
      catalogPath: cfg.catalogPath,
      patched,
      catalogPatched,
    }
  }
}
