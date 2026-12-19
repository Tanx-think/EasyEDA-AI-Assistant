# ⚡ NLCE — Natural Language Circuit Engineering

> 用自然语言描述硬件需求，让 AI 在嘉立创 EDA 中辅助生成原理图。

NLCE 是一个面向硬件原型开发的辅助工具：用户在桌面悬浮球里描述电路，系统调用大模型完成元件规划与网表生成，再通过嘉立创 EDA 插件拉取真实引脚、放置元件并执行自动布线。

> ⚠️ **当前状态：可运行原型 / 辅助设计工具，不是可直接投产的自动设计系统。**
> 生成结果必须经过人工审查、机理核对和嘉立创 EDA 的 ERC/DRC 检查后才能打样。

## 核心能力

- **自然语言规划**：输入需求后生成元件清单、分组和网表。
- **真实 EDA 引脚**：通过插件从嘉立创 EDA 获取真实器件引脚，避免完全依赖本地猜引脚。
- **拓扑强修**：针对 ESP32/STM32 常见开发板，自动修复双 NPN 下载、EN/IO0、CH340 UART、Type-C CC、OLED I2C、按键、排针和缺失去耦电容等连接。
- **网表质量门**：检查元件是否都进入网表、是否存在单点信号网络和重复引脚；未通过时自动打回重写。仍不达标时会明确告警，而不是静默接受。
- **EDA 执行回执**：桌面端会等待插件完成放置/布线并返回结果，再提示“生成完成”。
- **辅助检查**：生成后输出执行报告、信号/电源短路检查、未连接段检查以及 NC 标记。

当前主要针对以下电路做了拓扑强修和验证：

- ESP32-WROOM-32 开发板（CH340C、双 NPN 自动下载、Type-C、OLED、排针）
- STM32F103 / STM32F407 开发板（CH340 UART、NRST/BOOT0 按键、排针）
- AMS1117 等简单电源电路（基础网络，效果需审查）

## 当前不支持的能力

以下能力在当前源码中没有实现，README 旧版本中的对应描述已移除：

- **PCB 生成**：插件只操作原理图，不生成 PCB。
- **RP2040 / Raspberry Pi Pico**：没有针对 QSPI Flash、1.1V 核心供电等做专用拓扑支持。
- **BGA 芯片熔断保护**：没有自动检测 BGA 并熔断的实现。
- **真正避让的 0 重叠布线**：当前布线是固定主干/分支启发式，不检查器件和其他网络障碍；重叠检查只检测不同网络共线线段的重叠，不保证“0 重叠”。
- **0 悬空保证**：未使用引脚会被标记为 NC，但这不等于关键电源/信号引脚全部正确连接。请务必做 ERC 检查。
- **从查询文件自动生成**：菜单入口实际是“粘贴 JSON”，不读取查询文件。

## 系统架构

```text
[自然语言输入]
      ↓
[Electron 悬浮球] ──WebSocket── [Node.js 桥接服务] ──WebSocket── [嘉立创 EDA 插件]
                                      │                                  │
                                      ├─ LLM Plan                        ├─ 搜索器件 / 拉真实引脚
                                      ├─ LLM Nets                        ├─ 放置元件 / 布线
                                      ├─ 质量门 + 拓扑强修                ├─ NC 标记 / 报告
                                      └─ 布局 / 网表归一化                └─ 执行回执
```

| 目录 | 说明 |
|---|---|
| `ai-desktop/` | Electron 桌面端：配置、悬浮球、聊天、启动/停止后端 |
| `ai-test/` | 闭源 Node 桥接服务：LLM 调用、质量门、拓扑强修、布局（**源码不随仓库发布**） |
| `my-extension/` | 嘉立创 EDA 插件：器件搜索、引脚读取、放置、布线、报告 |

## 快速开始（Windows 源码开发）

前置条件：

- Windows 10/11
- Node.js 20+
- 嘉立创 EDA 专业版（插件要求 `eda ^3.2.0`）
- 本地完整的 `ai-test/` 目录（闭源部分，包含 `bridge-server.js` 和 `node_modules`）

安装依赖：

```powershell
cd ai-desktop
npm install

cd ../my-extension
npm install

# ai-test 为闭源本地目录，开发者自行安装
cd ../ai-test
npm install
```

