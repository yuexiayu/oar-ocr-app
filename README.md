# 智能图像文字检测与识别系统

智能媒体课程大作业。导入一张或多张讲义、截图或票据，在图片上查看文字区域，点击编号定位原文，校对后复制，或导出为 Word、Excel、PDF 和 UTF-8 TXT。

**当前主线是 Windows 桌面客户端。** Vue 3 和 TypeScript 负责界面，Tauri 2 的 Rust 后台线程直接运行 `oar-ocr`。首次识别加载模型，后续复用，原生模式下不写临时图片。可随时取消识别，保留当前校对稿。原版 Python 服务保留为独立的 [Web 版](legacy/web/README.md)，也可用于前端联调。

[开发文档](docs/智能图像文字检测与识别系统-开发文档.md)　 [离线阅读版](docs/智能图像文字检测与识别系统-开发文档.html)　 [OCR 选型](docs/ocr/OCR开源方案选型.md)　 [模型校验清单](docs/ocr/OCR候选模型清单.json)

![新工作台识别课程通知并选中实验主题](docs/images/workbench.png)

上图使用 Vue 工作台的浏览器预览模式与真实本地 OCR 结果。新版右上角的「导出」已替代「保存 TXT」。可用同一张[课程通知样图](tests/fixtures/课程通知.png)复现。时间和分数只对应这次输入。

## 先选入口

| 想做的事 | 从仓库根目录运行 | 前提 |
| --- | --- | --- |
| 开发桌面端 | `pnpm exec tauri dev` | 先完成以下安装，开发服务器占用 1420 端口 |
| 运行本地发布版 | 双击 `desktop.bat` | 本地已构建，已准备模型 |
| 生成 Windows 离线安装包 | `.\scripts\build-offline.ps1` | 构建机已安装依赖并准备 Tiny 模型；目标机无需联网。详见[离线打包与部署](docs/离线打包与部署.md) |
| 使用原版网页 | 双击 `start.bat` | Python 3.8+、oar 和模型，无需前端构建 |
| 单独开发 Vue 界面 | 先启动原版服务，再执行 `pnpm dev` | 访问 Vite 提示的地址，确认原版服务监听 127.0.0.1:8765 |

## 新成员首次运行

