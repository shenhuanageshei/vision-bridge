#!/usr/bin/env node
/**
 * @ti-agent/vision-bridge — standalone CLI (harness-agnostic).
 *
 * Lets any agent (Claude Code, Cline, Codex, Kiro, OpenCode, …) analyze
 * screenshots without an MCP registration: the skill that teaches the agent
 * to use this CLI only needs a shell. Reads the same VISION_BRIDGE_* env
 * vars / .env as the MCP server and shares its persistent cache.
 *
 * Usage:
 *   vision-bridge analyze <image> [--question "..."]
 *   vision-bridge clip      [--question "..."]   # clipboard → caps/shot_N.png → analyze
 *   vision-bridge list                            # list saved shots in caps/
 *   vision-bridge help
 */

import { spawnSync } from 'node:child_process'
import { mkdirSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { VisionBridge } from './index.js'
import { OpenAIVisionAdapter } from './adapters/openai.js'
import { imageToBase64 } from './image.js'
import { loadEnvFile, getVisionConfigFromEnv } from './mcp/env.js'
import type { VisionBridgeConfig, VisionLLM } from './types.js'
import { runCodexCli } from './codex/cli.js'
import type { CodexCliArgs } from './codex/cli.js'

// ─── CLI contract ───

export interface CliArgs {
  command: 'analyze' | 'clip' | 'list' | 'codex' | 'help'
  imagePath?: string
  question?: string
  codexArgs?: CodexCliArgs
}

const DEFAULT_QUESTION =
  'Describe this screenshot in detail, including all visible text, UI elements, error messages, and layout.'

const USAGE = `vision-bridge — screenshot analysis for text-only agents

Usage:
  vision-bridge analyze <image> [--question "..."]   analyze an image file
  vision-bridge clip [--question "..."]              read clipboard image, save + analyze
  vision-bridge list                                 list saved shots in caps/
  vision-bridge codex setup|rollback|status          安装/回滚/查看 Codex 本地视觉代理
  vision-bridge help                                 show this help

Environment (VISION_BRIDGE_API_KEY required): see README for BASE_URL/MODEL/OUTPUT_FORMAT.
Also reads .env next to dist/cli.js (repo root) and from the current directory.
`

/** Parse CLI arguments. Throws Error with usage text on unknown input. */
export function parseArgs(argv: string[]): CliArgs {
  const [cmd, ...rest] = argv
  if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
    return { command: 'help' }
  }
  if (cmd === 'list') return { command: 'list' }
  if (cmd === 'codex') {
    const action = rest[0]
    if (action !== 'setup' && action !== 'rollback' && action !== 'status') {
      throw new Error(`Unknown codex action: ${action ?? ''}. Expected setup|rollback|status.\n\n${USAGE}`)
    }
    const codexArgs: CodexCliArgs = { action }
    for (let i = 1; i < rest.length; i++) {
      if (rest[i] === '--listen') codexArgs.listen = rest[++i]
      else if (rest[i] === '--upstream') codexArgs.upstream = rest[++i]
      else throw new Error(`Unknown codex flag: ${rest[i]}\n\n${USAGE}`)
    }
    return { command: 'codex', codexArgs }
  }

  const questionIndex = rest.indexOf('--question')
  let question: string | undefined
  let imagePath: string | undefined
  if (questionIndex !== -1) {
    const value = rest[questionIndex + 1]
    if (!value) throw new Error(`--question requires a value.\n\n${USAGE}`)
    question = value
    imagePath = rest.slice(0, questionIndex)[0]
  } else {
    imagePath = rest[0]
  }

  if (cmd === 'clip') {
    if (imagePath) throw new Error(`clip takes no image path.\n\n${USAGE}`)
    return { command: 'clip', question }
  }
  if (cmd === 'analyze') {
    if (!imagePath) throw new Error(`analyze requires an image path.\n\n${USAGE}`)
    return { command: 'analyze', imagePath, question }
  }
  throw new Error(`Unknown command: ${cmd}\n\n${USAGE}`)
}

// ─── Dependency-injected runner (testable) ───

export interface RunCliDeps {
  llm?: VisionLLM
  capsDir?: string
  stdout?: (s: string) => void
  stderr?: (s: string) => void
  /** 测试用：覆盖 ~/.codex 目录 */
  codexDir?: string
}

