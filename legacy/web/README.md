# OAR-OCR 图片文字识别应用

一个本地运行的图片 OCR Web 应用：在浏览器中上传或拖拽图片，点击开始识别后提取中英文文字，并在图片上标出每段文字的位置。

后端仅使用 Python 标准库，推理调用 [oar-ocr](https://github.com/GreatV/oar-ocr) 命令行工具（PP-OCRv6）。

![界面截图](../../docs/screenshot.png)

## 功能

- 点击选择图片、拖拽上传，或 `Ctrl+V` 粘贴截图
- 支持 PNG / JPG / BMP / WEBP / TIFF / GIF
- 识别结果展示：
  - 图片上绘制每个文本区域的编号框
  - 完整识别文本（可编辑），支持一键复制和下载 TXT
  - 逐行结果与置信度，点击某行高亮对应文本
- 首次识别时模型自动下载并缓存（默认 `~/.oar`），之后离线可用
- 纯本地运行，图片不会上传到任何外部服务器

## 环境要求

1. Python 3.8+（无需安装第三方包）
2. `oar` 命令行工具（`oar-ocr-cli`），二选一：
   - 已安装并在 `PATH` 中（`cargo install oar-ocr-cli`）
   - 或设置环境变量 `OAR_EXE` 指向可执行文件完整路径

## 使用

Windows 在仓库根目录运行兼容入口，或在本目录执行下列命令。

```bat
start.bat
```

也可以在本目录手动启动。

```bash
python app.py
```

启动后自动打开浏览器访问 `http://127.0.0.1:8765/`（端口被占用时自动顺延）。
终端按 `Ctrl+C` 或关闭窗口即可退出。

可选参数与环境变量如下。

| 项目 | 说明 |
| --- | --- |
| `--no-browser` | 启动时不自动打开浏览器 |
| `OAR_EXE` | 指定 `oar` 可执行文件路径 |

## 目录结构

```
legacy/web/
├── app.py              # 本地 HTTP 服务与 OCR 调用
├── index.html          # 前端页面（原生 HTML/CSS/JS）
├── start.bat           # Windows 启动脚本
├── README.md           # Web 版使用说明
└── （截图见仓库根目录的 docs/screenshot.png）
```

## 接口

- `GET /` 前端页面
- `GET /api/health` 服务状态
- `POST /api/ocr?filename=xxx.png` 请求体为图片二进制。下方为返回示例。

```json
{
  "ok": true,
  "text": "识别出的完整文本",
  "regions": [
    { "text": "某行文字", "confidence": 0.98, "points": [{ "x": 0, "y": 0 }] }
  ],
  "image": "data:image/png;base64,...",
  "elapsed_ms": 420
}
```

## License

MIT
