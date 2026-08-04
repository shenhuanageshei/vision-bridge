import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs, runCli } from './cli.js'
import type { VisionLLM, VisionMessage, VisionLLMOptions } from './types.js'

// ─── Mock vision LLM (same pattern as mcp/server.test.ts) ───

class MockLLM implements VisionLLM {
  calls = 0
  async complete(_messages: VisionMessage[], _opts: VisionLLMOptions): Promise<string> {
    this.calls++
    return [
      'image_overview: a test screenshot',
      'visible_text: Hello World',
      'objects_and_layout: a button',
      'charts_or_data: none',
      'user_request: describe',
      'user_request_answer: it shows Hello World',
      'evidence: visible text',
      'uncertainty: none',
    ].join('\n')
  }
}

// ─── Fixtures ───

/** Minimal 1x1 transparent PNG (67 bytes). */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
)

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), 'vb-cli-'))
}

// ─── Env hygiene ───

const originalEnv = { ...process.env }
beforeEach(() => {
  process.env = { ...originalEnv }
})
afterEach(() => {
  process.env = { ...originalEnv }
})

// ─── parseArgs ───

describe('parseArgs', () => {
  it('accepts analyze with a path', () => {
    expect(parseArgs(['analyze', 'x.png'])).toEqual({
      command: 'analyze', imagePath: 'x.png', question: undefined,
    })
  })

  it('preserves spaces in --question', () => {
    expect(parseArgs(['analyze', 'x.png', '--question', 'a b c'])).toEqual({
      command: 'analyze', imagePath: 'x.png', question: 'a b c',
    })
  })

  it('accepts clip with a question', () => {
    expect(parseArgs(['clip', '--question', 'what?'])).toEqual({
      command: 'clip', imagePath: undefined, question: 'what?',
    })
  })

  it('accepts list and help', () => {
    expect(parseArgs(['list'])).toEqual({ command: 'list', imagePath: undefined, question: undefined })
    expect(parseArgs([]).command).toBe('help')
    expect(parseArgs(['help']).command).toBe('help')
  })

  it('throws on missing analyze path', () => {
    expect(() => parseArgs(['analyze'])).toThrow(/requires an image path/i)
  })

  it('throws on --question without value', () => {
    expect(() => parseArgs(['analyze', 'x.png', '--question'])).toThrow(/requires a value/i)
  })

  it('throws on unknown command', () => {
    expect(() => parseArgs(['frobnicate'])).toThrow(/unknown command/i)
  })

  it('throws when clip gets a stray path', () => {
    expect(() => parseArgs(['clip', 'x.png'])).toThrow(/takes no image path/i)
  })

  it('parses codex subcommands', () => {
    expect(parseArgs(['codex', 'setup', '--listen', '127.0.0.1:9999', '--upstream', 'https://x.com'])).toEqual({
      command: 'codex',
      codexArgs: { action: 'setup', listen: '127.0.0.1:9999', upstream: 'https://x.com' },
    })
    expect(parseArgs(['codex', 'status'])).toEqual({ command: 'codex', codexArgs: { action: 'status' } })
    expect(parseArgs(['codex', 'rollback'])).toEqual({ command: 'codex', codexArgs: { action: 'rollback' } })
  })

  it('throws on unknown codex action or flag', () => {
    expect(() => parseArgs(['codex', 'frobnicate'])).toThrow(/unknown codex action/i)
    expect(() => parseArgs(['codex', 'setup', '--nope'])).toThrow(/unknown codex flag/i)
  })
})

// ─── runCli (injected deps, no real API) ───

describe('runCli', () => {
  it('analyze prints the note and reports cache miss, then hit on repeat', async () => {
    const dir = tempDir()
    const imgPath = join(dir, 'pic.png')
    writeFileSync(imgPath, PNG_1PX)
    const cacheDir = join(dir, 'cache')
    const llm = new MockLLM()
    const out: string[] = []
    const env = {
      ...process.env,
      VISION_BRIDGE_API_KEY: 'test-key',
      VISION_BRIDGE_CACHE_DIR: cacheDir,
    }
    process.env = env

    const code1 = await runCli(['analyze', imgPath, '--question', 'what is this?'], {
      llm, capsDir: dir, stdout: s => out.push(s),
    })
    expect(code1).toBe(0)
    expect(out.join('')).toContain('cache: miss')
    expect(out.join('')).toContain('Hello World')
    // VisionBridge 对非 JSON 响应会先走结构化分支、失败后再走基础回退，
    // 因此一次 analyze 实际调用 LLM 两次。
    expect(llm.calls).toBe(2)

    const code2 = await runCli(['analyze', imgPath, '--question', 'what is this?'], {
      llm, capsDir: dir, stdout: s => out.push(s),
    })
    expect(code2).toBe(0)
    expect(out.join('')).toContain('cache: hit')
    expect(llm.calls).toBe(2) // 缓存命中，没有第二次 API 调用
    expect(readCacheFiles(cacheDir).length).toBeGreaterThan(0) // persistent cache written
    rmSync(dir, { recursive: true, force: true })
  })

  it('analyze on a missing file exits 1 with the file error on stderr', async () => {
    const err: string[] = []
    process.env.VISION_BRIDGE_API_KEY = 'test-key'
    const code = await runCli(['analyze', join(tmpdir(), 'nope-12345.png')], {
      llm: new MockLLM(), stderr: s => err.push(s),
    })
    expect(code).toBe(1)
    expect(err.join('')).toContain('not found')
  })

  it('exits 1 with the key error when the API key is unset', async () => {
    // Explicit empty value (loadEnvFile never overrides an existing env key,
    // so the repo .env cannot paper over this) — simulates "no key configured".
    process.env.VISION_BRIDGE_API_KEY = ''
    const err: string[] = []
    const code = await runCli(['list'], { stderr: s => err.push(s) })
    expect(code).toBe(1)
    expect(err.join('')).toContain('VISION_BRIDGE_API_KEY')
  })

  it('list on an empty caps dir prints a hint and exits 0', async () => {
    const dir = tempDir()
    process.env.VISION_BRIDGE_API_KEY = 'test-key'
    const out: string[] = []
    const code = await runCli(['list'], { capsDir: join(dir, 'caps'), stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(out.join('')).toContain('No shots yet')
    rmSync(dir, { recursive: true, force: true })
  })

  it('help prints usage and exits 0', async () => {
    const out: string[] = []
    const code = await runCli(['help'], { stdout: s => out.push(s) })
    expect(code).toBe(0)
    expect(out.join('')).toContain('vision-bridge')
  })
})

function readCacheFiles(cacheDir: string): string[] {
  if (!existsSync(cacheDir)) return []
  return readdirSync(cacheDir).filter(f => f.endsWith('.json'))
}
