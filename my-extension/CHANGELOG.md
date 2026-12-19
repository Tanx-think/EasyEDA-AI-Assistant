# Changelog

## 1.0.1

- 修复执行报告使用字面量 `\n` 导致不换行的问题，并根据实际结果切换成功/失败标题。
- 修复 `lastCircuitConfig` 从未赋值导致全坐标报告恒为绿色的问题；全坐标报告改为按网络匹配走线。
- 使用公开的 `getState_*` API 读取引脚，修复 TypeScript 类型检查错误；`getState_Points` 改为 `getState_Line` 并兼容嵌套线段。
- 为 unused 引脚真正创建 NC 标记（优先使用异步 pin 的 `setState_NoConnected` + `done()`）。
- 通过 WebSocket 回传 `generate-circuit-result`，桥接服务据此确认生成完成。
- 无走线时不再误报“获取走线数据失败”。
- 「从查询文件生成原理图」更名为「粘贴 JSON 生成电路」，示例改为引脚级网络。
- 扩展版本号升级到 1.0.1。
