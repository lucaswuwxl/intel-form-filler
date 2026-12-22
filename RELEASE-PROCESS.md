# AI Form Filler 测试、打包与发布流程

本文是后续版本发布的标准流程。测试、打包、CloudBase 发布、Chrome Web Store 提交都按本文和仓库脚本执行；如果脚本或发布策略变化，必须同步更新本文。

## 1. 流程目标

- 每次发布前都跑同一套检查，避免只靠手工记忆。
- 打包产物固定命名为 `release/ai-form-filler-<version>.zip`。
- 发布包只包含 Chrome 扩展运行所需文件，不包含源码文档、CloudBase 后端、`.env`、`node_modules`、旧 Worker 文件或历史产物。
- CloudBase 后端发布和 Chrome 扩展发布分开管理，但完整发布可以用一个脚本串起来。

## 2. 标准命令

所有命令都在项目根目录执行：

```powershell
cd C:\Users\lucas\Documents\创业idea\ai-form-filler
```

| 目标 | 命令 | 说明 |
| --- | --- | --- |
| 标准发布前检查 | `npm run release:check` | 语法检查 + CloudBase 函数检查 + 本地 E2E |
| 本地检查并打包 | `npm run release:local` | 发布扩展包前的默认命令 |
| 检查、打包并部署 CloudBase | `npm run release:cloudbase` | 后端也要发布时使用 |
| 只打包扩展 | `npm run package` | 生成 `release/ai-form-filler-<version>.zip` |
| 只部署 CloudBase | `npm run deploy:cloudbase` | 不重新打包扩展，只发布后端 |
| 可选真实页面 E2E | `npm run test:e2e:live` | 针对线上腾讯问卷页面的手工辅助验证 |

## 3. AI 调用路由

当前发布策略是混合架构：

- 内置 provider 的 AI 推荐和问卷/试卷作答走 CloudBase `/api/ai/recommend`，由后端负责免费额度、Pro 校验、公共 endpoint 策略和兼容代理。
- 自定义 provider 的模型请求走浏览器扩展后台直连用户配置的 OpenAI-compatible endpoint，不经过 CloudBase 推荐代理，不消耗 CloudBase LLM 代理能力。
- 自定义 provider 的 AI 推荐和问卷/试卷作答必须使用服务端确认过的 Pro 权益；浏览器会话内同一设备和 license 会缓存确认结果，未缓存时通过 CloudBase `/api/ai/direct-usage` 校验。该接口不接收 API Key、表单字段、个人档案或模型返回内容。
- Pro 激活码状态必须由 CloudBase 最终裁决；客户端在浏览器启动和约每 30 分钟调用 `/api/ai/status` 静默校验，服务器明确返回 `revoked` / `expired` / `device_mismatch` 时要立即撤销本地 Pro 权益。网络失败只允许使用最近一次成功校验后的短期宽限缓存。
- 自定义直连默认要求 `https://`；本地模型允许 `http://localhost`、`http://127.0.0.1`、`http://[::1]`。
- 用户 API Key 只存 `chrome.storage.local`，不能同步到 `chrome.storage.sync`，也不能写入文档、日志或提交记录。
- 密码、token、admin token、license key 等敏感档案字段不能进入 AI prompt；密码只能从本地档案合并到填充结果。

因此，接口相关改动发布前需要同时验证：

- 内置 provider 推荐仍会走 CloudBase，并正确处理 `quota_exhausted` / `rate_limited` fallback。
- 自定义 provider 开启 AI 推荐时仍直连用户 endpoint，不调用 CloudBase `/api/ai/recommend`；首次或未命中缓存时必须通过 `/api/ai/direct-usage` 获得 `pro=true`，后续同会话重复推荐不能重复调用该接口。
- 自定义直连的请求兼容降级仍可用，包括自动补全 `/chat/completions`、去掉不兼容参数、`max_tokens` / `max_completion_tokens` 重试。

## 4. 发布前准备

1. 确认当前改动只包含本次发布需要的内容：

```powershell
git status --short
git diff --stat
```

2. 如果要发布新扩展版本，保持三个版本号一致：

- `manifest.json` 中的 `version`
- `package.json` 中的 `version`
- `options/options.html` 底部展示的 `AI Form Filler v<version>`

3. 确认没有把敏感信息提交进仓库：

- 不提交 `cloudbase/.env`
- 不提交真实 API Key、`ADMIN_TOKEN`、支付私钥、许可证批量数据
- 不提交 `release/*.zip`，发布包默认由 `.gitignore` 忽略

