# NLCE 嘉立创 EDA 插件

这是 NLCE 的嘉立创 EDA 专业版插件，负责：

- 搜索器件并向桥接服务返回真实 UUID
- 临时放置器件读取真实引脚后删除
- 接收网表并放置元件、布线和放置电源/地旗标
- 为未使用引脚添加 NC 标记
- 输出执行报告、短路检测、不同网络线段重叠检测
- 通过 WebSocket 与本地 NLCE 桥接服务通信

## 构建

```powershell
npm install
npm run typecheck
npm run build
```

输出：

```text
build/dist/my-extension_v1.0.1.eext
```

## 使用

在嘉立创 EDA 专业版中打开「高级 → 扩展管理器 → 加载」，选择上面的 `.eext` 文件。然后：

1. 在扩展配置中允许外部交互
2. 在原理图菜单点击「自动电路 → 连接 AI 服务」
3. 从 NLCE 桌面端发起生成

菜单中的「粘贴 JSON 生成电路」是高级调试入口，不是从文件读取查询。

## 版本

- 1.0.1：修复报告、走线读取、类型检查和 EDA 执行回执；为 unused 引脚添加 NC 标记。
