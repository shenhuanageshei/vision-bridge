import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseListen, portOpen, statusProxy, startProxy, stopProxy } from './runtime.js'

function tempState(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vb-proxy-'))
  return join(dir, 'state.json')
}

describe('parseListen / portOpen', () => {
  it('parses host and port', () => {
    expect(parseListen('127.0.0.1:19100')).toEqual({ host: '127.0.0.1', port: 19100 })
    expect(parseListen('localhost:9000')).toEqual({ host: 'localhost', port: 9000 })
  })

  it('reports an open port', async () => {
    const server = createServer()
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    expect(await portOpen(`127.0.0.1:${port}`)).toBe(true)
    expect(await portOpen('127.0.0.1:1')).toBe(false)
    server.close()
  })
})

describe('startProxy / stopProxy / statusProxy', () => {
  let stateFile: string
  beforeEach(() => { stateFile = tempState() })
  afterEach(() => { rmSync(join(stateFile, '..'), { recursive: true, force: true }) })

  it('writes state and spawns when the port is closed', async () => {
    const spawned: string[] = []
    const proc = { pid: 4242, unref() {} }
    const result = await startProxy('127.0.0.1:19990', 'https://api.deepseek.com', {
      stateFile,
      waitTimeoutMs: 100,
      spawnImpl: ((_cmd: string, args: string[]) => { spawned.push(args[0]); return proc }) as never,
    })
    expect(result.status).toBe('started_not_ready')
    expect(spawned).toHaveLength(1)
    const state = JSON.parse(readFileSync(stateFile, 'utf-8')) as { pid: number; listen: string }
    expect(state.pid).toBe(4242)
    expect(state.listen).toBe('127.0.0.1:19990')

    expect((await statusProxy({ stateFile })).running).toBe(false) // pid 不存在
    await stopProxy({ stateFile })
    expect(existsSync(stateFile)).toBe(false)
  })

  it('reports already_running when the port is open', async () => {
    const server: Server = createServer()
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    const port = typeof addr === 'object' && addr ? addr.port : 0
    const spawned: string[] = []
    const result = await startProxy(`127.0.0.1:${port}`, 'https://api.deepseek.com', {
      stateFile,
      waitTimeoutMs: 100,
      spawnImpl: ((_cmd: string, args: string[]) => { spawned.push(args[0]); return { pid: 1, unref() {} } }) as never,
    })
    expect(result.status).toBe('already_running')
    expect(spawned).toHaveLength(0)
    server.close()
  })

  it('stop removes a stale state file even without a live pid', async () => {
    writeFileSync(stateFile, JSON.stringify({ pid: 999999, listen: '127.0.0.1:19991' }))
    await stopProxy({ stateFile })
    expect(existsSync(stateFile)).toBe(false)
  })
})
