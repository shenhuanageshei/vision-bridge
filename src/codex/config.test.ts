import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexConfigManager } from './config.js'

const CONFIG = `model_provider = "deepseek"
model = "deepseek-v4-flash"
model_catalog_json = "models.json"
notify = [ "x" ]

[model_providers.deepseek]
name = "deepseek"
base_url = "https://api.deepseek.com/"
wire_api = "responses"
experimental_bearer_token = "sk-test"
`

const CATALOG = {
  models: [
    { slug: 'deepseek-v4-flash', input_modalities: ['text'], supports_image_detail_original: false },
  ],
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-codex-'))
  writeFileSync(join(dir, 'config.toml'), CONFIG, 'utf-8')
  writeFileSync(join(dir, 'models.json'), JSON.stringify(CATALOG), 'utf-8')
  return dir
}

describe('CodexConfigManager', () => {
  let dir: string
  beforeEach(() => { dir = fixture() })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('loads model, provider, base_url and catalog path', () => {
    const cfg = new CodexConfigManager(dir).loadConfig()
    expect(cfg.model).toBe('deepseek-v4-flash')
    expect(cfg.modelProvider).toBe('deepseek')
    expect(cfg.baseUrl).toBe('https://api.deepseek.com/')
    expect(cfg.wireApi).toBe('responses')
    expect(cfg.catalogPath).toBe(join(dir, 'models.json'))
  })

  it('setup patches base_url and declares image input, rollback restores', () => {
    const mgr = new CodexConfigManager(dir)
    const state = mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100', upstream: 'https://api.deepseek.com/' })
    expect(existsSync(state.backupDir)).toBe(true)

    const patched = readFileSync(join(dir, 'config.toml'), 'utf-8')
    expect(patched).toContain('base_url = "http://127.0.0.1:19100"')
    expect(patched).toContain('experimental_bearer_token = "sk-test"') // 其他字段不动

    const catalog = JSON.parse(readFileSync(join(dir, 'models.json'), 'utf-8')) as {
      models: Array<{ input_modalities: string[]; supports_image_detail_original: boolean }>
    }
    expect(catalog.models[0].input_modalities).toContain('image')
    expect(catalog.models[0].supports_image_detail_original).toBe(true)

    // 幂等：再次 setup 不报错，且复用首次备份（保证 rollback 恢复原始配置）
    const state2 = mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100', upstream: 'https://api.deepseek.com/' })
    expect(state2.backupDir).toBe(state.backupDir)

    const rolled = mgr.rollback()
    expect(rolled?.upstream).toBe('https://api.deepseek.com/')
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "https://api.deepseek.com/"')
    expect(readFileSync(join(dir, 'models.json'), 'utf-8')).not.toContain('"image"')
    expect(existsSync(mgr.statePath)).toBe(false)
  })

  it('status reports patch state', () => {
    const mgr = new CodexConfigManager(dir)
    const before = mgr.status()
    expect(before.patched).toBe(false)
    expect(before.catalogPatched).toBe(false)
    mgr.setup({ proxyBaseUrl: 'http://127.0.0.1:19100/v1', upstream: 'https://api.deepseek.com/v1' })
    const after = mgr.status()
    expect(after.patched).toBe(true)
    expect(after.catalogPatched).toBe(true)
  })

  it('rollback without state returns null', () => {
    expect(new CodexConfigManager(dir).rollback()).toBeNull()
  })
})
