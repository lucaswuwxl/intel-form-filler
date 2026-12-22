# Chrome Web Store 一键上传 / 发布

通过 API 将本扩展的最新版本直接上传到 Chrome Web Store，并可选择一键发布。

## 文件说明

| 文件 | 作用 |
| --- | --- |
| `tools/publish-webstore.js` | 上传、发布、查询状态，纯 Node 内置模块，无新依赖 |
| `tools/webstore-oauth.js` | 一次性授权工具，浏览器登录后自动换取 refresh token |

## 一次性准备（只需要做一次）

### 1. 确认开发者账号

已注册 Chrome Web Store 开发者账号，且扩展已存在：

- 扩展 Item ID：`icphdpdklolemhlljeemankinabcdpig`
- 管理后台：<https://chrome.google.com/webstore/devconsole>

### 2. 创建 Google Cloud 项目

打开 <https://console.cloud.google.com/>，新建项目或选择已有项目，例如 `ai-form-filler-publish`。

### 3. 开启 Chrome Web Store API

进入：

`API 和服务 → 库`，搜索 `Chrome Web Store API`，点击进入后点 **启用**。

### 4. 创建 OAuth 客户端

进入：

`API 和服务 → 凭据 → 创建凭据 → OAuth 客户端 ID`

- 应用类型：**Web 应用**
- 名称：`webstore-publish`
- 已获授权的重定向 URI：`http://localhost:8080/oauth`

创建完成后记录：

- 客户端 ID
- 客户端密钥（点击查看后复制）

> 如果创建时看不到“Web 应用”选项，需要先在 OAuth 同意屏幕里把应用类型设为“外部”，并添加测试用户（当前 Google 账号）。

### 5. 运行授权工具获取 refresh token

方式 A：自动回调（端口 8080 可用时）

```powershell
cd C:\Users\lucas\Documents\创业idea\ai-form-filler
node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET>
```

- 脚本会在本地 `8080` 端口起临时服务
- 浏览器打开输出的链接，用 **Chrome Web Store 开发者账号** 授权
- 授权成功后终端会输出 `WEBSTORE_CLIENT_ID` / `WEBSTORE_CLIENT_SECRET` / `WEBSTORE_REFRESH_TOKEN`

方式 B：手动粘贴授权码（端口 8080 被占用时推荐）

```powershell
node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET> --print-url
```

1. 打开输出的授权地址并完成授权
2. 浏览器跳转后地址栏会显示 `http://localhost:8080/oauth?code=...`，复制完整 URL
3. 执行：

```powershell
node tools/webstore-oauth.js --client-id <CLIENT_ID> --client-secret <CLIENT_SECRET> --code "<粘贴完整URL>"
```

4. 终端输出 `WEBSTORE_CLIENT_ID` / `WEBSTORE_CLIENT_SECRET` / `WEBSTORE_REFRESH_TOKEN`，保存好即可

把三个值保存好，之后不需要再跑授权。

## 备选方案：服务账号（无需授权页）

如果 OAuth 同意屏幕的“测试用户”一直搞不定，可以用服务账号代替，完全跳过浏览器授权：

1. 打开 Google Cloud 项目 `perfect-reducer-505806-i7`，进入 `IAM 和管理 → 服务账号 → 创建服务账号`
2. 名称填 `webstore-publisher`，创建后进入该账号 → `密钥 → 添加密钥 → 新建密钥 → JSON`
3. 下载的 JSON 保存到本地，例如 `C:\Users\lucas\Documents\创业idea\ai-form-filler\tools\webstore-service-account.json`（已加入 .gitignore，不会被提交）
4. 打开 Chrome Web Store 开发者后台，进入该扩展的开发者管理，把服务账号邮箱 `webstore-publisher@perfect-reducer-505806-i7.iam.gserviceaccount.com` 添加为开发者/编辑者
5. 发布时设置环境变量并运行：

```powershell
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\Users\lucas\Documents\创业idea\ai-form-filler\tools\webstore-service-account.json"
node tools/publish-webstore.js --zip release/ai-form-filler-1.3.0.zip --item-id icphdpdklolemhlljeemankinabcdpig
```

服务账号走 JWT 自动换取 access token，不需要 refresh token；前提是服务账号邮箱具有该扩展的发布权限。

## 一键上传并发布

