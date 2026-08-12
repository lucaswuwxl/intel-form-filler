# AI Form Filler License CloudBase 云函数

把原来的 Cloudflare Worker 许可证 / AI 额度服务迁移到腾讯云 CloudBase（云函数 + 云数据库 + HTTP 云接入）。

- 默认 HTTPS 域名，国内网络可直接访问，初期无需购买域名和备案
- 按量计费，个人小规模使用每月成本很低
- 全部接口与原 Worker 保持一致，插件无需改协议，只需替换服务地址

## 目录结构

```text
cloudbase/
  index.js         # 云函数入口（exports.main）
  package.json     # 依赖：@cloudbase/node-sdk、qrcode-generator
  .env.example     # 环境变量示例，正式值在控制台配置
  README.md
```

## 一、创建 CloudBase 环境

1. 注册并实名认证腾讯云：https://cloud.tencent.com
2. 打开云开发控制台：https://console.cloud.tencent.com/tcb
3. 创建环境，计费方式选择「按量计费」，区域建议广州或上海
4. 记录环境 ID（例如 `aff-xxxx`），后面配置环境变量和域名会用到

## 二、创建数据库集合

在云开发控制台「数据库」中新建 4 个集合：

| 集合名 | 用途 | _id 约定 |
| --- | --- | --- |
| `licenses` | 激活码与激活记录 | 激活码，如 `AFF-XXXX-XXXX-XXXX` |
| `usage` | AI 推荐设备用量 | `device_id` |
| `usage_ip` | AI 推荐 IP 每日限流 | `2026-08-08:1.2.3.4` |
| `orders` | 支付宝订单 | `out_trade_no` |

权限保持默认或选择「仅云函数可读写」；云函数通过服务端 SDK 访问数据库，不受客户端权限规则限制。

## 三、创建并部署云函数

项目根目录已经提供 CloudBase CLI 部署配置：

- `cloudbaserc.json`：环境 ID、函数名、运行时和函数目录
- `deploy.ps1`：部署 `cloudbase/` 目录到 CloudBase

首次使用时先登录 CloudBase CLI：

```powershell
cd ai-form-filler
.\deploy.ps1 -Login
```

部署云函数：

```powershell
.\deploy.ps1
```

如果你把环境变量写在 `cloudbase/.env`，可以合并到云函数配置：

```powershell
.\deploy.ps1 -SyncEnv
```

控制台手动部署也可以：云开发控制台 -> 云函数 -> 新建函数，名称建议 `ai-form-filler`，运行环境选择 Node.js 18.15，上传本 `cloudbase` 目录（包含 `index.js` 和 `package.json`），然后点击「部署」。

## 四、配置环境变量

云函数 -> `ai-form-filler` -> 函数配置 -> 环境变量，添加以下内容（密钥不要提交到仓库）：

```text
ADMIN_TOKEN=YOUR_RANDOM_ADMIN_TOKEN
GUMROAD_PRODUCT_ID=qdkbsp
PURCHASE_URL=https://www.goofish.com/item?spm=a21ybx.personal.feeds.1.c9f56ac2YCtFW9&id=1074520728837&categoryId=50025461
ALLOWED_AI_ENDPOINTS=https://api.deepseek.com/chat/completions,https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions,https://api.openai.com/v1/chat/completions,https://open.bigmodel.cn/api/paas/v4/chat/completions,https://api.moonshot.cn/v1/chat/completions,https://api.4096bytes.com/v1/chat/completions
ALLOW_PRO_CUSTOM_AI_ENDPOINTS=true
```

可选变量：

```text
GUMROAD_URL=https://gumroad.com/l/qdkbsp
ALIPAY_APP_ID=
ALIPAY_PRIVATE_KEY=
ALIPAY_PUBLIC_KEY=
ALIPAY_ENV=sandbox
ALIPAY_AMOUNT=9.90
```

说明：

