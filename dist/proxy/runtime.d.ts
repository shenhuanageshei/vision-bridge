/**
 * vision-bridge 本地代理进程管理（start/stop/status）。
 * 状态文件默认 ~/.codex/vision-bridge-proxy.json，日志同目录。
 */
import type { ChildProcess } from 'node:child_process';
export interface ProxyState {
    pid?: number;
    listen?: string;
    upstream?: string;
    startedAt?: string;
}
export declare function parseListen(listen: string): {
    host: string;
    port: number;
};
export declare function proxyStatePath(codexDir?: string): string;
export declare function readProxyState(file: string): ProxyState;
export declare function portOpen(listen: string): Promise<boolean>;
export declare function pidAlive(pid: number): boolean;
export interface StartProxyDeps {
    stateFile?: string;
    logFile?: string;
    waitTimeoutMs?: number;
    spawnImpl?: (cmd: string, args: string[]) => ChildProcess;
}
export declare function startProxy(listen: string, upstream: string, deps?: StartProxyDeps): Promise<{
    status: string;
    pid?: number;
    listen: string;
    upstream: string;
}>;
export declare function stopProxy(deps?: {
    stateFile?: string;
}): Promise<{
    status: string;
}>;
export declare function statusProxy(deps?: {
    stateFile?: string;
}): Promise<{
    running: boolean;
    pid?: number;
    listen?: string;
    upstream?: string;
}>;
//# sourceMappingURL=runtime.d.ts.map