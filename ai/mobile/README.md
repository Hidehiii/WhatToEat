# 吃什么 · Android 与微信小程序

这两个入口直接调用用户选择的 AI 服务商，无需部署吃什么服务器。原来的离线推荐仍可使用。未连接账号、请求失败或额度用尽时不会使用开发者密钥，也不会自动切换到其他模型。

## 把入口加入现有项目

需要 Node.js 22 或更高版本。安装程序与原有 Android / 微信工程可以位于不同目录。请使用完整仓库压缩包，保留上层的 `ai/service.mjs`。

在 Windows 解压后，双击 `ai/mobile/install-windows.cmd`，按提示输入包含 `android` 和 `wechat` 的原项目根目录。也可在解压后的仓库根目录执行以下命令。把示例路径替换为自己的目录。

```powershell
node ai/mobile/install.mjs "E:\WhatToEat" --check
node ai/mobile/install.mjs "E:\WhatToEat"
```

第一条命令仅检查。第二条命令写入源码并回读验证，原文件备份位于目标工程的 `.whattoeat-ai-backup`。再次安装相同版本不会重复添加按钮。安装程序发现目标文件与拟写入的新增文件同名但内容不同会停止，请保留已有修改。每次更新后需重新编译客户端。

- **Android** 使用 `android/app/src/main/AndroidManifest.xml` 注册不对外导出的 Activity，在 Java 或 Kotlin 启动页的 `super.onCreate` 后挂载按钮。新 Java 源码位于 `android/app/src/main/java/app/whattoeat/personalai`。使用 Android API 26 或以上编译，最低运行 API 21，开启 Java 8 支持。若工程有自定义打包脚本，请确认它编译整个 Java 源码目录。使用原工程签名和包名重新生成 APK。
- **微信** 使用 `wechat/miniprogram/app.json` 注册 `pages/personal-ai/index`，并在 `pages/home/index.wxml` 加入入口。请在开发者工具中打开原微信项目，使用支持 `wx.getRandomValues` 的基础库，开启增强编译后预览。需提前在小程序管理后台配置实际使用的 request 合法域名。若域名无法通过平台审核，直连该服务将不可用。

| 服务 | 微信 request 域名 |
| --- | --- |
| OpenRouter 授权和模型调用 | https://openrouter.ai |
| DeepSeek | https://api.deepseek.com |
| OpenAI | https://api.openai.com |
| 百炼（中国内地） | https://dashscope.aliyuncs.com |

首次安装时可通过 `--base=https://models.example.com/v1` 添加自有的 HTTPS 兼容接口，可重复指定。使用正式域名，不要包含密钥、查询参数、端口或 `/chat/completions`。仅选择信任的服务商。请在微信后台也添加该域名。

## 附近餐厅

在「我的 AI」打开「附近吃什么？」。无需先连接 AI。输入个人高德 **Web 服务 Key** 后，选择 500 米、1 公里、3 公里或 5 公里，按需填写关键词、人均上限。移动端直接请求高德，Key 不写入安装包或磁盘。不要将开发者的 Key 分发给用户。若要面向普通用户隐藏地图凭证，应另行部署经过鉴权和限流的地图代理。

- Android 在点击查询时申请前台定位权限，允许大致位置，不申请后台定位。使用高德坐标转换将 GPS 坐标转换成 GCJ-02 后搜索。无 Key 时可以打开外部高德地图搜索。
- 微信后台请增加 request 合法域名 `https://restapi.amap.com`，配置定位接口权限及隐私保护指引。安装程序在 app.json 声明 `getLocation` 和 `scope.userLocation`。使用 GCJ-02 坐标直接搜索。点击店名通过 `wx.openLocation` 查看地点。
- 高德需有周边搜索权限，Android 还需坐标转换权限。搜索结果显示直线距离而非路线距离。设置预算后排除未知人均。搜索只展示最多三家。连接个人 AI 后点击重新排序，才将候选店名、类型、距离、评分、人均及填写的偏好和近期餐食发送给模型。
- 运行安装程序可更新从 f490d5f 安装且未修改的默认文件。如使用过自定义服务地址或手动改动，遇到冲突时请先保留修改并对比文件。完成后用真机测试拒绝权限、定位超时、无结果、额度不足及打开地图。

## 使用和验收

1. 首页点击「我的 AI」。Android 在外部浏览器打开 OpenRouter。微信需点击复制链接，到外部浏览器粘贴打开。在官网授权后复制一次性授权码，返回客户端在 10 分钟内提交。此流程使用 [OpenRouter 无回调 PKCE](https://openrouter.ai/docs/guides/overview/auth/oauth)，不要分享链接或授权码。
2. 也可选择「自定义 API」，选择服务商，填入模型 ID 与该服务的个人密钥。测试会发送一次简短请求，可能产生费用。请用独立、设置消费限制的个人密钥。不要把密钥放进安装包。
3. 填写候选菜品或使用示例菜单，再填写偏好和近期餐食。微信支持主动读取 `food_history` 中可识别的菜名供确认，Android 需手动输入。不会自动上传平台账号或整个订单记录。点击「帮我选一道」时，模型会收到这些表单数据。验证返回菜品属于候选列表。
4. 断开连接后再试。检查未连接时不会产生请求、额度不足时不会切换账号、原首页仍能离线使用。断开会清除本次凭证，不会撤销服务商的密钥。凭证只保留在进程内存中，最长一小时有效。进程退出后需重新连接。

## 开发与测试

```sh
node --test ai/service.test.mjs ai/http.test.mjs ai/places.test.mjs ai/mobile/mobile.test.mjs
```

测试使用模拟响应，不会扣除模型额度。真机上还应验证微信域名、浏览器跳转、授权、模型访问权限和生命周期。Android 和小程序都不依赖网页会话。

小程序复用网页的推荐逻辑。安装程序将共享模块转换为 CommonJS 并复制 [js-sha256 1.1.0](https://github.com/emn178/js-sha256/tree/0f3bc529d45a5b9580462506f4bdd5d3eb84942e) 的 UMD 构建及 MIT 许可证。Android 使用系统的 SecureRandom、MessageDigest 和 HTTPS 客户端。
