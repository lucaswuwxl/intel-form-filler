# Chrome Web Store 上架清单

## 已完成

- [x] manifest.json 版本 1.2.4，与商店填写版本一致
- [x] icons 16/48/128 已就绪
- [x] 截图 5 张：store-assets/screenshots/screenshot-1-form-detection.png ~ screenshot-5-long-text.png
- [x] 小图 440x280：store-assets/tile-440x280.png
- [x] 大图 920x680：store-assets/large-920x680.png
- [x] 隐私政策 URL：https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/privacy
- [x] 打包脚本：tools/package-extension.ps1
- [x] 已生成 release/ai-form-filler-1.2.4.zip
- [x] zip 已检查，不含 worker/、cloudbase/、.env、wrangler.toml、store-assets/

## 需要你手动完成

1. 注册 Chrome Web Store 开发者账号：https://chrome.google.com/webstore/devconsole
   - 一次性 5 美元，需要真实姓名/地址，通常需要国际支付方式
2. 上传 release/ai-form-filler-1.2.4.zip
3. 按 store-listing.md / store-description.md 填写商店详情
4. 提交审核

## 商店详情要点

- 名称：AI Form Filler - 智能填表助手
- 类别：效率工具
- 语言：中文（简体）
- 数据使用：如实填写，本扩展会处理用户数据，不要选择“不收集任何数据”

## 权限说明（审核时使用）

| 权限 | 原因 |
|------|------|
| storage | 本地存储用户设置和个人信息 |
| activeTab | 读取当前页面表单结构 |
| identity | Pro 激活时获取 Chrome 账号信息用于防滥用 |
| host_permissions | 在所有网页注入 AI 填充按钮 |

## 定价建议

- 免费版：5 个自定义字段 + AI 推荐共 10 次（终身）
- Pro：闲鱼购买激活码解锁无限自定义字段、无限 AI 推荐、学习模式
- 收款渠道：闲鱼（当前）/ 面包多自动发码（备选）

## 政策风险提示

Pro 激活目前走“闲鱼外部购买 + identity 权限”，未使用 Chrome 内置付费 API，存在商店审核政策风险。若需要稳妥过审，建议改用 Chrome 内置付费、移除 Pro 解锁引导，或按免费扩展上架。
