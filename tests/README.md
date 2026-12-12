# 验收方法

按 docs/release/checklist.md 记录实际结果，注明操作系统、浏览器/设备、视口和对应提交。故障用例至少覆盖无权限、取消选图、损坏备份、空相册和存储容量不足；屏幕截图只用创作样例。

在仓库根目录执行（Node.js 22+；真实浏览器测试需要本机 Google Chrome）：

```sh
node tests/offline-logic.cjs
node tests/browser.cjs
```

如果 Chrome 命令名不同，用 `CHROME_BIN=/path/to/chrome node tests/browser.cjs`。浏览器使用独立测试配置，只读取项目原型和脚本生成的样例；它将截图与测试导出写入打印出来的临时目录，不读取已有浏览历史。真实设备验证仍未完成。
