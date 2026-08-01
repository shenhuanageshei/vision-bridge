# 更新日志

## 0.2.1 (2026-08-01)

### 新增
- 🔥 **剪贴板截图文工作流**：纯文本 LLM 用户可通过 `Win+Shift+S` + "看截图" 命令，由 AI 自动从剪贴板读取并分析图片，无需手动保存
- 📸 **多张截图支持**：提供 `capture.bat` 工具，自动编号保存剪贴板图片到 `caps/` 目录
- 📝 **中文 README**：全新中文 README 文档，包含完整使用指南和常见端点配置

### 变更
- `.gitignore` 排除 `cap.png`、`caps/` 等本地截图产物
- 更新依赖版本

---

## 0.2.0 (2025-07-16)

### 新增
- 🎯 核心 `VisionBridge` 类：代理图片到视觉模型分析
- 📦 MCP 服务器：`describe_image` 和 `analyze_screenshot` 两个工具
- 🗺️ 坐标标注支持：Qwen / Gemini / Anchor / Hanako 四种格式
- 💾 结果缓存：按图片+请求+模型签名缓存分析结果
- 🔌 适配器：OpenAI 和 Anthropic vision adapter
- ✅ 测试套件：~103 个 vitest 测试，无需网络
