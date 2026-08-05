# AI Form Filler — 智能表单填充助手

一键识别网页表单，AI 自动填写。支持自定义个人信息档案，兼容 OpenAI / DeepSeek / 阿里百炼等所有 OpenAI 兼容 API。

**不收集你的数据，用你自己的 API Key。**

## 功能

- **智能字段识别** — AI 自动匹配表单字段与你的个人信息
- **预览与标注** — 填充前预览，标注每个字段来源：`档案`（来自预设信息）或 `AI推荐`（智能生成）
- **自定义字段** — 除预设的 8 个常用字段外，可动态添加任意键值对（GitHub、身份证号等）
- **快捷键** — `Ctrl+Shift+X` 一键填充当前表单（可在 `chrome://extensions/shortcuts` 自定义）
- **多模型兼容** — 支持所有 OpenAI 兼容 API
- **下拉框智能匹配** — 对于 select 控件，自动按文本或值匹配选项

## 安装

### Chrome Web Store（推荐）
> 即将上架

### 开发者模式
1. 下载或克隆本项目
2. 打开 `chrome://extensions`
3. 开启右上角「开发者模式」
4. 点击「加载已解压的扩展程序」→ 选择项目文件夹
5. 点击扩展图标 → 设置 → 配置 API Key

## 配置

打开插件设置页，填写：

| 配置项 | 说明 | 示例 |
|--------|------|------|
| API 地址 | OpenAI 兼容的 chat/completions 端点 | `https://api.deepseek.com/chat/completions` |
| API Key | 你的 API 密钥 | `sk-...` |
| 模型名称 | LLM 模型 | `deepseek-chat` / `qwen-plus` / `gpt-4o-mini` |
| 个人信息 | 姓名、邮箱、手机等 | 填写后 AI 自动匹配 |
| 自定义字段 | 任意键值对 | `GitHub → https://github.com/xxx` |

### 各平台配置示例

| 平台 | API 地址 | 推荐模型 |
|------|---------|---------|
| DeepSeek | `https://api.deepseek.com/chat/completions` | `deepseek-chat` |
| OpenAI | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` |
| 阿里百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen-plus` |
| Ollama (本地) | `http://localhost:11434/v1/chat/completions` | `qwen2.5:7b` |

## 使用

1. 配置好 API Key 和个人信息
2. 浏览任意网页，鼠标悬停在表单上
3. 点击表单右侧出现的 `✨ AI 填充` 按钮
4. 预览填充结果（`档案` = 匹配预设信息，`AI推荐` = 智能生成）
5. 确认 → 完成

或直接按 `Ctrl+Shift+X` 快捷键触发。

## 项目结构

```
ai-form-filler/
├── manifest.json          # Chrome 扩展配置
├── background.js          # Service Worker（API 调用、快捷键）
├── content.js             # 内容脚本（表单检测、填充逻辑、预览）
├── content.css            # 注入样式（按钮、预览弹窗、Toast）
├── icons/                 # 扩展图标
├── options/               # 设置页
│   ├── options.html
│   ├── options.js
│   └── options.css
├── popup/                 # 弹出面板
│   ├── popup.html
│   ├── popup.js
│   └── popup.css
├── demo/                  # 演示页面（含多种表单控件）
│   └── demo.html
└── proxy/                 # 代理后端（可选，控频 + 内置 Key）
    ├── main.py
    ├── .env.example
    └── requirements.txt
```

## 技术栈

- Chrome Extension Manifest V3
- 原生 JavaScript（无框架依赖）
- 所有 OpenAI 兼容 API

## 隐私

- **不收集任何数据** — 无后端服务器，无分析追踪
- **API Key 仅存本地** — `chrome.storage.sync`
- **请求直达 LLM** — 不经过任何中间服务器

## License

MIT