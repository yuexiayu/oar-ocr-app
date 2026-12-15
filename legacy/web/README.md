# 原版 Web 应用

本目录保留最初的 Python 标准库服务和原生 HTML 页面，并已加入**批量导入识别**与**历史记录**功能。桌面客户端的安装、使用和开发说明见[仓库首页](../../README.md)。

![原版工作台](../../tests/fixtures/web-screenshot.png)

## 功能

- 点击选择、拖拽多张图片或 `Ctrl+V` 粘贴截图，支持 PNG / JPG / BMP / WEBP / TIFF / GIF
- **批量识别**：队列展示每张图片的状态（待识别 / 识别中 / 已完成 / 失败），逐张顺次识别并实时显示进度；支持移除单张、继续添加、清空列表、全部重新识别，失败图片不影响其余图片
- 识别结果：图片上绘制文本区域编号框，展示可编辑全文、逐行文本与置信度，支持复制文字和下载 TXT；点击队列中任意图片可切换查看结果
- **历史记录**：每次识别成功自动保存（原图 + 文本 + 区域坐标 + 置信度 + 耗时 + 时间），本地最多保留最近 50 条；「历史记录」标签页支持查看、恢复标注框与文本、单条删除和清空
- 纯本地运行，图片与历史记录仅保存在本机，后端只使用 Python 标准库

## 启动

准备 Python 3.8+ 与本机可运行的 `oar`。从仓库根目录双击 `start.bat`，或在当前目录执行 `python app.py`。后者可加 `--no-browser` 关闭自动打开浏览器。终端按 Ctrl+C 停止服务。

程序从 `OAR_EXE`、PATH、应用目录等位置寻找引擎，找不到会在启动前报错。根目录启动脚本还会检测 `runtime/oar.exe` 和 `runtime/models`。首次离线前应准备好模型。

服务只监听 127.0.0.1，从 8765 到 8794 依次尝试，以终端输出为准。Vue 开发代理默认只连接 8765。服务未配置其他静态文件目录，文档请从本地文件或 GitHub 打开。

## HTTP 接口

| 请求 | 说明 |
| --- | --- |
| GET / 或 /index.html | 返回本目录的原版页面 |
| GET /api/health | 返回 ok 与 exe，仅表明找到执行文件 |
| POST /api/ocr?filename=sample.png | 请求体为图片原始字节，指定 Content-Length，最大 60 MiB；识别并自动写入历史 |
| GET /api/history | 历史记录列表（按时间倒序，最多 50 条），每条含 image_url |
| GET /api/history/&lt;id&gt; | 单条历史记录详情 |
| GET /api/history/&lt;id&gt;/image | 历史记录原图 |
| DELETE /api/history/&lt;id&gt; | 删除单条历史记录 |
| DELETE /api/history | 清空全部历史记录 |

POST /api/ocr 成功时返回 ok、text、regions、image、elapsed_ms、orientation_angle、filename，以及历史记录相关的 id、created_at、image_url、avg_confidence。每个区域包含 text、confidence、points。image 为原图的 Base64 数据 URL。错误时返回 ok=false 与 error。格式不支持或内容为空返回 400，超限返回 413，路径错误返回 404，识别异常返回 500。新增字段向后兼容，不影响 `src/bridge.ts` 对原有字段的读取。

## 历史数据

历史记录保存在本目录运行时的 `history/` 子目录中（每条记录为一个 JSON 元数据和一份原图），已加入 `.gitignore`，不会提交到仓库。超过 50 条时自动清理最旧记录。

## 维护注意事项

每次请求均写临时文件，利用锁串行运行 `oar ocr --device cpu --format json`，超时上限 600 秒。历史记录的读写与清理由独立锁保护，保存失败不影响本次识别结果返回。原版点击重复文字会选中第一次出现的位置，Vue 工作台已按区域顺序处理。两端共用同一组样图，改动接口时同步检查 `src/bridge.ts`。
