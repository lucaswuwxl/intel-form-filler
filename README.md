# AI Form Filler — 智能表单填充助手

一键识别网页表单，AI 自动填写。支持自定义个人信息档案，兼容 OpenAI / DeepSeek / 阿里百炼等所有 OpenAI 兼容 API。

**不收集你的数据，用你自己的 API Key。**

## 功能

- **智能字段识别** — AI 自动匹配表单字段与你的个人信息
- **预览与标注** — 填充前预览，标注每个字段来源：`档案`（来自预设信息）或 `AI推荐`（智能生成）
- **自定义字段** — 除预设的 8 个常用字段外，可添加最多 100 个自定义键值对（GitHub、身份证号等），避免档案过大造成 AI token 浪费
- **敏感字段本地直填** — 档案里的 token、密钥、API Key 等敏感词条只在本机匹配对应输入框后直接回填，值不会发送给 AI；预览中以掩码显示
- **快捷键** — `Ctrl+Shift+X` 一键填充当前表单（可在 `chrome://extensions/shortcuts` 自定义）
- **多模型兼容** — 支持所有 OpenAI 兼容 API
- **本地模型接入** — 内置 Ollama / LM Studio / llama.cpp / vLLM 预设，填好地址即可用，**不需要 API Key**、数据不出本机、不消耗免费 AI 推荐次数
- **模型列表检测** — 设置页「检测模型」一键读取本机已安装模型（`/v1/models`，本地服务兜底 `/api/tags`），不用手记模型名
- **模型不可用自动降级** — 连不上、超时（默认 120s，本地模型 180s）、Key 失效、限流或返回无法解析时，不再弹报错，自动改用**本地档案匹配**把能填的字段先填好，并在预览顶部标明原因
- **服务商配置记忆** — 切换 DeepSeek / OpenAI / 自定义 API / 本地模型时分别保留 endpoint、模型和 Key 草稿，DeepSeek 默认模型为 `deepseek-v4-flash`
- **下拉框智能匹配** — 对于 select 控件，自动按文本或值匹配选项
- **问卷/试卷智能作答** — 自动识别问卷、调查、试卷页面，按题提取题目和选项，AI 生成答案后预览并回填
- **大表单并发推荐** — 字段较多时自动分片并发请求 AI，再按原字段顺序合并结果，减少等待时间
- **生成等待提示** — AI 生成期间显示页面级等待状态，结果返回后自动切换到预览
- **随处问** — 选中网页文字后触发智能入口（右键 AI 填充或快捷键）即可 AI 回答/分析；没有选中文字时快捷键只填表，不会误开提问框；预览里可编辑问题并重答，支持 Markdown 表格、代码块和行内代码渲染
- **预览最小化** — 填表预览和随处问预览都可最小化为右下角浮条，便于在页面间复制粘贴；手动关闭或下一次预览出现前不会自动消失

## 安装

