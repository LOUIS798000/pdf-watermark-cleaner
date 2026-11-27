"""
本地静默 PDF 清洗引擎 HTTP 服务（供 Electron 主进程自动拉起与通信）。
- 自动绑定 127.0.0.1 空闲端口，并在 stdout 打印 `ENGINE_READY:<port>`
- 内置父进程存活监控（--parent-pid），Electron 关闭或意外崩溃时自动退出，绝不残留僵尸进程
"""

from __future__ import annotations

import argparse
import ctypes
import os
import socket
import sys
import threading
import time
import traceback
from typing import Any

import uvicorn
from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# 确保可以包形式导入 engine.*
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from engine.pdf_analyzer import analyze_pdf  # noqa: E402
from engine.pdf_cleaner import export_cleaned_pdf, render_page_preview  # noqa: E402

app = FastAPI(title="PDF Watermark Cleaner Engine", version="2.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class AnalyzeRequest(BaseModel):
    path: str


class PreviewRequest(BaseModel):
    path: str
    page_index: int = 0
    dpi: int = 144
    show_original: bool = False
    plan: dict[str, Any] | None = None


class ExportRequest(BaseModel):
    path: str
    output_path: str | None = None
    plan: dict[str, Any] = {}


class BatchExportRequest(BaseModel):
    paths: list[str]
    plan: dict[str, Any] = {}


class KeywordProbeRequest(BaseModel):
    path: str
    keyword: str


@app.get("/api/health")
def health():
    return {"ok": True, "pid": os.getpid()}


@app.post("/api/analyze")
def api_analyze(req: AnalyzeRequest):
    if not req.path or not os.path.isfile(req.path):
        raise HTTPException(status_code=404, detail="找不到指定的 PDF 文件")
    try:
        info = analyze_pdf(req.path)
        info["path"] = os.path.abspath(req.path)
        info["filename"] = os.path.basename(req.path)
        info["file_size"] = os.path.getsize(req.path)
        return info
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"解析 PDF 失败：{e}")


@app.post("/api/preview")
def api_preview(req: PreviewRequest):
    if not req.path or not os.path.isfile(req.path):
        raise HTTPException(status_code=404, detail="找不到指定的 PDF 文件")
    try:
        png_bytes = render_page_preview(
            req.path,
            page_index=req.page_index,
            plan=req.plan,
            dpi=req.dpi,
            show_original=req.show_original,
        )
        return Response(content=png_bytes, media_type="image/png")
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"渲染预览失败：{e}")


@app.post("/api/probe_keyword")
def api_probe_keyword(req: KeywordProbeRequest):
    """快速统计自定义关键词在当前 PDF 中的命中页数与总次数。"""
    import fitz

    kw = (req.keyword or "").strip()
    if not kw or not os.path.isfile(req.path):
        return {"pages": 0, "hits": 0}
    doc = fitz.open(req.path)
    try:
        pages_hit = 0
        total_hits = 0
        for p in doc:
            found = p.search_for(kw)
            if found:
                pages_hit += 1
                total_hits += len(found)
        return {"pages": pages_hit, "hits": total_hits}
    finally:
        doc.close()


@app.post("/api/export")
def api_export(req: ExportRequest):
    if not req.path or not os.path.isfile(req.path):
        raise HTTPException(status_code=404, detail="找不到源文件")
    try:
        return export_cleaned_pdf(req.path, req.plan, req.output_path, use_image_signatures=False)
    except Exception as e:
        traceback.print_exc()
        raise HTTPException(status_code=500, detail=f"导出失败：{e}")


@app.post("/api/batch_export")
def api_batch_export(req: BatchExportRequest):
    results = []
    for p in req.paths:
        if not os.path.isfile(p):
            results.append({"input_path": p, "ok": False, "error": "文件不存在"})
            continue
        try:
            res = export_cleaned_pdf(p, req.plan, None, use_image_signatures=True)
            res["ok"] = True
            results.append(res)
        except Exception as e:
            results.append({"input_path": p, "ok": False, "error": str(e)})
    return {"results": results}


def _find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _is_process_alive_windows(pid: int) -> bool:
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    STILL_ACTIVE = 259
    kernel32 = ctypes.windll.kernel32
    handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
    if not handle:
        return False
    try:
        exit_code = ctypes.c_ulong()
        if kernel32.GetExitCodeProcess(handle, ctypes.byref(exit_code)):
            return exit_code.value == STILL_ACTIVE
        return False
    finally:
        kernel32.CloseHandle(handle)


def _start_parent_watchdog(parent_pid: int) -> None:
    def watch():
        while True:
            time.sleep(2.0)
            try:
                if os.name == "nt":
                    alive = _is_process_alive_windows(parent_pid)
                else:
                    os.kill(parent_pid, 0)
                    alive = True
            except Exception:
                alive = False
            if not alive:
                os._exit(0)

    threading.Thread(target=watch, daemon=True).start()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--parent-pid", type=int, default=0)
    args = parser.parse_args()

    if args.parent_pid > 0:
        _start_parent_watchdog(args.parent_pid)

    port = args.port if args.port > 0 else _find_free_port()

    # 配置并启动 uvicorn，待监听成功后向 Electron 输出就绪信号
    config = uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning")
    server = uvicorn.Server(config)

    def notify_when_started():
        for _ in range(100):
            if server.started:
                print(f"ENGINE_READY:{port}", flush=True)
                return
            time.sleep(0.05)

    threading.Thread(target=notify_when_started, daemon=True).start()
    server.run()


if __name__ == "__main__":
    main()
