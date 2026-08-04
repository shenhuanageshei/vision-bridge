/**
 * vision-bridge 本地代理进程管理（start/stop/status）。
 * 状态文件默认 ~/.codex/vision-bridge-proxy.json，日志同目录。
 */
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createConnection } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export function parseListen(listen) {
    const idx = listen.lastIndexOf(':');
    return { host: idx > 0 ? listen.slice(0, idx) : '127.0.0.1', port: Number(listen.slice(idx + 1)) };
}
export function proxyStatePath(codexDir = join(homedir(), '.codex')) {
    return join(codexDir, 'vision-bridge-proxy.json');
}
export function readProxyState(file) {
    try {
        const d = JSON.parse(readFileSync(file, 'utf-8'));
        return d && typeof d === 'object' ? d : {};
    }
    catch {
        return {};
    }
}
export async function portOpen(listen) {
    const { host, port } = parseListen(listen);
    return new Promise(resolve => {
        const sock = createConnection({ host, port });
        sock.setTimeout(800);
        sock.once('connect', () => { sock.destroy(); resolve(true); });
        sock.once('timeout', () => { sock.destroy(); resolve(false); });
        sock.once('error', () => resolve(false));
    });
}
export function pidAlive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    }
    catch {
        return false;
    }
}
async function waitPort(listen, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        if (await portOpen(listen))
            return true;
        await new Promise(r => setTimeout(r, 250));
    }
    return false;
}
export async function startProxy(listen, upstream, deps = {}) {
    const stateFile = deps.stateFile ?? proxyStatePath();
    const state = readProxyState(stateFile);
    if (state.pid && pidAlive(state.pid)) {
        return { status: 'already_running', pid: state.pid, listen, upstream };
    }
    if (await portOpen(listen))
        return { status: 'already_running', listen, upstream };
    const serverJs = fileURLToPath(new URL('./server.js', import.meta.url));
    const logFile = deps.logFile ?? join(dirname(stateFile), 'vision-bridge-proxy.log');
    const log = openSync(logFile, 'a');
    const spawnImpl = deps.spawnImpl ?? ((cmd, args) => spawn(cmd, args, {
        detached: true,
        stdio: ['ignore', log, log],
        windowsHide: true,
    }));
    const proc = spawnImpl(process.execPath, [serverJs]);
    proc.unref?.();
    writeFileSync(stateFile, JSON.stringify({ pid: proc.pid, listen, upstream, startedAt: new Date().toISOString() }, null, 2));
    const ready = await waitPort(listen, deps.waitTimeoutMs ?? 8000);
    return { status: ready ? 'started' : 'started_not_ready', pid: proc.pid, listen, upstream };
}
export async function stopProxy(deps = {}) {
    const stateFile = deps.stateFile ?? proxyStatePath();
    const state = readProxyState(stateFile);
    if (state.pid && pidAlive(state.pid)) {
        try {
            process.kill(state.pid);
        }
        catch { /* ignore */ }
    }
    if (existsSync(stateFile))
        unlinkSync(stateFile);
    return { status: 'stopped' };
}
export async function statusProxy(deps = {}) {
    const stateFile = deps.stateFile ?? proxyStatePath();
    const state = readProxyState(stateFile);
    const alive = state.pid ? pidAlive(state.pid) : false;
    const open = state.listen ? await portOpen(state.listen) : false;
    return {
        running: alive || open,
        pid: alive ? state.pid : undefined,
        listen: state.listen,
        upstream: state.upstream,
    };
}
//# sourceMappingURL=runtime.js.map