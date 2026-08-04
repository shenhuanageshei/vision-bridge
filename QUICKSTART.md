# Quick Start Guide — vision-bridge

Vision Bridge lets a **text-only LLM** understand images by describing them via
a vision model. It also ships an **MCP server** so Claude Code (or any MCP
client) can describe images / answer questions about screenshots as tools.

Choose one path:

- **A. MCP server in Claude Code** (no code) — most common.
- **B. Library in your TypeScript/JS** — for embedding.
- **C. Codex + 纯文本模型（DeepSeek）直接粘贴图片** — 本地视觉代理：
  `node dist/cli.js codex setup` 后重启 Codex，详见 README「Codex」章节。

---

## A. Run the MCP server in Claude Code

### 1. Install + build

```bash
npm install
npm run build      # → dist/mcp/server.js
```

> Requires Node >= 18. `npm install` brings in `@modelcontextprotocol/sdk`
> (declared as an optional peer; only the MCP server needs it).

### 2. Set credentials

Either export env vars, or create `.env` next to where you run the server
(copy `.env.example`):

```ini
VISION_BRIDGE_API_KEY=sk-...
VISION_BRIDGE_BASE_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
VISION_BRIDGE_MODEL=qwen-vl-plus
VISION_BRIDGE_OUTPUT_FORMAT=qwen        # qwen | gemini | anchor | hanako (optional)
VISION_BRIDGE_BOX_ORDER=xyxy           # xyxy | yxyx (optional; gemini defaults to yxyx)
```

Env vars always win over `.env`. Common endpoints:

| Provider | BASE_URL | MODEL |
|----------|----------|-------|
| DashScope (Qwen) | `https://dashscope.aliyuncs.com/compatible-mode/v1` | `qwen-vl-plus` |
| OpenAI | `https://api.openai.com/v1` | `gpt-4o` |

### 3. Register with Claude Code

Add to `~/.claude/settings.json` (use the **absolute** path to `dist/mcp/server.js`):

```json
{
  "mcpServers": {
    "vision-bridge": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/packages/vision-bridge/dist/mcp/server.js"],
      "env": {
        "VISION_BRIDGE_API_KEY": "sk-...",
        "VISION_BRIDGE_BASE_URL": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "VISION_BRIDGE_MODEL": "qwen-vl-plus",
        "VISION_BRIDGE_OUTPUT_FORMAT": "qwen",
        "VISION_BRIDGE_BOX_ORDER": "xyxy"
      }
    }
  }
}
```

Restart Claude Code. Two tools are now available:

- `describe_image({ image_path, prompt? })` — describe an image file
- `analyze_screenshot({ image_path, question })` — answer a question about an image

Then just ask Claude: *"describe the image at C:/tmp/error.png"*.

### 4. Smoke test (no API key needed — only checks the protocol)

```bash
echo '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | VISION_BRIDGE_API_KEY=x node dist/mcp/server.js
```

You should see `serverInfo` + the two tool definitions.

### Coordinate grounding (optional)

Setting `VISION_BRIDGE_OUTPUT_FORMAT` enables **bounding-box / point coordinates**.
The note then contains a `<visual-primitives>` block, e.g.:

```
<visual-primitives coord="norm-1000" box_order="xyxy" grounding="native">
- v1 | type: box | box: [100, 200, 300, 400] | ref: submit button | confidence: 0.9 | grounding: native
</visual-primitives>
```

**Rules:**

| Format | box field | order | boxOrder |
|--------|-----------|-------|----------|
| `qwen`   | `bbox_2d` (+ `point_2d`) | `[x1,y1,x2,y2]` | `xyxy` |
| `gemini` | `box_2d`                 | `[ymin,xmin,ymax,xmax]` | **`yxyx`** |
| `anchor` | `visual_anchors` (center + box) | xyxy | `xyxy` |
| `hanako` | `box`                    | xyxy | `xyxy` |

> **Critical:** `gemini` emits `box_2d` as `[ymin, xmin, ymax, xmax]` — it
> **must** use `boxOrder: 'yxyx'` (the env path sets this automatically). Without
> it the axes are silently swapped. Leave `OUTPUT_FORMAT` unset for plain-text
> descriptions (no coordinates).

---

## B. Use as a library

```ts
import { VisionBridge } from 'vision-bridge'
import { OpenAIVisionAdapter } from 'vision-bridge/adapters/openai'

const bridge = new VisionBridge({
  llm: new OpenAIVisionAdapter(),
  config: {
    visionModel: { provider: 'openai', model: 'gpt-4o', apiKey: process.env.OPENAI_API_KEY },
    // optional grounding (omit → plain text):
    visionCapabilitiesResolver: (m) => {
      const id = (m.model ?? '').toLowerCase()
      if (id.includes('qwen'))   return { outputFormat: 'qwen',   boxOrder: 'xyxy', boxes: true, points: true }
      if (id.includes('gemini')) return { outputFormat: 'gemini', boxOrder: 'yxyx', boxes: true, points: false }
      return null
    },
  },
})

// Phase 1: analyze → cached notes
const { notes } = await bridge.analyze({
  images: [{ mimeType: 'image/png', data: base64Data, path: '/tmp/x.png' }],
  userRequest: 'what error is shown?',
})

// Phase 2: inject notes into messages for a text-only model
const { messages } = bridge.injectNotes([
  { role: 'user', content: '[attached_image: /tmp/x.png]\nhelp me debug this' },
])
```

- `analyze()` → `{ notes: VisionAnalysis[], cacheHit: boolean[] }` (results cached by image+request+model)
- `injectNotes()` scans user messages for `[attached_image: <path>]` markers and prepends `<image-description>` blocks
- `boxes` defaults to **true**, `points` defaults to **false** (set `points: true` for point primitives)

---

## Develop

```bash
npm test           # vitest, ~103 tests, no network
npm run typecheck  # tsc --noEmit
npm run build      # tsc → dist/
```

Tests use mock LLMs and an in-memory MCP transport — no real API calls.
