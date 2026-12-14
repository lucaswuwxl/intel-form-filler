# Chrome Web Store 上架清单

## 已完成

- [x] manifest.json 版本 1.5.1，与商店填写版本一致
- [x] icons 16/48/128 已就绪
- [x] 截图 5 张：store-assets/screenshots/screenshot-1-form-detection.png ~ screenshot-5-long-text.png
- [x] 小图 440x280：store-assets/tile-440x280.png
- [x] 大图 920x680：store-assets/large-920x680.png
- [x] 隐私政策 URL：https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/privacy（已验证可访问）
- [x] 打包脚本：tools/package-extension.ps1
- [x] 已生成 release/ai-form-filler-1.5.1.zip
- [x] zip 已检查，不含 worker/、cloudbase/、.env、wrangler.toml、store-assets/
- [x] JS 语法检查通过（background/content/options/popup）
- [x] 真实 Chromium 端到端测试 128/128 通过（表单、问卷、试卷识别与回填、密码预览、token/密钥本地直填、等待态、自定义 API 权益缓存、激活码失效降级、失效码免费 AI 额度可用、免费 AI 用量面板可见、随处问统一触发、Markdown 渲染、重答、预览最小化、长标题归纳、多选/下拉编码值学习与回填、大表单并发推荐、100 个自定义字段上限和滚动列表）
- [x] 修复：暂停/启用开关、个人档案改存 local（长文本不再超 sync 8KB 配额）、激活失败不降级为本地通过
- [x] 新增：token/密钥/API Key 等敏感档案字段本地直填，值不发送给 AI，预览掩码显示

## 商店填写文案

- 名称：AI Form Filler - 智能填表助手
- 简短描述（132 字内）：一键识别网页表单，AI 智能填充。支持自定义个人信息档案，兼容常见聊天补全 API，隐私优先，数据直连你配置的 API。
- 详细描述：使用 store-description.md 的内容
- 类别：效率工具
- 语言：中文（简体）
- 版本：1.5.1
- 隐私政策 URL：https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/privacy
- 数据使用：如实填写——本扩展会处理用户数据（详见隐私政策），不要选择“不收集任何数据”

## 权限理由（审核表里照抄）

| 权限 | 理由 |
|------|------|
| storage | 在浏览器本地保存用户设置和个人信息档案 |
| activeTab | 读取当前页面表单结构并注入 AI 填充按钮 |
| scripting | 用于在扩展安装或更新后，将表单识别与填充所需的内容脚本和样式注入到用户已经打开的网页中，使插件无需用户手动刷新页面即可开始工作。该权限仅用于加载本扩展内置的 `content.js` 和 `content.css`，不执行远程代码，不修改与表单填充无关的页面内容，也不收集浏览历史 |
| contextMenus | 在右键菜单提供“AI 填充”入口；有选中文字时同一入口会触发随处问 |
| alarms | 用于定时刷新 Pro 许可证状态和 AI 使用额度缓存，例如每隔一段时间检查许可证是否仍有效，确保免费额度、Pro 权益和撤销状态显示准确。该权限只用于本地定时任务调度，不用于追踪用户行为，也不收集浏览记录 |
| identity | Pro 激活时获取 Chrome 登录账号信息，用于防滥用与售后核验 |
| host_permissions（所有网站） | 插件需要在你访问的任意网页识别表单并执行填充，这是核心功能所必需 |
| all_frames | 表单可能出现在 iframe 中（如内嵌登录/支付表单），需要识别所有框架 |

## 需要你手动完成

1. 注册 Chrome Web Store 开发者账号：https://chrome.google.com/webstore/devconsole
   - 一次性 5 美元，需要真实姓名/地址，通常需要国际支付方式
2. 上传 release/ai-form-filler-1.5.1.zip
3. 按上方文案填写商店详情
4. 提交审核

## 政策风险提示

Pro 激活目前走“闲鱼外部购买 + identity 权限”，未使用 Chrome 内置付费 API，存在商店审核政策风险。若需要稳妥过审，建议改用 Chrome 内置付费、移除 Pro 解锁引导，或按免费扩展上架。

