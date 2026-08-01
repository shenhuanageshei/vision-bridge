# vision-bridge

让**纯文本 LLM** 也能"看懂"图片 —— 将图片委托给视觉模型分析，把文字描述（可选坐标标注）注入回对话。

零核心运行时依赖。可选 MCP 服务器位于 `./mcp`，需要 `@modelcontextprotocol/sdk`（可选 peer dependency）。

## 快速开始

### A. 在 Claude Code 中使用 MCP 服务器（推荐）

**1. 安装与构建**
```bash
npm install
npm run build      # 生成 dist/mcp/server.js
```

**2. 配置凭证**

复制 `.env.example` → `.env`，填入你的视觉模型 API Key：

```ini
VISION_BRIDGE_API_KEY=你的key
VISION_BRIDGE_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
VISION_BRIDGE_MODEL=qwen-vl-plus
VISION_BRIDGE_OUTPUT_FORMAT=qwen
VISION_BRIDGE_BOX_ORDER=xyxy
```

**3. 注册到 Claude Code**

在 `~/.claude/settings.json` 中添加：

```json
{
  "mcpServers": {
    "vision-bridge": {
      "command": "node",
      "args": ["/绝对路径/vision-bridge/dist/mcp/server.js"],
      "env": {
        "VISION_BRIDGE_API_KEY": "你的key",
        "VISION_BRIDGE_BASE_URL": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "VISION_BRIDGE_MODEL": "qwen-vl-plus",
        "VISION_BRIDGE_OUTPUT_FORMAT": "qwen",
        "VISION_BRIDGE_BOX_ORDER": "xyxy"
      }
    }
  }
}
```

重启 Claude Code 后即可使用两个工具：**`describe_image`** 和 **`analyze_screenshot`**。

### B. 在 TypeScript/JS 中使用

```ts
import { VisionBridge } from 'vision-bridge'
import { OpenAIVisionAdapter } from 'vision-bridge/adapters/openai'

const bridge = new VisionBridge({
  llm: new OpenAIVisionAdapter(),
  config: {
    visionModel: { provider: 'openai', model: 'gpt-4o', apiKey: 'sk-...' },
  },
})

// Phase 1: 分析图片 → 缓存描述
const { notes } = await bridge.analyze({
  images: [{ mimeType: 'image/png', data: base64Data, path: '/tmp/x.png' }],
  userRequest: '图片里有什么？',
})

// Phase 2: 将描述注入消息
const { messages } = bridge.injectNotes([
  { role: 'user', content: '[attached_image: /tmp/x.png]\n帮我调试这个' },
])
```

## 🔥 剪贴板截图文工作流（纯文本 LLM 无障碍看截图）

如果你用的是纯文本模型（如 DeepSeek），直接在对话粘贴图片会丢失。使用以下工作流绕开限制：

### 单张截图
```
Win+Shift+S → 对话框输入"看截图" → AI 自动从剪贴板读取并分析
```

### 多张截图
使用项目自带的 `capture.bat`：每次双击它，将剪贴板图片保存为 `caps/shot_1.png`、`shot_2.png`……然后告诉 AI "分析 caps 文件夹"。

## 坐标标注（可选）

设置 `VISION_BRIDGE_OUTPUT_FORMAT` 可在描述中得到 bounding box / point 坐标。例如：

```
<visual-primitives coord="norm-1000" box_order="xyxy" grounding="native">
- v1 | type: box | box: [100, 200, 300, 400] | ref: 提交按钮 | confidence: 0.9 | grounding: native
</visual-primitives>
```

| Format | box 字段 | 顺序 | boxOrder |
|--------|---------|------|----------|
| `qwen`   | `bbox_2d` (+ `point_2d`) | `[x1,y1,x2,y2]` | `xyxy` |
| `gemini` | `box_2d`                 | `[ymin,xmin,ymax,xmax]` | **`yxyx`** |
| `anchor` | `visual_anchors` (center + box) | xyxy | `xyxy` |
| `hanako` | `box`                    | xyxy | `xyxy` |

> ⚠️ **重要**：`gemini` 的 `box_2d` 是 `[ymin, xmin, ymax, xmax]` 顺序，必须配合 `boxOrder: 'yxyx'`，否则坐标轴会静默对调。

## 环境变量

| 变量 | 必填 | 默认值 | 说明 |
|------|------|--------|------|
| `VISION_BRIDGE_API_KEY` | 是 | — | API 密钥 |
| `VISION_BRIDGE_BASE_URL` | 否 | `https://api.openai.com/v1` | OpenAI 兼容端点 |
| `VISION_BRIDGE_MODEL` | 否 | `gpt-4o-mini` | 模型 ID |
| `VISION_BRIDGE_OUTPUT_FORMAT` | 否 | — | `qwen`/`gemini`/`anchor`/`hanako`；不设则纯文本 |
| `VISION_BRIDGE_BOX_ORDER` | 否 | 自动 | `xyxy`/`yxyx`；gemini 默认 `yxyx` |

## 常见端点

| 供应商 | BASE_URL | MODEL |
|--------|----------|-------|
| 阿里 DashScope (Qwen) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-vl-plus` / `qwen3.7-plus` |
| 阿里 Coding DashScope | `https://coding.dashscope.aliyuncs.com/v1` | `qwen3.7-plus` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` |

## API

- `VisionBridge({ llm, config, cache? })` — `analyze()`, `injectNotes()`, `needsBridge()`, `stats()`
- `OpenAIVisionAdapter` / `AnthropicVisionAdapter` — 实现 `VisionLLM.complete()`
- `VisionCapabilities` / `VisionCapabilitiesResolver` — 坐标标注配置
- `./grounding` — `normalizeBox`, `formatVisualPrimitives`, `formatStructuredVisionNote` 等

## 开发

```bash
npm install        # 安装 SDK dev 依赖
npm test           # vitest（~103 个测试，无网络调用）
npm run build      # tsc → dist/
npm run typecheck  # tsc --noEmit
```

## 协议

MIT
