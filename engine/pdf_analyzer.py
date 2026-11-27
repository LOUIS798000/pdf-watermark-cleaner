"""
PDF 深度结构分析模块：
1. 内嵌图片扫描 + 视觉相似度智能聚合（解决同款水印被拆成上百个独立 xref 的痛点）+ 每页精确热区坐标
2. 标准 PDF 水印对象识别（Form XObject /Watermark、Marked Content /Subtype /Watermark、注释、图层）
3. 标准页眉/页脚 Artifact 识别
4. 疑似文字水印扫描（倾斜旋转文字、浅灰淡色文字、跨页固定重复文字）
"""

from __future__ import annotations

import base64
import io
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

import fitz
import numpy as np
from PIL import Image


def _render_xref_pil(doc: fitz.Document, xref: int, smask: int = 0) -> Image.Image | None:
    """安全解码 PDF 内嵌图片为白底 RGB PIL Image（兼容 CMYK / 透明蒙版 SMask）。"""
    pix = None
    mask_pix = None
    combined = None
    rgb_pix = None
    try:
        pix = fitz.Pixmap(doc, xref)
        if smask and smask > 0:
            try:
                mask_pix = fitz.Pixmap(doc, smask)
                if mask_pix.width == pix.width and mask_pix.height == pix.height:
                    if pix.n - pix.alpha not in (1, 3):
                        base_rgb = fitz.Pixmap(fitz.csRGB, pix)
                        pix = base_rgb
                    if pix.alpha:
                        pix = fitz.Pixmap(pix, 0)
                    combined = fitz.Pixmap(pix, mask_pix)
                    pix = combined
            except Exception:
                pass

        if pix.colorspace is None:
            return None

        if pix.n - pix.alpha > 3:
            rgb_pix = fitz.Pixmap(fitz.csRGB, pix)
            pix = rgb_pix
        elif pix.n - pix.alpha == 1 and not pix.alpha:
            rgb_pix = fitz.Pixmap(fitz.csRGB, pix)
            pix = rgb_pix

        mode = "RGBA" if pix.alpha else "RGB"
        if mode == "RGBA" and pix.n == 2:
            # Grayscale + alpha
            pil = Image.frombytes("LA", (pix.width, pix.height), pix.samples).convert("RGBA")
        else:
            pil = Image.frombytes(mode, (pix.width, pix.height), pix.samples)

        if pil.mode == "RGBA":
            bg = Image.new("RGB", pil.size, (255, 255, 255))
            bg.paste(pil, mask=pil.split()[3])
            return bg
        return pil.convert("RGB")
    except Exception:
        return None
    finally:
        pix = None
        mask_pix = None
        combined = None
        rgb_pix = None


def _compute_image_signature(pil_img: Image.Image) -> tuple[np.ndarray, np.ndarray, list[int], float]:
    """
    计算图片的双通道特征向量：
    - raw_vec: 16x16 原始灰度向量（用于常规二维码/图标匹配）
    - wm_vec: 16x16 去深色前景字后的水印层灰度向量（把 <130 的黑字替换为白底 255，
      解决透明拍平导致同款浅灰水印图块上叠着不同正文黑字而无法聚成一组的问题）
    - dark_ratio: 深色像素占比（用于挑选最干净的无字水印图作为分组封面缩略图）
    """
    gray_full = np.asarray(pil_img.convert("L"), dtype=np.uint8)
    dark_ratio = float(np.mean(gray_full < 120))

    raw_small = Image.fromarray(gray_full).resize((16, 16), Image.Resampling.BILINEAR)
    raw_vec = np.asarray(raw_small, dtype=np.float32).flatten()

    # 水印中浅灰层提取：将黑色正文像素抹成白底，仅保留浅灰/中灰水印轮廓
    wm_layer = np.where(gray_full < 130, 255, gray_full).astype(np.uint8)
    wm_small = Image.fromarray(wm_layer).resize((16, 16), Image.Resampling.BILINEAR)
    wm_vec = np.asarray(wm_small, dtype=np.float32).flatten()

    quant = [int(round(v)) for v in raw_vec.tolist()]
    return raw_vec, wm_vec, quant, dark_ratio


