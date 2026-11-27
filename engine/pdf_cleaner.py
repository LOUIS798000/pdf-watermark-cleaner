"""
100% 无损手术级 PDF 清洗引擎：
1. 图片水印无损移除（支持按精确 xref 删除，以及跨文档批量按视觉指纹自动匹配删除）
2. 标准 PDF 水印对象清理（/Watermark Form XObject + Marked Content BDC...EMC + 注释 + OCG 图层 + 可选页眉/页脚 Artifact）
3. 文本水印 & 自定义关键词无损擦除（不绘白底、不伤底图与矢量数学公式）
4. 白块遮挡（支持多白块、灵活页码范围、默认 PDF Redaction 彻底擦除并填白 + 可选仅纯白矩形覆盖）
5. 单页毫秒级实时预览渲染（不修改原文档）
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import threading
from collections import OrderedDict
from typing import Any

import fitz
import numpy as np

from .pdf_analyzer import (
    _compute_image_signature,
    _dims_compatible,
    _is_light_color,
    _is_watermark_xobject,
    _render_xref_pil,
    _vectors_similar,
)


def parse_page_scope(
    scope: str,
    page_count: int,
    current_page: int = 1,
    custom_pages: str = "",
) -> set[int]:
    """将页码范围规则解析为 0-based 页面索引集合。"""
    if page_count <= 0:
        return set()
    all_idx = set(range(page_count))
    if scope == "all":
        return all_idx
    if scope == "except_first":
        return set(range(1, page_count))
    if scope == "current":
        idx = max(0, min(page_count - 1, int(current_page) - 1))
        return {idx}
    if scope == "odd":
        return {i for i in all_idx if (i + 1) % 2 == 1}
    if scope == "even":
        return {i for i in all_idx if (i + 1) % 2 == 0}
    if scope == "custom":
        result: set[int] = set()
        raw = (custom_pages or "").replace("，", ",").replace("、", ",").replace(" ", "")
        for token in raw.split(","):
            if not token:
                continue
            if "-" in token:
                parts = token.split("-", 1)
                try:
                    a = max(1, int(parts[0]))
                    b = min(page_count, int(parts[1]))
                    if a <= b:
                        for p in range(a, b + 1):
                            result.add(p - 1)
                except ValueError:
                    continue
            else:
                try:
                    p = int(token)
                    if 1 <= p <= page_count:
                        result.add(p - 1)
                except ValueError:
                    continue
        return result
    return all_idx


def _strip_marked_content_blocks(stream_bytes: bytes, target_subtype: str) -> bytes:
    """
    安全剥离 PDF 内容流中的 `/Artifact << ... /Subtype /<target_subtype> ... >> BDC ... EMC` 块。
    完整维护嵌套 BMC/BDC ... EMC 深度，避免截断或破坏其他内容流指令。
    """
    text = stream_bytes.decode("latin1")
    pattern = re.compile(
        r"/Artifact\s*<<[^>]*?/Subtype\s*/" + re.escape(target_subtype) + r"\b[^>]*?>>\s*BDC\b",
        re.S,
    )
    if not pattern.search(text):
        return stream_bytes

    # 词法级扫描：从匹配起点向后计数 BDC/BMC 与 EMC，直到深度归零
    token_re = re.compile(r"\b(?:BDC|BMC|EMC)\b")
    out_parts: list[str] = []
    pos = 0
    while True:
        m = pattern.search(text, pos)
        if not m:
            out_parts.append(text[pos:])
            break
        out_parts.append(text[pos : m.start()])
        depth = 1
        scan_pos = m.end()
        end_pos = len(text)
        for tm in token_re.finditer(text, scan_pos):
            tok = tm.group(0)
            if tok in ("BDC", "BMC"):
                depth += 1
            elif tok == "EMC":
                depth -= 1
                if depth == 0:
                    end_pos = tm.end()
                    break
        out_parts.append("\n")
        pos = end_pos

    return "".join(out_parts).encode("latin1")


def _strip_artifact_subtype_on_doc(doc: fitz.Document, subtype: str) -> int:
    """在整份文档所有页面的内容流中移除指定 Subtype（Watermark/Header/Footer）的 Artifact 块。"""
    changed_pages = 0
    for pn in range(doc.page_count):
        page = doc[pn]
        content_xrefs = page.get_contents()
        page_changed = False
        for cxref in content_xrefs:
            try:
                raw = doc.xref_stream(cxref)
                if not raw:
                    continue
                cleaned = _strip_marked_content_blocks(raw, subtype)
                if cleaned != raw:
                    doc.update_stream(cxref, cleaned)
                    page_changed = True
            except Exception:
                continue
        if page_changed:
            changed_pages += 1
    return changed_pages


def _neutralize_standard_watermarks_on_doc(
    doc: fitz.Document,
    remove_xobjects: bool = True,
    remove_bdc: bool = True,
    remove_annots: bool = True,
    remove_ocgs: bool = True,
) -> dict[str, int]:
    """无损清理标准 PDF 水印对象、Marked Content 水印块、水印注释与水印图层。"""
    stats = {"xobjects": 0, "bdc_pages": 0, "annots": 0, "ocgs": 0}

    if remove_bdc:
        stats["bdc_pages"] = _strip_artifact_subtype_on_doc(doc, "Watermark")

    if remove_xobjects:
        cleared_xrefs: set[int] = set()
        for pn in range(doc.page_count):
            page = doc[pn]
            for xo in page.get_xobjects():
                xo_xref = xo[0]
                if xo_xref in cleared_xrefs:
                    continue
                if _is_watermark_xobject(doc, xo_xref):
                    try:
                        # 清空水印 Form XObject 内容流（零破坏其他矢量/公式/字体引用）
                        doc.update_stream(xo_xref, b"")
                        cleared_xrefs.add(xo_xref)
                        stats["xobjects"] += 1
                    except Exception:
                        pass

    if remove_annots:
        for pn in range(doc.page_count):
            page = doc[pn]
            to_del = []
            for annot in page.annots() or []:
                atype = annot.type[0] if annot.type else -1
                if atype in (24, 13):
                    to_del.append(annot)
            for annot in to_del:
                try:
                    page.delete_annot(annot)
                    stats["annots"] += 1
                except Exception:
                    pass

    if remove_ocgs:
        try:
            ocgs = doc.get_ocgs() or {}
            off_list = []
            for ocg_xref, ocg_data in ocgs.items():
                name = str(ocg_data.get("name", ""))
                if "watermark" in name.lower() or "水印" in name:
                    off_list.append(int(ocg_xref))
            if off_list:
                doc.set_layer(-1, off=off_list)
                stats["ocgs"] = len(off_list)
        except Exception:
            pass

    return stats


def _find_matching_xrefs_by_signatures(
    doc: fitz.Document,
    signatures: list[dict[str, Any]],
) -> set[int]:
    """跨文档批量清洗时，通过图片尺寸 + 16x16 双通道视觉特征匹配新文档中的同款水印图片。"""
    if not signatures:
        return set()
    sig_targets = []
    for s in signatures:
        if s.get("vec") and len(s["vec"]) == 256:
            raw_v = np.asarray(s["vec"], dtype=np.float32)
            wm_v = np.asarray(s["wm_vec"], dtype=np.float32) if (s.get("wm_vec") and len(s["wm_vec"]) == 256) else None
            sig_targets.append((int(s["width"]), int(s["height"]), raw_v, wm_v))
    if not sig_targets:
        return set()

    matched: set[int] = set()
    checked: dict[int, tuple[int, int, int]] = {}
    for pn in range(doc.page_count):
        for im in doc[pn].get_images(full=True):
            xr = im[0]
            if xr not in checked:
                checked[xr] = (im[1], int(im[2]), int(im[3]))

    for xr, (smask, w, h) in checked.items():
        dim_hits = [t for t in sig_targets if _dims_compatible(w, h, t[0], t[1])]
        if not dim_hits:
            continue
        pil = _render_xref_pil(doc, xr, smask)
        if pil is None:
            continue
        vec, wm_vec, _, _ = _compute_image_signature(pil)
        if any(_vectors_similar(vec, t[2], wm_vec, t[3]) for t in dim_hits):
            matched.add(xr)

    return matched


def _strip_image_do_calls_from_stream(stream_bytes: bytes, image_names: set[str]) -> bytes:
    """从 PDF 内容流中精准移除 `/<ImageName> Do` 图片绘制指令，实现零占位残留的真删除。"""
    if not image_names or not stream_bytes:
        return stream_bytes
    text = stream_bytes.decode("latin1")
    escaped = "|".join(re.escape(n) for n in sorted(image_names, key=len, reverse=True))
    pattern = re.compile(r"/(?:" + escaped + r")\s+Do\b")
    cleaned = pattern.sub("", text)
    return cleaned.encode("latin1") if cleaned != text else stream_bytes


def _remove_images_on_page(doc: fitz.Document, page: fitz.Page, delete_xrefs: set[int]) -> int:
    """
    在单页上无损真删除目标图片：
    1. 优先直接从页面内容流（或所属 Form XObject 内容流）摘除 `/<name> Do` 指令，
       彻底消除图片绘制且不会残留 1x1 透明黑占位图（彻底避免后续白块 Redaction 边缘发黑）。
    2. 仅当个别特殊引用未能通过内容流剥离时，才回退调用 page.delete_image(xref)。
    """
    if not delete_xrefs:
        return 0

    imgs = page.get_images(full=True)
    direct_names: set[str] = set()
    nested_by_ref: dict[int, set[str]] = {}
    matched_xrefs: set[int] = set()

    for im in imgs:
        xr = im[0]
        if xr not in delete_xrefs:
            continue
        matched_xrefs.add(xr)
        name = im[7]
        ref = im[9] if len(im) > 9 else 0
        if not name:
            continue
        if ref and ref > 0:
            nested_by_ref.setdefault(int(ref), set()).add(name)
        else:
            direct_names.add(name)

    if not matched_xrefs:
        return 0

    # 从页面直接内容流摘除 /<name> Do
    if direct_names:
        for cxref in page.get_contents():
            try:
                raw = doc.xref_stream(cxref)
                if not raw:
                    continue
                cleaned = _strip_image_do_calls_from_stream(raw, direct_names)
                if cleaned != raw:
                    doc.update_stream(cxref, cleaned)
            except Exception:
                pass

    # 从嵌套 Form XObject 内容流摘除 /<name> Do
    for fxref, fnames in nested_by_ref.items():
        try:
            raw = doc.xref_stream(fxref)
            if raw:
                cleaned = _strip_image_do_calls_from_stream(raw, fnames)
                if cleaned != raw:
                    doc.update_stream(fxref, cleaned)
        except Exception:
            pass

    # 同时从页面资源字典清除已删 XObject 键名，以便 garbage=3 回收原始图像字节
    try:
        res_xref = page.xref
        for nm in direct_names:
            doc.xref_set_key(res_xref, f"Resources/XObject/{nm}", "null")
    except Exception:
        pass

    return len(matched_xrefs)


def _remove_images_on_doc(
    doc: fitz.Document,
    delete_xrefs: set[int],
) -> int:
    """无损删除整份文档中选中的内嵌图片 xref。"""
    if not delete_xrefs:
        return 0
    removed = 0
    for pn in range(doc.page_count):
        removed += _remove_images_on_page(doc, doc[pn], delete_xrefs)
    return removed


def _remove_text_rules_on_doc(
    doc: fitz.Document,
    text_rules: list[dict[str, Any]],
) -> int:
    """
    无损清除指定文本水印或自定义关键词。
    使用 transparent redaction（fill=False + 不触碰图片与矢量线条），仅删文字不留白框。
    """
    active_rules = [r for r in text_rules if (r.get("text") or "").strip()]
    if not active_rules:
        return 0

    total_removed = 0
    for pn in range(doc.page_count):
        page = doc[pn]
        rects_to_erase: list[fitz.Rect] = []
        tdict = page.get_text("dict")

        for rule in active_rules:
            needle = rule["text"].strip()
            needle_lower = needle.lower()
            only_styled = bool(rule.get("only_styled", False))
            exact_line = bool(rule.get("exact_line", False))

            if only_styled or exact_line:
                for block in tdict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        direction = line.get("dir", (1.0, 0.0))
                        is_rotated = abs(direction[0] - 1.0) > 0.08 or abs(direction[1]) > 0.08
                        spans = line.get("spans", [])
                        if not spans:
                            continue
                        line_str = re.sub(r"\s+", " ", "".join(s.get("text", "") for s in spans)).strip()
                        if not line_str:
                            continue
                        if exact_line:
                            if needle_lower not in line_str.lower():
                                continue
                        else:
                            if needle_lower not in line_str.lower():
                                continue
                        if only_styled:
                            colors = [int(s.get("color", 0)) for s in spans if s.get("text", "").strip()]
                            all_light = bool(colors) and all(_is_light_color(c) for c in colors)
                            if not (is_rotated or all_light):
                                continue
                        lb = fitz.Rect(line["bbox"])
                        # 轻微内缩 0.4pt，防止波及上下紧邻正文行
                        if lb.height > 4:
                            lb = fitz.Rect(lb.x0, lb.y0 + 0.4, lb.x1, lb.y1 - 0.4)
                        rects_to_erase.append(lb)
            else:
                # 通用关键词检索（精准定位关键词自身矩形）
                found_rects = page.search_for(needle)
                for r in found_rects:
                    if r.height > 4:
                        r = fitz.Rect(r.x0, r.y0 + 0.4, r.x1, r.y1 - 0.4)
                    rects_to_erase.append(r)

        if rects_to_erase:
            for r in rects_to_erase:
                page.add_redact_annot(r, fill=False)
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_NONE,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
            )
            total_removed += len(rects_to_erase)

    return total_removed


def _apply_white_masks_on_doc(
    doc: fitz.Document,
    white_masks: list[dict[str, Any]],
    single_page_original_index: int | None = None,
    original_page_count: int | None = None,
) -> int:
    """
    在目标页面应用白块遮挡：
    - redact 模式：先用 PDF Redaction 真正擦除框内文字、像素与完整包含的矢量路径并填白，再铺不透明纯白矩形确保边缘干净
    - cover 模式：仅在页面最上层铺设不透明纯白矩形
    """
    if not white_masks:
        return 0

    total_pages = original_page_count if original_page_count is not None else doc.page_count
    applied = 0

    for pn in range(doc.page_count):
        orig_pn = single_page_original_index if single_page_original_index is not None else pn
        page = doc[pn]
        pw = float(page.rect.width)
        ph = float(page.rect.height)

        redact_rects: list[fitz.Rect] = []
        cover_rects: list[fitz.Rect] = []

        for m in white_masks:
            scope = m.get("scope", "all")
            cur_p = int(m.get("current_page", 1))
            custom_p = str(m.get("custom_pages", ""))
            target_set = parse_page_scope(scope, total_pages, cur_p, custom_p)
            if orig_pn not in target_set:
                continue

            x = float(m.get("x", 0.0))
            y = float(m.get("y", 0.0))
            w = float(m.get("w", 0.0))
            h = float(m.get("h", 0.0))
            if w <= 0.001 or h <= 0.001:
                continue

            rect = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph)
            mode = m.get("mode", "redact")
            if mode == "redact":
                redact_rects.append(rect)
            else:
                cover_rects.append(rect)

        if redact_rects:
            for r in redact_rects:
                page.add_redact_annot(r, fill=(1, 1, 1))
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
            )
            # 再叠一层纯白实心矩形，保证部分压线的矢量色块边缘也被彻底遮盖干净
            for r in redact_rects:
                page.draw_rect(r, color=None, fill=(1, 1, 1), overlay=True)
            applied += len(redact_rects)

        if cover_rects:
            for r in cover_rects:
                page.draw_rect(r, color=None, fill=(1, 1, 1), overlay=True)
            applied += len(cover_rects)

    return applied


def apply_plan_to_document(
    doc: fitz.Document,
    plan: dict[str, Any],
    *,
    use_image_signatures: bool = False,
    single_page_original_index: int | None = None,
    original_page_count: int | None = None,
) -> dict[str, Any]:
    """按给定 CleaningPlan 在 fitz.Document 上原地执行无损清洗。"""
    stats: dict[str, Any] = {}

    # 1. 标准 PDF 水印 / 注释 / 图层 / 页眉 / 页脚
    std_ids = set(plan.get("standard_object_ids", []) or [])
    if plan.get("auto_remove_standard_watermarks"):
        std_ids.update({"std_watermark_stream", "std_watermark_annot", "std_watermark_ocg"})

    if std_ids & {"std_watermark_stream", "std_watermark_annot", "std_watermark_ocg"}:
        stats["standard"] = _neutralize_standard_watermarks_on_doc(
            doc,
            remove_xobjects=("std_watermark_stream" in std_ids),
            remove_bdc=("std_watermark_stream" in std_ids),
            remove_annots=("std_watermark_annot" in std_ids),
            remove_ocgs=("std_watermark_ocg" in std_ids),
        )
    if "std_header_artifact" in std_ids:
        stats["header_pages"] = _strip_artifact_subtype_on_doc(doc, "Header")
    if "std_footer_artifact" in std_ids:
        stats["footer_pages"] = _strip_artifact_subtype_on_doc(doc, "Footer")

    # 跨页重复矢量 Form XObject（rep_xobj_<xref>）
    rep_xobj_xrefs = [
        int(sid.replace("rep_xobj_", ""))
        for sid in std_ids
        if sid.startswith("rep_xobj_") and sid.replace("rep_xobj_", "").isdigit()
    ]
    if rep_xobj_xrefs:
        cleared = 0
        for xr in rep_xobj_xrefs:
            try:
                doc.update_stream(xr, b"")
                cleared += 1
            except Exception:
                pass
        stats["rep_xobjects"] = cleared

    # 2. 图片水印移除
    if use_image_signatures:
        sigs = plan.get("image_signatures", []) or []
        target_xrefs = _find_matching_xrefs_by_signatures(doc, sigs)
    else:
        target_xrefs = {int(x) for x in (plan.get("delete_image_xrefs", []) or [])}

    if target_xrefs:
        stats["images_removed"] = _remove_images_on_doc(doc, target_xrefs)

    # 3. 文字水印与关键词无损移除
    text_rules = plan.get("text_rules", []) or []
    if text_rules:
        stats["text_removed"] = _remove_text_rules_on_doc(doc, text_rules)

    # 4. 白块遮挡（涂白擦除 / 纯白覆盖）
    white_masks = plan.get("white_masks", []) or []
    if white_masks:
        stats["masks_applied"] = _apply_white_masks_on_doc(
            doc,
            white_masks,
            single_page_original_index=single_page_original_index,
            original_page_count=original_page_count,
        )

    return stats


_PREVIEW_CACHE_LOCK = threading.Lock()
_ORIGINAL_PREVIEW_CACHE: OrderedDict[tuple, bytes] = OrderedDict()
_CLEANED_PREVIEW_CACHE: OrderedDict[tuple, bytes] = OrderedDict()
_MAX_ORIG_CACHE = 48
_MAX_CLEANED_CACHE = 36


def _is_empty_plan(plan: dict[str, Any] | None) -> bool:
    if not plan:
        return True
    if plan.get("auto_remove_standard_watermarks"):
        return False
    if plan.get("standard_object_ids"):
        return False
    if plan.get("delete_image_xrefs"):
        return False
    if plan.get("text_rules"):
        return False
    if plan.get("white_masks"):
        return False
    return True


def _cache_get(cache: OrderedDict, key: tuple) -> bytes | None:
    with _PREVIEW_CACHE_LOCK:
        val = cache.get(key)
        if val is not None:
            cache.move_to_end(key)
        return val


def _cache_put(cache: OrderedDict, key: tuple, val: bytes, max_size: int) -> None:
    with _PREVIEW_CACHE_LOCK:
        cache[key] = val
        cache.move_to_end(key)
        while len(cache) > max_size:
            cache.popitem(last=False)


def render_page_preview(
    pdf_path: str,
    page_index: int,
    plan: dict[str, Any] | None = None,
    dpi: int = 144,
    show_original: bool = False,
) -> bytes:
    """
    渲染单页高清 PNG 预览图（带线程安全 LRU 缓存）。
    当 show_original=False 且 plan 非空时，在单页内存副本上实时执行相同清洗管线，
    实现“所见即所得”；连续滚动与原图对比时命中缓存可毫秒级返回。
    """
    abs_path = os.path.abspath(pdf_path)
    try:
        st = os.stat(abs_path)
        file_stamp = (st.st_mtime_ns, st.st_size)
    except OSError:
        file_stamp = (0, 0)

    dpi = max(72, min(240, int(dpi)))
    use_orig = show_original or _is_empty_plan(plan)

    if use_orig:
        orig_key = (abs_path, file_stamp, int(page_index), dpi)
        cached = _cache_get(_ORIGINAL_PREVIEW_CACHE, orig_key)
        if cached is not None:
            return cached
    else:
        plan_json = json.dumps(plan, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        plan_digest = hashlib.blake2b(plan_json.encode("utf-8"), digest_size=12).hexdigest()
        clean_key = (abs_path, file_stamp, int(page_index), dpi, plan_digest)
        cached = _cache_get(_CLEANED_PREVIEW_CACHE, clean_key)
        if cached is not None:
            return cached

    src = fitz.open(abs_path)
    try:
        total_pages = src.page_count
        idx = max(0, min(total_pages - 1, int(page_index)))
        mat = fitz.Matrix(dpi / 72.0, dpi / 72.0)

        if use_orig:
            pix = src[idx].get_pixmap(matrix=mat, alpha=False)
            data = pix.tobytes("png")
            _cache_put(_ORIGINAL_PREVIEW_CACHE, (abs_path, file_stamp, idx, dpi), data, _MAX_ORIG_CACHE)
            return data

        _apply_plan_to_single_page_of_open_doc(src, idx, plan, total_pages)
        pix = src[idx].get_pixmap(matrix=mat, alpha=False)
        data = pix.tobytes("png")
        _cache_put(
            _CLEANED_PREVIEW_CACHE,
            (abs_path, file_stamp, idx, dpi, plan_digest),
            data,
            _MAX_CLEANED_CACHE,
        )
        return data
    finally:
        src.close()


def _apply_plan_to_single_page_of_open_doc(
    doc: fitz.Document,
    page_index: int,
    plan: dict[str, Any],
    total_pages: int,
) -> None:
    """仅对已打开内存文档的第 page_index 页应用清洗计划（用于高速实时预览，绝不写回磁盘）。"""
    page = doc[page_index]
    std_ids = set(plan.get("standard_object_ids", []) or [])
    if plan.get("auto_remove_standard_watermarks"):
        std_ids.update({"std_watermark_stream", "std_watermark_annot", "std_watermark_ocg"})

    # 1. 标准对象（仅处理当前页）
    if "std_watermark_stream" in std_ids:
        for cxref in page.get_contents():
            try:
                raw = doc.xref_stream(cxref)
                if raw:
                    cleaned = _strip_marked_content_blocks(raw, "Watermark")
                    if cleaned != raw:
                        doc.update_stream(cxref, cleaned)
            except Exception:
                pass
        for xo in page.get_xobjects():
            if _is_watermark_xobject(doc, xo[0]):
                try:
                    doc.update_stream(xo[0], b"")
                except Exception:
                    pass

    if "std_watermark_annot" in std_ids:
        for annot in list(page.annots() or []):
            if annot.type and annot.type[0] in (24, 13):
                try:
                    page.delete_annot(annot)
                except Exception:
                    pass

    if "std_watermark_ocg" in std_ids:
        try:
            off_list = [
                int(x)
                for x, d in (doc.get_ocgs() or {}).items()
                if "watermark" in str(d.get("name", "")).lower() or "水印" in str(d.get("name", ""))
            ]
            if off_list:
                doc.set_layer(-1, off=off_list)
        except Exception:
            pass

    if "std_header_artifact" in std_ids:
        for cxref in page.get_contents():
            try:
                raw = doc.xref_stream(cxref)
                if raw:
                    cleaned = _strip_marked_content_blocks(raw, "Header")
                    if cleaned != raw:
                        doc.update_stream(cxref, cleaned)
            except Exception:
                pass

    if "std_footer_artifact" in std_ids:
        for cxref in page.get_contents():
            try:
                raw = doc.xref_stream(cxref)
                if raw:
                    cleaned = _strip_marked_content_blocks(raw, "Footer")
                    if cleaned != raw:
                        doc.update_stream(cxref, cleaned)
            except Exception:
                pass

    for sid in std_ids:
        if sid.startswith("rep_xobj_") and sid.replace("rep_xobj_", "").isdigit():
            try:
                doc.update_stream(int(sid.replace("rep_xobj_", "")), b"")
            except Exception:
                pass

    # 2. 图片水印（仅真删除当前页存在的目标 xref）
    target_xrefs = {int(x) for x in (plan.get("delete_image_xrefs", []) or [])}
    if target_xrefs:
        _remove_images_on_page(doc, page, target_xrefs)

    # 3. 文字水印（仅处理当前页）
    text_rules = [r for r in (plan.get("text_rules", []) or []) if (r.get("text") or "").strip()]
    if text_rules:
        rects_to_erase: list[fitz.Rect] = []
        tdict = page.get_text("dict")
        for rule in text_rules:
            needle = rule["text"].strip()
            needle_lower = needle.lower()
            only_styled = bool(rule.get("only_styled", False))
            exact_line = bool(rule.get("exact_line", False))
            if only_styled or exact_line:
                for block in tdict.get("blocks", []):
                    if block.get("type") != 0:
                        continue
                    for line in block.get("lines", []):
                        direction = line.get("dir", (1.0, 0.0))
                        is_rotated = abs(direction[0] - 1.0) > 0.08 or abs(direction[1]) > 0.08
                        spans = line.get("spans", [])
                        if not spans:
                            continue
                        line_str = re.sub(r"\s+", " ", "".join(s.get("text", "") for s in spans)).strip()
                        if not line_str or needle_lower not in line_str.lower():
                            continue
                        if only_styled:
                            colors = [int(s.get("color", 0)) for s in spans if s.get("text", "").strip()]
                            all_light = bool(colors) and all(_is_light_color(c) for c in colors)
                            if not (is_rotated or all_light):
                                continue
                        lb = fitz.Rect(line["bbox"])
                        if lb.height > 4:
                            lb = fitz.Rect(lb.x0, lb.y0 + 0.4, lb.x1, lb.y1 - 0.4)
                        rects_to_erase.append(lb)
            else:
                for r in page.search_for(needle):
                    if r.height > 4:
                        r = fitz.Rect(r.x0, r.y0 + 0.4, r.x1, r.y1 - 0.4)
                    rects_to_erase.append(r)

        if rects_to_erase:
            for r in rects_to_erase:
                page.add_redact_annot(r, fill=False)
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_NONE,
                graphics=fitz.PDF_REDACT_LINE_ART_NONE,
            )

    # 4. 白块遮挡（仅处理当前页）
    white_masks = plan.get("white_masks", []) or []
    if white_masks:
        pw = float(page.rect.width)
        ph = float(page.rect.height)
        redact_rects: list[fitz.Rect] = []
        cover_rects: list[fitz.Rect] = []
        for m in white_masks:
            target_set = parse_page_scope(
                m.get("scope", "all"),
                total_pages,
                int(m.get("current_page", 1)),
                str(m.get("custom_pages", "")),
            )
            if page_index not in target_set:
                continue
            x, y, w, h = float(m.get("x", 0)), float(m.get("y", 0)), float(m.get("w", 0)), float(m.get("h", 0))
            if w <= 0.001 or h <= 0.001:
                continue
            rect = fitz.Rect(x * pw, y * ph, (x + w) * pw, (y + h) * ph)
            if m.get("mode", "redact") == "redact":
                redact_rects.append(rect)
            else:
                cover_rects.append(rect)
        if redact_rects:
            for r in redact_rects:
                page.add_redact_annot(r, fill=(1, 1, 1))
            page.apply_redactions(
                images=fitz.PDF_REDACT_IMAGE_PIXELS,
                graphics=fitz.PDF_REDACT_LINE_ART_REMOVE_IF_COVERED,
            )
            for r in redact_rects:
                page.draw_rect(r, color=None, fill=(1, 1, 1), overlay=True)
        for r in cover_rects:
            page.draw_rect(r, color=None, fill=(1, 1, 1), overlay=True)


def build_default_output_path(input_path: str, suffix: str = "_去水印") -> str:
    """生成原文件同目录下的无冲突导出路径：原文件名_去水印.pdf（重名自动递增编号）。"""
    folder = os.path.dirname(os.path.abspath(input_path))
    stem, ext = os.path.splitext(os.path.basename(input_path))
    if not ext:
        ext = ".pdf"
    candidate = os.path.join(folder, f"{stem}{suffix}{ext}")
    counter = 1
    while os.path.exists(candidate):
        candidate = os.path.join(folder, f"{stem}{suffix} ({counter}){ext}")
        counter += 1
    return candidate


def export_cleaned_pdf(
    input_path: str,
    plan: dict[str, Any],
    output_path: str | None = None,
    *,
    use_image_signatures: bool = False,
) -> dict[str, Any]:
    """执行完整文档的无损清洗并导出为新 PDF。"""
    if not os.path.exists(input_path):
        raise FileNotFoundError(f"找不到源文件: {input_path}")

    final_output = output_path or build_default_output_path(input_path)
    os.makedirs(os.path.dirname(os.path.abspath(final_output)), exist_ok=True)

    orig_size = os.path.getsize(input_path)
    doc = fitz.open(input_path)
    try:
        stats = apply_plan_to_document(
            doc,
            plan,
            use_image_signatures=use_image_signatures,
        )
        # garbage=3 回收被删水印的废弃对象并缩减体积，deflate=True 保持无损流压缩
        doc.save(final_output, garbage=3, deflate=True)
    finally:
        doc.close()

    new_size = os.path.getsize(final_output)
    return {
        "input_path": os.path.abspath(input_path),
        "output_path": os.path.abspath(final_output),
        "filename": os.path.basename(final_output),
        "original_size": orig_size,
        "output_size": new_size,
        "stats": stats,
    }
