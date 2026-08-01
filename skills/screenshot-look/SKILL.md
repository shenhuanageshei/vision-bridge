---
name: screenshot-look
description: 分析截图/屏幕截图（screenshot analysis）。当用户说"看截图"、"帮我看看/分析这个截图"、"这个报错是什么"、或需要理解图片内容时使用。通过 vision-bridge CLI 调用视觉模型，返回结构化文字描述（界面文字、布局、报错信息、可选坐标）。适用于所有能运行 shell 命令的 agent 环境，不依赖任何 MCP 工具。
---

# 截图分析（vision-bridge）

## 用途

纯文本模型无法直接"看"图片时，将截图交给视觉模型分析并返回结构化文字描述。
视觉模型通过 `VISION_BRIDGE_*` 环境变量 / `.env` 配置（见项目 README）。

## 使用步骤

### 1. 查看已保存的截图

```
{{VISION_BRIDGE_CLI}} list
```

→ 列出 `caps/` 目录下所有 `shot_N.png` 的绝对路径与数量。
用户可能已经截过多张图（剪贴板守护会自动保存），先 list 再决定分析哪张。

### 2a. 分析刚截的图（剪贴板直取，推荐）

用户刚按过 `Win+Shift+S`：

```
{{VISION_BRIDGE_CLI}} clip --question "<问题>"
```

→ 自动保存剪贴板图片为下一个 shot 并立即分析。

### 2b. 分析指定截图文件

```
{{VISION_BRIDGE_CLI}} analyze "<绝对路径/caps/shot_N.png>" --question "<问题>"
```

### 3. 使用分析结果

- 以 CLI 输出的描述为准（含 `image_overview` / `visible_text` / `objects_and_layout` / `charts_or_data` / `user_request_answer` 等字段）
- 若输出含 `<visual-primitives>` 坐标块（0-1000 归一化），可用于回答"元素在哪"类问题

## 问题模板

- **报错排查**：这个报错信息是什么？可能的原因和解决办法？
- **UI 定位**：帮我找到[元素]的位置，给出坐标
- **内容理解**：这张图 / 这个界面在做什么？
- **多图对比**：依次分析 `caps/` 下多张截图并总结差异

## 注意事项

- 用户未指定问题时，默认请求：详细描述图片，包括所有可见文字、UI 元素、报错信息与布局
- **不要编造图片中不存在的内容**；一切以 CLI 返回的描述为准
- CLI 失败（非零退出码）：把 stderr 输出转述给用户；常见原因是 `VISION_BRIDGE_API_KEY` 未配置、网络不可用、或文件路径错误
- 每次 `Win+Shift+S` 后新截图会自动保存到 `caps/`（watchdog 守护），无需用户手动保存