def _pil_to_thumb_b64(pil_img: Image.Image, max_side: int = 220) -> str:
    """生成前端展示用的轻量缩略图 Data URL。"""
    img = pil_img.copy()
    img.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii")


def _dims_compatible(w1: int, h1: int, w2: int, h2: int) -> bool:
    tol_w = max(8, int(max(w1, w2) * 0.05))
    tol_h = max(8, int(max(h1, h2) * 0.05))
    return abs(w1 - w2) <= tol_w and abs(h1 - h2) <= tol_h


def _vectors_similar(
    raw1: np.ndarray,
    raw2: np.ndarray,
    wm1: np.ndarray | None = None,
    wm2: np.ndarray | None = None,
) -> bool:
    mad_raw = float(np.mean(np.abs(raw1 - raw2)))
    if mad_raw <= 14.0:
        return True
    s1 = float(np.std(raw1))
    s2 = float(np.std(raw2))
    if s1 > 3.0 and s2 > 3.0 and mad_raw <= 24.0:
        if float(np.corrcoef(raw1, raw2)[0, 1]) >= 0.88:
            return True

    # 若两张图在去除深色前景字后都具有显著浅灰水印轮廓且高度一致，则判定为同款水印图块
    if wm1 is not None and wm2 is not None:
        ws1 = float(np.std(wm1))
        ws2 = float(np.std(wm2))
        if ws1 > 2.5 and ws2 > 2.5:
            mad_wm = float(np.mean(np.abs(wm1 - wm2)))
            corr_wm = float(np.corrcoef(wm1, wm2)[0, 1])
            if mad_wm <= 10.0 and corr_wm >= 0.72:
                return True
            if mad_wm <= 14.0 and corr_wm >= 0.85:
                return True
    return False


def _is_watermark_xobject(doc: fitz.Document, xref: int) -> bool:
    try:
        obj = doc.xref_object(xref, compressed=False)
    except Exception:
        return False
    if not obj:
        return False
    if re.search(r"/Private\s*/Watermark\b", obj):
        return True
    if re.search(r"/Subtype\s*/Watermark\b", obj):
        return True
    if "/ADBE_CompoundType" in obj and "Watermark" in obj:
        return True
    return False


def _extract_bdc_watermark_presence(content_bytes: bytes) -> dict[str, bool]:
    """检测页面内容流中是否包含标准 Marked Content 水印、页眉或页脚块。"""
    text = content_bytes.decode("latin1", errors="ignore")
    return {
        "has_watermark_bdc": bool(re.search(r"/Artifact\s*<<[^>]*?/Subtype\s*/Watermark\b", text, re.S)),
        "has_header_bdc": bool(re.search(r"/Artifact\s*<<[^>]*?/Subtype\s*/Header\b", text, re.S)),
        "has_footer_bdc": bool(re.search(r"/Artifact\s*<<[^>]*?/Subtype\s*/Footer\b", text, re.S)),
    }


def _probe_text_diff_by_clearing(
    doc: fitz.Document,
    page_indices: list[int],
    clear_fn,
) -> list[str]:
    """在内存副本上对比清理前后文本差异，精确识别被清除对象内的中文/CID文字。"""
    if not page_indices:
        return []
    for sample_idx in page_indices[:3]:
        tmp = None
        try:
            tmp = fitz.open()
            tmp.insert_pdf(doc, from_page=sample_idx, to_page=sample_idx)
            before_lines = [
                ln.strip()
                for ln in tmp[0].get_text("text").splitlines()
                if ln.strip()
            ]
            clear_fn(tmp)
            after_lines = [
                ln.strip()
                for ln in tmp[0].get_text("text").splitlines()
                if ln.strip()
            ]
            after_counts: dict[str, int] = defaultdict(int)
            for ln in after_lines:
                after_counts[ln] += 1
            removed: list[str] = []
            seen = set()
            for ln in before_lines:
                if after_counts[ln] > 0:
                    after_counts[ln] -= 1
                else:
                    if ln not in seen and len(ln) >= 1:
                        seen.add(ln)
                        removed.append(ln)
            if removed:
                return removed[:6]
        except Exception:
            continue
        finally:
            if tmp is not None:
                tmp.close()
    return []