### Chrome Web Store（推荐）
> [在 Chrome Web Store 安装](https://chromewebstore.google.com/detail/icphdpdklolemhlljeemankinabcdpig)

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
| API 地址 | OpenAI 兼容端点；可填完整 `chat/completions`，也可填常见 base URL | `https://api.deepseek.com/chat/completions` / `https://relay.example.com/v1` |
| API Key | 你的 API 密钥 | `sk-...` |
| 模型名称 | LLM 模型 | `deepseek-v4-flash` / `qwen-plus` / `gpt-4o-mini` |
| 个人信息 | 姓名、邮箱、手机等 | 填写后 AI 自动匹配 |
| 自定义字段 | 任意键值对 | `GitHub → https://github.com/xxx` |

### 各平台配置示例

| 平台 | API 地址 | 推荐模型 |
|------|---------|---------|
| DeepSeek | `https://api.deepseek.com/chat/completions` | `deepseek-v4-flash` |
| OpenAI | `https://api.openai.com/v1/chat/completions` | `gpt-4o-mini` |
| 阿里百炼 | `https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions` | `qwen-plus` |
| Ollama (本地) | `http://127.0.0.1:11434/v1/chat/completions` | `qwen2.5:7b`（点「检测模型」自动读取已安装模型） |
| LM Studio (本地) | `http://127.0.0.1:1234/v1/chat/completions` | 已加载的模型 id |
| llama.cpp (本地) | `http://127.0.0.1:8080/v1/chat/completions` | 启动时 `-m` 指定的模型名 |
| vLLM (本地) | `http://127.0.0.1:8000/v1/chat/completions` | 服务加载的模型名 |

### 本地模型使用要点

1. 先在设置里把「服务商」切到 Ollama / LM Studio / llama.cpp / vLLM，API Key 留空即可保存。
2. 选好本地服务商后会自动读一次本机模型列表，模型名以下拉框呈现，直接选就行；列表里没有想要的模型（或服务没启动、读不到列表）时，界面静默退回输入框，手动填模型名即可，不会弹错误打扰。也可随时点「检测模型」重新读取，或点「手动输入」切回输入框。
3. 本地模型部署在局域网其他机器时，地址填 `http://192.168.x.x:11434/v1/chat/completions` 也能直连（扩展只对私有网段的 http 地址放行）。
4. 本地模型模式不经过云端授权代理、不计入 AI 推荐次数，AI 推荐可以无限制使用。
5. 填充、随处问（划词提问）、输入框 AI 联想共用同一套配置判定（设置页一项配置全功能生效），本地模型不需要 API Key，任何入口都不会再提示"未配置 Key"。
6. 模型没启动或加载失败时，填充会自动降级为本地档案匹配，不会报错中断。
7. 本地模式会自动关闭 thinking 模型的思考过程（请求带 `reasoning_effort: "none"`）。同一张 8 字段表单，qwen3.5:4b 开着思考约 14 秒，关掉约 2 秒，填充结果一致；Ollama 还会带 `keep_alive: 30m` 常驻模型，避免空闲后重新加载。
8. **连不上但服务确实在跑**时按这个顺序自查（v1.5.2 起大部分会自动处理）：
   - **先确认扩展是不是新加载的**：清单里的静态放行规则只有「重新加载扩展」（`chrome://extensions` 里点本扩展的刷新按钮）或重启浏览器之后才存在。用旧版代码跑，就会出现「检测模型能读到列表，但测试连接回 403 空响应」——v1.5.3 起设置页会直接在顶部提示你去重新加载；
   - 地址写成 Ollama 原生接口（`…/api/chat`、`…/api/generate`）会被自动改写成 `…/v1/chat/completions`，不用手动改；
   - `https://127.0.0.1:11434` 这类协议写错，扩展会自检同源 http 地址并纠正后重试，纠正结果写回设置；
   - 只选了服务商、地址空着，会按该服务商默认地址（如 `http://127.0.0.1:11434/v1/chat/completions`）兜底；
   - 仍失败时看填充预览顶部的降级原因（已列出试过的地址），再点设置页「测试连接」看具体返回；Ollama 的 403 空响应表示 Origin 未放行，扩展已用清单静态规则自动处理，无需设置 `OLLAMA_ORIGINS`。

自定义中转站建议优先填写 `https://中转站域名/v1` 或其文档给出的完整 `/chat/completions` 地址。插件会自动补全常见 base URL，并在模型服务拒绝 `temperature`、`max_tokens`、system role 等参数时自动降级重试。

## 支付宝自动发码（可选）

插件“购买 Pro”默认跳转闲鱼商品页（未开通商户资质阶段）；配置 `PURCHASE_URL` 可改为任意购买地址。后续开通支付宝商户后，`/buy` 可切换为支付宝扫码支付页，支付成功自动发放激活码，后台可查看订单。

支付宝支付采用 `alipay.trade.precreate`（当面付扫码）：购买页展示收款二维码，用户用支付宝扫码付款，后端服务收到异步通知并主动查询订单后自动发码。不需要开通“电脑网站支付”产品。

### 沙箱验证

1. 打开 [支付宝沙箱控制台](https://open.alipay.com/develop/sandbox/app)，获取应用的 APPID、应用私钥、支付宝公钥。
   - `ALIPAY_PRIVATE_KEY` 填沙箱应用的「应用私钥」。
   - `ALIPAY_PUBLIC_KEY` 填沙箱控制台显示的「支付宝公钥」（不是「应用公钥」），用于校验支付宝响应和异步通知。
2. 最新沙箱网关为 `https://openapi-sandbox.dl.alipaydev.com/gateway.do`（生产网关为 `https://openapi.alipay.com/gateway.do`）。
3. 复制 `cloudbase/.env.example` 为 `cloudbase/.env`，填入 `ALIPAY_APP_ID`、`ALIPAY_PRIVATE_KEY`、`ALIPAY_PUBLIC_KEY`，并保持 `ALIPAY_ENV=sandbox`；也可以直接在 CloudBase 控制台的云函数环境变量中配置。
4. 运行 `.\deploy.ps1 -SyncEnv`，脚本会部署 CloudBase 云函数并把 `cloudbase/.env` 中的环境变量合并到云函数配置；如果已在控制台配置环境变量，运行 `.\deploy.ps1` 即可。
5. 打开 `https://<你的 CloudBase 默认域名>/buy` 测试下单；购买页会展示支付宝收款二维码，用沙箱买家账号扫码完成支付后，页面会自动展示激活码。
6. 如配置有问题，可打开 `https://<你的 CloudBase 默认域名>/api/pay/diagnose` 查看每项配置检查结果（配置缺失、密钥配对、网关连通、支付宝公钥校验）。

### 切生产

1. 将支付宝应用切换为已签约的真实应用，使用真实 APPID 和应用私钥。
2. 将 `ALIPAY_ENV` 改为 `prod`，或显式设置 `ALIPAY_GATEWAY=https://openapi.alipay.com/gateway.do`。
3. 在支付宝后台把异步通知地址配置为 `https://<你的 CloudBase 默认域名>/api/pay/notify`。
4. 保证 CloudBase 数据库中已有足够未使用的激活码（管理后台一键生成）。

### 订单核对

- 公开查询：`GET /api/order/{out_trade_no}`
- 订单同步：`GET /api/pay/query?out_trade_no={out_trade_no}`（调用支付宝交易查询并验签）
- 管理后台：`/admin-orders`（输入管理 Token 查看订单、支付宝交易号、买家账号、已发放激活码）

## 使用

1. 配置好 API Key 和个人信息
2. 浏览任意网页，鼠标悬停在表单上
3. 点击表单右侧出现的 `✨ AI 填充` 按钮
4. 等待 AI 识别字段并生成结果；页面会显示等待提示
5. 预览填充结果（`档案` = 匹配预设信息，`AI推荐` = 智能生成）
6. 确认 → 完成

或直接按 `Ctrl+Shift+X` 快捷键触发。

## 版本更新

### v1.5.4

- 彻底修掉"什么都没选中，按快捷键还是弹随处问"：随处问的唯一触发条件是**页面上真的选中了一段文字**（或右键菜单显式进入）。
- 两处漏口都堵上了：① `content.js` 在"页面没有可填字段"时原来会直接 `showAskPreview({composer:true})` 开提问框，现在改成一句可执行提示（`mode:'no-target'`）；② 后台扫描 iframe 选区的 `findFrameWithSelection` 原来不看 `isCollapsed`、也不排除"光标在 INPUT/TEXTAREA 里"的编辑选区，现在两者都判，输入框内的选区不再被当成选中文字路由到随处问。
- 新增 E2E：无字段且无选中的页面按快捷键 → 只有提示、无 `.aff-ask-overlay`、不发模型请求；同一页面**真的选中文字**时随处问仍正常打开（保证这条入口没被误杀）。

### v1.5.3

- 修掉「本地模型在跑还是连不上」的真正剩余原因：**静态放行规则只在扩展被重新加载后才存在**。用旧版 manifest 运行时会表现为「检测模型能读到 2 个模型，但测试连接回 `HTTP 403` 空响应」（已实测复现），重载扩展后立刻连通。
- 扩展现在能自己判断这件事：后台读取 `getEnabledRulesets()`，发现缺少 `local_ai_origin` 规则集时，设置页顶部显示提示条「本地模型放行规则还没生效：请在 chrome://extensions 点本扩展的「重新加载」（只需一次）」，并带一个直达 `chrome://extensions` 的按钮。
- 403 空响应的文案改成可执行动作（不再只是 `HTTP 403 (standard):`）：填充链路和设置页「测试连接」都直接告诉你"去重新加载扩展"。
- 新增 E2E 用例覆盖该状态（禁用静态规则集后打开设置页，断言提示条出现且文案含 `chrome://extensions`）。

### v1.5.2

- 快捷键只填「光标所在的那张表」：光标优先 → 15 秒内最近焦点 → 页面唯一可见表单 → 有歧义时弹出小选择器（↑↓ 选、Enter 填、Esc 取消）；子框架里填表会路由到焦点所在的 iframe，不再退化成"页面上第一个 form"。
- 填充后提示可选「撤销」，Esc 可关掉预览/选择器；搜索框不会被当成表单填充，而是提示"先点进目标输入框"。
- 修复光标在输入框里却弹出「随处问」的问题：Chromium 会把输入框内的选区同步到 `window.getSelection()`，站点聚焦即全选时会被误判成"选中文字"；现在快捷键在输入框内一律按填表处理。
- 光标停在密码框/验证码/只读等不可填控件时给明确提示（如"这是密码框，插件不会自动填密码"），不再落到「随处问」；密码框也不再记为焦点锚点。
- 本地模型"服务在跑却连不上"的修复：去 Origin 的规则改为**清单静态规则**（`rules/local_ai_origin.json`），浏览器一启动就生效，不再依赖后台 Service Worker 先跑一遍；地址写成 Ollama 原生 `/api/chat`、`/api/generate` 会自动改写成 `/v1/chat/completions`；`https://127.0.0.1` 之类协议写错会自检并纠正后重试（并写回配置）；只选了服务商、地址留空时按该服务商默认地址兜底。
- 连不上时的报错改为可执行提示：列出试过的地址，并指向设置页的「测试连接」；设置页的「检测/测试连接」会先确保去 Origin 的规则已生效，避免刚装好扩展就 403。

### v1.5.1

- 修复本地模型请求被 Ollama 直接 403 拒绝的问题：扩展发起的请求会带上 `chrome-extension://` 的 Origin，Ollama 默认只放行 localhost；扩展侧自动改写请求头，用户不需要改 `OLLAMA_ORIGINS`。
- 本地模型默认关闭思考模式（`reasoning_effort: "none"`）并带 `keep_alive` 常驻：同一张 8 字段表单，`qwen3.5:4b` 从 18–24 秒降到约 2 秒，模型也不会闲置 5 分钟就被卸载。
- AI 配置判定收敛到后台一个入口：填充、随处问、输入框 AI 联想、popup 状态都说同一套结论；本地模型不再误报“还没有填写 API Key”，清空 Key 或模型名后也不会被其他服务商的旧配置兜回。
- 随处问不再依赖表单：页面既没有表单也没有选中文字时，直接打开提问框（输入问题点「提问」），不再提示“未检测到表单”；选中文字在 iframe 里时由顶层页面作答。
- 设置页模型名改为自动探测下拉框，探测失败静默退回手动输入，不弹错误。
- 打包脚本在 `.extension-build` 目录被占用、旧 zip 已存在时不再失败。

### v1.5.0

- 新增本地模型接入：内置 Ollama / LM Studio / llama.cpp / vLLM 预设，无需 API Key、数据不出本机、不消耗 AI 推荐额度；支持局域网私有网段的 http 直连。
- 设置页新增「检测模型」：读取 `/v1/models`，本地服务兜底 Ollama `/api/tags`，切换本地服务商时自动探测，模型名可直接从下拉列表选。
- 模型不可用时自动降级：连不上、超时、Key 失效、限流、返回无法解析或结果为空时，改为本地档案匹配填充，预览顶部说明降级原因，不再只弹红色报错。
- 模型请求增加超时保护（云端 120s、本地 180s），避免本地模型卡死时一直转圈。
- 大表单分片改为容错合并：部分分片失败时保留成功的字段，全部失败才整体降级。
- 未配置 Key / 未选择模型时直接走本地档案匹配，而不是提示「请先配置 API Key」。

### v1.4.1

- 改进金数据等复杂表单的长标题识别，预览中自动归纳过长标题，同时保留完整标题提示。
- 修复学习模式在 AI 填充后未更新、复选/下拉学习到编码值、多选和下拉档案无法正确回填的问题。
- 文本字段学习改为离开输入框时保存，减少编辑过程中的频繁写入。
- 大表单 AI 推荐自动分片并发请求后合并结果，字段多时更快返回。
- 自定义档案字段增加 100 个上限，设置页字段列表改为内部滚动，防止档案过大导致 token 消耗过量。

### 随处问

1. 在任意网页选中一段文字（**页面上的文字**）
2. 触发智能入口：右键选择 `✨ AI 填充`，或直接按 `Ctrl+Shift+X`
3. 有选中文字时会自动进入随处问；没有选中文字但有表单时仍按原逻辑执行表单填充
   - 例外：光标落在输入框/文本域里时，按快捷键**一定是填表**（哪怕输入框里的内容被整段选中），因为那是编辑选区，不是"选中文段"
   - 光标停在密码框、验证码、只读或禁用控件上且页面上没有其他可填字段时，会给出具体提示，不会弹出随处问
4. 页面上既没有表单、也没有选中文字时，快捷键只给一句提示（"没找到可填写的表单…想让 AI 回答，先选中网页文字再按快捷键"），**不会再自动弹出提问框**；提问框只在"确实选中了文字"或已有回答后编辑问题时出现
5. 选中的文字在 iframe（内嵌编辑器、嵌入表单、文档预览等）里也能识别，预览始终显示在顶层页面上
6. 在预览界面查看、复制或最小化回答；也可以编辑问题后重新提问
7. 长内容点击回答区域可打开详情，代码块和表格会保持渲染

## 购买与激活 Pro

1. 打开插件设置页，点击「购买 Pro」，或直接访问 `https://<你的 CloudBase 默认域名>/buy`，会自动跳转到闲鱼商品页。
2. 在闲鱼拍下并完成支付（支付宝支付）。
3. 卖家在闲鱼聊天/订单中发送激活码 `AFF-XXXX-XXXX-XXXX`。
4. 把收到的激活码粘贴到设置页「Pro 许可证」输入框，点击「激活」。
5. 激活成功后按钮变为「已激活」，自定义字段、AI 推荐、学习模式等 Pro 功能解锁。
6. 一个激活码只能激活一次；重复激活会提示「该激活码已被使用」或绑定设备不一致。

> 卖家侧：可在 `https://<你的 CloudBase 默认域名>/admin` 一键生成、查看、查询、导入、重置、失效、恢复、删除激活码。激活码使用密码学随机生成（`AFF-XXXX-XXXX-XXXX`），不可预测；新密钥既可以在激活时由 CloudBase 后端自动向 Gumroad 校验并入库，也可以通过后台手动导入。发生退款争议时，卖家可在后台对该激活码执行「失效」，客户端会在浏览器启动或约每 30 分钟校验后撤销本地 Pro 权益；「重置」用于解绑设备并让激活码回到未使用状态。

## 部署后端服务

推荐使用腾讯云 CloudBase：国内直连、默认 HTTPS 域名、无需代理和备案。按 [cloudbase/README.md](cloudbase/README.md) 创建环境、数据库集合、云函数与 HTTP 云接入后，把插件 `background.js` 和 `options/options.js` 里的服务地址替换为 CloudBase 默认域名。

当前仓库后端部署入口已统一为 CloudBase：

```powershell
cd ai-form-filler
.\deploy.ps1

# 首次未登录 CloudBase CLI 时
.\deploy.ps1 -Login

# 需要把 cloudbase/.env 中的变量合并到云函数配置时
.\deploy.ps1 -SyncEnv
```

脚本默认读取 `cloudbaserc.json` 里的环境 ID 与函数名，部署 `cloudbase/` 目录到 CloudBase。HTTP 云接入仍需在 CloudBase 控制台中绑定到 `ai-form-filler` 函数，路径透传到 `/` 和 `/api/*`。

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
├── cloudbase/             # CloudBase 云函数后端
│   ├── index.js
│   ├── package.json
│   └── .env.example
├── cloudbaserc.json       # CloudBase CLI 部署配置
├── deploy.ps1             # CloudBase 部署脚本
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

- **不做分析追踪** — 不采集网页浏览记录或表单提交结果
- **API Key 仅存本地** — `chrome.storage.local`，不会通过 Chrome 同步
- **敏感字段不出本机** — token、密钥、API Key 等敏感词条值不发送给 AI 服务商，仅用于本地表单匹配回填
- **自定义 API 模型请求直连** — 选择自定义 API 时，扩展后台直接请求你的模型端点，不经过 CloudBase 推荐代理
- **CloudBase 处理授权与额度** — Pro 激活、用量状态、内置 provider 的 AI 推荐代理、自定义 API 的 Pro 权益校验会请求 CloudBase；客户端会在浏览器启动和约每 30 分钟校验激活码是否仍有效；自定义 API 权益确认在同一浏览器会话内缓存，权益接口不接收 API Key、表单字段或模型返回内容

## License

MIT
