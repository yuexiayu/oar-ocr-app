# 智能图像文字检测与识别系统

智能媒体课程大作业。导入一张讲义、截图或票据，在图片上查看文字区域，点击编号定位原文，校对后复制或保存为 UTF-8 TXT。

**当前主线是 Windows 桌面客户端。** Vue 3 和 TypeScript 负责界面，Tauri 2 的 Rust 命令调用本地 `oar`。原版 Python 服务保留为独立的 [Web 版](legacy/web/README.md)，也可用于前端联调。

[开发文档](docs/智能图像文字检测与识别系统-开发文档.md)　 [离线阅读版](docs/智能图像文字检测与识别系统-开发文档.html)　 [OCR 选型](docs/ocr/OCR开源方案选型.md)　 [模型校验清单](docs/ocr/OCR候选模型清单.json)

![新工作台识别课程通知并选中实验主题](docs/images/workbench.png)

上图使用 Vue 工作台的浏览器预览模式与真实本地 OCR 结果。可用同一张[课程通知样图](tests/fixtures/课程通知.png)复现。时间和分数只对应这次输入。

## 先选入口

| 想做的事 | 从仓库根目录运行 | 前提 |
| --- | --- | --- |
| 开发桌面端 | `pnpm exec tauri dev` | 先完成以下安装，开发服务器占用 1420 端口 |
| 运行本地发布版 | 双击 `desktop.bat` | 本地已构建，已准备引擎和模型 |
| 使用原版网页 | 双击 `start.bat` | Python 3.8+、oar 和模型，无需前端构建 |
| 单独开发 Vue 界面 | 先启动原版服务，再执行 `pnpm dev` | 访问 Vite 提示的地址，确认原版服务监听 127.0.0.1:8765 |

## 新成员首次运行

推荐 Windows x64、Node.js 24、pnpm 11、Rust MSVC 1.95 或更高版本。按 [Tauri Windows 环境说明](https://v2.tauri.app/start/prerequisites/) 准备 C++ 构建工具、Windows SDK 和 WebView2。以下 PowerShell 命令均在仓库根目录运行。

### 1. 安装前端依赖

```powershell
pnpm install --frozen-lockfile
```

### 2. 准备本地 OCR

已有可用的 `oar.exe` 时，跳过编译命令，设置 `OAR_EXE` 指向它的完整路径。项目验证使用 [oar-ocr-cli 0.11.2](https://github.com/GreatV/oar-ocr/tree/v0.11.2/oar-ocr-cli)。首次编译需要联网下载依赖。

```powershell
cargo install oar-ocr-cli --version 0.11.2 --locked
oar --version
.\scripts\prepare-models.ps1
$env:OAR_HOME = (Resolve-Path .\runtime\models).Path
```

脚本下载并核对 PP-OCRv6 Tiny 的两个 ONNX 文件与字典。已有文件会重新校验，哈希不符会停止。可将已验证的执行文件和必要 DLL 放入 `runtime/`，启动脚本会使用它们。直接运行开发命令时，若引擎不在 PATH，需在当前终端设置 `$env:OAR_EXE = (Resolve-Path .\runtime\oar.exe).Path`。

### 3. 运行并检查结果

```powershell
pnpm exec tauri dev
```

选择 `tests/fixtures/课程通知.png`，点击「开始识别」，检查「实验主题」和「A-305」，点选图上文字框与右侧原始区域。修改全文后保存 TXT，重新打开文件核对修改。空分数用横线显示。编辑后的全文与原始区域分别保存于页面内，关窗前请导出。

## 测试与构建

```powershell
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml --locked
# 需要已配置的 oar 和模型
cargo test --manifest-path src-tauri/Cargo.toml --locked local_ocr -- --ignored --nocapture
pnpm exec tauri build --no-bundle
```

Windows 主程序输出到 `src-tauri/target/release/oar-ocr-app.exe`。该命令只生成客户端，换机时另带引擎、依赖和模型。详见[开发文档第 08 节](docs/智能图像文字检测与识别系统-开发文档.md)。仓库没有预置可执行文件或模型权重。

## 仓库地图

| 位置 | 维护内容 |
| --- | --- |
| `src/` | Vue 工作台、Pinia 状态、图片校验和桌面／网页通信适配 |
| `src-tauri/` | Rust 命令、OCR 进程管理、结果解析和原生保存对话框 |
| `tests/` | 前端逻辑测试和可复现的图片样例，Rust 测试在对应模块内 |
| `legacy/web/` | 原版 Python 与 HTML 应用，保留兼容入口 |
| `scripts/` | 获取和验证模型、生成离线文档 |
| `docs/` | 开发文档、工作台截图、OCR 选型和资源清单 |
| `runtime/` | 每台机器单独准备的 OCR 可执行文件、运行库和模型，Git 忽略 |

## 协作约定

从团队当前开发分支新建功能分支，提交时附功能编号和验证结果。修改开发文档后运行 `pnpm docs:build`，同时提交 Markdown 与 HTML。依赖变更要同步锁文件。个人照片、密钥、构建产物和本机路径不提交。

项目代码采用 [MIT 许可](LICENSE)。OCR 工具、模型、字典及其他依赖遵循各自上游许可，分发前核对随包声明。
