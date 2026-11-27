import React, { useState } from 'react';
import appIconUrl from '../assets/app-icon.png';
import { IconImage, IconSparkles, IconMask, IconLayers } from './Icons.jsx';

export default function DropWelcome({
  engineReady,
  engineError,
  analyzing,
  onPickFile,
  onDropFile,
  onOpenPresets,
}) {
  const [dragging, setDragging] = useState(false);

  const handleDragOver = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    e.stopPropagation();
    setDragging(false);
    const files = Array.from(e.dataTransfer?.files || []);
    const pdf = files.find((f) => f.name?.toLowerCase().endsWith('.pdf'));
    if (pdf) {
      const fullPath = window.electronAPI?.getPathForFile(pdf);
      if (fullPath) onDropFile(fullPath);
    }
  };

  return (
    <main className="welcome-stage">
      <div
        className={`drop-card ${dragging ? 'dragging' : ''}`}
        onClick={() => !analyzing && engineReady && onPickFile()}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <div className={`drop-icon-wrap ${analyzing || (!engineReady && !engineError) ? 'loading' : ''}`}>
          {analyzing || (!engineReady && !engineError) ? (
            <span className="spinner" style={{ width: 26, height: 26, borderWidth: 2.5 }} />
          ) : (
            <img className="welcome-app-icon" src={appIconUrl} alt="PDF 水印清洗专家" draggable={false} />
          )}
        </div>

        {engineError ? (
          <>
            <h1>PDF 引擎启动失败</h1>
            <p style={{ color: 'var(--danger)' }}>{engineError}</p>
          </>
        ) : analyzing ? (
          <>
            <h1>正在深度扫描 PDF 结构…</h1>
            <p>正在识别图片水印分组、标准 PDF 水印对象与可疑文字</p>
          </>
        ) : !engineReady ? (
          <>
            <h1>正在准备无损 PDF 引擎…</h1>
            <p>首次启动通常只需 1–2 秒</p>
          </>
        ) : (
          <>
            <h1>拖入 PDF 文件，开始无损清洗</h1>
            <p>支持点击选择或直接将 PDF 拖拽至窗口任意位置</p>
            <div className="drop-actions" onClick={(e) => e.stopPropagation()}>
              <button className="btn btn-primary" style={{ height: 36, padding: '0 22px' }} onClick={onPickFile}>
                选择 PDF 文件
              </button>
              <button className="btn btn-surface" style={{ height: 36, padding: '0 16px' }} onClick={onOpenPresets}>
                <IconLayers size={14} />
                批量清洗
              </button>
            </div>
          </>
        )}
      </div>

      <div className="feature-pills">
        <span className="feature-pill">
          <IconImage size={14} /> 图片水印智能分组 · 一键去重
        </span>
        <span className="feature-pill">
          <IconSparkles size={14} /> 对象与文字水印 · 原生公式 100% 无损
        </span>
        <span className="feature-pill">
          <IconMask size={14} /> 多页白块涂白遮挡 · 转 Word 不透字
        </span>
      </div>
    </main>
  );
}
