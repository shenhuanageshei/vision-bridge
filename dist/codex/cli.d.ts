/**
 * vision-bridge codex 子命令：setup / rollback / status。
 */
export interface CodexCliArgs {
    action: 'setup' | 'rollback' | 'status';
    listen?: string;
    upstream?: string;
}
export interface StartProxyResult {
    status: string;
    pid?: number;
    listen?: string;
    upstream?: string;
}
export interface CodexCliDeps {
    codexDir?: string;
    stdout?: (s: string) => void;
    stderr?: (s: string) => void;
    startProxyImpl?: (listen: string, upstream: string) => Promise<StartProxyResult>;
}
export declare function runCodexCli(args: CodexCliArgs, deps?: CodexCliDeps): Promise<number>;
//# sourceMappingURL=cli.d.ts.map