4. 如果涉及权限、隐私、支付或后端策略变化，同步检查：

- `privacy-policy.md`
- `STORE-SUBMIT-GUIDE.md`
- `STORE-CHECKLIST.md`
- `cloudbase/README.md`

## 5. 测试标准

发布前必须通过：

```powershell
npm run release:check
```

该命令会执行：

- `npm run check`：检查扩展侧 JavaScript 语法。
- `npm run test:cloudbase`：检查 CloudBase 函数入口语法。
- `npm run test:e2e`：用 Playwright 加载扩展和 mock API，验证核心填表流程。

当前 E2E 覆盖重点包括：

- 普通输入框、文本域、下拉框、单选、多选、contenteditable 填充。
- 问卷、试卷、腾讯问卷、fieldset/ARIA 等复杂页面识别。
- 自定义中转站 base URL 归一化和模型参数降级重试。
- 服务商下拉配置隔离与纠偏：DeepSeek 默认模型保持 `deepseek-v4-flash`，不能串用 OpenAI 的 `gpt-4o-mini`。
- Pro 许可状态和免费额度逻辑。
- 自定义 API 的 Pro 权益会话缓存：同一浏览器会话内重复推荐不能重复调用 `/api/ai/direct-usage`。
- 激活码失效降级：模拟 `/api/ai/status` 返回 `revoked` 后，客户端 `licenseActive` 必须变为 `false`。
- 失效码免费额度：失效/过期/设备不匹配的激活码只撤销 Pro，内置 provider 的 AI 推荐仍按免费 10 次额度可用；成功消耗后 popup 必须显示最新用量。
- 密码字段：密码不泄露给 AI、预览默认遮罩、可显示/隐藏本地明文、确认后正确填充。
- AI 生成等待态：点击后等待层出现，预览打开后自动消失。
- 随处问：选中文字后通过统一智能入口（右键 AI 填充或快捷键）触发 AI 回答/分析；预览问题可编辑并重答，预览与详情均能渲染 Markdown 表格、代码块和行内代码。
- 无表单页面：既没有表单也没有选中文字时触发入口，直接打开随处问输入框（可键入问题点「提问」），不得提示“未检测到表单”。
- iframe 选区：选中文字在子框架里时，后台把文字交给顶层页面展示预览，子框架内不得弹出被裁切的预览，也不得报“未检测到表单”。
- 预览最小化：填表预览与随处问预览最小化后不阻挡页面操作，恢复后仍可继续确认填充、复制回答或重答。
- 长标题与复杂表单：金数据等页面的长标题字段可被识别，预览显示归纳标题并保留完整标题。
- 多选/下拉编码选项：学习时保存可读标签，已有档案可正确勾选或选中编码选项。
- 大表单性能：普通 AI 推荐在字段较多时自动分片并发请求，再按原字段顺序合并。
- 自定义档案管理：Pro 自定义字段上限为 100，设置页列表内部滚动，保存时会裁剪超额字段。

真实页面验证不是每次发布强制项，但遇到页面识别、问卷、预览、填充策略相关改动时建议运行：

```powershell
npm run test:e2e:live
```

如果这一步失败，先判断是真实页面结构变化、网络问题，还是扩展逻辑回归。真实页面测试不能替代 `npm run release:check`。

## 6. 打包标准

发布扩展包前执行：

```powershell
npm run release:local
```

该命令会先跑完整检查，再调用：

```powershell
npm run package
```

打包脚本是：

```text
tools/package-extension.ps1
```

脚本会自动完成：

- 读取 `manifest.json` 的版本号。
- 校验 `manifest.json`、`package.json`、`options/options.html` 展示版本一致。
- 检查扩展必需文件是否存在。
- 用 Terser 压缩发布包内的 JavaScript，不生成 source map。
- 删除同名旧 zip 后重新生成发布包。
- 校验 zip 内部文件清单和预期完全一致。

发布包文件名：

```text
release/ai-form-filler-<version>.zip
```

发布包必须只包含：

```text
manifest.json
background.js
content.js
content.css
options/options.html
options/options.js
options/options.css
popup/popup.html
popup/popup.js
popup/popup.css
icons/icon16.png
icons/icon48.png
icons/icon128.png
rules/local_ai_origin.json
```

> `rules/local_ai_origin.json` 是静态 DNR 规则集（去扩展 Origin，供本地模型服务放行），
> 由 `manifest.json` 的 `declarative_net_request.rule_resources` 引用，漏打包会导致扩展加载失败。

发布包不得包含：

- `cloudbase/`
- `worker/`
- `node_modules/`
- `.env`
- `release/`
- `tools/`
- 文档文件

