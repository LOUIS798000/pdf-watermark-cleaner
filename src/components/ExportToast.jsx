import React from 'react';
import { IconCheck, IconClose, IconFolderOpen, IconExternal } from './Icons.jsx';

function formatBytes(n) {
  if (!n && n !== 0) return '';
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

export default function ExportToast({ result, onClose, centered = false }) {
  if (!result) return null;

  return (
    <div className={`export-toast ${centered ? 'centered' : ''}`}>
      <div className="toast-head">
        <span className="toast-title">
          <span className="toast-dot-ok">
            <IconCheck size={11} />
          </span>
          无损导出完成
        </span>
        <button className="btn btn-ghost btn-icon" onClick={onClose}>
          <IconClose size={14} />
        </button>
      </div>

      <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 8 }}>
        体积变化：{formatBytes(result.original_size)} →{' '}
        <strong style={{ color: 'var(--text-primary)' }}>{formatBytes(result.output_size)}</strong>
      </div>

      <div className="toast-path" title={result.output_path}>
        {result.output_path}
      </div>

      <div className="toast-actions">
        <button
          className="btn btn-soft"
          style={{ flex: 1 }}
          onClick={() => window.electronAPI?.showItemInFolder(result.output_path)}
        >
          <IconFolderOpen size={14} />
          在文件夹中显示
        </button>
        <button
          className="btn btn-primary"
          style={{ flex: 1 }}
          onClick={() => window.electronAPI?.openFileExternal(result.output_path)}
        >
          <IconExternal size={14} />
          打开 PDF
        </button>
      </div>
    </div>
  );
}
