import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import usePageRenderer from '../hooks/usePageRenderer.js';
import { IconCompareSide, IconCompareSplit, IconClose } from './Icons.jsx';

function maskAppliesToPage(mask, pageIndex, totalPages) {
  const scope = mask.scope || 'all';
  const pageNum = pageIndex + 1;
  if (scope === 'all') return true;
  if (scope === 'except_first') return pageIndex > 0;
  if (scope === 'current') return pageNum === (mask.current_page || 1);
  if (scope === 'odd') return pageNum % 2 === 1;
  if (scope === 'even') return pageNum % 2 === 0;
  if (scope === 'custom') {
    const raw = String(mask.custom_pages || '')
      .replace(/，|、|\s+/g, ',')
      .split(',')
      .filter(Boolean);
    for (const tok of raw) {
      if (tok.includes('-')) {
        const [a, b] = tok.split('-').map((n) => parseInt(n, 10));
        if (!Number.isNaN(a) && !Number.isNaN(b) && pageNum >= a && pageNum <= Math.min(b, totalPages)) {
          return true;
        }
      } else {
        const n = parseInt(tok, 10);
        if (!Number.isNaN(n) && n === pageNum) return true;
      }
    }
    return false;
  }
  return true;
}

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export default function PageCanvas({
  engineUrl,
  docInfo,
  plan,
  planKey,
  pageIndex,
  scrollRequest,
  onSyncPageIndex,
  onNavigatePage,
  viewMode,
  zoom,
  onZoomChange,
  activeTab,
  compareMode,
  onChangeCompareMode,
  splitRatio,
  onChangeSplitRatio,
  peekOriginal,
  selectedImageXrefs,
  onToggleImageGroup,
  selectedStdIds,
  activeTextRuleSet,
  onClickPageTextBox,
  whiteMasks,
  selectedMaskId,
  onSelectMask,
  onAddMask,
  onUpdateMask,
  onCommitMaskChange,
}) {
  const containerRef = useRef(null);
  const pageSlotRefs = useRef([]);
  const [containerSize, setContainerSize] = useState({ width: 820, height: 760 });
  const [visibleSet, setVisibleSet] = useState(() => new Set([0, 1]));

  // 白块交互状态（支持在单页或连续滚动的任意一页上绘制/拖动/缩放）
  const [draftState, setDraftState] = useState(null); // { pageIndex, rect }
  const draftStateRef = useRef(null);
  const interactionRef = useRef(null);

  // 滚轮翻页控制 & 滚动同步控制
  const wheelAccumRef = useRef(0);
  const wheelLastTimeRef = useRef(0);
  const wheelTurnLockRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const currentPageRef = useRef(pageIndex);
  currentPageRef.current = pageIndex;

  const pageCount = docInfo?.page_count || 0;
  const comparing = compareMode !== 'off';
  const hideEditOverlays = comparing || peekOriginal;

  // 监听画布容器尺寸变化
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const recalc = () => {
      setContainerSize({
        width: Math.max(360, el.clientWidth),
        height: Math.max(360, el.clientHeight),
      });
    };
    recalc();
    const ro = new ResizeObserver(recalc);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 计算某一页在当前视图模式与缩放比例下的宽高
  const getPageStageSize = useCallback(
    (pIdx) => {
      const meta = docInfo?.pages?.[pIdx] || { width: 595, height: 842 };
      const aspect = (meta.height || 842) / (meta.width || 595);

      if (compareMode === 'side') {
        const availW = Math.max(220, Math.floor((containerSize.width - 88 - 18) / 2));
        const availH = Math.max(300, containerSize.height - 114);
        let w = availW;
        let h = w * aspect;
        if (h > availH) {
          h = availH;
          w = h / aspect;
        }
        return { width: Math.round(w * zoom), height: Math.round(h * zoom) };
      }

      const topReserve = comparing ? 104 : 80;
      const availW = Math.max(320, containerSize.width - 76);
      const availH = Math.max(360, containerSize.height - topReserve);
      let w = availW;
      let h = w * aspect;
      if (h > availH) {
        h = availH;
        w = h / aspect;
      }
      return { width: Math.round(w * zoom), height: Math.round(h * zoom) };
    },
    [docInfo, containerSize, zoom, compareMode, comparing]
  );

  // 连续模式下的可视区域监听（仅懒加载可见页及缓冲页）
  useEffect(() => {
    if (viewMode !== 'continuous' || pageCount <= 0) return;
    const root = containerRef.current;
    if (!root) return;

    const currentVisible = new Set();
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const idx = parseInt(entry.target.dataset.pageIndex, 10);
          if (Number.isNaN(idx)) continue;
          if (entry.isIntersecting) {
            if (!currentVisible.has(idx)) {
              currentVisible.add(idx);
              changed = true;
            }
          } else if (currentVisible.has(idx)) {
            currentVisible.delete(idx);
            changed = true;
          }
        }
        if (changed) {
          setVisibleSet(new Set(currentVisible));
        }
      },
      {
        root,
        rootMargin: '700px 0px 700px 0px',
        threshold: 0.01,
      }
    );

    for (let i = 0; i < pageCount; i += 1) {
      const node = pageSlotRefs.current[i];
      if (node) observer.observe(node);
    }

    return () => observer.disconnect();
  }, [viewMode, pageCount, docInfo?.path, compareMode]);

  // 显式页码导航（点上一页/下一页、输入页码、切换至连续模式时滚到对应页）
  useEffect(() => {
    if (!scrollRequest) return;
    const el = containerRef.current;
    if (!el) return;

    if (viewMode === 'continuous') {
      const targetNode = pageSlotRefs.current[scrollRequest.pageIndex];
      if (targetNode) {
        const topOffset = Math.max(0, targetNode.offsetTop - (comparing ? 56 : 24));
        programmaticScrollUntilRef.current = Date.now() + (scrollRequest.instant ? 120 : 480);
        el.scrollTo({
          top: topOffset,
          behavior: scrollRequest.instant ? 'auto' : 'smooth',
        });
      }
    } else {
      // 单页模式翻页后重置滚动位置（往回滚翻到上一页时定位到底部，否则顶部）
      if (scrollRequest.alignBottom) {
        requestAnimationFrame(() => {
          if (containerRef.current) {
            containerRef.current.scrollTop = containerRef.current.scrollHeight;
          }
        });
      } else {
        el.scrollTop = 0;
      }
    }
  }, [scrollRequest, viewMode, comparing]);

  // 连续模式下滚动同步当前页码
  useEffect(() => {
    if (viewMode !== 'continuous' || pageCount <= 1) return;
    const el = containerRef.current;
    if (!el) return;

    let rafId = 0;
    const onScroll = () => {
      if (Date.now() < programmaticScrollUntilRef.current) return;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        const viewMid = el.scrollTop + el.clientHeight * 0.42;
        let bestIdx = currentPageRef.current;
        let bestDist = Infinity;

        for (let i = 0; i < pageCount; i += 1) {
          const node = pageSlotRefs.current[i];
          if (!node) continue;
          const mid = node.offsetTop + node.offsetHeight * 0.5;
          const dist = Math.abs(mid - viewMid);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }

        if (bestIdx !== currentPageRef.current) {
          onSyncPageIndex(bestIdx);
        }
      });
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [viewMode, pageCount, onSyncPageIndex]);

  // 滚轮事件：支持 Ctrl+滚轮平滑缩放，以及单页模式下的滚轮自动翻页
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const onWheel = (e) => {
      // Ctrl / Cmd + 滚轮缩放（两种视图模式均支持）
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const step = e.deltaY < 0 ? 0.1 : -0.1;
        onZoomChange((prev) => Math.max(0.5, Math.min(2.2, +(prev + step).toFixed(2))));
        return;
      }

      // 单页模式：到底/到顶时滚轮自动翻页
      if (viewMode !== 'single' || pageCount <= 1) return;
      if (Math.abs(e.deltaY) < Math.abs(e.deltaX)) return;

      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
      const atTop = el.scrollTop <= 2;

      const goingDown = e.deltaY > 0 && atBottom;
      const goingUp = e.deltaY < 0 && atTop;

      if (!goingDown && !goingUp) {
        wheelAccumRef.current = 0;
        return;
      }

      // 到达边界并继续滚动，接管翻页
      if ((goingDown && currentPageRef.current < pageCount - 1) || (goingUp && currentPageRef.current > 0)) {
        e.preventDefault();
      }

      const now = Date.now();
      if (now - wheelTurnLockRef.current < 240) {
        wheelAccumRef.current = 0;
        return;
      }
      if (now - wheelLastTimeRef.current > 260) {
        wheelAccumRef.current = 0;
      }
      wheelLastTimeRef.current = now;
      wheelAccumRef.current += e.deltaY;

      if (wheelAccumRef.current >= 55 && currentPageRef.current < pageCount - 1) {
        wheelAccumRef.current = 0;
        wheelTurnLockRef.current = now;
        onNavigatePage(currentPageRef.current + 1, { alignBottom: false });
      } else if (wheelAccumRef.current <= -55 && currentPageRef.current > 0) {
        wheelAccumRef.current = 0;
        wheelTurnLockRef.current = now;
        onNavigatePage(currentPageRef.current - 1, { alignBottom: true });
      }
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewMode, pageCount, onNavigatePage, onZoomChange]);

  // 计算当前需要渲染的页码优先级列表
  const { cleanPages, origPages } = useMemo(() => {
    if (pageCount <= 0) return { cleanPages: [], origPages: [] };

    if (viewMode === 'single') {
      const clean = [pageIndex];
      if (pageIndex + 1 < pageCount) clean.push(pageIndex + 1);
      if (pageIndex - 1 >= 0) clean.push(pageIndex - 1);
      // 单页模式始终为当前页预热原图（空格闪看 / 对比 0ms 零延迟）；对比模式额外预热相邻页
      const orig = [pageIndex];
      if (comparing) {
        if (pageIndex + 1 < pageCount) orig.push(pageIndex + 1);
        if (pageIndex - 1 >= 0) orig.push(pageIndex - 1);
      }
      return { cleanPages: clean, origPages: orig };
    }

    // 连续滚动模式：优先当前主页面，再按距离主页面的远近排序所有视口/缓冲区内页面
    const pool = new Set(visibleSet);
    pool.add(pageIndex);
    if (pageIndex + 1 < pageCount) pool.add(pageIndex + 1);
    if (pageIndex - 1 >= 0) pool.add(pageIndex - 1);

    const sorted = Array.from(pool)
      .filter((i) => i >= 0 && i < pageCount)
      .sort((a, b) => Math.abs(a - pageIndex) - Math.abs(b - pageIndex));

    const orig = comparing
      ? sorted
      : [pageIndex]; // 普通编辑态为当前中心页预热原图，按住空格瞬间可看

    return { cleanPages: sorted, origPages: orig };
  }, [viewMode, pageIndex, pageCount, visibleSet, comparing]);

  const dpi = useMemo(() => {
    if (compareMode === 'side') return zoom > 1.35 ? 160 : 128;
    return zoom > 1.3 ? 180 : 144;
  }, [zoom, compareMode]);

  const { cleanUrls, origUrls, primaryLoading } = usePageRenderer({
    engineUrl,
    docInfo,
    plan,
    planKey,
    dpi,
    cleanPages,
    origPages,
    primaryPageIndex: pageIndex,
  });

  // 工具函数：根据指定页面 stage DOM 计算归一化坐标
  const getNormPointForStage = useCallback((stageEl, clientX, clientY) => {
    const rect = stageEl?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  }, []);

  // 全局鼠标移动/松开：处理白块绘制/移动/缩放 + 滑动对比卷帘拖拽
  useEffect(() => {
    const handleMove = (e) => {
      const inter = interactionRef.current;
      if (!inter) return;

      if (inter.type === 'split') {
        const pt = getNormPointForStage(inter.stageEl, e.clientX, e.clientY);
        onChangeSplitRatio(Math.max(0.02, Math.min(0.98, +pt.x.toFixed(4))));
        return;
      }

      const pt = getNormPointForStage(inter.stageEl, e.clientX, e.clientY);

      if (inter.type === 'draw') {
        const x = Math.min(inter.startX, pt.x);
        const y = Math.min(inter.startY, pt.y);
        const w = Math.abs(pt.x - inter.startX);
        const h = Math.abs(pt.y - inter.startY);
        const nextDraft = { pageIndex: inter.pageIndex, rect: { x, y, w, h } };
        draftStateRef.current = nextDraft;
        setDraftState(nextDraft);
      } else if (inter.type === 'move') {
        const dx = pt.x - inter.startX;
        const dy = pt.y - inter.startY;
        const nx = Math.max(0, Math.min(1 - inter.orig.w, inter.orig.x + dx));
        const ny = Math.max(0, Math.min(1 - inter.orig.h, inter.orig.y + dy));
        onUpdateMask(inter.maskId, { x: +nx.toFixed(5), y: +ny.toFixed(5) }, false);
      } else if (inter.type === 'resize') {
        const { orig, handle } = inter;
        let x0 = orig.x;
        let y0 = orig.y;
        let x1 = orig.x + orig.w;
        let y1 = orig.y + orig.h;
        const minSize = 0.012;

        if (handle.includes('w')) x0 = Math.min(x1 - minSize, Math.max(0, pt.x));
        if (handle.includes('e')) x1 = Math.max(x0 + minSize, Math.min(1, pt.x));
        if (handle.includes('n')) y0 = Math.min(y1 - minSize, Math.max(0, pt.y));
        if (handle.includes('s')) y1 = Math.max(y0 + minSize, Math.min(1, pt.y));

        onUpdateMask(
          inter.maskId,
          {
            x: +x0.toFixed(5),
            y: +y0.toFixed(5),
            w: +(x1 - x0).toFixed(5),
            h: +(y1 - y0).toFixed(5),
          },
          false
        );
      }
    };

    const handleUp = () => {
      const inter = interactionRef.current;
      if (!inter) return;
      interactionRef.current = null;

      if (inter.type === 'draw') {
        const cur = draftStateRef.current;
        draftStateRef.current = null;
        setDraftState(null);
        if (cur && cur.rect.w > 0.012 && cur.rect.h > 0.008) {
          onAddMask(
            {
              x: +cur.rect.x.toFixed(5),
              y: +cur.rect.y.toFixed(5),
              w: +cur.rect.w.toFixed(5),
              h: +cur.rect.h.toFixed(5),
            },
            cur.pageIndex
          );
        }
      } else if (inter.type === 'move' || inter.type === 'resize') {
        onCommitMaskChange();
      }
    };

    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [getNormPointForStage, onAddMask, onUpdateMask, onCommitMaskChange, onChangeSplitRatio]);

  const handleStageMouseDown = (e, pIdx) => {
    if (e.button !== 0) return;

    // 滑动对比模式：直接在页面或分隔线上拖动即可左右拉动卷帘
    if (compareMode === 'split') {
      e.preventDefault();
      const stageEl = e.currentTarget;
      const pt = getNormPointForStage(stageEl, e.clientX, e.clientY);
      onChangeSplitRatio(Math.max(0.02, Math.min(0.98, +pt.x.toFixed(4))));
      interactionRef.current = { type: 'split', stageEl };
      return;
    }

    if (hideEditOverlays || activeTab !== 'masks') return;
    if (e.target.closest('.mask-box')) return;
    e.preventDefault();
    onSelectMask(null);
    const stageEl = e.currentTarget;
    const pt = getNormPointForStage(stageEl, e.clientX, e.clientY);
    interactionRef.current = { type: 'draw', stageEl, pageIndex: pIdx, startX: pt.x, startY: pt.y };
    const initDraft = { pageIndex: pIdx, rect: { x: pt.x, y: pt.y, w: 0, h: 0 } };
    draftStateRef.current = initDraft;
    setDraftState(initDraft);
  };

  const startMoveMask = (e, mask) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const stageEl = e.currentTarget.closest('.page-stage');
    if (!stageEl) return;
    onSelectMask(mask.id);
    const pt = getNormPointForStage(stageEl, e.clientX, e.clientY);
    interactionRef.current = {
      type: 'move',
      stageEl,
      maskId: mask.id,
      startX: pt.x,
      startY: pt.y,
      orig: { x: mask.x, y: mask.y, w: mask.w, h: mask.h },
    };
  };

  const startResizeMask = (e, mask, handle) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const stageEl = e.currentTarget.closest('.page-stage');
    if (!stageEl) return;
    onSelectMask(mask.id);
    interactionRef.current = {
      type: 'resize',
      stageEl,
      maskId: mask.id,
      handle,
      orig: { x: mask.x, y: mask.y, w: mask.w, h: mask.h },
    };
  };

  const groupMap = useMemo(() => {
    const map = {};
    for (const g of docInfo?.image_groups || []) map[g.id] = g;
    return map;
  }, [docInfo]);

  // 渲染单个页面（支持普通编辑 / 空格闪看原图 / 滑动对比 / 并排对比）
  const renderPageItem = (pIdx) => {
    const { width: stageW, height: stageH } = getPageStageSize(pIdx);
    const cleanedUrl = cleanUrls[pIdx];
    const origUrl = origUrls[pIdx];

    // 并排对比视图：左原图 + 右清洗后
    if (compareMode === 'side') {
      return (
        <div
          key={pIdx}
          ref={(el) => {
            pageSlotRefs.current[pIdx] = el;
          }}
          data-page-index={pIdx}
          className="page-slot"
        >
          <div className="compare-side-pair">
            <div className="page-stage compare-side-card" style={{ width: stageW, height: stageH }}>
              {origUrl ? (
                <img className="page-bitmap" src={origUrl} alt={`第 ${pIdx + 1} 页原图`} draggable={false} />
              ) : (
                <div className="page-placeholder">
                  <span className="spinner" />
                </div>
              )}
              <span className="compare-badge left">原图</span>
            </div>

            <div className="page-stage compare-side-card" style={{ width: stageW, height: stageH }}>
              {cleanedUrl ? (
                <img className="page-bitmap" src={cleanedUrl} alt={`第 ${pIdx + 1} 页清洗后`} draggable={false} />
              ) : (
                <div className="page-placeholder">
                  <span className="spinner" />
                </div>
              )}
              <span className="compare-badge right accent">清洗后</span>
            </div>
          </div>

          {viewMode === 'continuous' && (
            <div className="page-slot-caption">第 {pIdx + 1} 页</div>
          )}
        </div>
      );
    }

    const pageBoxes = docInfo?.page_image_boxes?.[pIdx] || [];
    const pageTextBoxes = docInfo?.page_text_boxes?.[pIdx] || [];
    const pageDraft = draftState && draftState.pageIndex === pIdx ? draftState.rect : null;
    const isPeek = !comparing && peekOriginal;

    // 决定展示底图
    const baseSrc = isPeek ? origUrl || cleanedUrl : cleanedUrl;

    return (
      <div
        key={pIdx}
        ref={(el) => {
          pageSlotRefs.current[pIdx] = el;
        }}
        data-page-index={pIdx}
        className="page-slot"
      >
        <div
          className={`page-stage ${
            compareMode === 'split'
              ? 'mode-compare-split'
              : !hideEditOverlays && activeTab === 'masks'
              ? 'mode-mask'
              : ''
          }`}
          style={{ width: stageW, height: stageH }}
          onMouseDown={(e) => handleStageMouseDown(e, pIdx)}
        >
          {/* 底层页面图像（普通模式为清洗后，空格闪看为原图，滑动对比为清洗后） */}
          {baseSrc ? (
            <img
              className="page-bitmap"
              src={baseSrc}
              alt={`第 ${pIdx + 1} 页预览`}
              draggable={false}
            />
          ) : (
            <div className="page-placeholder">
              <span className="spinner" />
            </div>
          )}

          {/* 空格闪看原图提示角标 */}
          {isPeek && <span className="compare-badge left">原图</span>}

          {/* 滑动卷帘对比层：左原图 / 右清洗后，彻底隐藏白块等编辑框 */}
          {compareMode === 'split' && (
            <>
              <div
                className="compare-orig-layer"
                style={{ clipPath: `inset(0 ${(1 - splitRatio) * 100}% 0 0)` }}
              >
                {origUrl ? (
                  <img
                    className="page-bitmap"
                    src={origUrl}
                    alt={`第 ${pIdx + 1} 页原图`}
                    draggable={false}
                  />
                ) : (
                  <div className="page-placeholder">
                    <span className="spinner" />
                  </div>
                )}
              </div>

              <span
                className="compare-badge left"
                style={{ opacity: splitRatio < 0.14 ? 0 : 1 }}
              >
                原图
              </span>
              <span
                className="compare-badge right accent"
                style={{ opacity: splitRatio > 0.86 ? 0 : 1 }}
              >
                清洗后
              </span>

              <div
                className="compare-divider"
                style={{ left: `${splitRatio * 100}%` }}
              >
                <div className="compare-knob" title="左右拖动滑块实时对比原图与清洗后">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <polyline points="9 7 4 12 9 17" />
                    <polyline points="15 7 20 12 15 17" />
                  </svg>
                </div>
              </div>
            </>
          )}

          {/* 交互编辑叠层（仅在非对比且未按住空格时显示，确保原图绝对无遮挡） */}
          {!hideEditOverlays && (
            <div className="canvas-overlay">
              {/* 图片水印直点选图热区 */}
              {activeTab === 'images' &&
                pageBoxes.map((box, i) => {
                  const marked = selectedImageXrefs.has(box.xref);
                  const grp = groupMap[box.group_id];
                  const tip = grp
                    ? marked
                      ? `已标记删除（同组 ${grp.unique_count} 张）· 点击取消`
                      : `点击删除同款图片组（共 ${grp.unique_count} 张，覆盖 ${grp.page_count} 页）`
                    : '点击切换删除';
                  return (
                    <div
                      key={`${box.xref}_${i}`}
                      className={`img-hitbox ${marked ? 'marked' : ''}`}
                      style={{
                        left: `${box.x * 100}%`,
                        top: `${box.y * 100}%`,
                        width: `${box.w * 100}%`,
                        height: `${box.h * 100}%`,
                      }}
                      title={tip}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (box.group_id) onToggleImageGroup(box.group_id);
                      }}
                    />
                  );
                })}

              {/* 对象/文字模式：原页面直接点选任意文字、水印、页眉页脚全文档无损消除 */}
              {activeTab === 'objects' &&
                pageTextBoxes.map((tb, i) => {
                  const isStdLinked = tb.linked_std_id && selectedStdIds.has(tb.linked_std_id);
                  const keyNorm = (tb.stable_text || tb.text || '').trim().toLowerCase();
                  const isTextMatched =
                    activeTextRuleSet.has(keyNorm) ||
                    activeTextRuleSet.has((tb.text || '').trim().toLowerCase());
                  const marked = isStdLinked || isTextMatched;
                  const shortLabel = (tb.stable_text || tb.text || '').slice(0, 26);
                  const tip = marked
                    ? `已标记消除：“${shortLabel}” · 点击恢复`
                    : tb.linked_std_id === 'std_watermark_stream'
                    ? `点击清除整份 PDF 的标准水印：“${shortLabel}”`
                    : tb.linked_std_id === 'std_header_artifact'
                    ? `点击清除整份 PDF 的标准页眉：“${shortLabel}”`
                    : tb.linked_std_id === 'std_footer_artifact'
                    ? `点击清除整份 PDF 的标准页脚：“${shortLabel}”`
                    : `点击在整份 PDF 无损清除：“${shortLabel}”`;
                  return (
                    <div
                      key={`tb_${i}`}
                      className={`text-hitbox ${marked ? 'marked' : ''}`}
                      style={{
                        left: `${tb.x * 100}%`,
                        top: `${tb.y * 100}%`,
                        width: `${tb.w * 100}%`,
                        height: `${tb.h * 100}%`,
                      }}
                      title={tip}
                      onClick={(e) => {
                        e.stopPropagation();
                        onClickPageTextBox(tb);
                      }}
                    />
                  );
                })}

              {/* 白块遮挡交互框（轻透蓝色描边，不影响查看底图纯白擦除效果，拖拽微调时更清晰） */}
              {activeTab === 'masks' &&
                whiteMasks.map((mask, idx) => {
                  const isSelected = mask.id === selectedMaskId;
                  const activeOnThisPage = maskAppliesToPage(mask, pIdx, pageCount || 1);
                  return (
                    <div
                      key={mask.id}
                      className={`mask-box ${isSelected ? 'selected' : ''} ${
                        activeOnThisPage ? '' : 'inactive-page'
                      }`}
                      style={{
                        left: `${mask.x * 100}%`,
                        top: `${mask.y * 100}%`,
                        width: `${mask.w * 100}%`,
                        height: `${mask.h * 100}%`,
                      }}
                      onMouseDown={(e) => startMoveMask(e, mask)}
                    >
                      <span className="mask-tag">
                        白块 #{idx + 1}
                        {!activeOnThisPage ? '（本页不生效）' : ''}
                      </span>
                      {isSelected &&
                        HANDLES.map((h) => (
                          <span
                            key={h}
                            className={`mask-handle ${h}`}
                            onMouseDown={(e) => startResizeMask(e, mask, h)}
                          />
                        ))}
                    </div>
                  );
                })}

              {/* 正在绘制中的草稿框 */}
              {pageDraft && pageDraft.w > 0.002 && pageDraft.h > 0.002 && (
                <div
                  className="mask-draft"
                  style={{
                    left: `${pageDraft.x * 100}%`,
                    top: `${pageDraft.y * 100}%`,
                    width: `${pageDraft.w * 100}%`,
                    height: `${pageDraft.h * 100}%`,
                  }}
                />
              )}
            </div>
          )}
        </div>

        {viewMode === 'continuous' && (
          <div className="page-slot-caption">第 {pIdx + 1} 页</div>
        )}
      </div>
    );
  };

  let hintText = '滚轮翻页 · 按住空格键闪看纯净原图';
  if (compareMode === 'split') {
    hintText = '左右拖动滑块逐像素对比原图与清洗后 · 右侧改规则实时生效 · Esc 退出对比';
  } else if (compareMode === 'side') {
    hintText = '左原图 / 右清洗后并排对照 · 右侧改规则实时生效 · Esc 退出对比';
  } else if (peekOriginal) {
    hintText = '当前显示纯净原图（所有白块与标记已临时隐藏）· 松开空格返回';
  } else if (activeTab === 'images') {
    hintText = '点击页面上任意图片可全文档消除同组 · 滚轮翻页 · 按住空格闪看原图';
  } else if (activeTab === 'objects') {
    hintText = '点击页面上任意水印/文字/页眉页脚可无损消除 · 滚轮翻页 · 按住空格闪看原图';
  } else if (activeTab === 'masks') {
    hintText = '拖拽画框添加白块 · 拖动圆点微调 · 按住空格隐藏白块核对原图 · Delete 删除';
  }

  const pagesToRender =
    viewMode === 'continuous'
      ? Array.from({ length: pageCount }, (_, i) => i)
      : [pageIndex];

  return (
    <section className="canvas-pane">
      {/* 对比模式顶部悬浮控制胶囊 */}
      {comparing && (
        <div className="compare-floating-bar">
          <div className="compare-seg">
            <button
              className={`compare-seg-btn ${compareMode === 'split' ? 'active' : ''}`}
              onClick={() => onChangeCompareMode('split')}
            >
              <IconCompareSplit size={13.5} />
              滑动对比
            </button>
            <button
              className={`compare-seg-btn ${compareMode === 'side' ? 'active' : ''}`}
              onClick={() => onChangeCompareMode('side')}
            >
              <IconCompareSide size={13.5} />
              并排对比
            </button>
          </div>
          <span className="compare-bar-sep" />
          <button
            className="compare-exit-btn"
            onClick={() => onChangeCompareMode('off')}
            title="退出对比 (Esc)"
          >
            <IconClose size={13} />
            退出
          </button>
        </div>
      )}

      {primaryLoading && (
        <div className={`preview-loading-pill ${comparing ? 'below-compare-bar' : ''}`}>
          <span className="spinner" />
          <span>更新实时预览…</span>
        </div>
      )}

      <div
        className={`canvas-scroll ${viewMode === 'continuous' ? 'mode-continuous' : 'mode-single'} ${
          comparing ? 'with-compare-bar' : ''
        }`}
        ref={containerRef}
      >
        <div className="pages-stack">
          {pagesToRender.map((pIdx) => renderPageItem(pIdx))}
        </div>
      </div>

      <div className="canvas-floating-hint">{hintText}</div>
    </section>
  );
}
