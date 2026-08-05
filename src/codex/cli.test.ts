import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCodexCli } from './cli.js'

const CONFIG = `model_provider = "deepseek"
model = "deepseek-v4-flash"
model_catalog_json = "models.json"

[model_providers.deepseek]
name = "deepseek"
base_url = "https://api.deepseek.com/"
wire_api = "responses"
experimental_bearer_token = "sk-test"
`

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-codex-cli-'))
  writeFileSync(join(dir, 'config.toml'), CONFIG, 'utf-8')
  writeFileSync(join(dir, 'models.json'), JSON.stringify({ models: [{ slug: 'deepseek-v4-flash', input_modalities: ['text'] }] }), 'utf-8')
  return dir
}

describe('runCodexCli', () => {
  let dir: string
  let out: string[]
  let started: Array<{ listen: string; upstream: string }>
  beforeEach(() => {
    dir = fixture()
    out = []
    started = []
  })
  afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

  it('setup patches config/catalog and starts the proxy', async () => {
    const code = await runCodexCli(
      { action: 'setup', listen: '127.0.0.1:19100' },
      {
        codexDir: dir,
        stdout: s => out.push(s),
        startProxyImpl: async (listen, upstream) => { started.push({ listen, upstream }); return { status: 'started' } },
      },
    )
    expect(code).toBe(0)
    expect(started).toEqual([{ listen: '127.0.0.1:19100', upstream: 'https://api.deepseek.com/' }])
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "http://127.0.0.1:19100"')
    expect(readFileSync(join(dir, 'models.json'), 'utf-8')).toContain('"image"')
    expect(out.join('')).toContain('重启 Codex')
  })

  it('rollback restores the original config and stops the proxy', async () => {
    await runCodexCli({ action: 'setup' }, {
      codexDir: dir,
      stdout: () => {},
      startProxyImpl: async () => ({ status: 'started' }),
    })
    const code = await runCodexCli({ action: 'rollback' }, { codexDir: dir, stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(readFileSync(join(dir, 'config.toml'), 'utf-8')).toContain('base_url = "https://api.deepseek.com/"')
    expect(existsSync(join(dir, 'vision-bridge-codex.json'))).toBe(false)
    expect(out.join('')).toContain('Rolled back')
  })

  it('status prints model, patch state and proxy state', async () => {
    const code = await runCodexCli({ action: 'status' }, { codexDir: dir, stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(out.join('')).toContain('deepseek-v4-flash')
  })
})
