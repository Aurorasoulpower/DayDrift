# 浮日 Android 内测版

应用 ID 为 `com.aurora.daydrift`。最低 Android 8.0（API 26），使用 SDK 35 编译，target API 34。Java 外壳使用系统 WebView 和文档选择器。

## 构建

在此目录执行 `./build.sh`。脚本将 `web/index.html` 作为 APK 的唯一网页资产，输出 `build/daydrift.apk`，并检查签名、ZIP 对齐和权限。依赖 OpenJDK 11、`zip`、`unzip`、`openssl`、`flock`，以及 `../_local/android-sdk` 中的官方 SDK Platform 35 和 Build Tools 35。当前使用的 SDK 支持 `android-35-ext15` 和 `android-15` 解压名。

首次签名需要对 `../_local` 有写权限。后续构建复用 `../_local/daydrift-android-signing/` 的密钥和口令文件，覆盖安装内测版时保留 WebView 数据。保留该目录；签名丢失后无法用新密钥覆盖已安装的内测版。发布新的内测版本前递增 manifest 的 `versionCode`。

`./build.sh --unsigned` 生成用于静态验收的未签名 APK。`--legacy` 可用父目录 `index.html` 检查打包流程，可与 `--unsigned` 联用。正常内测使用默认网页。

## Web 接口

- 页面固定为 `https://appassets.androidplatform.net/index.html`。页面可使用 JS、DOM Storage、IndexedDB、内联样式及 `data:` / `blob:` 图片。系统选择器接收单个文件，图片输入用 `accept="image/*"`，备份输入用 `accept=".json,application/json"`。备份选择器允许按任意 MIME 浏览，以兼容把 JSON 标记为普通文档的提供方，网页负责导入验证。
- 调用 `window.DaydriftAndroid.saveBackup(json)` 打开系统另存为。参数是 UTF-8 不超过 48 MiB + 1024 字节的 Daydrift v1 JSON，包含 `format: "Daydrift"`、`version: 1`、`entries: []`。原生端显示保存结果，并调用网页可选的 `window.onDaydriftBackupResult(status)`。状态为 `success`、`cancelled`、`invalid` 或 `error`。网页等待结果期间应禁用重复导出。
- 系统返回键调用 `window.onDaydriftBack()`。返回 `true` 时保留 Activity，否则收尾退出当前 Activity。

## 实机验收

在宿主机启用 USB 调试并完成设备授权，然后运行以下命令。

```sh
ADB=../_local/android-sdk/platform-tools/adb
"$ADB" devices -l
"$ADB" install -r build/daydrift.apk
"$ADB" shell am start -n com.aurora.daydrift/.MainActivity
```

断网启动，检查启动图标和启动画面、首次进入和重启后的数据持久化、关闭网页弹层的返回键行为。使用专用测试数据检查选图取消和成功，创建备份取消和成功，并用选出的测试备份验证恢复。覆盖安装后再验证数据仍可读。Android 12 及以上查看系统启动画面，API 26–30 查看启动窗口回退样式。

当前受限环境无法启动 ADB 的本地监听器，也未暴露 USB 和 `/dev/kvm`。宿主机真机 USB 调试优先。对于已有的 Android Emulator 和 x86_64 系统镜像，可用 `emulator -list-avds` 确认 AVD 后用 `emulator -avd <名称> -accel off -gpu swiftshader_indirect` 尝试软件运行，启动时间会更长。
