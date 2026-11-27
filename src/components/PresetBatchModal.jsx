import React, { useEffect, useState } from 'react';
import { IconClose, IconTrash, IconFolderOpen, IconCheck, IconPlus } from './Icons.jsx';

export default function PresetBatchModal({
  open,
  onClose,
  presets,
  hasDocument,
  currentRuleSummary,
  onSavePreset,
  onApplyPreset,
  onDeletePreset,
  onRunBatch,
}) {
  const [subTab, setSubTab] = useState(hasDocument ? 'presets' : 'batch');
  const [presetName, setPresetName] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState(hasDocument ? 'current' : 'std_only');
  const [batchFiles, setBatchFiles] = useState([]);
  const [running, setRunning] = useState(false);
  const [batchResults, setBatchResults] = useState(null);

  useEffect(() => {
    if (open) {
      setSubTab(hasDocument ? 'presets' : 'batch');
      if (hasDocument) {
        setSelectedPresetId('current');
      } else if (presets.length > 0) {
        setSelectedPresetId(presets[0].id);
      } else {
        setSelectedPresetId('std_only');
      }
      setBatchResults(null);
    }
  }, [open, hasDocument, presets]);

  if (!open) return null;

  const handleSave = async (e) => {
    e.preventDefault();
    const name = presetName.trim();
    if (!name) return;
    await onSavePreset(name);
    setPresetName('');
  };

  const handlePickBatchFiles = async () => {
    const picked = await window.electronAPI?.openMultiPdfDialog();
    if (picked && picked.length) {
      setBatchFiles((prev) => Array.from(new Set([...prev, ...picked])));
      setBatchResults(null);
    }
  };

  const handleExecuteBatch = async () => {
    if (!batchFiles.length) return;
    setRunning(true);
    setBatchResults(null);
    try {
      const presetObj =
        selectedPresetId === 'current'
          ? null
          : presets.find((p) => p.id === selectedPresetId) || null;
      const res = await onRunBatch(batchFiles, presetObj);
      setBatchResults(res || []);
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>预设与批量清洗</h2>
          <button className="btn btn-ghost btn-icon" onClick={onClose}>
            <IconClose size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="segmented" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <button
              className={`seg-btn ${subTab === 'presets' ? 'active' : ''}`}
              onClick={() => setSubTab('presets')}
            >
              常用清洗预设
            </button>
            <button
              className={`seg-btn ${subTab === 'batch' ? 'active' : ''}`}
              onClick={() => setSubTab('batch')}
            >
              批量清洗多份 PDF
            </button>
          </div>

          {subTab === 'presets' && (
            <>
              {hasDocument && (
                <form className="card" onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="section-title">保存当前工作台规则为预设</div>
                  <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                    {currentRuleSummary}
                  </div>
                  <div className="apple-input-row">
                    <input
                      className="apple-input"
                      placeholder="例如：常见文档通用去水印模板"
                      value={presetName}
                      onChange={(e) => setPresetName(e.target.value)}
                    />
                    <button type="submit" className="btn btn-primary" disabled={!presetName.trim()}>
                      <IconPlus size={14} />
                      保存
                    </button>
                  </div>
                </form>
              )}

              <div className="section-title">已保存的预设（{presets.length}）</div>

              {presets.length === 0 ? (
                <div className="empty-note">
                  还没有保存过预设。在工作台调好规则后，可保存为模板以便同套试卷一键复用。
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {presets.map((p) => (
                    <div
                      key={p.id}
                      className="card"
                      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}
                    >
                      <div className="group-meta">
                        <div className="group-title">{p.name}</div>
                        <div className="group-sub">{p.summary}</div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        {hasDocument && (
                          <button
                            className="btn btn-soft"
                            onClick={() => {
                              onApplyPreset(p);
                              onClose();
                            }}
                          >
                            套用到当前
                          </button>
                        )}
                        <button
                          className="btn btn-ghost btn-icon"
                          style={{ color: 'var(--danger)' }}
                          onClick={() => onDeletePreset(p.id)}
                          title="删除预设"
                        >
                          <IconTrash size={14} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {subTab === 'batch' && (
            <>
              <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div className="control-row">
                  <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>套用的清洗规则</span>
                  <select
                    className="apple-select"
                    value={selectedPresetId}
                    onChange={(e) => setSelectedPresetId(e.target.value)}
                  >
                    {hasDocument && <option value="current">当前工作台配置（含图片特征自动匹配）</option>}
                    {presets.map((p) => (
                      <option key={p.id} value={p.id}>
                        预设：{p.name}
                      </option>
                    ))}
                    {!hasDocument && presets.length === 0 && (
                      <option value="std_only">自动清理标准 PDF 水印对象</option>
                    )}
                  </select>
                </div>
                <div style={{ fontSize: 11.5, color: 'var(--text-secondary)' }}>
                  每份清洗后的 PDF 将自动保存在各自原目录，命名为「原文件名_去水印.pdf」。
                </div>
              </div>

              <div className="section-bar">
                <span className="section-title">待处理文件队列（{batchFiles.length}）</span>
                <div className="section-actions">
                  <button className="link-btn" onClick={handlePickBatchFiles}>
                    + 选择 PDF
                  </button>
                  {batchFiles.length > 0 && (
                    <button
                      className="link-btn muted"
                      onClick={() => {
                        setBatchFiles([]);
                        setBatchResults(null);
                      }}
                    >
                      清空
                    </button>
                  )}
                </div>
              </div>

              {batchFiles.length === 0 ? (
                <div className="empty-note" style={{ cursor: 'pointer' }} onClick={handlePickBatchFiles}>
                  点击选择多份同类型 PDF 文件进行一键批量无损清洗
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 200, overflowY: 'auto' }}>
                  {batchFiles.map((fp) => {
                    const name = fp.split(/[\\/]/).pop();
                    const doneItem = batchResults?.find((r) => r.input_path === fp);
                    return (
                      <div
                        key={fp}
                        className="card"
                        style={{
                          padding: '8px 10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <div className="group-meta">
                          <div className="group-title" title={fp}>{name}</div>
                          {doneItem && (
                            <div
                              className="group-sub"
                              style={{ color: doneItem.ok ? 'var(--success)' : 'var(--danger)' }}
                            >
                              {doneItem.ok ? `已保存：${doneItem.filename}` : `失败：${doneItem.error}`}
                            </div>
                          )}
                        </div>
                        {doneItem?.ok ? (
                          <button
                            className="btn btn-soft"
                            onClick={() => window.electronAPI?.showItemInFolder(doneItem.output_path)}
                          >
                            <IconFolderOpen size={13} /> 定位
                          </button>
                        ) : (
                          <button
                            className="btn btn-ghost btn-icon"
                            onClick={() => setBatchFiles((prev) => prev.filter((x) => x !== fp))}
                          >
                            <IconClose size={13} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              <button
                className="btn btn-primary"
                style={{ height: 36, width: '100%' }}
                disabled={running || batchFiles.length === 0}
                onClick={handleExecuteBatch}
              >
                {running ? (
                  <>
                    <span className="spinner white" /> 正在批量无损清洗…
                  </>
                ) : batchResults ? (
                  <>
                    <IconCheck size={14} /> 批量完成（点击可再次运行）
                  </>
                ) : (
                  `开始批量清洗（${batchFiles.length} 份 PDF）`
                )}
              </button>
            </>
          )}
        </div>

        <div className="modal-footer">
          <button className="btn btn-soft" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
}
