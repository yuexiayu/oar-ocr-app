# 智能图像文字检测与识别系统
## 开源 OCR 选型记录

2026-12-16　配套开发文档 v0.4　适用范围为 Windows x64、Tauri 2、Rust、CPU 离线演示

**桌面端已集成 oar-ocr 0.11.2 与 PP-OCRv6 Tiny。** Rust 后台线程复用同一组 CPU 模型，兼容模式和原版 Web 使用 oar-ocr-cli 0.11.2。两张样图的逐区域对照和耗时见[开发文档第 04 节](../智能图像文字检测与识别系统-开发文档.md)。后续评估 PP-OCRv5 Mobile 与 Tiny 的质量差异。

### 1. 哪些部分可以直接复用

| 方案 | 复用位置 | 取舍 |
| --- | --- | --- |
| [oar-ocr](https://github.com/GreatV/oar-ocr/blob/v0.11.2/src/oarocr/ocr.rs)（Apache-2.0） | Rust 原生接口，整页识别、单行识别、方向分类和可选版面分析。检测、裁剪、解码优先交给上游。 | 首选。相同接口可试 v5 和 v6，支持将结果映射到前端。要验证 Windows 动态库、阈值和行识别器额外内存。 |
| [ocrblaze 0.4.0](https://github.com/sundarshahi/ocrblaze/blob/v0.4.0/src/lib.rs)（Apache-2.0） | Rust + ONNX Runtime。用 read 读整页、read_line 读单行，[Line](https://github.com/sundarshahi/ocrblaze/blob/v0.4.0/src/engine.rs) 提供四点框和分数。 | 同运行时备选。此版本默认识别器为天城文，中文需要另配识别器和 keys 文件。核对检测模型拆分要求，先测试 Windows 编译。 |
| [RapidOCR](https://github.com/RapidAI/RapidOCR)（Apache-2.0） | 开发机独立跑参考结果，排查 ONNX 文件、字典、预处理或解码差异。 | 只做对照。若两端模型文件、阈值或预处理不同，记录为方案比较，不据此判断 Rust 实现有误。基础包不附 Python。 |
| [ocr-rs](https://github.com/zibo-chen/ocr-rs)（Apache-2.0） | [Rust 接口](https://docs.rs/ocr-rs/latest/ocr_rs/) 支持检测、识别和置信度输出。 | 采用 MNN 模型和运行库。若 ONNX 路线在实际机器上受阻，再单独比较。不要把两套推理运行时一起打包。 |

**扩展功能。** 规则表先复用已有文字框与网格线，复杂表格再独立评估 [OAR 的表格预测器](https://github.com/GreatV/oar-ocr/blob/v0.11.2/oar-ocr-core/src/predictors/mod.rs) 与 [TableStructureRec](https://github.com/RapidAI/TableStructureRec)。方向分类、单元格检测和结构识别是不同任务，按需要引入各自模型。队伍自行实现原图坐标映射、可交互校对、候选取舍、历史修订、性能测量与前端联动。

### 2. 模型资源和离线准备

配套的 [候选模型清单](./OCR候选模型清单.json) 给出七个资源的下载地址、字节数和 SHA-256。每组必需资源为检测模型、识别模型、配套字典。体积根据 [上游登记表](https://github.com/GreatV/oar-ocr/blob/v0.11.2/oar-ocr-core/src/core/download/registry.rs) 求和，1 MiB 等于 1,048,576 字节。未计程序、ONNX Runtime、WebView2、可选模型和压缩效果。

| 组合 | 三个必需文件合计 | 实际读取字典行数 | 首轮验证重点 |
| --- | ---: | ---: | --- |
| PP-OCRv5 Mobile | 20.47 MiB | 18,383 | 简体与英文混排、标点、日文、姓名和低清晰度讲义。加入轻量文本行方向模型后约 21.44 MiB。 |
| PP-OCRv6 Tiny | 5.98 MiB | 6,904 | 模型资源减少约 70.8%。试验相机抽帧及低配电脑，重点查漏框和字典覆盖。 |

1. 先在构建机按清单取一套文件。保持原始字节与文件名，按 profile 分目录存放。字典按二进制资源处理，禁止自动转换换行符、重排或增删字符。
2. 校验大小和 SHA-256，任一不符先停止打包并检查版本。清单中 sha256_matched 表示已下载且哈希匹配的文件，upstream_only 表示仅记录上游登记值。登记表对应上游 ModelScope 镜像，GitHub 下载件也须逐个比对。
3. [Cargo.toml](https://github.com/GreatV/oar-ocr/blob/v0.11.2/Cargo.toml) 标注 Rust 1.95 和 ort 2.0.0-rc.15。桌面端使用显式模型路径，未启用 auto-download。首次编译时需准备 ONNX Runtime。CLI 兼容路径可能下载缺失的模型，离线演示前应校验模型并设 OAR_BACKEND=native。
4. 从 OAR_HOME 或程序旁的 models 等目录定位权重。v6 Tiny 必须使用专用字典。使用显式路径构造器时已按 [Tiny 检测参数](https://github.com/GreatV/oar-ocr/blob/v0.11.2/src/oarocr/ocr.rs#L207-L221) 对齐分数阈值 0.2、框阈值 0.4、扩张比 1.4 和候选上限 3000。
5. 交付前核对仓库代码、模型、字典和原生库各自的许可及声明。用无缓存普通账户从含中文和空格的目录断网启动，检查 [ONNX Runtime 的 Windows 依赖](https://onnxruntime.ai/docs/install/) 和 WebView2。

### 3. 字典抽查结果

从上游发布页获取 [v5 字典](https://github.com/GreatV/oar-ocr/releases/download/v0.3.0/ppocrv5_dict.txt) 和 [v6 Tiny 字典](https://github.com/GreatV/oar-ocr/releases/download/v0.7.0/ppocrv6_tiny_dict.txt)，两份 SHA-256 均与登记值相同。逐个字符查原始字典行，区分全角与半角，跳过空格。下表是选取的例子，仅说明能否直接找到对应字符，无法据此推断照片识别正确率。

| 测试文本 | v5 Mobile 字典缺少 | v6 Tiny 字典缺少 |
| --- | --- | --- |
| 智能图像文字检测与识别系统 | 无 | 无 |
| 智能媒体 OCR 2026 | 无 | 无 |
| 课程 A-03，¥12.50 | 无 | 无 |
| ￥128.50 09:30–10:15 ① ② ③ ④ ⑤ | 无 | 无 |
| 圖像識別 測試 | 无 | 別 |
| 東京駅 カタカナ ひらがな | 无 | 駅、カ、タ、ナ、ひ、ら、が、な |
| 课程表 ⅠⅡⅢⅣⅤ ①②③④⑤⑥⑦⑧⑨⑩ ⑪⑫ 2026/12/15 14:30~16:00 | ⑪、⑫ | 无 |
| 精确率 ≥ 90% × ÷ ± ℃ ㎡ € £ · — … | ㎡ | ㎡ |

**对展示的影响。** F12 如果要演示日文，先用 v5 做实图测试。Tiny 的日文能力需要另配识别模型。字典行号与模型输出对应，直接把缺字追加进字典不能给模型增加识字能力。

### 4. 对接现有工作台

| 功能 | 已核对的源码接口 | 适配约定 |
| --- | --- | --- |
| F01 导入 | [OAROCRBuilder 与 predict](https://github.com/GreatV/oar-ocr/blob/v0.11.2/src/oarocr/ocr.rs#L980-L999) | Rust 后台持有引擎，传入 RGB 图，按页读取 text_regions。单图与相机抽样复用同一接口。 |
| F02 选框 | [TextRegion](https://github.com/GreatV/oar-ocr/blob/v0.11.2/oar-ocr-core/src/domain/text_region.rs#L10-L34) 和 [BoundingBox](https://github.com/GreatV/oar-ocr/blob/v0.11.2/oar-ocr-core/src/processors/geometry.rs#L67-L71) | bounding_box.points 为点集合。校验数量与顺序，必要时拟合四边形，按实际输入图坐标逆变换到原图。保留原始多边形，避免强取前四点。 |
| F03 人工校对 | text、confidence 均可缺失 | 将文本与行分映射为 text 和 confidence。缺分用 null，空识别保留框并标待复核。不要预先过滤低分行，不把行分当作逐字分数。 |
| F05 局部重试 | [TextRecognitionPredictor](https://github.com/GreatV/oar-ocr/blob/v0.11.2/oar-ocr-core/src/predictors/text_recognition.rs#L17-L100) 接收行图，返回 texts 和 scores | 先对原图所选区域留边、拉正，再只跑识别。若另建识别器，延迟初始化并复用，记录额外内存。用户框选多行时改走区域检测。 |
| F08 相机 | 前端本地预览，Rust 处理抽样帧 | 只处理最新帧。相机切换或冻结后丢弃过期结果。分别记录预览帧率、有效结果频率与识别耗时。 |

### 5. 下一轮模型对照

- 固定同一台 Windows 电脑、CPU 线程配置和五张图片，包含清晰混排、斜拍讲义、暗光、模糊小字及脱敏票据。附标准文本与预期框，另加一条日文和带圈数字作为字典边界用例。
- 各方案预热三次后，每图运行三轮。记录每张图的错字、漏行、点框偏移、单行重试效果、首帧耗时、热运行中位耗时、内存峰值及实际压缩包大小。小样本只做可行性筛查，正式 CER、F1 与 P95 按开发文档第 07 节执行。
- 若 Tiny 在核心样例没有新增关键错误，并能降低实测延迟或包体，可继续用于默认演示。若收益只体现在文件大小，且 v5 已满足上传要求，保留 v5。切换模型后重新标定低分阈值。
- 若 oar-ocr 遇到问题，先按模型校验、DLL、预处理、字典、输出映射的顺序排查。对照参考实现定位差异后再决定是否替换引擎。

已校验 Tiny 的两份 ONNX 权重和字典，并编译 oar-ocr-cli 0.11.2，用项目样图跑通单图识别。Tiny 常驻模式已经过本机样图对照，v5 ONNX 权重和两套模型的质量差异仍需验证。
