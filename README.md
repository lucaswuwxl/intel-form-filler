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
- **问卷/试卷智能作答** — 自动识别问卷、调查、试卷页面，按题提取题目和选项，AI 生成答案后预览并回填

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

## 支付宝自动发码（可选）

插件“购买 Pro”默认跳转闲鱼商品页（未开通商户资质阶段）；配置 `PURCHASE_URL` 可改为任意购买地址。后续开通支付宝商户后，`/buy` 可切换为支付宝扫码支付页，支付成功自动发放激活码，后台可查看订单。

支付宝支付采用 `alipay.trade.precreate`（当面付扫码）：购买页展示收款二维码，用户用支付宝扫码付款，后端服务收到异步通知并主动查询订单后自动发码。不需要开通“电脑网站支付”产品。

### 沙箱验证

1. 打开 [支付宝沙箱控制台](https://open.alipay.com/develop/sandbox/app)，获取应用的 APPID、应用私钥、支付宝公钥。
   - `ALIPAY_PRIVATE_KEY` 填沙箱应用的「应用私钥」。
   - `ALIPAY_PUBLIC_KEY` 填沙箱控制台显示的「支付宝公钥」（不是「应用公钥」），用于校验支付宝响应和异步通知。
2. 最新沙箱网关为 `https://openapi-sandbox.dl.alipaydev.com/gateway.do`（生产网关为 `https://openapi.alipay.com/gateway.do`）。
3. 复制 `worker/.env.example` 为 `worker/.env`，填入 `ALIPAY_APP_ID`、`ALIPAY_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`，并保持 `ALIPAY_ENV=sandbox`。
4. 运行 `.\deploy.ps1`，脚本会部署 Worker 并把支付宝配置上传为 Cloudflare Secret。
5. 打开 `https://<你的 CloudBase 默认域名>/buy` 测试下单；购买页会展示支付宝收款二维码，用沙箱买家账号扫码完成支付后，页面会自动展示激活码。
6. 如配置有问题，可打开 `https://<你的 CloudBase 默认域名>/api/pay/diagnose` 查看每项配置检查结果（配置缺失、密钥配对、网关连通、支付宝公钥校验）。

### 切生产

1. 将支付宝应用切换为已签约的真实应用，使用真实 APPID 和应用私钥。
2. 将 `ALIPAY_ENV` 改为 `prod`，或显式设置 `ALIPAY_GATEWAY=https://openapi.alipay.com/gateway.do`。
3. 在支付宝后台把异步通知地址配置为 `https://<你的 CloudBase 默认域名>/api/pay/notify`。
4. 保证 KV 中已有足够未使用的激活码（管理后台一键生成）。

### 订单核对

- 公开查询：`GET /api/order/{out_trade_no}`
- 订单同步：`GET /api/pay/query?out_trade_no={out_trade_no}`（调用支付宝交易查询并验签）
- 管理后台：`/admin-orders`（输入管理 Token 查看订单、支付宝交易号、买家账号、已发放激活码）

## 使用

1. 配置好 API Key 和个人信息
2. 浏览任意网页，鼠标悬停在表单上
3. 点击表单右侧出现的 `✨ AI 填充` 按钮
4. 预览填充结果（`档案` = 匹配预设信息，`AI推荐` = 智能生成）
5. 确认 → 完成

或直接按 `Ctrl+Shift+X` 快捷键触发。

## 购买与激活 Pro

1. 打开插件设置页，点击「购买 Pro」，或直接访问 `https://<你的 CloudBase 默认域名>/buy`，会自动跳转到闲鱼商品页。
2. 在闲鱼拍下并完成支付（支付宝支付）。
3. 卖家在闲鱼聊天/订单中发送激活码 `AFF-XXXX-XXXX-XXXX`。
4. 把收到的激活码粘贴到设置页「Pro 许可证」输入框，点击「激活」。
5. 激活成功后按钮变为「已激活」，自定义字段、AI 推荐、学习模式等 Pro 功能解锁。
6. 一个激活码只能激活一次；重复激活会提示「该激活码已被使用」或绑定设备不一致。

> 卖家侧：可在 `https://<你的 CloudBase 默认域名>/admin` 一键生成、查看、导入、重置、删除激活码。激活码使用密码学随机生成（`AFF-XXXX-XXXX-XXXX`），不可预测；新密钥既可以在激活时由 Worker 自动向 Gumroad 校验并入库，也可以通过后台手动导入。发生退款争议时，卖家可在后台对该激活码执行「重置/删除」，即可撤销对方已激活的 Pro 权限。

## 部署后端服务

推荐使用腾讯云 CloudBase：国内直连、默认 HTTPS 域名、无需代理和备案。按 [cloudbase/README.md](cloudbase/README.md) 创建环境、数据库集合、云函数与 HTTP 云接入后，把插件 `background.js` 和 `options/options.js` 里的服务地址替换为 CloudBase 默认域名。

原 Cloudflare Worker 部署脚本保留为备选：

```powershell
cd ai-form-filler
.deploy.ps1
```

首次运行会自动执行 `npm install` 安装 wrangler。Cloudflare API Token 按以下顺序读取：`-ApiToken` 参数 → 环境变量 `CF_API_TOKEN` → `worker/.env` 文件 → 交互输入。复制 `worker/.env.example` 为 `worker/.env` 并填入 Token 后，之后每次直接运行脚本即可。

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
