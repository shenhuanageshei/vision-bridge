/**
 * vision-bridge Codex 配置补丁。
 *
 * 改写 ~/.codex/config.toml 中 active provider 的 base_url 指向本地代理，
 * 并在模型目录（model_catalog_json）里声明 image 输入；带备份与一键回滚。
 */
export interface CodexModelConfig {
    model: string;
    modelProvider: string;
    baseUrl: string;
    wireApi: string;
    catalogPath: string | null;
}
export interface CodexPatchState {
    version: string;
    configPath: string;
    catalogPath: string | null;
    backupDir: string;
    provider: string;
    model: string;
    upstream: string;
    proxyBaseUrl: string;
    patchedAt: string;
}
export declare const PROXY_VERSION = "0.4.0";
export declare class CodexConfigManager {
    private codexDir;
    constructor(codexDir?: string);
    get configPath(): string;
    get statePath(): string;
    private topLevel;
    private providerTable;
    private readCatalogPath;
    private readState;
    loadConfig(): CodexModelConfig;
    renderPatchedConfig(text: string, provider: string, proxyBaseUrl: string): string;
    catalogNeedsPatch(catalogPath: string, model: string): boolean;
    renderCatalogPatch(data: {
        models: Array<Record<string, unknown>>;
    }, model: string): {
        models: Array<Record<string, unknown>>;
    };
    backup(): string;
    setup(opts: {
        proxyBaseUrl: string;
        upstream: string;
    }): CodexPatchState;
    rollback(): CodexPatchState | null;
    status(): {
        installed: boolean;
        model: string;
        provider: string;
        baseUrl: string;
        catalogPath: string | null;
        patched: boolean;
        catalogPatched: boolean;
    };
}
//# sourceMappingURL=config.d.ts.map