## 7. CloudBase 后端发布

如果本次改动包含 `cloudbase/index.js`、`cloudbaserc.json`、`deploy.ps1` 或后端环境变量策略，需要发布 CloudBase。

标准命令：

```powershell
npm run release:cloudbase
```

这会执行完整检查、扩展打包，然后调用：

```powershell
.\deploy.ps1
```

首次使用或登录状态失效时：

```powershell
.\deploy.ps1 -Login
```

需要把 `cloudbase/.env` 合并到云函数环境变量时：

```powershell
.\deploy.ps1 -SyncEnv
```

注意：

- `cloudbase/.env` 只放本机密钥，不能提交。
- `deploy.ps1` 默认读取 `cloudbaserc.json` 的环境 ID 和函数名。
- 当前 CloudBase 默认服务域名是 `https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com`。
- CloudBase 控制台的 HTTP 访问服务需要把 `/` 和 `/api/*` 路径转发到 `ai-form-filler` 云函数。

## 8. 发布后验收

CloudBase 发布后至少验证：

```powershell
$base = "https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com"
Invoke-RestMethod -Method Post -Uri "$base/api/ai/status" -ContentType "application/json" -Body '{"device_id":"release-smoke"}'
Invoke-RestMethod -Method Post -Uri "$base/api/verify-license" -ContentType "application/json" -Body '{"license_key":"AFF-TEST-0000-0000","device_id":"release-smoke"}'
```

如果验证自定义中转站兼容性，可以调用 `/api/ai/recommend`。不要把真实 API Key 写进文档、脚本或提交记录。对于 Pro 用户自定义 HTTPS OpenAI-compatible endpoint，预期不应再出现 `endpoint_not_allowed`；如果 API Key 无效，返回模型服务的 401/403 是正常的。

扩展包发布前至少手工验证：

1. 打开 `chrome://extensions`。
2. 开启开发者模式。
3. 加载项目根目录，或解压 `release/ai-form-filler-<version>.zip` 后加载。
4. 打开设置页，确认版本号、API 配置、许可证状态展示正常。
5. 打开 `demo/demo.html` 或真实表单页面，验证预览和确认填充。
6. 对密码框确认：默认遮罩、显示/隐藏按钮、确认后填入正确本地密码。

## 9. Chrome Web Store 提交

提交前使用：

```powershell
npm run release:local
```

上传文件：

```text
release/ai-form-filler-<version>.zip
```

提交前检查：

- 版本号比 Chrome Web Store 当前线上版本更高。
- `manifest.json` 权限没有无意扩大；如果权限变化，需要更新商店说明。
- 隐私声明与实际行为一致，尤其是 API Key 本地存储、密码字段处理、CloudBase 请求代理。
- 商店截图和文案如涉及新功能，需要同步更新 `store-assets/` 和商店资料。
- 发布说明写清楚本次用户可感知变化。

## 10. 代码提交

测试和打包通过后再提交源码：

```powershell
git status --short
git add -A
git commit -m "release: v<version>"
```

默认不提交 `release/*.zip`，因为发布包是可再生成产物，已经在 `.gitignore` 中忽略。

如果只是后端热修，不需要上架 Chrome 扩展，也可以使用更具体的提交信息，例如：

```powershell
git commit -m "fix: improve CloudBase endpoint compatibility"
```

## 11. 回滚策略

CloudBase 后端问题：

- 优先在 CloudBase 控制台查看函数日志，确认是环境变量、部署包还是代码问题。
- 如果新代码有回归，切回上一个稳定提交后重新执行 `npm run deploy:cloudbase`。
- 如果只是环境变量配置错误，修正 CloudBase 控制台环境变量或本机 `cloudbase/.env` 后执行 `.\deploy.ps1 -SyncEnv`。

Chrome 扩展问题：

- Chrome Web Store 不支持把版本号降回旧版本。
- 需要用更高版本号发布修复版，例如从 `1.2.8` 升到 `1.2.9`。
- 可参考 `release/` 中旧包定位差异，但最终仍要从源码重新生成新版本包。

## 12. 维护规则

- 新增一个线上 bug 修复时，优先把复现加入 `tools/verify-fill.js`。
- 修改后端接口时，同步更新 `cloudbase/README.md` 和本文的验收命令。
- 修改打包文件清单时，同步更新 `tools/package-extension.ps1` 和本文第 6 节。
- 修改发布顺序或 CloudBase 环境时，同步更新 `package.json` scripts、`deploy.ps1` 和本文。
