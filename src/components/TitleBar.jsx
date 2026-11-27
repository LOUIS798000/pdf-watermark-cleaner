import React, { useEffect, useState } from 'react';
import appIconUrl from '../assets/app-icon.png';
import {
  IconFolderOpen,
  IconChevronLeft,
  IconChevronRight,
  IconZoomIn,
  IconZoomOut,
  IconExport,
  IconLayers,
  IconSinglePage,
  IconContinuousPages,
  IconCompareSplit,
} from './Icons.jsx';

export default function TitleBar({
  docInfo,
  pageIndex,
  onNavigatePage,
  viewMode,
  onChangeViewMode,
  zoom,
  onZoomChange,
  compareMode,
  onToggleCompare,
  onOpenFile,
  onOpenPresets,
  onExportDefault,
  onExportSaveAs,
  exporting,
  activeRuleCount,
}) {
  const pageCount = docInfo?.page_count || 0;
  const [editingPage, setEditingPage] = useState(false);
  const [pageDraft, setPageDraft] = useState('1');

  useEffect(() => {
    if (!editingPage) {
      setPageDraft(String(pageIndex + 1));
    }
  }, [pageIndex, editingPage]);

  const commitPageDraft = () => {
    setEditingPage(false);
    const num = parseInt(pageDraft, 10);
    if (!Number.isNaN(num) && pageCount > 0) {
      const clamped = Math.max(1, Math.min(pageCount, num));
      onNavigatePage(clamped - 1);
    } else {
      setPageDraft(String(pageIndex + 1));
    }
  };

  const comparing = compareMode !== 'off';

  return (
    <header className="titlebar">
      <div className="titlebar-left">
        <div className="brand-mark">
          <img className="brand-app-icon" src={appIconUrl} alt="" draggable={false} />
          <span>PDF 水印清洗专家</span>
        </div>

        {docInfo && (
          <>
            <button className="btn btn-soft" onClick={onOpenFile} title="打开其他 PDF (Ctrl+O)">
              <IconFolderOpen size={14} />
              打开
            </button>
            <div className="file-chip" title={docInfo.path}>
              <span>{docInfo.filename}</span>
            </div>
          </>
        )}
      </div>

      {docInfo && (
        <div className="titlebar-center">
          <div className="toolbar-group">
            <button
              className="btn btn-ghost btn-icon"
              disabled={pageIndex <= 0}
              onClick={() => onNavigatePage(pageIndex - 1)}
              title="上一页 (←)"
            >
              <IconChevronLeft size={15} />
            </button>

            {editingPage ? (
              <form
                className="page-jump-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  commitPageDraft();
                }}
              >
                <input
                  className="page-jump-input"
                  value={pageDraft}
                  autoFocus
                  onFocus={(e) => e.target.select()}
                  onChange={(e) => setPageDraft(e.target.value.replace(/[^\d]/g, ''))}
                  onBlur={commitPageDraft}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setEditingPage(false);
                      setPageDraft(String(pageIndex + 1));
                    }
                  }}
                />
                <span className="page-jump-total">/ {pageCount}</span>
              </form>
            ) : (
              <span
                className="page-counter clickable"
                title="点击输入页码快速跳转"
                onClick={() => {
                  setPageDraft(String(pageIndex + 1));
                  setEditingPage(true);
                }}
              >
                {pageIndex + 1} / {pageCount}
              </span>
            )}

            <button
              className="btn btn-ghost btn-icon"
              disabled={pageIndex >= pageCount - 1}
              onClick={() => onNavigatePage(pageIndex + 1)}
              title="下一页 (→)"
            >
              <IconChevronRight size={15} />
            </button>
          </div>

          <div className="toolbar-group view-mode-group" role="group" aria-label="翻页视图模式">
            <button
              className={`btn btn-icon view-mode-btn ${viewMode === 'continuous' ? 'active' : ''}`}
              onClick={() => onChangeViewMode('continuous')}
              title="连续滚动翻页"
            >
              <IconContinuousPages size={14} />
            </button>
            <button
              className={`btn btn-icon view-mode-btn ${viewMode === 'single' ? 'active' : ''}`}
              onClick={() => onChangeViewMode('single')}
              title="单页显示（滚轮自动翻页）"
            >
              <IconSinglePage size={14} />
            </button>
          </div>

          <div className="toolbar-group">
            <button
              className="btn btn-ghost btn-icon"
              onClick={() => onZoomChange(Math.max(0.5, +(zoom - 0.15).toFixed(2)))}
              title="缩小"
            >
              <IconZoomOut size={14} />
            </button>
            <span
              className="zoom-label"
              onClick={() => onZoomChange(1)}
              title="点击恢复适合窗口大小 (Ctrl+滚轮可缩放)"
            >
              {Math.round(zoom * 100)}%
            </span>
            <button
              className="btn btn-ghost btn-icon"
              onClick={() => onZoomChange(Math.min(2.2, +(zoom + 0.15).toFixed(2)))}
              title="放大"
            >
              <IconZoomIn size={14} />
            </button>
          </div>

          <button
            className={`btn btn-soft ${comparing ? 'active' : ''}`}
            onClick={onToggleCompare}
            title="开启原图对比（滑动卷帘 / 并排对照），编辑时按住空格也可闪看原图"
          >
            <IconCompareSplit size={14} />
            {comparing ? '退出对比' : '原图对比'}
          </button>
        </div>
      )}

      <div className="titlebar-right">
        <button className="btn btn-soft" onClick={onOpenPresets} title="清洗预设与批量处理">
          <IconLayers size={14} />
          预设 / 批量
        </button>

        {docInfo && (
          <>
            <button
              className="btn btn-surface"
              disabled={exporting}
              onClick={onExportSaveAs}
              title="选择保存位置与文件名"
            >
              另存为
            </button>
            <button
              className="btn btn-primary"
              disabled={exporting}
              onClick={onExportDefault}
              title="无损导出到原 PDF 同目录 (Ctrl+S)"
            >
              {exporting ? <span className="spinner white" /> : <IconExport size={14} />}
              {exporting
                ? '正在导出…'
                : activeRuleCount > 0
                ? `导出 PDF (${activeRuleCount})`
                : '导出 PDF'}
            </button>
          </>
        )}
      </div>
    </header>
  );
}