def _rgb_int_to_hex(color_int: int) -> str:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    return f"#{r:02x}{g:02x}{b:02x}"


def _is_light_color(color_int: int) -> bool:
    r = (color_int >> 16) & 0xFF
    g = (color_int >> 8) & 0xFF
    b = color_int & 0xFF
    # 排除纯黑或深色正文；浅灰、淡蓝、淡红水印通常亮度偏高
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    return lum >= 148 and not (r > 248 and g > 248 and b > 248)


def _normalize_text_key(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def _is_meaningful_text(s: str) -> bool:
    cleaned = re.sub(r"[\s\d\.\-\(\)\[\]（）·•/第页共]+", "", s)
    return len(cleaned) >= 2


def analyze_pdf(pdf_path: str) -> dict[str, Any]:
    """完整扫描 PDF 并返回结构化的分析结果（图片分组、标准水印、页眉页脚、可疑文字）。"""
    from .pdf_cleaner import (
        _neutralize_standard_watermarks_on_doc,
        _strip_artifact_subtype_on_doc,
    )

    doc = fitz.open(pdf_path)
    try:
        page_count = doc.page_count
        pages_meta: list[dict[str, Any]] = []

        # ---------- 1. 扫描图片及其每页坐标 ----------
        xref_info: dict[int, dict[str, Any]] = {}
        page_image_boxes: list[list[dict[str, Any]]] = [[] for _ in range(page_count)]

        for pn in range(page_count):
            page = doc[pn]
            rect = page.rect
            pw = float(rect.width) or 595.0
            ph = float(rect.height) or 842.0
            pages_meta.append({"index": pn, "width": round(pw, 2), "height": round(ph, 2)})

            raw_imgs = page.get_images(full=True)
            smask_map: dict[int, int] = {}
            for im in raw_imgs:
                xr, smask, w, h = im[0], im[1], im[2], im[3]
                smask_map[xr] = smask
                if xr not in xref_info:
                    xref_info[xr] = {
                        "xref": xr,
                        "smask": smask,
                        "width": int(w),
                        "height": int(h),
                        "pages": set(),
                        "instances": 0,
                    }
                xref_info[xr]["pages"].add(pn + 1)

            # 获取本页每张图片的真实绘制矩形
            seen_box_keys = set()
            for xr in smask_map.keys():
                try:
                    rects = page.get_image_rects(xr)
                except Exception:
                    rects = []
                if rects:
                    xref_info[xr]["instances"] += len(rects)
                    for r in rects:
                        if r.width < 1 or r.height < 1:
                            continue
                        nx = max(0.0, min(1.0, r.x0 / pw))
                        ny = max(0.0, min(1.0, r.y0 / ph))
                        nw = max(0.0, min(1.0 - nx, (r.x1 - r.x0) / pw))
                        nh = max(0.0, min(1.0 - ny, (r.y1 - r.y0) / ph))
                        bk = (xr, round(nx, 4), round(ny, 4), round(nw, 4), round(nh, 4))
                        if bk not in seen_box_keys:
                            seen_box_keys.add(bk)
                            page_image_boxes[pn].append(
                                {
                                    "xref": xr,
                                    "x": round(nx, 5),
                                    "y": round(ny, 5),
                                    "w": round(nw, 5),
                                    "h": round(nh, 5),
                                }
                            )
                else:
                    xref_info[xr]["instances"] += 1

        # 解码图片、生成缩略图并按视觉相似度聚类
        decoded_items: list[dict[str, Any]] = []
        for xr in sorted(xref_info.keys()):
            info = xref_info[xr]
            pil = _render_xref_pil(doc, xr, info["smask"])
            if pil is not None:
                vec, wm_vec, quant, dark_ratio = _compute_image_signature(pil)
                wm_quant = [int(round(v)) for v in wm_vec.tolist()]
                thumb = _pil_to_thumb_b64(pil)
            else:
                vec = np.full(256, 240.0, dtype=np.float32)
                wm_vec = vec.copy()
                quant = [240] * 256
                wm_quant = [240] * 256
                dark_ratio = 0.0
                thumb = ""
            decoded_items.append(
                {
                    "xref": xr,
                    "width": info["width"],
                    "height": info["height"],
                    "pages": sorted(info["pages"]),
                    "page_count": len(info["pages"]),
                    "instances": info["instances"],
                    "vec": vec,
                    "wm_vec": wm_vec,
                    "sig": quant,
                    "wm_sig": wm_quant,
                    "dark_ratio": dark_ratio,
                    "thumbnail": thumb,
                }
            )

        # 优先选择最干净（dark_ratio 最小且出现频次最高）的图片作为聚类中心
        decoded_items.sort(key=lambda x: (-x["instances"], x["dark_ratio"], x["xref"]))

        clusters: list[dict[str, Any]] = []
        for item in decoded_items:
            matched_cluster = None
            for cl in clusters:
                rep = cl["rep"]
                if _dims_compatible(item["width"], item["height"], rep["width"], rep["height"]):
                    if _vectors_similar(item["vec"], rep["vec"], item["wm_vec"], rep["wm_vec"]):
                        matched_cluster = cl
                        break
            if matched_cluster is None:
                clusters.append({"rep": item, "members": [item]})
            else:
                matched_cluster["members"].append(item)

        image_groups: list[dict[str, Any]] = []
        xref_to_group: dict[int, str] = {}

        for idx, cl in enumerate(clusters):
            gid = f"img_group_{idx + 1}"
            members = sorted(cl["members"], key=lambda m: (m["pages"][0] if m["pages"] else 0, m["xref"]))
            all_pages = sorted({p for m in members for p in m["pages"]})
            total_instances = sum(m["instances"] for m in members)
            # 挑选组内最干净（无叠字）的图片作为缩略图封面
            rep = min(members, key=lambda m: (m["dark_ratio"], -m["instances"]))

            # 判定是否高度疑似水印（跨多页重复出现 或 铺满式高频图块）
            likely_wm = (
                len(all_pages) >= max(2, math.ceil(page_count * 0.4))
                or (len(members) >= 3 and len(all_pages) >= 2)
                or total_instances >= max(4, page_count)
            )
            # 若整页只有 1 张接近满页的扫描背景大图（面积占比 > 80%），绝不标成疑似水印以防误删
            if len(members) == 1 and rep["width"] > 1000 and rep["height"] > 1200 and len(all_pages) == 1:
                likely_wm = False

            for m in members:
                xref_to_group[m["xref"]] = gid

            image_groups.append(
                {
                    "id": gid,
                    "thumbnail": rep["thumbnail"],
                    "width": rep["width"],
                    "height": rep["height"],
                    "xrefs": [m["xref"] for m in members],
                    "unique_count": len(members),
                    "total_instances": total_instances,
                    "pages": all_pages,
                    "page_count": len(all_pages),
                    "likely_watermark": likely_wm,
                    "signature": {
                        "width": rep["width"],
                        "height": rep["height"],
                        "vec": rep["sig"],
                        "wm_vec": rep["wm_sig"],
                    },
                    "members": [
                        {
                            "xref": m["xref"],
                            "width": m["width"],
                            "height": m["height"],
                            "pages": m["pages"],
                            "instances": m["instances"],
                            "thumbnail": m["thumbnail"],
                        }
                        for m in members
                    ],
                }
            )

        # 疑似水印置顶，再按覆盖页数与实例数排序
        image_groups.sort(
            key=lambda g: (
                0 if g["likely_watermark"] else 1,
                -g["page_count"],
                -g["total_instances"],
            )
        )

        # 给每页热区补上 group_id
        for pn in range(page_count):
            for box in page_image_boxes[pn]:
                box["group_id"] = xref_to_group.get(box["xref"], "")

        # ---------- 2. 扫描标准 PDF 水印对象 / 跨页重复矢量对象 / 注释 / 图层 / 页眉页脚 ----------
        wm_xobj_pages: set[int] = set()
        wm_xobj_xrefs: set[int] = set()
        xobj_usage_pages: dict[int, set[int]] = defaultdict(set)
        xobj_names: dict[int, str] = {}
        wm_bdc_pages: set[int] = set()
        header_bdc_pages: set[int] = set()
        footer_bdc_pages: set[int] = set()
        wm_annot_pages: set[int] = set()
        wm_annot_count = 0

        for pn in range(page_count):
            page = doc[pn]
            # Form XObjects
            for xo in page.get_xobjects():
                xo_xref = int(xo[0])
                xo_name = str(xo[1] or "")
                xobj_usage_pages[xo_xref].add(pn + 1)
                if xo_xref not in xobj_names and xo_name:
                    xobj_names[xo_xref] = xo_name
                if _is_watermark_xobject(doc, xo_xref):
                    wm_xobj_xrefs.add(xo_xref)
                    wm_xobj_pages.add(pn + 1)

            # Content Stream Marked Content Artifacts
            try:
                content_bytes = page.read_contents()
            except Exception:
                content_bytes = b""
            flags = _extract_bdc_watermark_presence(content_bytes)
            if flags["has_watermark_bdc"]:
                wm_bdc_pages.add(pn + 1)
            if flags["has_header_bdc"]:
                header_bdc_pages.add(pn + 1)
            if flags["has_footer_bdc"]:
                footer_bdc_pages.add(pn + 1)

            # Watermark / Stamp Annotations
            for annot in page.annots() or []:
                atype = annot.type[0] if annot.type else -1
                if atype in (24, 13):  # Watermark=24, Stamp=13
                    wm_annot_pages.add(pn + 1)
                    wm_annot_count += 1

        # OCG Watermark Layers
        wm_ocg_xrefs: list[int] = []
        wm_ocg_names: list[str] = []
        for ocg_xref, ocg_data in (doc.get_ocgs() or {}).items():
            name = str(ocg_data.get("name", ""))
            if "watermark" in name.lower() or "水印" in name:
                wm_ocg_xrefs.append(int(ocg_xref))
                wm_ocg_names.append(name)

        standard_objects: list[dict[str, Any]] = []
        all_std_wm_pages = sorted(wm_xobj_pages | wm_bdc_pages)

        if all_std_wm_pages:
            sample_texts = _probe_text_diff_by_clearing(
                doc,
                [all_std_wm_pages[0] - 1],
                lambda d: _neutralize_standard_watermarks_on_doc(d, remove_xobjects=True, remove_bdc=True, remove_annots=False, remove_ocgs=False),
            )
            label_preview = "、".join(sample_texts[:2]) if sample_texts else "矢量/对象水印"
            standard_objects.append(
                {
                    "id": "std_watermark_stream",
                    "kind": "watermark",
                    "title": f"标准 PDF 水印：{label_preview}",
                    "subtitle": f"检测到 {len(wm_xobj_xrefs)} 个水印对象 / 标记流，覆盖 {len(all_std_wm_pages)}/{page_count} 页",
                    "pages": all_std_wm_pages,
                    "page_count": len(all_std_wm_pages),
                    "sample_texts": sample_texts,
                    "recommended": True,
                }
            )

        if wm_annot_count > 0:
            standard_objects.append(
                {
                    "id": "std_watermark_annot",
                    "kind": "annotation",
                    "title": f"水印 / 印章注释（共 {wm_annot_count} 处）",
                    "subtitle": f"覆盖 {len(wm_annot_pages)}/{page_count} 页，可无损移除",
                    "pages": sorted(wm_annot_pages),
                    "page_count": len(wm_annot_pages),
                    "sample_texts": [],
                    "recommended": True,
                }
            )

        if wm_ocg_xrefs:
            standard_objects.append(
                {
                    "id": "std_watermark_ocg",
                    "kind": "ocg",
                    "title": f"水印图层：{'、'.join(wm_ocg_names)}",
                    "subtitle": f"共 {len(wm_ocg_xrefs)} 个可选内容图层",
                    "pages": list(range(1, page_count + 1)),
                    "page_count": page_count,
                    "sample_texts": wm_ocg_names,
                    "recommended": True,
                }
            )

        if header_bdc_pages:
            hdr_texts = _probe_text_diff_by_clearing(
                doc,
                [p - 1 for p in sorted(header_bdc_pages)],
                lambda d: _strip_artifact_subtype_on_doc(d, "Header"),
            )
            hdr_preview = " ".join(hdr_texts)[:36] if hdr_texts else "标准页眉区域"
            standard_objects.append(
                {
                    "id": "std_header_artifact",
                    "kind": "header",
                    "title": f"标准页眉：{hdr_preview}",
                    "subtitle": f"包含页眉文字与底色块，覆盖 {len(header_bdc_pages)}/{page_count} 页",
                    "pages": sorted(header_bdc_pages),
                    "page_count": len(header_bdc_pages),
                    "sample_texts": hdr_texts,
                    "recommended": False,
                }
            )

        if footer_bdc_pages:
            ftr_texts = _probe_text_diff_by_clearing(
                doc,
                [p - 1 for p in sorted(footer_bdc_pages)],
                lambda d: _strip_artifact_subtype_on_doc(d, "Footer"),
            )
            ftr_preview = " ".join(ftr_texts)[:36] if ftr_texts else "标准页脚区域"
            standard_objects.append(
                {
                    "id": "std_footer_artifact",
                    "kind": "footer",
                    "title": f"标准页脚：{ftr_preview}",
                    "subtitle": f"包含页脚文字，覆盖 {len(footer_bdc_pages)}/{page_count} 页",
                    "pages": sorted(footer_bdc_pages),
                    "page_count": len(footer_bdc_pages),
                    "sample_texts": ftr_texts,
                    "recommended": False,
                }
            )

        # 通用检测：无 /Watermark 标记、但跨多页重复出现的矢量 Form XObject（常见于第三方工具添加的矢量水印或页眉Logo）
        if page_count >= 2:
            min_rep_pages = max(2, math.ceil(page_count * 0.5))
            for xo_xref, used_pages in sorted(xobj_usage_pages.items(), key=lambda kv: -len(kv[1])):
                if xo_xref in wm_xobj_xrefs or len(used_pages) < min_rep_pages:
                    continue
                xo_name = xobj_names.get(xo_xref, f"XObj#{xo_xref}")
                # 排除 Word 公式常见的极短单页碎片（这里已限制 >= 50% 页数）
                xo_texts = _probe_text_diff_by_clearing(
                    doc,
                    [sorted(used_pages)[0] - 1],
                    lambda d, target_name=xo_name: [
                        d.update_stream(x[0], b"")
                        for x in d[0].get_xobjects()
                        if str(x[1] or "") == target_name
                    ],
                )
                preview = " ".join(xo_texts)[:32] if xo_texts else xo_name
                standard_objects.append(
                    {
                        "id": f"rep_xobj_{xo_xref}",
                        "kind": "xobject",
                        "xref": xo_xref,
                        "title": f"跨页重复矢量对象：{preview}",
                        "subtitle": f"覆盖 {len(used_pages)}/{page_count} 页（对象 #{xo_xref}）",
                        "pages": sorted(used_pages),
                        "page_count": len(used_pages),
                        "sample_texts": xo_texts,
                        "recommended": False,
                    }
                )

        # ---------- 3. 扫描可疑文字水印 & 生成每页可直点消除的文字热区 ----------
        std_wm_text_set = set()
        std_hdr_text_set = set()
        std_ftr_text_set = set()
        for so in standard_objects:
            for t in so.get("sample_texts", []):
                nt = _normalize_text_key(t)
                if not nt:
                    continue
                if so["kind"] == "watermark":
                    std_wm_text_set.add(nt)
                elif so["kind"] == "header":
                    std_hdr_text_set.add(nt)
                elif so["kind"] == "footer":
                    std_ftr_text_set.add(nt)

        rotated_map: dict[str, dict[str, Any]] = {}
        light_map: dict[str, dict[str, Any]] = {}
        repeat_line_map: dict[str, dict[str, Any]] = {}
        page_text_boxes: list[list[dict[str, Any]]] = [[] for _ in range(page_count)]

        for pn in range(page_count):
            page = doc[pn]
            pw = float(page.rect.width) or 595.0
            ph = float(page.rect.height) or 842.0
            tdict = page.get_text("dict")
            seen_line_boxes = set()

            for block in tdict.get("blocks", []):
                if block.get("type") != 0:
                    continue
                for line in block.get("lines", []):
                    direction = line.get("dir", (1.0, 0.0))
                    is_rotated = abs(direction[0] - 1.0) > 0.08 or abs(direction[1]) > 0.08
                    spans = line.get("spans", [])
                    if not spans:
                        continue
                    line_text = _normalize_text_key("".join(s.get("text", "") for s in spans))
                    if not line_text:
                        continue

                    bbox = line.get("bbox", (0, 0, 0, 0))
                    nx = max(0.0, min(1.0, bbox[0] / pw))
                    ny = max(0.0, min(1.0, bbox[1] / ph))
                    nw = max(0.0, min(1.0 - nx, (bbox[2] - bbox[0]) / pw))
                    nh = max(0.0, min(1.0 - ny, (bbox[3] - bbox[1]) / ph))
                    y_norm = ny

                    colors = [int(s.get("color", 0)) for s in spans if s.get("text", "").strip()]
                    sizes = [float(s.get("size", 10.0)) for s in spans if s.get("text", "").strip()]
                    if not colors:
                        continue
                    all_light = all(_is_light_color(c) for c in colors)
                    rep_color = _rgb_int_to_hex(colors[0])
                    avg_size = round(sum(sizes) / len(sizes), 1)

                    is_covered_by_std = (
                        line_text in std_wm_text_set
                        or any(line_text in st or st in line_text for st in std_wm_text_set if len(st) >= 2)
                    ) and (is_rotated or all_light)

                    # 判断该行是否归属于页眉或页脚 Artifact
                    linked_std_id = ""
                    if is_covered_by_std and any(o["id"] == "std_watermark_stream" for o in standard_objects):
                        linked_std_id = "std_watermark_stream"
                    elif y_norm < 0.14 and std_hdr_text_set and any(
                        line_text in ht or ht in line_text for ht in std_hdr_text_set if len(ht) >= 3
                    ):
                        linked_std_id = "std_header_artifact"
                    elif y_norm > 0.86 and std_ftr_text_set and any(
                        line_text[:8] in ft or ft[:8] in line_text for ft in std_ftr_text_set if len(ft) >= 4
                    ):
                        linked_std_id = "std_footer_artifact"

                    # 归一化掉页眉/页脚中变化的页码数字，便于点击一处消除全书同款页脚
                    stable_text = line_text
                    if y_norm < 0.14 or y_norm > 0.86:
                        stripped = re.sub(r"第\s*\d+\s*页\s*(共\s*\d+\s*页)?", "", line_text).strip()
                        if len(stripped) >= 4:
                            stable_text = stripped

                    # 记录本页可直点交互热区（所有有实际宽高的文本/水印行均可直接点击消除）
                    if nw >= 0.008 and nh >= 0.005 and len(line_text) >= 1:
                        box_key = (round(nx, 3), round(ny, 3), round(nw, 3), round(nh, 3), line_text[:20])
                        if box_key not in seen_line_boxes:
                            seen_line_boxes.add(box_key)
                            page_text_boxes[pn].append(
                                {
                                    "x": round(nx, 5),
                                    "y": round(ny, 5),
                                    "w": round(nw, 5),
                                    "h": round(nh, 5),
                                    "text": line_text,
                                    "stable_text": stable_text,
                                    "linked_std_id": linked_std_id,
                                    "is_rotated": is_rotated,
                                    "is_light": all_light,
                                    "is_edge": (y_norm < 0.14 or y_norm > 0.86),
                                }
                            )

                    if not _is_meaningful_text(line_text):
                        continue

                    if is_rotated and not is_covered_by_std:
                        entry = rotated_map.setdefault(
                            line_text,
                            {"text": line_text, "category": "rotated", "pages": set(), "hits": 0, "color": rep_color, "size": avg_size},
                        )
                        entry["pages"].add(pn + 1)
                        entry["hits"] += 1
                    elif all_light and not is_covered_by_std:
                        entry = light_map.setdefault(
                            line_text,
                            {"text": line_text, "category": "light", "pages": set(), "hits": 0, "color": rep_color, "size": avg_size},
                        )
                        entry["pages"].add(pn + 1)
                        entry["hits"] += 1

                    # 页眉/页脚或跨页重复固定文本（排除已被标准水印对象覆盖的旋转水印）
                    if not is_covered_by_std and page_count >= 2 and (y_norm < 0.14 or y_norm > 0.86):
                        if len(stable_text) >= 4:
                            entry = repeat_line_map.setdefault(
                                stable_text,
                                {"text": stable_text, "category": "repeating", "pages": set(), "hits": 0, "color": rep_color, "size": avg_size},
                            )
                            entry["pages"].add(pn + 1)
                            entry["hits"] += 1

            # 面积从大到小排序：确保较紧凑的单行热区叠在较大的斜排框上方，互不遮挡
            page_text_boxes[pn].sort(key=lambda b: -(b["w"] * b["h"]))

        text_candidates: list[dict[str, Any]] = []
        added_texts = set()

        for pool in (rotated_map, light_map, repeat_line_map):
            for key, item in sorted(pool.items(), key=lambda kv: (-len(kv[1]["pages"]), -kv[1]["hits"])):
                if item["category"] == "repeating" and len(item["pages"]) < max(2, math.ceil(page_count * 0.4)):
                    continue
                if key in added_texts:
                    continue
                added_texts.add(key)
                text_candidates.append(
                    {
                        "id": f"txt_{len(text_candidates) + 1}",
                        "text": item["text"],
                        "category": item["category"],
                        "pages": sorted(item["pages"]),
                        "page_count": len(item["pages"]),
                        "hits": item["hits"],
                        "color": item["color"],
                        "size": item["size"],
                    }
                )

        return {
            "page_count": page_count,
            "pages": pages_meta,
            "image_groups": image_groups,
            "total_unique_images": len(decoded_items),
            "page_image_boxes": page_image_boxes,
            "page_text_boxes": page_text_boxes,
            "standard_objects": standard_objects,
            "text_candidates": text_candidates[:40],
        }
    finally:
        doc.close()
