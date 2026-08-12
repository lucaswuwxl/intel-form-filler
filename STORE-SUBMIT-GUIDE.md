# Chrome Web Store 上架提交包（可直接照抄）

> 已核验：ZIP 包、5 张截图、3 张宣传图、隐私政策 URL 均就绪。以下内容按后台页面顺序整理，可直接复制粘贴。

## 1. 上传包（Package）

文件：`release/ai-form-filler-1.2.8.zip`

已确认包内只含运行时文件：`manifest.json`、`background.js`、`content.js`、`content.css`、`options/`、`popup/`、`icons/`。

## 2. 商品详情（Store listing）

### 名称 Name

```
AI Form Filler - 智能填表助手
```

### 简短描述 Summary（132 字符内）

```
一键识别网页表单，AI 智能填充。支持自定义个人信息档案，兼容常见聊天补全 API，隐私优先，数据直连你配置的 API。
```

### 详细描述 Detailed description

```
一键识别网页表单，AI 自动填写。支持自定义个人信息档案，兼容常见聊天补全 API，并支持自定义模型服务地址。

你的数据你做主
- 基础填充直接发送到你配置的 AI 服务商，不经过我们的服务器。
- AI 推荐功能为执行免费额度与 Pro 授权校验，会经作者提供的许可证后端转发，后端不存储表单内容和个人档案。
- 个人信息档案仅保存在浏览器本地。

核心功能
- 智能字段识别：自动识别姓名、邮箱、电话、地址、公司、职位等字段
- 自定义档案：8 个常用字段 + 自定义字段；免费版 5 个，Pro 无限
- 预览模式：填充前预览并逐条勾选
- 随处问：选中网页文字后触发同一个 AI 填充入口即可回答或分析，支持编辑问题、重答、代码块和表格渲染
- 预览最小化：预览可最小化为右下角浮条，便于在页面间复制粘贴
- 快捷键：Ctrl+Shift+X 一键填充
- 多模型兼容：可选择内置服务商，也可填写自定义模型服务地址
- 学习模式（Pro）：AI 生成的字段内容可自动保存到档案
- 免费额度：AI 推荐共 10 次（终身）；基础档案匹配填充不限次数；Pro 解锁无限 AI 推荐与无限自定义字段

如何使用
1. 点击插件图标 → 设置 → 选择服务商并填入 API Key
2. 填写个人信息档案
3. 浏览任意网页，鼠标悬停表单
4. 点击表单旁的 ✨ AI 填充
5. 预览确认后完成
6. 也可选中网页文字后触发同一个 AI 填充入口，自动进入随处问进行 AI 回答或分析

隐私承诺
- 基础填充直连你配置的 AI 服务商
- 随处问仅发送用户主动选中的文字到配置的 AI 服务商，不经过许可证后端
- AI 推荐经许可证后端校验后转发，不存储表单内容
- Pro 激活记录激活码、设备标识、IP 与 Chrome 账号信息，用于防滥用与售后
- 完整隐私政策见 https://ai-form-filler-license.lucaswxl.workers.dev/privacy
```

### 单一用途说明 Single purpose

```
识别并填充网页表单，利用 AI 按用户档案自动填写，减少重复手工填表。
```

### 类别 Category

`效率工具（Productivity）`

### 语言 Language

`中文（简体）`

## 3. 隐私权（Privacy）

### 隐私政策 URL

```
https://ai-form-filler-license.lucaswxl.workers.dev/privacy
```

### 数据使用声明

选择“本扩展会处理用户数据”，并在说明中写明：个人档案、表单字段、AI 推荐用量计数与 Pro 激活记录，具体见隐私政策。

## 4. 权限理由（照抄）

| 权限 | 理由 |
|------|------|
| storage | 在浏览器本地保存用户设置、个人信息档案和使用次数统计。 |
| activeTab | 读取当前标签页的表单结构，用于识别字段并注入“AI 填充”按钮。 |
| contextMenus | 在右键菜单提供“AI 填充”入口；当用户已选中文字时，同一入口会触发随处问。 |
| identity | Pro 激活时获取 Chrome 登录账号邮箱与 ID，用于激活码校验、防止一码多用和售后核对。 |
| 访问所有网站（<all_urls>） | 需要在用户访问的任意网页上识别表单并执行填充，这是核心功能所必需。 |
| all_frames | 表单可能出现在内嵌 iframe（如登录框、支付表单），需要识别所有框架。 |

## 5. 宣传图与图标（Visual assets）

| 用途 | 文件 |
|------|------|
| 商店图标 128x128 | `icons/icon128.png` |
| 小宣传图 440x280 | `store-assets/upload/promo-small-440x280.png` |
| 大宣传图 920x680 | `store-assets/upload/promo-large-920x680.png` |
| 顶部宣传图 1400x560 | `store-assets/upload/promo-marquee-1400x560.png` |

