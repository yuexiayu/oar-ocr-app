# -*- coding: utf-8 -*-
"""OAR-OCR 本地图片识别应用（仅用 Python 标准库）。

启动后自动打开浏览器：上传/拖拽图片 -> 调用 oar.exe 识别 -> 展示文字与标注框。
"""
import base64
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
INDEX_HTML = os.path.join(APP_DIR, "index.html")
MAX_UPLOAD = 60 * 1024 * 1024  # 60 MB

ALLOWED_EXT = {".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff", ".gif"}
EXT_MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".bmp": "image/bmp",
    ".webp": "image/webp",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
    ".gif": "image/gif",
}


def find_oar_exe():
    """定位 oar CLI：优先环境变量 OAR_EXE，其次 PATH，再找应用目录与常见位置。"""
    env_exe = os.environ.get("OAR_EXE", "").strip().strip('"')
    if env_exe and os.path.isfile(env_exe):
        return env_exe
    for name in ("oar", "oar.exe"):
        found = shutil.which(name)
        if found:
            return found
    candidates = [
        os.path.join(APP_DIR, "oar.exe"),
        os.path.join(APP_DIR, "oar"),
        os.path.join(os.path.dirname(APP_DIR), "oar-ocr-0.11.2", "target", "release", "oar.exe"),
    ]
    for c in candidates:
        if os.path.isfile(c):
            return c
    raise FileNotFoundError(
        "找不到 oar 可执行文件。请先安装 oar-ocr-cli（cargo install oar-ocr-cli），"
        "或设置环境变量 OAR_EXE 指向 oar.exe / oar 的完整路径。"
    )


OAR_EXE = find_oar_exe()
OCR_LOCK = threading.Lock()


def run_ocr(data: bytes, ext: str) -> dict:
    """把上传的图片写入临时文件并调用 oar.exe OCR，返回结构化结果。"""
    ext = ext.lower()
    fd, tmp_path = tempfile.mkstemp(suffix=ext, prefix="oar_upload_")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        cmd = [OAR_EXE, "ocr", "--device", "cpu", "--format", "json", tmp_path]
        start = time.time()
        with OCR_LOCK:
            proc = subprocess.run(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=600,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
        elapsed = time.time() - start
        stdout = proc.stdout.decode("utf-8", errors="replace").strip()
        stderr = proc.stderr.decode("utf-8", errors="replace").strip()
        if proc.returncode != 0:
            raise RuntimeError(
                "识别失败 (退出码 %s)：%s" % (proc.returncode, stderr[-1500:] or stdout[-1500:])
            )
        if not stdout:
            raise RuntimeError("识别程序没有返回结果：" + (stderr[-1500:] if stderr else "无输出"))
        result = json.loads(stdout)
        mime = EXT_MIME.get(ext, "image/png")
        image_b64 = base64.b64encode(data).decode("ascii")
        regions = []
        for r in result.get("text_regions") or []:
            pts = (r.get("bounding_box") or {}).get("points") or []
            regions.append(
                {
                    "text": r.get("text") or "",
                    "confidence": r.get("confidence"),
                    "points": [{"x": p.get("x", 0), "y": p.get("y", 0)} for p in pts],
                }
            )
        full_text = "\n".join(r["text"] for r in regions if r["text"]).strip()
        return {
            "ok": True,
            "text": full_text,
            "regions": regions,
            "image": "data:%s;base64,%s" % (mime, image_b64),
            "elapsed_ms": int(elapsed * 1000),
            "orientation_angle": result.get("orientation_angle"),
        }
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


class Handler(BaseHTTPRequestHandler):
    server_version = "OAROCRApp/1.0"

    def log_message(self, fmt, *args):
        sys.stderr.write("[%s] %s\n" % (time.strftime("%H:%M:%S"), fmt % args))

    def _send(self, code, body: bytes, ctype="application/json; charset=utf-8"):
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code, obj):
        self._send(code, json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path in ("/", "/index.html"):
            try:
                with open(INDEX_HTML, "rb") as f:
                    self._send(200, f.read(), "text/html; charset=utf-8")
            except OSError as e:
                self._json(500, {"ok": False, "error": "读取页面失败: %s" % e})
        elif path == "/api/health":
            self._json(200, {"ok": True, "exe": OAR_EXE})
        else:
            self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/ocr":
            self._json(404, {"ok": False, "error": "not found"})
            return
        try:
            qs = urllib.parse.parse_qs(parsed.query)
            filename = (qs.get("filename") or ["image.png"])[0]
            ext = os.path.splitext(filename)[1].lower()
            if not ext:
                ext = ".png"
            if ext not in ALLOWED_EXT:
                self._json(
                    400,
                    {"ok": False, "error": "不支持的图片格式: %s（支持 png/jpg/bmp/webp/tif/gif）" % ext},
                )
                return
            length = int(self.headers.get("Content-Length") or 0)
            if length <= 0:
                self._json(400, {"ok": False, "error": "上传内容为空"})
                return
            if length > MAX_UPLOAD:
                self._json(413, {"ok": False, "error": "图片太大（上限 60MB）"})
                return
            data = self.rfile.read(length)
            if len(data) != length:
                self._json(400, {"ok": False, "error": "上传中断"})
                return
            try:
                result = run_ocr(data, ext)
            except Exception as e:  # noqa: BLE001
                self._json(500, {"ok": False, "error": str(e)})
                return
            self._json(200, result)
        except Exception as e:  # noqa: BLE001
            self._json(500, {"ok": False, "error": "服务器内部错误: %s" % e})


def main():
    no_browser = "--no-browser" in sys.argv
    port = 8765
    for _ in range(30):
        try:
            httpd = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError:
            port += 1
    else:
        print("无法找到可用端口", file=sys.stderr)
        sys.exit(1)
    url = "http://127.0.0.1:%d/" % port
    print("OAR-OCR 应用已启动: %s" % url)
    print("使用 oar.exe: %s" % OAR_EXE)
    print("按 Ctrl+C 或关闭此窗口退出。")
    if not no_browser:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
