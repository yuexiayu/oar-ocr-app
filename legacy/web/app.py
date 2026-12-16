# -*- coding: utf-8 -*-
"""OAR-OCR 本地图片识别应用（仅用 Python 标准库）。

启动后自动打开浏览器：上传/拖拽/粘贴图片（支持批量）-> 调用 oar.exe 识别
-> 展示文字与标注框，并自动保存历史记录。
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
INDEX_HTML = os.path.join(APP_DIR, "index.html")
HISTORY_DIR = os.path.join(APP_DIR, "history")
MAX_HISTORY = 50  # 最多保留最近 50 条历史记录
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
ID_RE = re.compile(r"^[0-9a-f]{16}$")


def find_oar_exe():
    """定位 oar CLI：环境变量 OAR_EXE → PATH → 应用/仓库 runtime 目录 → 常见安装位置。"""
    env_exe = os.environ.get("OAR_EXE", "").strip().strip('"')
    if env_exe and os.path.isfile(env_exe):
        return env_exe
    for name in ("oar.exe", "oar"):
        found = shutil.which(name)
        if found:
            return found
    home = os.path.expanduser("~")
    candidates = []
    # 从当前文件向上查找应用目录、仓库 runtime 目录以及同级的 oar-ocr 构建产物
    base = APP_DIR
    for _ in range(5):
        candidates.extend([
            os.path.join(base, "oar.exe"),
            os.path.join(base, "oar"),
            os.path.join(base, "runtime", "oar.exe"),
            os.path.join(base, "runtime", "oar"),
            os.path.join(base, "oar-ocr-0.11.2", "target", "release", "oar.exe"),
        ])
        parent = os.path.dirname(base)
        if parent == base:
            break
        base = parent
    candidates.extend([
        os.path.join(home, "bin", "oar.exe"),
        os.path.join(home, ".cargo", "bin", "oar.exe"),
        os.path.join(home, ".cargo", "bin", "oar"),
    ])
    for c in candidates:
        if os.path.isfile(c):
            return c
    raise FileNotFoundError(
        "找不到 oar 可执行文件。请先安装 oar-ocr-cli（cargo install oar-ocr-cli），"
        "或将 oar.exe 放入 runtime/ 目录，或设置环境变量 OAR_EXE 指向 oar.exe / oar 的完整路径。"
    )


OAR_EXE = find_oar_exe()
OCR_LOCK = threading.Lock()
HISTORY_LOCK = threading.Lock()


# ----------------------------- 历史记录 -----------------------------

def _history_records_unlocked():
    """读取所有历史记录元数据（调用方需持有 HISTORY_LOCK）。"""
    try:
        names = os.listdir(HISTORY_DIR)
    except OSError:
        return []
    records = []
    for name in names:
        if not name.endswith(".json"):
            continue
        try:
            with open(os.path.join(HISTORY_DIR, name), "r", encoding="utf-8") as f:
                records.append(json.load(f))
        except Exception:  # noqa: BLE001
            continue
    return records


def _remove_record_files_unlocked(record):
    rid = record.get("id", "")
    ext = record.get("ext", ".png")
    for name in (rid + ".json", rid + ext):
        try:
            os.remove(os.path.join(HISTORY_DIR, name))
        except OSError:
            pass


def save_history(filename, ext, data, result):
    """保存一次识别记录（元数据 JSON + 原图），返回历史记录信息。"""
    os.makedirs(HISTORY_DIR, exist_ok=True)
    rid = uuid.uuid4().hex[:16]
    now = time.time()
    created_at = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(now))
    confs = [
        r["confidence"]
        for r in result.get("regions", [])
        if isinstance(r.get("confidence"), (int, float))
    ]
    record = {
        "id": rid,
        "created_at": created_at,
        "timestamp": now,
        "filename": filename or ("image" + ext),
        "ext": ext,
        "text": result.get("text", ""),
        "regions": result.get("regions", []),
        "elapsed_ms": result.get("elapsed_ms"),
        "orientation_angle": result.get("orientation_angle"),
        "avg_confidence": (sum(confs) / len(confs)) if confs else None,
    }
    with HISTORY_LOCK:
        try:
            with open(os.path.join(HISTORY_DIR, rid + ext), "wb") as f:
                f.write(data)
            with open(os.path.join(HISTORY_DIR, rid + ".json"), "w", encoding="utf-8") as f:
                json.dump(record, f, ensure_ascii=False)
            records = _history_records_unlocked()
            records.sort(key=lambda r: r.get("timestamp", 0), reverse=True)
            for old in records[MAX_HISTORY:]:
                _remove_record_files_unlocked(old)
        except Exception:  # noqa: BLE001
            # 历史保存失败不影响本次识别结果返回
            pass
    return record


def list_history():
    with HISTORY_LOCK:
        records = _history_records_unlocked()
    records.sort(key=lambda r: r.get("timestamp", 0), reverse=True)
    for r in records:
        r["image_url"] = "/api/history/%s/image" % r.get("id", "")
    return records


def get_history(rid):
    if not ID_RE.match(rid or ""):
        return None
    with HISTORY_LOCK:
        records = _history_records_unlocked()
    for r in records:
        if r.get("id") == rid:
            return r
    return None


def get_history_image(rid):
    record = get_history(rid)
    if not record:
        return None, None
    path = os.path.join(HISTORY_DIR, rid + record.get("ext", ".png"))
    try:
        with open(path, "rb") as f:
            return record, f.read()
    except OSError:
        return None, None


def delete_history(rid):
    if not ID_RE.match(rid or ""):
        return False
    with HISTORY_LOCK:
        records = _history_records_unlocked()
        for r in records:
            if r.get("id") == rid:
                _remove_record_files_unlocked(r)
                return True
    return False


def clear_history():
    with HISTORY_LOCK:
        try:
            names = os.listdir(HISTORY_DIR)
        except OSError:
            return
        for name in names:
            try:
                os.remove(os.path.join(HISTORY_DIR, name))
            except OSError:
                pass


# ----------------------------- OCR 调用 -----------------------------

def run_ocr(data: bytes, ext: str, filename: str = "") -> dict:
    """把上传的图片写入临时文件并调用 oar.exe OCR，返回结构化结果并写入历史。"""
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
        payload = {
            "ok": True,
            "text": full_text,
            "regions": regions,
            "image": "data:%s;base64,%s" % (mime, image_b64),
            "elapsed_ms": int(elapsed * 1000),
            "orientation_angle": result.get("orientation_angle"),
            "filename": filename or ("image" + ext),
        }
        saved = save_history(payload["filename"], ext, data, payload)
        payload.update(
            {
                "id": saved["id"],
                "created_at": saved["created_at"],
                "image_url": "/api/history/%s/image" % saved["id"],
                "avg_confidence": saved["avg_confidence"],
            }
        )
        return payload
    finally:
        try:
            os.remove(tmp_path)
        except OSError:
            pass


class LocalServer(ThreadingHTTPServer):
    # Windows 上 SO_REUSEADDR 会允许多个进程绑定同一端口，导致端口顺延失效
    allow_reuse_address = os.name != "nt"
    daemon_threads = True


class Handler(BaseHTTPRequestHandler):
    server_version = "OAROCRApp/1.1"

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
            return
        if path == "/api/health":
            self._json(200, {"ok": True, "exe": OAR_EXE})
            return
        if path == "/api/history":
            self._json(200, {"ok": True, "items": list_history()})
            return
        m = re.match(r"^/api/history/([0-9a-f]{16})/image$", path)
        if m:
            record, data = get_history_image(m.group(1))
            if record is None:
                self._json(404, {"ok": False, "error": "历史图片不存在"})
                return
            self._send(200, data, EXT_MIME.get(record.get("ext", ".png"), "image/png"))
            return
        m = re.match(r"^/api/history/([0-9a-f]{16})$", path)
        if m:
            record = get_history(m.group(1))
            if not record:
                self._json(404, {"ok": False, "error": "历史记录不存在"})
                return
            record["image_url"] = "/api/history/%s/image" % record["id"]
            self._json(200, record)
            return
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
                result = run_ocr(data, ext, filename)
            except Exception as e:  # noqa: BLE001
                self._json(500, {"ok": False, "error": str(e)})
                return
            self._json(200, result)
        except Exception as e:  # noqa: BLE001
            self._json(500, {"ok": False, "error": "服务器内部错误: %s" % e})

    def do_DELETE(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/history":
            clear_history()
            self._json(200, {"ok": True})
            return
        m = re.match(r"^/api/history/([0-9a-f]{16})$", path)
        if m:
            if delete_history(m.group(1)):
                self._json(200, {"ok": True})
            else:
                self._json(404, {"ok": False, "error": "历史记录不存在"})
            return
        self._json(404, {"ok": False, "error": "not found"})


def main():
    no_browser = "--no-browser" in sys.argv
    port = 8765
    for _ in range(30):
        try:
            httpd = LocalServer(("127.0.0.1", port), Handler)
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
