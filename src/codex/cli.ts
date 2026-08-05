/**
 * vision-bridge codex 子命令：setup / rollback / status。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'
import { CodexConfigManager } from './config.js'
import { parseListen, startProxy, stopProxy, statusProxy } from '../proxy/runtime.js'

export interface CodexCliArgs {
  action: 'setup' | 'rollback' | 'status'
  listen?: string
  upstream?: string
}

export interface StartProxyResult {
  status: string
  pid?: number
  listen?: string
  upstream?: string
}

export interface CodexCliDeps {
  codexDir?: string
  stdout?: (s: string) => void
  stderr?: (s: string) => void
  startProxyImpl?: (listen: string, upstream: string) => Promise<StartProxyResult>
}

export async function runCodexCli(args: CodexCliArgs, deps: CodexCliDeps = {}): Promise<number> {
  const out = deps.stdout ?? ((s: string) => process.stdout.write(s))
  const err = deps.stderr ?? ((s: string) => process.stderr.write(s))
  const codexDir = deps.codexDir ?? join(homedir(), '.codex')
  const manager = new CodexConfigManager(codexDir)
  const proxyStateFile = join(codexDir, 'vision-bridge-proxy.json')

  try {
    if (args.action === 'status') {
      const cfg = manager.status()
      const rt = await statusProxy({ stateFile: proxyStateFile })
      out(`Codex model:        ${cfg.model || '(unknown)'}\n`)
      out(`provider:           ${cfg.provider || '(unknown)'}\n`)
      out(`base_url:           ${cfg.baseUrl || '(unknown)'}\n`)
      out(`proxy patched:      ${cfg.patched ? 'yes' : 'no'}\n`)
      out(`catalog image:      ${cfg.catalogPatched ? 'yes' : 'no'}\n`)
      out(`proxy running:      ${rt.running ? 'yes' : 'no'}\n`)
      return 0
    }

    if (args.action === 'rollback') {
      const state = manager.rollback()
      if (!state) {
        out('No vision-bridge patch found for Codex.\n')
        return 0
      }
      await stopProxy({ stateFile: proxyStateFile })
      out(`Rolled back Codex config (restored from ${state.backupDir}).\n`)
      out('Restart Codex to apply the original model settings.\n')
      return 0
    }

    // setup
    const cfg = manager.loadConfig()
    const upstream = args.upstream ?? cfg.baseUrl
    const listen = args.listen ?? process.env.VISION_BRIDGE_PROXY_LISTEN ?? '127.0.0.1:19100'
    const { host, port } = parseListen(listen)
    const upstreamPath = new URL(upstream).pathname.replace(/\/+$/, '')
    const proxyBaseUrl = `http://${host}:${port}${upstreamPath}`

    manager.setup({ proxyBaseUrl, upstream })
    const start = deps.startProxyImpl ?? startProxy
    const result = await start(listen, upstream)
    out(`vision-bridge Codex proxy installed.\n`)
    out(`  upstream:   ${upstream}\n`)
    out(`  proxy:      ${listen} (${result.status})\n`)
    out(`  config:     ${manager.configPath}\n`)
    out(`  backup:     ${manager.statePath} (rollback: vision-bridge codex rollback)\n`)
    out('\n请重启 Codex（新开一个对话）让模型目录生效，然后直接粘贴图片即可。\n')
    return 0
  } catch (e) {
    err(`[vision-bridge codex] ${e instanceof Error ? e.message : String(e)}\n`)
    return 1
  }
}
