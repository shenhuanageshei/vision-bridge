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
import type { VisionLLM } from './types.js';
import type { CodexCliArgs } from './codex/cli.js';
export interface CliArgs {
    command: 'analyze' | 'clip' | 'list' | 'codex' | 'help';
    imagePath?: string;
    question?: string;
    codexArgs?: CodexCliArgs;
}
/** Parse CLI arguments. Throws Error with usage text on unknown input. */
export declare function parseArgs(argv: string[]): CliArgs;
export interface RunCliDeps {
    llm?: VisionLLM;
    capsDir?: string;
    stdout?: (s: string) => void;
    stderr?: (s: string) => void;
    /** 测试用：覆盖 ~/.codex 目录 */
    codexDir?: string;
}
export declare function runCli(argv: string[], deps?: RunCliDeps): Promise<number>;
//# sourceMappingURL=cli.d.ts.map