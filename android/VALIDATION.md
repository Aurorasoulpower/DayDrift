# Android 内测 0.1.0 验收

- ./android/build.sh：以 Google Android SDK 35 / Build Tools 35.0.0 和 OpenJDK 11 构建；已通过 zipalign -c 4、APK v2/v3 签名校验、aapt2 检查。应用 com.aurora.daydrift，minSdk 26、targetSdk 34，未声明权限；内嵌 HTML 与源码一致。
- node android/web/browser.cjs：离线入口、样例隔离、记录增删改、图片压缩、搜索、合集、按日热力图统计、随机轮次、备份导出/恢复、旧/损坏/过大/冲突备份、重载、返回行为、320/390 px 窄屏通过。原生桥调用和系统返回的语义由桌面测试模拟。
- 尚未验收：Android 真机安装启动、系统文件选择取消/成功、系统另存验证、覆盖更新和 OEM 的启动界面。测试时 ADB 没有设备，未把桌面测试冒充真机。
