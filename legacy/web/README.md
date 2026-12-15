# 原版 Web 应用

本目录保留最初的 Python 标准库服务和原生 HTML 页面。桌面客户端的安装、使用和开发说明见[仓库首页](../../README.md)。

![原版工作台](../../tests/fixtures/web-screenshot.png)

## 启动

准备 Python 3.8+ 与本机可运行的 `oar`。从仓库根目录双击 `start.bat`，或在当前目录执行 `python app.py`。后者可加 `--no-browser` 关闭自动打开浏览器。终端按 Ctrl+C 停止服务。

程序从 `OAR_EXE`、PATH、应用目录等位置寻找引擎，找不到会在启动前报错。根目录启动脚本还会检测 `runtime/oar.exe` 和 `runtime/models`。首次离线前应准备好模型。

服务只监听 127.0.0.1，从 8765 到 8794 依次尝试，以终端输出为准。Vue 开发代理默认只连接 8765。服务未配置其他静态文件目录，文档请从本地文件或 GitHub 打开。

## HTTP 接口

| 请求 | 说明 |
| --- | --- |
| GET / 或 /index.html | 返回本目录的原版页面 |
| GET /api/health | 返回 ok 与 exe，仅表明找到执行文件 |
| POST /api/ocr?filename=sample.png | 请求体为图片原始字节，指定 Content-Length，最大 60 MiB |

成功时返回 ok、text、regions、image、elapsed_ms、orientation_angle。每个区域包含 text、confidence、points。image 为原图的 Base64 数据 URL。错误时返回 ok=false 与 error。格式不支持或内容为空返回 400，超限返回 413，路径错误返回 404，识别异常返回 500。

## 维护注意事项

每次请求均写临时文件，利用锁串行运行 `oar ocr --device cpu --format json`，超时上限 600 秒。原版点击重复文字会选中第一次出现的位置，Vue 工作台已按区域顺序处理。两端共用同一组样图，改动接口时同步检查 `src/bridge.ts`。