```powershell
cd C:\Users\lucas\Documents\创业idea\ai-form-filler

$env:WEBSTORE_CLIENT_ID = "<CLIENT_ID>"
$env:WEBSTORE_CLIENT_SECRET = "<CLIENT_SECRET>"
$env:WEBSTORE_REFRESH_TOKEN = "<REFRESH_TOKEN>"

npm run package
node tools/publish-webstore.js --zip release/ai-form-filler-1.3.0.zip --item-id icphdpdklolemhlljeemankinabcdpig
```

首次使用建议先加 `--dry-run` 验证参数：

```powershell
node tools/publish-webstore.js --zip release/ai-form-filler-1.3.0.zip --item-id icphdpdklolemhlljeemankinabcdpig --dry-run
```

## 常用命令

| 操作 | 命令 |
| --- | --- |
| 只上传草稿 | `node tools/publish-webstore.js --upload-only --zip <ZIP> --item-id <ID>` |
| 只发布当前草稿 | `node tools/publish-webstore.js --publish-only --item-id <ID>` |
| 查询商品状态 | `node tools/publish-webstore.js --status --item-id <ID>` |
| 灰度发布 | 在命令后加 `--target default --deploy-percentage 25` |
| 测试人员发布 | 在命令后加 `--target trustedTesters` |

## 凭据环境变量

脚本按以下优先级读取：

1. `--token` 或 `WEBSTORE_ACCESS_TOKEN`（直接使用 access token）
2. `GOOGLE_APPLICATION_CREDENTIALS`（服务账号 JSON，需要在商店后台给该账号发布权限）
3. `WEBSTORE_CLIENT_ID` + `WEBSTORE_CLIENT_SECRET` + `WEBSTORE_REFRESH_TOKEN`（个人开发者账号，推荐）

推荐使用第 3 种，access token 有效期约 1 小时，脚本会自动用 refresh token 刷新。

## 注意事项

- 需要能**直连 Google API** 的网络。当前机器如果有 `HTTP_PROXY=http://127.0.0.1:9` 等失效代理变量，需要先修复代理或取消代理后再执行。
- **走代理**：脚本和 Node 都不读系统代理（Node 的 `https.request` 不认 `HTTPS_PROXY`，直连会 `ETIMEDOUT`）。上传/发布前显式设置环境变量，脚本会通过 `tools/google-http.js` 用 CONNECT 隧道送进代理：

  ```powershell
  $env:HTTPS_PROXY = "http://127.0.0.1:10809"
  $env:HTTP_PROXY  = "http://127.0.0.1:10809"
  node tools/publish-webstore.js --status --item-id icphdpdklolemhlljeemankinabcdpig
  ```

  也可以用 `AFF_PROXY` 单独指定，优先级：`AFF_PROXY` > `HTTPS_PROXY` > `HTTP_PROXY`。想验证代理是否真的通了，跑：

  ```
  node -e "require('./tools/google-http').request('POST','https://oauth2.googleapis.com/token',{'Content-Type':'application/x-www-form-urlencoded'},'grant_type=none').then(r=>console.log(r.status, r.text.slice(0,80)))"
  ```

  返回 `400 unsupported_grant_type` 就说明请求确实到了 Google（不是本地超时）。
- 授权时如果本机 `8080` 端口被占用（例如被 AgentService 占用），脚本无法启动本地回调服务，改用方式 B（`--print-url` + `--code`）即可，无需杀进程。
- 脚本只负责上传 / 发布，商店审核、隐私声明、商品详情仍需在后台维护。
- 发布后建议去管理后台确认 `发布状态`，如被拒审会给出原因。
- 同意屏幕停在 **Testing** 状态时，发出的 refresh token 只有 **7 天**有效期；要长期使用请在 `OAuth 同意屏幕` 里把应用发布到 **In production**。

## 常见问题

**报 `invalid_client`**：检查 `WEBSTORE_CLIENT_ID` / `WEBSTORE_CLIENT_SECRET` 是否与 OAuth 客户端一致。

**报 `redirect_uri_mismatch`**：确认 Google Cloud 凭据里已配置 `http://localhost:8080/oauth`。

**报 `item not found` / `PERMISSION_DENIED`**：确认当前 Google 账号是扩展的开发者，且 Chrome Web Store API 已启用。