## 6. 截图（Screenshots，1280x800）

| 顺序 | 文件 | 内容 |
|------|------|------|
| 1 | `store-assets/upload/screenshot-1-form-detection.png` | 表单识别 |
| 2 | `store-assets/upload/screenshot-2-preview.png` | 填充预览 |
| 3 | `store-assets/upload/screenshot-3-settings.png` | 设置与档案 |
| 4 | `store-assets/upload/screenshot-4-popup.png` | 插件弹窗 |
| 5 | `store-assets/upload/screenshot-5-long-text.png` | 长文本 AI 生成 |


## 8. 隐私问卷逐项答案（照抄）

### 请求主机权限的理由

```
扩展需要在用户访问的任意网页上识别并填充表单（注册、联系、问卷等），因此必须注入内容脚本并读取当前页面中的表单字段。仅在用户主动触发“AI 填充”时读取表单的标签、类型、placeholder 与选项，不会读取或上传页面中的其他内容，也不会收集浏览历史。
```

### 是否使用远程代码

选择“否”。理由：

```
扩展的全部功能代码（background、content script、popup、options）均打包在扩展包内，不从远程服务器加载或执行任何脚本。扩展仅通过 HTTPS 调用用户自行配置的 AI 服务商 API，发送和接收用于填充的文本数据。
```

### 用户数据收集问卷

| 数据类别 | 是否收集 | 说明 |
|------|------|------|
| 个人身份信息 | 是 | 用户主动填写的个人档案（姓名、邮箱、电话、地址、公司、职位等）存储在浏览器本地；用户触发填充时，表单字段描述与个人档案会发送到其自行配置的 AI 服务商。Pro 激活时记录激活码、设备标识、IP 与 Chrome 账号邮箱，用于防滥用与售后。 |
| 健康信息 | 否 | 不收集。 |
| 财务和付款信息 | 否 | 不收集，交易在闲鱼等外部平台完成。 |
| 身份验证信息 | 是 | 用户配置的 AI API Key 存储在浏览器本地，并发送到对应 AI 服务商；密码字段仅使用用户本地档案中明确配置的密码类值填充，验证码、银行卡等高风险凭证字段默认跳过；Pro 激活码也属于凭证信息。 |
| 个人通讯 | 否 | 不读取邮件、短信或聊天内容，仅处理用户主动触发表单填充时所在页面的表单字段。 |
| 位置 | 是 | Pro 激活时记录 IP 地址与国家/地区，用于激活码校验、防止一码多用与售后争议处理；不采集 GPS 或精确位置。 |
| 网络记录 | 否 | 不收集浏览历史，仅在用户主动触发时读取当前页面的表单结构。 |
| 用户活动 | 否 | 不记录点击、鼠标、滚屏或击键；仅保存 AI 推荐使用次数用于免费额度限制。 |
| 网站内容 | 是 | 用户触发填充时读取当前页面的表单字段（标签、类型、placeholder、选项）并发送到其配置的 AI 服务商用于匹配填充；不读取或上传页面中的其他内容。 |
## 7. 提交顺序

1. Package：上传 `release/ai-form-filler-1.2.8.zip`。
2. Store listing：按第 2 节填写名称、简介、详细描述、类别、语言，并填写单一用途说明。
3. Privacy practices：填写隐私政策 URL、数据使用问卷和权限理由（第 3、4 节）。
4. Visual assets：上传图标、宣传图与截图（第 5、6 节）。
5. 回到商品详情页，检查未完成项（页面会标红），全部完成后点击“提交审核”。
## 9. 联系邮箱设置（提交前必做）

联系邮箱不在商品详情页填写，而是在开发者后台的账号资料里配置：

1. 打开 Chrome Web Store 开发者信息中心：https://chrome.google.com/webstore/devconsole
2. 点击左侧菜单的 **Account（账号）** 页面。
3. 填写以下字段：
   - **Publisher name（发布者名称）**：AI Form Filler（会显示在扩展名称下方）。
   - **Verify your email（验证邮箱）**：填写 `lucaswxl@outlook.com` 并完成验证，这个邮箱会显示在扩展的联系信息中。
   - **Physical address（实体地址）**：由于扩展提供 Pro 付费功能，商店要求填写实体地址；按真实地址填写即可。
4. 保存后回到隐私权页面，把隐私政策 URL 填为：
   `https://ai-form-filler-license.lucaswxl.workers.dev/privacy`

> 注意：Chrome Web Store 的隐私政策 URL 使用 Workers 静态页面，业务后端仍使用 CloudBase。

