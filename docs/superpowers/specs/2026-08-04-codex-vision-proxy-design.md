# vision-bridge 适配 Codex：本地视觉代理（粘贴图片直达纯文本模型）

日期：2026-08-04

## 背景与目标

Codex 桌面端（Windows）在模型支持多模态时允许直接把截图粘贴进对话框；但当用户切换
到纯文本模型（DeepSeek V4 Flash）后，粘贴会被客户端直接拦截，提示“当前模型不支持
多模态”。拦截依据是 Codex 的模型目录（`model_catalog_json`）里对该模型声明的
`input_modalities`（当前 `deepseek-v4-flash` 只声明了 `text`）。

目标：让 vision-bridge 为 Codex 提供一条“粘贴即理解”的链路——用户把图片粘贴进
Codex 对话框后，图片被本地代理转成文字描述，再交给 DeepSeek 继续推理；用户可以在
同一消息里粘贴最多 10 张图，并按顺序以“图1、图2、图3…”引用。

本方案参考并借鉴了社区项目
[codex-deepseek-vision](https://github.com/SIMON-WORLD/codex-deepseek-vision)
验证过的机制（模型目录声明 + base_url 改指本地代理），但实现完全并入 vision-bridge
的 Node/TypeScript 体系，并补上它缺失的能力（`function_call_output` 内图片改写、
结构化描述、持久缓存、有序编号）。

## 架构

```mermaid
flowchart LR
  U[用户粘贴 1-10 张图] --> C[Codex 桌面端 DeepSeek]
  C -->|Responses API 请求含 input_image| P[vision-bridge 本地代理 127.0.0.1:19100]
  P -->|逐张调用 analyze| V[视觉模型 qwen3.7-plus]
  V -->|文字描述| P
  P -->|input_image 替换为 [图N] 描述| M[DeepSeek 上游]
  M -->|SSE 流式响应| P
  P -->|原样流式透传| C
```

`view_image` 工具调用同理：工具返回的图片以 `function_call_output` 形式进入下一次
请求，由同一个代理改写为文字。

## 组件与边界

### 1. 本地视觉代理（新增 `src/proxy/`）

职责：接收 Codex 发来的 HTTP 请求，把其中的图片内容块改写为文字描述，再原样转发给
上游 DeepSeek，并把上游响应（含 SSE 流）原样透传回 Codex。

- 零新增运行时依赖，使用 `node:http` / `node:https` 实现。
- 监听 `127.0.0.1:19100`（可用 `VISION_BRIDGE_PROXY_LISTEN` 覆盖），代理任意
  method/path，主要处理 `/v1/responses`。
- 透传规则：保留除 `host` / `content-length` / `connection` / `transfer-encoding`
  之外的原始请求头（含 `Authorization`，主模型密钥不出 Codex）；响应头同样透传，
  SSE 流按 chunked 原样转发；上游非 2xx 响应也原样透传。
- 入口：`src/proxy/server.ts`，独立启动文件 `dist/proxy/server.js`，并注册为 bin
  `vision-bridge-codex-proxy`。

### 2. 请求改写（`rewriteBody`）

递归扫描并替换以下位置的图片块（data URL，`data:image/...;base64,...`）：

- Responses API：`input[]` 中用户消息 item 的 `content[]` 里的 `input_image` 块；
- Responses API：`function_call_output` item 的 `output`（数组形式）里的
  `input_image` 块（覆盖 `view_image` 工具返回的图片）；
- Chat Completions：`messages[].content[]` 里的 `image_url` 块。

改写规则：

- 每张图替换为一个文本块：`[图N] <描述>`（Responses 用 `input_text` 类型，Chat 用
  `text` 类型），N 为最后一条用户消息内图片的出现顺序，从 1 开始。
- 描述内容复用 vision-bridge 现有 `VisionBridge.analyze()` 的产出（包含
  `image_overview` / `visible_text` / `objects_and_layout` / `charts_or_data` /
  `user_request_answer`，可选坐标 grounding），提示词带入用户消息的文字（focus）。
- 图片上限：单次请求最多 10 张（`VISION_BRIDGE_PROXY_MAX_IMAGES`，默认 10）。
  超过上限的图片替换为占位文本“（第 N 张超出单次上限，未描述）”，保证请求不会因
  图片而失败。
- 每张图 ≤ 10MB；超限图片同样替换为占位文本，避免上游报错。
- 编号范围：**只对本次请求中最后一条用户消息里的图片编号（图1..图N）**；历史消息
  中的图片一律替换为不带编号的“（历史图片描述）”，避免用户再次引用时编号漂移。
  这样“贴 3 张 → 说图2”与“再贴 2 张 → 说新图1、图2”都符合直觉。
- 顺序：按出现顺序**串行**处理（保证编号稳定、成本可控）。

### 3. 错误处理

- 视觉模型调用失败：该图替换为占位文本“（图N 分析失败：<错误信息>）”，请求继续
  转发，不中断聊天。
- 请求体不是 JSON 或无法解析：原样透传。
- 上游连接失败：向 Codex 返回 502 与错误信息。
- 代理未配置视觉 key：启动时打印告警，图片替换为占位文本（避免静默丢图）。

### 4. Codex 配置补丁（新增 `src/codex/`）

新增 CLI 子命令 `vision-bridge codex setup | rollback | status`，用于把 Codex
配置切换到本地代理，并在模型目录里声明图片输入：

- `setup`：
  - 读取 `~/.codex/config.toml`（`CODEX_HOME` 可覆盖），解析顶层 `model_provider`、
    `model`、`model_catalog_json` 以及 `[model_providers.<provider>]` 的 `base_url`。
  - 备份 `config.toml` 与模型目录文件到 `~/.codex/vision-bridge-backups/<时间戳>/`。
  - 仅改写 `base_url` → `http://127.0.0.1:19100/v1`；`model_provider`、`model`、
    `wire_api`、密钥等一律不动。
  - 模型目录：给当前模型的 `input_modalities` 追加 `image`（去重），并设置
    `supports_image_detail_original = true`。
  - 写入状态文件 `~/.codex/vision-bridge-codex.json`（记录原 base_url、备份路径、
    provider、model），然后启动本地代理，最后提示重启 Codex 使目录生效。
- `rollback`：依据状态文件恢复 `config.toml` 与模型目录，删除状态文件。
- `status`：显示是否已补丁、代理是否在运行、目录是否已声明 image。

### 5. 启动脚本与文档

- `scripts/start-codex-proxy.bat` / `scripts/stop-codex-proxy.bat`：与现有
  clipboard watchdog 脚本风格一致，最小化后台运行代理。
- README 新增“Codex + 纯文本模型”章节：安装、setup、用法（粘贴 → 说“图2 里的
  按钮是什么”）、上限说明、回滚、FAQ。
- `CHANGELOG.md`、`QUICKSTART.md` 同步更新；版本号升至 0.4.0。

## 配置与环境变量

复用现有 `VISION_BRIDGE_API_KEY` / `VISION_BRIDGE_BASE_URL` /
`VISION_BRIDGE_MODEL` / `VISION_BRIDGE_OUTPUT_FORMAT` / `VISION_BRIDGE_BOX_ORDER` /
`VISION_BRIDGE_CACHE_DIR`（视觉模型配置，代理与 CLI/MCP 共享同一持久缓存）。

新增：

| 变量 | 默认值 | 说明 |
|------|--------|------|
| `VISION_BRIDGE_PROXY_LISTEN` | `127.0.0.1:19100` | 本地代理监听地址 |
| `VISION_BRIDGE_PROXY_UPSTREAM` | 自动读取 | 上游 DeepSeek base_url |
| `VISION_BRIDGE_PROXY_MAX_IMAGES` | `10` | 单次请求图片上限 |

`setup` 会从当前 config.toml 自动确定上游地址；`VISION_BRIDGE_PROXY_UPSTREAM`
可手动覆盖。

## 数据流示例

1. 用户粘贴 3 张截图，输入“图2 里的报错是什么”。
2. Codex 发送 Responses 请求，`input` 的最后一条用户消息含 3 个 `input_image` 块
   与文字。
3. 代理按顺序调用视觉模型，生成：
   - `[图1] <第一张图的结构化描述>`
   - `[图2] <第二张图的结构化描述>`
   - `[图3] <第三张图的结构化描述>`
4. 代理把请求转发给 DeepSeek；DeepSeek 看到图2 的描述并作答。
5. 响应（含流式）原样透传给 Codex 展示。

## 使用场景示例：问题列表 + 多图（用户未用“图N”指代）

用户消息为“接下来几个问题 1. xxx 2. xxx 3. xxx 4. xxx”，随后粘贴 2 张图。

- 代理生成描述时会把整条用户消息（含问题列表）作为 focus 带给视觉模型，视觉模型
  结合问题上下文对每张图做事实描述（只描述图内可见内容，不做推测）。
- 注入后的输入为：问题列表原文 + `[图1] <描述>` + `[图2] <描述>`。
- DeepSeek 在同一上下文里看到问题列表与两张图的描述，自行完成“哪张图对应哪个
  问题”的映射并作答，需要时可在回答中用“图1 / 图2”指代。
- 编号前缀统一使用“图N”，与用户消息里“1. 2. 3.”的问题编号天然区分，不冲突。

## 测试

- 单测（vitest，无网络）：
  - `rewriteBody`：多图（10 张以内、超过 10 张）、编号顺序、最后一条用户消息才
    编号、`function_call_output.output` 数组、Chat 格式、非 JSON 原样透传、超限/
    超大小/视觉失败占位文本、无图请求字节不变。
  - Codex 配置补丁：config.toml 解析、base_url 改写、目录补丁幂等、rollback 恢复、
    缺失 provider 时报错。
  - 代理端到端（本地端口 + 假上游）：改写后转发、SSE 流式透传、上游错误透传。
- 手工验证：真实 Codex 桌面端 + DeepSeek 粘贴多图，确认“图N”引用正确；重启 Codex
  后目录生效。

## 范围与不做的事

- 不做“从 Codex session 文件找回上次粘贴图片”（`see --latest` 类功能）：代理解决
  粘贴后此兜底不再必要，列为后续可选项。
- 不做会话级累计张数配额：上限为单次请求 10 张；同一会话可多次粘贴。
- 不改动现有 MCP、CLI analyze/clip/list、watchdog 行为。