export async function runCli(
  argv: string[],
  deps: RunCliDeps = {},
): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(s))
  const err = deps.stderr ?? ((s: string) => process.stderr.write(s))

  let args: CliArgs
  try {
    args = parseArgs(argv)
  } catch (e) {
    err(e instanceof Error ? e.message : String(e))
    return 1
  }
  if (args.command === 'help') {
    out(USAGE)
    return 0
  }
  if (args.command === 'codex') {
    return runCodexCli(args.codexArgs ?? { action: 'status' }, {
      stdout: out,
      stderr: err,
      ...(deps.codexDir ? { codexDir: deps.codexDir } : {}),
    })
  }

  // Env resolution: repo-root .env first (CLI may run from any cwd), then
  // cwd/.env, then real process env (harness-injected) — which always wins.
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  loadEnvFile(join(repoRoot, '.env'))
  loadEnvFile()

  let config: VisionBridgeConfig
  try {
    const env = getVisionConfigFromEnv()
    config = {
      visionModel: {
        provider: 'openai-compatible',
        model: env.model,
        apiKey: env.apiKey,
        baseURL: env.baseURL,
      },
      ...(env.capabilities ? { visionCapabilitiesResolver: () => env.capabilities } : {}),
      cache: {
        persistPath:
          process.env.VISION_BRIDGE_CACHE_DIR ?? join(homedir(), '.cache', 'vision-bridge'),
      },
    }
  } catch (e) {
    err(`[vision-bridge] ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }

  const bridge = new VisionBridge({
    llm: deps.llm ?? new OpenAIVisionAdapter(),
    config,
  })

  if (args.command === 'list') {
    return cmdList(args, deps, out)
  }

  // analyze / clip: resolve the image path
  let imagePath = args.imagePath
  if (args.command === 'clip') {
    const capsDir = deps.capsDir ?? join(repoRoot, 'caps')
    const saved = saveClipboardImage(capsDir)
    if (!saved) {
      err('[vision-bridge] Clipboard has no image. Take a screenshot first (Win+Shift+S).')
      return 1
    }
    out(`[vision-bridge] saved: ${saved}\n`)
    imagePath = saved
  }
  if (!imagePath) return 1

  try {
    const img = imageToBase64(imagePath)
    const { notes, cacheHit } = await bridge.analyze({
      images: [img],
      userRequest: args.question ?? DEFAULT_QUESTION,
    })
    const note = notes[0]?.note ?? ''
    out(`[vision-bridge] analyzed: ${img.path} (model: ${notes[0]?.modelUsed ?? '?'}, cache: ${cacheHit[0] ? 'hit' : 'miss'})\n`)
    out(`${note}\n`)
    return 0
  } catch (e) {
    err(`[vision-bridge] ${e instanceof Error ? e.message : String(e)}`)
    return 1
  }
}

// ─── Command implementations ───

function cmdList(args: CliArgs, deps: RunCliDeps, out: (s: string) => void): number {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const capsDir = deps.capsDir ?? join(repoRoot, 'caps')
  const files = existsSync(capsDir)
    ? readdirSync(capsDir)
        .filter(f => /^shot_(\d+)\.png$/.test(f))
        .sort((a, b) => {
          const na = Number(a.match(/^shot_(\d+)\.png$/)![1])
          const nb = Number(b.match(/^shot_(\d+)\.png$/)![1])
          return na - nb
        })
    : []
  if (files.length === 0) {
    out(`[vision-bridge] No shots yet in ${capsDir}. Screenshot (Win+Shift+S) and the watchdog will save them, or use "clip".\n`)
    return 0
  }
  out(`[vision-bridge] ${files.length} shot(s) in ${capsDir}:\n`)
  for (const f of files) out(`  ${join(capsDir, f)}\n`)
  return 0
}

/** Save the clipboard image (if any) as the next numbered shot. Returns path or null. */
function saveClipboardImage(capsDir: string): string | null {
  mkdirSync(capsDir, { recursive: true })

  const next = (() => {
    let max = 0
    for (const f of existsSync(capsDir) ? readdirSync(capsDir) : []) {
      const m = f.match(/^shot_(\d+)\.png$/)
      if (m) max = Math.max(max, Number(m[1]))
    }
    return max + 1
  })()

  const target = join(capsDir, `shot_${next}.png`)
  const ps = `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
if (-not [System.Windows.Forms.Clipboard]::ContainsImage()) { exit 1 }
$img = [System.Windows.Forms.Clipboard]::GetImage()
$img.Save('${target.replace(/\\/g, '\\\\')}', [System.Drawing.Imaging.ImageFormat]::Png)
$img.Dispose()
exit 0
`
  const r = spawnSync('powershell.exe', ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-Command', ps], {
    encoding: 'utf-8',
    timeout: 15_000,
  })
  if (r.error || r.status !== 0) return null
  return target
}

// ─── Entrypoint (only when run directly, not when imported) ───

const isDirectRun =
  typeof process !== 'undefined' &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href
if (isDirectRun) {
  runCli(process.argv.slice(2))
    .then(code => { process.exitCode = code })
    .catch(err => {
      console.error(`[vision-bridge] ${err instanceof Error ? err.message : String(err)}`)
      process.exitCode = 1
    })
}
