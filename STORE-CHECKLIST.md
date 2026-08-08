# Chrome Web Store 上架清单

## 截图准备

在浏览器中打开 demo/demo.html，截取 5 张图（1280x800 或 640x400）：

1. demo 页面全景
2. 鼠标悬停表单触发“AI 填充”按钮
3. 预览弹窗（确认/取消）
4. 设置页（API 配置 + 档案/自定义字段）
5. Popup 面板

保存为 PNG：screenshot-1.png ~ screenshot-5.png

## 开发者控制台

网址：https://chrome.google.com/webstore/devconsole

### 商店详情

- 名称：AI Form Filler - 智能填表助手
- 简述（132 字内）：一键识别网页表单，AI 自动填充。支持自定义个人信息，兼容 OpenAI/百炼/DeepSeek。隐私优先，基础填充直连你配置的 API。
- 详细说明：使用 store-description.md 的内容
- 类别：效率工具
- 语言：中文（简体）
- 版本：1.2.4
- 隐私政策 URL：https://ai-app-form-pro-d4fboiry25093ce2.service.tcloudbase.com/privacy
- 数据使用：如实填写——本扩展会处理用户数据（详见隐私政策），不要选择“不收集任何数据”

### 图片素材

| 类型 | 尺寸 | 说明 |
|------|------|------|
| 小图 | 440x280 | 插件卡片图 |
| 大图 | 920x680 | 详情页头图 |
| 截图 | 1280x800 | 上述 5 张 |
| 推广图（可选） | 440x280 / 1400x560 | 可选 |

### 权限说明（审核时会用到）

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

## 发布 Checklist

- [ ] manifest.json 版本号与商店填写一致（1.2.4）
- [ ] icons 三张图片（16/48/128 已有）
- [ ] options/options.html 正常
- [ ] 截图 5 张 + 小图 + 大图准备完成
- [ ] 隐私政策链接可访问
- [ ] 运行 tools/package-extension.ps1 生成干净 zip
- [ ] 确认 zip 内不含 worker/、node_modules/、.env、wrangler.toml
- [ ] 上传 zip 到 Chrome Web Store
- [ ] 填写商店详情
- [ ] 提交审核
