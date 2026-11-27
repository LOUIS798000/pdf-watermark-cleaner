import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TitleBar from './components/TitleBar.jsx';
import DropWelcome from './components/DropWelcome.jsx';
import PageCanvas from './components/PageCanvas.jsx';
import InspectorPanel from './components/InspectorPanel.jsx';
import PresetBatchModal from './components/PresetBatchModal.jsx';
import ExportToast from './components/ExportToast.jsx';
import { IconUpload } from './components/Icons.jsx';

function uid() {
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const [engineUrl, setEngineUrl] = useState(null);
  const [engineError, setEngineError] = useState('');

  const [docInfo, setDocInfo] = useState(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const [pageIndex, setPageIndex] = useState(0);
  const [scrollRequest, setScrollRequest] = useState(null);
  const [viewMode, setViewMode] = useState('continuous'); // 'continuous' | 'single'
  const [zoom, setZoom] = useState(1);
  const [activeTab, setActiveTab] = useState('images');

  // 原图对比状态：'off' | 'split'（左右滑动卷帘）| 'side'（左右并排对照）
  const [compareMode, setCompareMode] = useState('off');
  const [lastCompareStyle, setLastCompareStyle] = useState('split');
  const [splitRatio, setSplitRatio] = useState(0.5);
  const [peekOriginal, setPeekOriginal] = useState(false);

  // 三大清洗规则状态
  const [selectedImageXrefs, setSelectedImageXrefs] = useState(() => new Set());
  const [selectedStdIds, setSelectedStdIds] = useState(() => new Set());
  const [selectedCandidateIds, setSelectedCandidateIds] = useState(() => new Set());
  const [customKeywords, setCustomKeywords] = useState([]);
  const [whiteMasks, setWhiteMasks] = useState([]);
  const [selectedMaskId, setSelectedMaskId] = useState(null);
  const [maskRevision, setMaskRevision] = useState(0);

  // 导出状态
  const [exporting, setExporting] = useState(false);
  const [exportResult, setExportResult] = useState(null);

  // 预设与批量弹窗
  const [presets, setPresets] = useState([]);
  const [presetModalOpen, setPresetModalOpen] = useState(false);
  const [globalDragging, setGlobalDragging] = useState(false);

  const navTokenRef = useRef(0);

  // 启动时获取本地 Python 引擎地址 & 加载本地预设
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await window.electronAPI?.getEngineUrl();
        if (!alive) return;
        if (res?.ok && res.url) {
          setEngineUrl(res.url);
        } else {
          setEngineError(res?.error || '无法连接本地 PDF 清洗引擎');
        }
      } catch (e) {
        if (alive) setEngineError(String(e));
      }
      const loaded = await window.electronAPI?.loadPresets();
      if (alive && Array.isArray(loaded)) setPresets(loaded);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // 构建发往 Python 引擎的 CleaningPlan
  const buildPlan = useCallback(
    (includeSignatures = false) => {
      const textRules = [];
      for (const cand of docInfo?.text_candidates || []) {
        if (selectedCandidateIds.has(cand.id)) {
          textRules.push({
            text: cand.text,
            only_styled: cand.category === 'rotated' || cand.category === 'light',
            exact_line: cand.category === 'repeating',
          });
        }
      }
      for (const kw of customKeywords) {
        textRules.push({
          text: kw.text,
          only_styled: !!kw.only_styled,
          exact_line: !!kw.exact_line,
        });
      }

      const plan = {
        delete_image_xrefs: Array.from(selectedImageXrefs),
        standard_object_ids: Array.from(selectedStdIds),
        text_rules: textRules,
        white_masks: whiteMasks,
      };

      if (includeSignatures && docInfo) {
        const sigs = [];
        for (const g of docInfo.image_groups || []) {
          const hit = g.xrefs.some((xr) => selectedImageXrefs.has(xr));
          if (hit && g.signature) sigs.push(g.signature);
        }
        plan.image_signatures = sigs;
      }

      return plan;
    },
    [docInfo, selectedImageXrefs, selectedStdIds, selectedCandidateIds, customKeywords, whiteMasks]
  );

  // 仅在规则实质提交（而非拖拽白块过程中每帧）时更新 planKey，确保拖拽 60fps 顺滑
  const previewPlanRef = useRef(null);
  const planKey = useMemo(() => {
    const plan = buildPlan(false);
    previewPlanRef.current = plan;
    return JSON.stringify({
      imgs: plan.delete_image_xrefs.slice().sort((a, b) => a - b),
      stds: plan.standard_object_ids.slice().sort(),
      txts: plan.text_rules,
      maskRev: maskRevision,
    });
    // 故意依赖 maskRevision 而不是 whiteMasks，确保拖动过程中不高频触发重渲染
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docInfo, selectedImageXrefs, selectedStdIds, selectedCandidateIds, customKeywords, maskRevision]);

  const previewPlan = previewPlanRef.current;

  // 显式导航到指定页码（触发连续模式滚动或单页模式重置滚动条）
  const handleNavigatePage = useCallback(
    (targetIdx, opts = {}) => {
      const total = docInfo?.page_count || 0;
      if (total <= 0) return;
      const clamped = Math.max(0, Math.min(total - 1, targetIdx));
      setPageIndex(clamped);
      navTokenRef.current += 1;
      setScrollRequest({
        pageIndex: clamped,
        token: navTokenRef.current,
        instant: !!opts.instant,
        alignBottom: !!opts.alignBottom,
      });
    },
    [docInfo]
  );

  // 连续滚动时由画布反推当前页码（不反向滚动）
  const handleSyncPageIndex = useCallback((idx) => {
    setPageIndex(idx);
  }, []);

  // 切换连续滚动 / 单页显示，并保持停留在当前页
  const handleChangeViewMode = useCallback(
    (nextMode) => {
      if (nextMode === viewMode) return;
      setViewMode(nextMode);
      navTokenRef.current += 1;
      setScrollRequest({
        pageIndex,
        token: navTokenRef.current,
        instant: true,
      });
    },
    [viewMode, pageIndex]
  );

  // 对比模式控制（切换对比布局时锁定停留在当前页，不发生跳页）
  const handleChangeCompareMode = useCallback(
    (mode) => {
      setCompareMode(mode);
      if (mode === 'split' || mode === 'side') {
        setLastCompareStyle(mode);
        setPeekOriginal(false);
      }
      navTokenRef.current += 1;
      setScrollRequest({
        pageIndex,
        token: navTokenRef.current,
        instant: true,
      });
    },
    [pageIndex]
  );

  const handleToggleCompare = useCallback(() => {
    setCompareMode((cur) => {
      if (cur === 'off') {
        setPeekOriginal(false);
        return lastCompareStyle;
      }
      return 'off';
    });
    navTokenRef.current += 1;
    setScrollRequest({
      pageIndex,
      token: navTokenRef.current,
      instant: true,
    });
  }, [lastCompareStyle, pageIndex]);

  // 打开并分析 PDF
  const loadPdfFile = useCallback(
    async (filePath) => {
      if (!filePath || !engineUrl) return;
      setAnalyzing(true);
      setErrorMsg('');
      setExportResult(null);
      try {
        const resp = await fetch(`${engineUrl}/api/analyze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: filePath }),
        });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.detail || 'PDF 分析失败');
        }
        const data = await resp.json();
        setDocInfo(data);
        setPageIndex(0);
        navTokenRef.current += 1;
        setScrollRequest({ pageIndex: 0, token: navTokenRef.current, instant: true });
        setZoom(1);
        setCompareMode('off');
        setPeekOriginal(false);
        setSplitRatio(0.5);

        // 智能默认预选：仅自动高亮标准 PDF 水印对象；图片/页眉默认由用户直观确认或一键全选
        const autoStd = new Set(
          (data.standard_objects || []).filter((o) => o.recommended).map((o) => o.id)
        );
        setSelectedStdIds(autoStd);
        setSelectedImageXrefs(new Set());
        setSelectedCandidateIds(new Set());
        setCustomKeywords([]);
        setWhiteMasks([]);
        setSelectedMaskId(null);
        setMaskRevision((r) => r + 1);

        // 智能切换到最相关的首个检查器页签
        if (autoStd.size > 0 && (!data.image_groups || data.image_groups.length <= 1)) {
          setActiveTab('objects');
        } else if ((data.image_groups || []).length > 0) {
          setActiveTab('images');
        } else if ((data.standard_objects || []).length > 0 || (data.text_candidates || []).length > 0) {
          setActiveTab('objects');
        } else {
          setActiveTab('masks');
        }
      } catch (e) {
        setErrorMsg(e.message || '打开 PDF 失败');
      } finally {
        setAnalyzing(false);
      }
    },
    [engineUrl]
  );

  const handleOpenDialog = useCallback(async () => {
    const filePath = await window.electronAPI?.openPdfDialog();
    if (filePath) await loadPdfFile(filePath);
  }, [loadPdfFile]);

  // 规则操作方法
  const handleToggleImageGroup = useCallback(
    (groupId) => {
      const grp = (docInfo?.image_groups || []).find((g) => g.id === groupId);
      if (!grp) return;
      setSelectedImageXrefs((prev) => {
        const next = new Set(prev);
        const allSelected = grp.xrefs.every((xr) => next.has(xr));
        if (allSelected) {
          grp.xrefs.forEach((xr) => next.delete(xr));
        } else {
          grp.xrefs.forEach((xr) => next.add(xr));
        }
        return next;
      });
    },
    [docInfo]
  );

  const handleToggleSingleXref = useCallback((xref) => {
    setSelectedImageXrefs((prev) => {
      const next = new Set(prev);
      if (next.has(xref)) next.delete(xref);
      else next.add(xref);
      return next;
    });
  }, []);

  const handleSelectLikelyImages = useCallback(() => {
    const next = new Set(selectedImageXrefs);
    for (const g of docInfo?.image_groups || []) {
      if (g.likely_watermark) {
        g.xrefs.forEach((xr) => next.add(xr));
      }
    }
    setSelectedImageXrefs(next);
  }, [docInfo, selectedImageXrefs]);

  const handleToggleStdObject = useCallback((id) => {
    setSelectedStdIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleTextCandidate = useCallback((id) => {
    setSelectedCandidateIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleAddKeyword = useCallback(
    async (text, onlyStyled, exactLine = false) => {
      if (!docInfo || !engineUrl) return;
      let hits = undefined;
      try {
        const resp = await fetch(`${engineUrl}/api/probe_keyword`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ path: docInfo.path, keyword: text }),
        });
        if (resp.ok) {
          const data = await resp.json();
          hits = data.hits;
        }
      } catch (_) {}
      setCustomKeywords((prev) => [
        ...prev,
        { id: uid(), text, only_styled: onlyStyled, exact_line: exactLine, hits },
      ]);
    },
    [docInfo, engineUrl]
  );

  const handleRemoveKeyword = useCallback((id) => {
    setCustomKeywords((prev) => prev.filter((k) => k.id !== id));
  }, []);

  // 在原 PDF 页面上直接点击文字 / 水印 / 页眉页脚时，自动关联或添加/取消消除规则
  const handleClickPageTextBox = useCallback(
    async (tb) => {
      if (!tb) return;
      if (tb.linked_std_id) {
        handleToggleStdObject(tb.linked_std_id);
        return;
      }

      const targetText = (tb.stable_text || tb.text || '').trim();
      if (!targetText) return;
      const targetLower = targetText.toLowerCase();

      const matchedCand = (docInfo?.text_candidates || []).find(
        (c) => (c.text || '').trim().toLowerCase() === targetLower
      );
      if (matchedCand) {
        handleToggleTextCandidate(matchedCand.id);
        return;
      }

      const existingKw = customKeywords.find(
        (k) => (k.text || '').trim().toLowerCase() === targetLower
      );
      if (existingKw) {
        handleRemoveKeyword(existingKw.id);
      } else {
        const isWholeLineEdge = !!(tb.is_edge && tb.stable_text && tb.stable_text !== tb.text);
        await handleAddKeyword(targetText, tb.is_rotated || tb.is_light, isWholeLineEdge);
      }
    },
    [
      docInfo,
      customKeywords,
      handleToggleStdObject,
      handleToggleTextCandidate,
      handleAddKeyword,
      handleRemoveKeyword,
    ]
  );

  const activeTextRuleSet = useMemo(() => {
    const s = new Set();
    for (const c of docInfo?.text_candidates || []) {
      if (selectedCandidateIds.has(c.id)) s.add((c.text || '').trim().toLowerCase());
    }
    for (const k of customKeywords) {
      s.add((k.text || '').trim().toLowerCase());
    }
    return s;
  }, [docInfo, selectedCandidateIds, customKeywords]);

  const handleAddMask = useCallback(
    (rect, targetPageIdx = pageIndex) => {
      const id = uid();
      const newMask = {
        id,
        x: rect.x,
        y: rect.y,
        w: rect.w,
        h: rect.h,
        scope: 'all',
        current_page: targetPageIdx + 1,
        custom_pages: '',
        mode: 'redact',
      };
      setWhiteMasks((prev) => [...prev, newMask]);
      setSelectedMaskId(id);
      setMaskRevision((r) => r + 1);
    },
    [pageIndex]
  );

  const handleAddQuickMask = useCallback(
    (presetType) => {
      if (presetType === 'header') {
        handleAddMask({ x: 0.08, y: 0.02, w: 0.84, h: 0.065 }, pageIndex);
      } else {
        handleAddMask({ x: 0.12, y: 0.92, w: 0.76, h: 0.055 }, pageIndex);
      }
    },
    [handleAddMask, pageIndex]
  );

  const handleUpdateMask = useCallback((id, patch, commit = false) => {
    setWhiteMasks((prev) => prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    if (commit) setMaskRevision((r) => r + 1);
  }, []);

  const handleDeleteMask = useCallback((id) => {
    setWhiteMasks((prev) => prev.filter((m) => m.id !== id));
    setSelectedMaskId((cur) => (cur === id ? null : cur));
    setMaskRevision((r) => r + 1);
  }, []);

  const handleResetAll = useCallback(() => {
    setSelectedImageXrefs(new Set());
    setSelectedStdIds(new Set());
    setSelectedCandidateIds(new Set());
    setCustomKeywords([]);
    setWhiteMasks([]);
    setSelectedMaskId(null);
    setMaskRevision((r) => r + 1);
  }, []);

  // 导出（默认就地导出 / 另存为）
  const runExport = useCallback(
    async (askSavePath = false) => {
      if (!docInfo || !engineUrl || exporting) return;
      let customOut = null;
      if (askSavePath) {
        const stem = docInfo.filename.replace(/\.pdf$/i, '');
        const dir = docInfo.path.replace(/[\\/][^\\/]+$/, '');
        customOut = await window.electronAPI?.savePdfDialog(`${dir}\\${stem}_去水印.pdf`);
        if (!customOut) return;
      }

      setExporting(true);
      setErrorMsg('');
      try {
        const resp = await fetch(`${engineUrl}/api/export`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            path: docInfo.path,
            output_path: customOut,
            plan: buildPlan(false),
          }),
        });
        if (!resp.ok) {
          const err = await resp.json().catch(() => ({}));
          throw new Error(err.detail || '导出失败');
        }
        const data = await resp.json();
        setExportResult(data);
      } catch (e) {
        setErrorMsg(e.message || '导出失败');
      } finally {
        setExporting(false);
      }
    },
    [docInfo, engineUrl, exporting, buildPlan]
  );

  // 预设保存、应用与批量清洗
  const counts = useMemo(() => {
    const imgGroupsSelected = (docInfo?.image_groups || []).filter((g) =>
      g.xrefs.some((xr) => selectedImageXrefs.has(xr))
    ).length;
    const objectsCount =
      selectedStdIds.size + selectedCandidateIds.size + customKeywords.length;
    const masksCount = whiteMasks.length;
    return {
      images: imgGroupsSelected,
      objects: objectsCount,
      masks: masksCount,
      total: imgGroupsSelected + objectsCount + masksCount,
    };
  }, [docInfo, selectedImageXrefs, selectedStdIds, selectedCandidateIds, customKeywords, whiteMasks]);

  const currentRuleSummary = useMemo(() => {
    const parts = [];
    if (counts.images > 0) parts.push(`${counts.images} 组图片特征`);
    if (counts.objects > 0) parts.push(`${counts.objects} 项对象/文字规则`);
    if (counts.masks > 0) parts.push(`${counts.masks} 个白块区域`);
    return parts.length ? parts.join(' · ') : '尚未勾选任何规则';
  }, [counts]);

  const handleSavePreset = useCallback(
    async (name) => {
      const fullPlan = buildPlan(true);
      const newPreset = {
        id: uid(),
        name,
        summary: currentRuleSummary,
        created_at: new Date().toISOString(),
        plan: {
          standard_object_ids: fullPlan.standard_object_ids,
          auto_remove_standard_watermarks: fullPlan.standard_object_ids.includes('std_watermark_stream'),
          text_rules: fullPlan.text_rules,
          white_masks: fullPlan.white_masks,
          image_signatures: fullPlan.image_signatures || [],
        },
      };
      const updated = [newPreset, ...presets];
      setPresets(updated);
      await window.electronAPI?.savePresets(updated);
    },
    [buildPlan, currentRuleSummary, presets]
  );

  const handleDeletePreset = useCallback(
    async (id) => {
      const updated = presets.filter((p) => p.id !== id);
      setPresets(updated);
      await window.electronAPI?.savePresets(updated);
    },
    [presets]
  );

  const handleApplyPreset = useCallback(
    (preset) => {
      if (!preset?.plan) return;
      const p = preset.plan;
      const validStd = new Set((docInfo?.standard_objects || []).map((o) => o.id));
      const nextStd = new Set((p.standard_object_ids || []).filter((id) => validStd.has(id)));
      setSelectedStdIds(nextStd);

      setWhiteMasks(
        (p.white_masks || []).map((m) => ({
          ...m,
          id: uid(),
        }))
      );

      setCustomKeywords(
        (p.text_rules || []).map((r) => ({
          id: uid(),
          text: r.text,
          only_styled: !!r.only_styled,
        }))
      );
      setSelectedCandidateIds(new Set());

      if (p.image_signatures?.length && docInfo?.image_groups?.length) {
        const nextImg = new Set();
        for (const g of docInfo.image_groups) {
          const hit = p.image_signatures.some(
            (sig) =>
              Math.abs(sig.width - g.width) <= Math.max(8, g.width * 0.05) &&
              Math.abs(sig.height - g.height) <= Math.max(8, g.height * 0.05)
          );
          if (hit) g.xrefs.forEach((xr) => nextImg.add(xr));
        }
        setSelectedImageXrefs(nextImg);
      }

      setMaskRevision((r) => r + 1);
    },
    [docInfo]
  );

  const handleRunBatch = useCallback(
    async (filePaths, presetObj) => {
      if (!engineUrl || !filePaths.length) return [];
      const plan = presetObj
        ? presetObj.plan
        : docInfo
        ? buildPlan(true)
        : { auto_remove_standard_watermarks: true };

      const resp = await fetch(`${engineUrl}/api/batch_export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ paths: filePaths, plan }),
      });
      if (!resp.ok) return [];
      const data = await resp.json();
      return data.results || [];
    },
    [engineUrl, docInfo, buildPlan]
  );

  // 键盘快捷键：左右/PgUp/PgDn 翻页、Esc 退出对比、空格闪看纯净原图、Delete 删白块、Ctrl+S 导出、Ctrl+O 打开
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenDialog();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (docInfo) runExport(false);
      } else if (e.key === 'Escape' && compareMode !== 'off') {
        e.preventDefault();
        setCompareMode('off');
      } else if ((e.key === 'ArrowLeft' || e.key === 'PageUp') && docInfo) {
        e.preventDefault();
        handleNavigatePage(pageIndex - 1);
      } else if ((e.key === 'ArrowRight' || e.key === 'PageDown') && docInfo) {
        e.preventDefault();
        handleNavigatePage(pageIndex + 1);
      } else if (e.key === ' ' && docInfo && compareMode === 'off' && !e.repeat) {
        e.preventDefault();
        setPeekOriginal(true);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        compareMode === 'off' &&
        activeTab === 'masks' &&
        selectedMaskId
      ) {
        e.preventDefault();
        handleDeleteMask(selectedMaskId);
      }
    };

    const onKeyUp = (e) => {
      if (e.key === ' ') {
        setPeekOriginal(false);
      }
    };

    const onBlur = () => {
      setPeekOriginal(false);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    docInfo,
    pageIndex,
    compareMode,
    activeTab,
    selectedMaskId,
    handleNavigatePage,
    handleDeleteMask,
    handleOpenDialog,
    runExport,
  ]);

  // 全局窗口拖拽替换 PDF
  const handleGlobalDragOver = (e) => {
    e.preventDefault();
    if (docInfo) setGlobalDragging(true);
  };
  const handleGlobalDragLeave = (e) => {
    if (e.relatedTarget === null) setGlobalDragging(false);
  };
  const handleGlobalDrop = (e) => {
    e.preventDefault();
    setGlobalDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    const pdf = files.find((f) => f.name?.toLowerCase().endsWith('.pdf'));
    if (pdf) {
      const fp = window.electronAPI?.getPathForFile(pdf);
      if (fp) loadPdfFile(fp);
    }
  };

  return (
    <div
      className="app-shell"
      onDragOver={handleGlobalDragOver}
      onDragLeave={handleGlobalDragLeave}
      onDrop={handleGlobalDrop}
    >
      <TitleBar
        docInfo={docInfo}
        pageIndex={pageIndex}
        onNavigatePage={handleNavigatePage}
        viewMode={viewMode}
        onChangeViewMode={handleChangeViewMode}
        zoom={zoom}
        onZoomChange={setZoom}
        compareMode={compareMode}
        onToggleCompare={handleToggleCompare}
        onOpenFile={handleOpenDialog}
        onOpenPresets={() => setPresetModalOpen(true)}
        onExportDefault={() => runExport(false)}
        onExportSaveAs={() => runExport(true)}
        exporting={exporting}
        activeRuleCount={counts.total}
      />

      {errorMsg && (
        <div
          style={{
            background: 'var(--danger-soft)',
            color: 'var(--danger)',
            padding: '8px 16px',
            fontSize: 12.5,
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            borderBottom: '1px solid rgba(255,59,48,0.2)',
          }}
        >
          <span>{errorMsg}</span>
          <button className="link-btn" style={{ color: 'var(--danger)' }} onClick={() => setErrorMsg('')}>
            关闭
          </button>
        </div>
      )}

      {!docInfo ? (
        <DropWelcome
          engineReady={!!engineUrl}
          engineError={engineError}
          analyzing={analyzing}
          onPickFile={handleOpenDialog}
          onDropFile={loadPdfFile}
          onOpenPresets={() => setPresetModalOpen(true)}
        />
      ) : (
        <div className="workspace">
          <PageCanvas
            engineUrl={engineUrl}
            docInfo={docInfo}
            plan={previewPlan}
            planKey={planKey}
            pageIndex={pageIndex}
            scrollRequest={scrollRequest}
            onSyncPageIndex={handleSyncPageIndex}
            onNavigatePage={handleNavigatePage}
            viewMode={viewMode}
            zoom={zoom}
            onZoomChange={setZoom}
            activeTab={activeTab}
            compareMode={compareMode}
            onChangeCompareMode={handleChangeCompareMode}
            splitRatio={splitRatio}
            onChangeSplitRatio={setSplitRatio}
            peekOriginal={peekOriginal}
            selectedImageXrefs={selectedImageXrefs}
            onToggleImageGroup={handleToggleImageGroup}
            selectedStdIds={selectedStdIds}
            activeTextRuleSet={activeTextRuleSet}
            onClickPageTextBox={handleClickPageTextBox}
            whiteMasks={whiteMasks}
            selectedMaskId={selectedMaskId}
            onSelectMask={setSelectedMaskId}
            onAddMask={handleAddMask}
            onUpdateMask={handleUpdateMask}
            onCommitMaskChange={() => setMaskRevision((r) => r + 1)}
          />

          <InspectorPanel
            docInfo={docInfo}
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            selectedImageXrefs={selectedImageXrefs}
            onToggleImageGroup={handleToggleImageGroup}
            onToggleSingleXref={handleToggleSingleXref}
            onSelectLikelyImages={handleSelectLikelyImages}
            onClearImages={() => setSelectedImageXrefs(new Set())}
            selectedStdIds={selectedStdIds}
            onToggleStdObject={handleToggleStdObject}
            selectedCandidateIds={selectedCandidateIds}
            onToggleTextCandidate={handleToggleTextCandidate}
            customKeywords={customKeywords}
            onAddKeyword={handleAddKeyword}
            onRemoveKeyword={handleRemoveKeyword}
            whiteMasks={whiteMasks}
            selectedMaskId={selectedMaskId}
            onSelectMask={setSelectedMaskId}
            onAddQuickMask={handleAddQuickMask}
            onUpdateMask={handleUpdateMask}
            onDeleteMask={handleDeleteMask}
            onResetAll={handleResetAll}
            counts={counts}
          />
        </div>
      )}

      {globalDragging && (
        <div className="global-drop-overlay">
          <IconUpload size={42} />
          <strong>松开鼠标打开这份 PDF</strong>
        </div>
      )}

      <PresetBatchModal
        open={presetModalOpen}
        onClose={() => setPresetModalOpen(false)}
        presets={presets}
        hasDocument={!!docInfo}
        currentRuleSummary={currentRuleSummary}
        onSavePreset={handleSavePreset}
        onApplyPreset={handleApplyPreset}
        onDeletePreset={handleDeletePreset}
        onRunBatch={handleRunBatch}
      />

      <ExportToast
        result={exportResult}
        onClose={() => setExportResult(null)}
        centered={!docInfo}
      />
    </div>
  );
}