- `ADMIN_TOKEN` 是管理后台 `/admin` 和管理 API 的访问令牌
- 配置了 `PURCHASE_URL` 时，`/buy`、`/`、`/pay` 直接 302 跳转（当前跳转闲鱼商品）
- 未配置支付宝相关变量时，不会启用扫码支付页面，全部走购买跳转
- `ALLOWED_AI_ENDPOINTS` 是免费用户和公共策略允许的模型端点白名单，默认已内置 DeepSeek / 通义千问 / OpenAI / 智谱 / Moonshot；接入中转站时可以填完整接口、base URL，或使用前缀白名单，例如 `https://relay.example.com/v1/*`
- `ALLOW_PRO_CUSTOM_AI_ENDPOINTS=true` 表示已激活 Pro 用户可使用任意公开 HTTPS OpenAI 兼容端点，默认开启；后端仍会拦截 localhost、内网 IP、metadata 地址、非 HTTPS 等风险目标
- 如需让免费用户也允许任意公开 HTTPS OpenAI 兼容端点，可设置 `ALLOW_CUSTOM_AI_ENDPOINTS=true`；公开商用环境更建议免费用户使用 `ALLOWED_AI_ENDPOINTS` 白名单

## 五、开启 HTTP 访问服务（云接入）

1. 云开发控制台 -> 扩展能力 / HTTP 访问服务（云接入）
2. 新建访问路径：`/`（开启路径透传，使 `/api/*` 原样转发到云函数），请求方法选择 `GET / POST / DELETE / OPTIONS`
3. 集成方式选择云函数 `ai-form-filler`
4. 发布后获得默认 HTTPS 域名，形如 `https://<env-id>.service.tcloudbase.com`（以控制台显示为准）

默认域名可直接用于插件验证和激活；如需品牌化或后续上架，再绑定已备案的自定义域名。

## 六、替换插件中的服务地址

插件里有 2 处服务地址需要改成 CloudBase 默认域名：

- `background.js` 顶部：`const LICENSE_SERVICE_URL = 'https://<你的默认域名>';`
- `options/options.js`：`fetch('https://<你的默认域名>/api/verify-license', ...)`

改完后在 `chrome://extensions` 点击「重新加载」并刷新页面。

## 七、验证

在浏览器或 PowerShell 中测试：

```powershell
# 1. AI 状态接口（返回 pro/status/usage/next_check_seconds，客户端启动和约每 30 分钟会调用）
Invoke-RestMethod -Method Post -Uri "https://<你的默认域名>/api/ai/status" -ContentType "application/json" -Body '{"device_id":"test-device"}'

# 2. 激活码校验（格式校验阶段）
Invoke-RestMethod -Method Post -Uri "https://<你的默认域名>/api/verify-license" -ContentType "application/json" -Body '{"license_key":"AFF-TEST-0000-0000","device_id":"test-device"}'

# 3. 购买页跳转
# 浏览器打开 https://<你的默认域名>/buy

# 4. 管理后台
# 浏览器打开 https://<你的默认域名>/admin ，输入 ADMIN_TOKEN 后即可生成/查询/导入/重置/失效/恢复/删除激活码
```

## 八、从 Cloudflare Worker 迁移数据

原 Worker 使用 KV（`LICENSES`）存储，映射关系如下：

| Cloudflare KV 键 | CloudBase 集合 | _id |
| --- | --- | --- |
| 激活码本身（`AFF-...`） | `licenses` | 激活码 |
| `usage:<device_id>` | `usage` | `device_id` |
| `usage-ip:<日期>:<ip>` | `usage_ip` | `<日期>:<ip>` |
| `order:<out_trade_no>` | `orders` | `out_trade_no` |

迁移建议：

1. 云函数控制台导出原 Worker 数据（或使用后台脚本读取 KV）
2. 在 CloudBase 数据库控制台导入 `licenses` 集合
3. 已激活的激活码保留 `activated: true` 和 `activated_at` 字段，导入后插件会正确识别为已使用

## 九、成本预估

CloudBase 按量计费，主要计费项为云函数调用、数据库读写次数、外网流量。个人/小团队规模（每天几十到几百次调用）通常每月只需几元；正式商业化后可按真实用量扩容。

## 常见问题

- 接口返回 404 / 无法访问：检查 HTTP 访问服务路径是否为 `/{proxy+}`，且已发布并绑定 `ai-form-filler`
- 返回 `endpoint_not_allowed`：免费用户端点不在 `ALLOWED_AI_ENDPOINTS`，或自定义端点被安全策略拦截；Pro 用户默认不需要逐个加白名单，但端点必须是公开 HTTPS 的 OpenAI-compatible `chat/completions` 地址
- 数据库读取不到数据：确认集合名称、环境 ID 和云函数环境变量正确
- 管理后台 401：`ADMIN_TOKEN` 与请求头 `Authorization: Bearer <token>` 不一致
- CORS 报错：函数已默认返回 `Access-Control-Allow-Origin: *`，浏览器端可正常跨域调用
