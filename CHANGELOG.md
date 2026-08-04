# 更新日志

## 0.4.0 (2026-08-04)

### 新增
- 🖼️ **Codex 本地视觉代理**：纯文本模型（DeepSeek）可直接把截图粘贴进 Codex
  对话框，代理按顺序改写为「图1..图10」文字描述再交给上游推理；`view_image`
  工具返回的图片同样改写。
- ⚙️ **`vision-bridge codex setup|rollback|status`**：自动备份并改写 Codex
  provider 的 `base_url` 指向本地代理，并在模型目录（`model_catalog_json`）声明
  `image` 输入；带一键回滚。
- 🚀 新增 `VISION_BRIDGE_PROXY_LISTEN` / `VISION_BRIDGE_PROXY_UPSTREAM` /
  `VISION_BRIDGE_PROXY_MAX_IMAGES` 环境变量与
  `scripts/start-codex-proxy.bat` / `stop-codex-proxy.bat` 启停脚本。

### 变更
- 版本号 0.3.0 → 0.4.0（`package.json` / `VERSION` 统一）。

---

## 0.3.0 (2026-08-02)

### 新增
- 🖥️ **独立 CLI（harness 无关）**：`vision-bridge analyze / clip / list`，任何能跑 shell 命令的 agent 都能分析截图，无需注册 MCP
- 📸 **剪贴板监听守护**：`scripts/clipboard-watch.ps1` 后台监听剪贴板，`Win+Shift+S` 截图自动保存到 `caps/shot_N.png`（SHA-256 内容去重，同图不重复保存）；配套 `start/stop-clipboard-watch.bat`
- 🧩 **跨工具 Skill 安装器**：`npm run install-skills` 一键把 `screenshot-look` skill 安装到 Claude Code / Cline / Codex / .agents / Kiro 等所有已装 harness（自动替换 CLI 路径占位符）
- 💾 **MCP 持久化缓存**：MCP 服务器启用磁盘缓存（默认 `~/.cache/vision-bridge`），同图同问题跨会话命中缓存，省钱省时；CLI 与 MCP 共享同一缓存
- 📄 `src/image.ts`：SDK-free 图片加载模块（CLI 不依赖 MCP SDK）

### 变更
- 版本号 0.2.1 → 0.3.0（`package.json` / `VERSION` / `SERVER_VERSION` 统一）
- 删除 `save-clipboard.bat`、`capture.bat`（被 CLI `clip` 子命令 + 守护取代）
- README 重写"剪贴板截图工作流"章节，新增 `VISION_BRIDGE_CACHE_DIR` 环境变量说明

---

## 0.2.1 (2026-08-01)

### 新增
- 🔥 **剪贴板截图文工作流**：纯文本 LLM 用户可通过 `Win+Shift+S` + "看截图" 命令，由 AI 自动从剪贴板读取并分析图片，无需手动保存
- 📝 **中文 README**：全新中文 README 文档，包含完整使用指南和常见端点配置

### 变更
- `.gitignore` 排除 `cap.png`、`caps/` 等本地截图产物

---

## 0.2.0 (2025-07-16)

### 新增
- 🎯 核心 `VisionBridge` 类：代理图片到视觉模型分析
- 📦 MCP 服务器：`describe_image` 和 `analyze_screenshot` 两个工具
- 🗺️ 坐标标注支持：Qwen / Gemini / Anchor / Hanako 四种格式
- 💾 结果缓存：按图片+请求+模型签名缓存分析结果
- 🔌 适配器：OpenAI 和 Anthropic vision adapter
- ✅ 测试套件：~103 个 vitest 测试，无需网络