启动：

- 双击 `start-nlce.bat`、`启动AI画板.bat` 或 `启动AI助手.bat`
- 或使用 `runhidden.vbs` 隐藏控制台启动

> 现在只需要启动桌面端。Electron 会自动启动和停止 `ai-test` 桥接服务，**不要再单独启动 `bridge-server.js`**。

首次使用：

1. 打开桌面端设置窗口，填入 API Key（阿里云百炼兼容接口，默认 `qwen-plus`）。
2. 在嘉立创 EDA 中加载插件包 `my-extension_v1.0.1.eext`。
3. 在扩展管理器里允许外部交互，然后在原理图菜单点击 **自动电路 → 连接 AI 服务**。
4. 在悬浮球输入需求，例如：`ESP32-WROOM-32 开发板，带 CH340 和 OLED`。

配置存储：

- 开发模式：`ai-test/config.json`
- 打包版：Electron 的 `userData/config.json`
- 勾选“保留本地 API Key”时，Windows 上优先用 Electron `safeStorage`（DPAPI）加密后落盘；不勾选时仅在当前会话内使用，不写入磁盘。
- API Key 通过环境变量传给桥接进程，并且不会再返回给渲染进程。

## 构建

```powershell
# 1. 类型检查
cd my-extension
npm run typecheck

# 2. 打包 EDA 插件
npm run build
# 输出：my-extension/build/dist/my-extension_v1.0.1.eext

# 3. 测试闭源桥接服务（本地 ai-test）
cd ../ai-test
npm test

# 4. 重新打包桥接服务为 exe（需要 pkg；可 npm install -g pkg）
npm run build:exe
# 输出：ai-test/bridge-server.exe

# 5. 打包桌面端便携版
cd ../ai-desktop
npm run pack
# 输出目录：ai-desktop/dist/
# 构建时会把 ../ai-test/bridge-server.exe 复制进 resources/ai-test
```

> `ai-desktop` 的打包配置使用 `extraResources` 携带 `bridge-server.exe`，不会把闭源源码打进 `.asar`。
> 请先构建 `bridge-server.exe`，再执行桌面端打包。

## 配置与安全注意事项

- 桥接服务只监听 `127.0.0.1:49620`，并增加了 Origin 白名单和消息体上限。调试特殊 Origin 时可设置 `NLCE_ALLOW_ANY_ORIGIN=1`。
- 桌面端使用单实例锁；退出时只结束自己启动的桥接进程，不再使用 `taskkill /IM node.exe` 之类的全局清理。
- 启动脚本全部改为相对路径，不再写死 `D:` 或 `F:`。
- 仓库不包含 `ai-test/`。如果这个仓库是公开的，请注意：早期提交历史中曾经包含旧版 `ai-test/bridge-server.js`；真正做到闭源需要在发布前重写 Git 历史或迁移到干净仓库。

## 已知限制

- 拓扑强修依赖元件约定编号和名称：`R1/R2`、`R3/R4`、`SW1/SW2`、`C6`、`J2/J3`、`CH340C`、`S8050`、`Type-C`、`OLED` 等。换编号或更名后，对应自动修复会跳过并给出日志。
- 大模型生成的网表仍可能不完整或存在错误；质量门只做结构完整性检查，不等于电气正确性验证。
- 超过 25 个元件时网表会分组生成，跨组连接仍可能遗漏，需要人工和拓扑强修补齐。
- 本地字典只覆盖常用器件和明确写出的常见阻值/容值；不认识的器件会交给 EDA 按名称搜索，仍找不到才会中止，不会再把未知电阻/电容静默替换成 10K/100nF。
- 当前布线算法是启发式，不保证无重叠、无悬空或信号完整性。
- 不同 EDA 版本的插件 API 可能有差异；升级 `@jlceda/pro-api-types` 后请先运行 `npm run typecheck`。
- `start-nlce.bat` 等脚本面向 Windows 源码开发；其他平台未验证。

## 许可证

仓库根目录的 Apache-2.0 许可证适用于公开部分。`ai-test/` 是闭源组件，不随仓库发布，其本地 `package.json` 标记为 `UNLICENSED`。