推荐 Windows x64、Node.js 24、pnpm 11、Rust MSVC 1.95 或更高版本。按 [Tauri Windows 环境说明](https://v2.tauri.app/start/prerequisites/) 准备 C++ 构建工具、Windows SDK 和 WebView2。以下 PowerShell 命令均在仓库根目录运行。

### 1. 安装前端依赖

```powershell
pnpm install --frozen-lockfile
```

### 2. 准备本地 OCR

桌面端集成 [oar-ocr 0.11.2](https://github.com/GreatV/oar-ocr/tree/v0.11.2)，无需单独安装命令行程序。首次编译需要下载依赖和 ONNX Runtime。运行以下命令准备 PP-OCRv6 Tiny 的两个 ONNX 文件与字典，脚本会核对 SHA-256。

```powershell
.\scripts\prepare-models.ps1
$env:OAR_HOME = (Resolve-Path .\runtime\models).Path
```

默认 `OAR_BACKEND=auto`，优先使用本地模型，找不到完整模型时才尝试命令行。离线演示建议设置 `$env:OAR_BACKEND = 'native'`，缺文件时直接提示。原生模式下单边最多 16384 像素，总像素最多 3200 万。取消时立即恢复编辑，已进入推理的任务会在返回后丢弃结果。

仅在使用原版 Web、对照测试或强制命令行模式（`$env:OAR_BACKEND = 'cli'`）时需要额外安装 `cargo install oar-ocr-cli --version 0.11.2 --locked`。也可设置 `OAR_EXE` 指向已有的 `oar.exe`，并备齐其依赖。

### 3. 运行并检查结果

```powershell
pnpm exec tauri dev
```

选择 `tests/fixtures/课程通知.png`，点击「开始识别」，检查「实验主题」和「A-305」，点选图上文字框与右侧原始区域。修改全文后点击「导出」，选择格式并重新打开文件核对修改。空分数用横线显示。编辑后的全文与原始区域分别保存于页面内，关窗前请导出。

## 图像增强与文档扫描（Windows 桌面端）

导入图片后点击「原始图片」旁的「增强与扫描」。无需先执行 OCR。

- **暗光或模糊图片**可先点「自动增强」，再微调亮度、对比度、去噪、锐化、倾角及灰度。打开「自适应黑白」可调节阈值。拖动分隔线对比前后变化。
- **斜拍纸张**可点「自动找边」，拖动四角贴合纸边，或用方向键微调。切回「前后对比」查看拉正后的效果。横置照片可手动旋转，也可点「检测方向」比较四个方向的本地识别结果。
- **对照识别**显示原图和扫描图的文字、区域数及识别耗时。切到「原图定位」核对扫描图文字框在原图中的位置。修改处理参数后需要重新对照。
- 「保存 PNG」单独保存图片。「加入列表」创建独立副本，若已对照识别则一并保留扫描图结果。原图和手改稿保持不变。

自动找边优先适配深色背景上的浅色纸张。复杂背景、反光或竖排文字请手动核对。扫描图输出长边最多 6000 像素，约 1200 万像素上限，预览使用缩小图。

## 桌面批量识别与历史记录

- 点击「批量选择图片」多选文件，或将多张图片拖入窗口。点击「批量识别」逐张处理。列表内可切图查看结果，单张失败不阻断队列。取消后可继续未完成项，处理结束后可追加、移除或清空图片。
- 点击「仅此图」单独处理选中项。全部成功后可以「全部重新识别」。至少两张成功时，「合并 TXT」按列表顺序保存成功项的文件名和校对稿。Word、Excel、PDF 和 AI 助手使用当前选中图片的文字。
- 右上角「历史记录」可按文件名、原文、校对稿或日期检索，点击记录恢复图片与标注，支持单条删除和清空。桌面端默认在本机保存最近 50 条成功记录，含原图副本。公用演示机可在识别前关闭自动保存。
- 清空列表不会删除历史，关闭自动保存也不会抹去已有记录。重要结果请另行导出。桌面端和旧版 Web 的历史分别存储，不自动导入旧记录。

## 导出校对稿

在「识别结果」右上角点击「导出」，选择文件格式。桌面端使用系统保存对话框，取消后仍能继续编辑。生成文件无需安装 Office，也无需上传图片。

| 格式 | 导出内容 |
| --- | --- |
| Word · DOCX | 每行一个可编辑段落，保留空行和制表符，A4 版式。 |
| Excel · XLSX | 「校对稿」按行保存。遇到“学号：00123”这类键值行时另建「字段」表，遇到制表符分隔的行时另建「表格」表。编号按文本保存。可勾选附加原始文字、置信度与坐标。 |
| PDF | Windows 通过 WebView2 生成可搜索的 A4 分页正文。Vue 浏览器预览中请选择打印窗口的「另存为 PDF」。 |
| TXT | 以 UTF-8 保存当前全文。 |

以上导出使用当前校对稿，不含原图。Excel 的分列基于文字分隔符，复杂表格结构识别仍待开发。独立的旧版 Web 保留原有 TXT 下载。

## AI 助手（可选，Windows 桌面端）

1. 在校对稿中选中文字，或直接使用全文。点击「识别结果」下方的「AI 助手」，展开「接口设置」。
2. 填写兼容 Chat Completions 的 API 基础地址（如 `https://example.com/v1`，请换成自己的服务地址）或完整的 `/chat/completions` 地址，填入服务商提供的模型 ID 与 API 密钥。本机免密服务可留空密钥。远程地址必须使用 HTTPS。
3. 选择中英翻译、摘要与关键词或智能分析。核对发送预览、地址和模型后勾选「确认本次发送」。每次最多 12000 字，可分段处理。点击分析结果的行号查看依据，仍需人工检查。

应用不内置密钥或大语言模型。OCR 和文档导出无需 AI 服务。发送时只提交预览文本、模型名、任务指令和必要的鉴权信息，服务商可能计费。关闭助手会清空临时密钥和结果，已发出的请求可能继续处理。公用演示机请勿勾选「记住密钥」。如已保存，可在接口设置中清除。地址与模型名在调用成功后保存在本机，请勿把密钥填入这两个字段。

## 测试与构建

```powershell
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml --locked
pnpm exec tauri build --no-bundle
# 需要本地 Tiny 模型。以下发布模式测试使用上一步生成的 dist
cargo test --manifest-path src-tauri/Cargo.toml --locked --release --features tauri/custom-protocol local_ocr -- --ignored
# 另需 oar CLI 0.11.2，逐区域核对两种后端并计时
cargo test --manifest-path src-tauri/Cargo.toml --locked --release --features tauri/custom-protocol compare_backends -- --ignored --nocapture
```

Windows 主程序输出到 `src-tauri/target/release/oar-ocr-app.exe`。原生模式换机时携带同目录生成的 `DirectML.dll`，把 `runtime/models` 复制到主程序旁的 `models` 文件夹。详见[开发文档第 08 节](docs/智能图像文字检测与识别系统-开发文档.md)。仓库没有预置可执行文件或模型权重。

离线分发请运行 `scripts/build-offline.ps1`。该流程生成含模型资源与 WebView2 离线安装器的 NSIS 安装包，并输出 SHA-256 校验文件。离线安装包构建需要先完成一次联网依赖准备，部署到目标机后可断网使用。

## 仓库地图

| 位置 | 维护内容 |
| --- | --- |
| `src/` | Vue 工作台、Pinia 状态、图片校验、Office 文档生成和通信适配 |
| `src-tauri/` | Rust 命令、常驻模型、任务队列、CLI 兼容层、原生保存对话框和 PDF 输出 |
| `tests/` | 前端逻辑测试和可复现的图片样例，Rust 测试在对应模块内 |
| `legacy/web/` | 原版 Python 与 HTML 应用，保留兼容入口 |
| `scripts/` | 获取和验证模型、生成离线文档 |
| `docs/` | 开发文档、工作台截图、OCR 选型和资源清单 |
| `runtime/` | 每台机器单独准备的 OCR 可执行文件、运行库和模型，Git 忽略 |

## 协作约定

从团队当前开发分支新建功能分支，提交时附功能编号和验证结果。修改开发文档后运行 `pnpm docs:build`，同时提交 Markdown 与 HTML。依赖变更要同步锁文件。个人照片、密钥、构建产物和本机路径不提交。

项目代码采用 [MIT 许可](LICENSE)。OCR 工具、模型、字典及其他依赖遵循各自上游许可，分发前核对随包声明。
