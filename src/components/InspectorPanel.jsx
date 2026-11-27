import React, { useState } from 'react';
import {
  IconImage,
  IconSparkles,
  IconMask,
  IconCheck,
  IconChevronDown,
  IconTrash,
  IconPlus,
  IconClose,
} from './Icons.jsx';

const CATEGORY_LABEL = {
  rotated: '斜排文字',
  light: '浅色文字',
  repeating: '跨页重复',
};

export default function InspectorPanel({
  docInfo,
  activeTab,
  onChangeTab,
  // 图片水印
  selectedImageXrefs,
  onToggleImageGroup,
  onToggleSingleXref,
  onSelectLikelyImages,
  onClearImages,
  // 对象与文字水印
  selectedStdIds,
  onToggleStdObject,
  selectedCandidateIds,
  onToggleTextCandidate,
  customKeywords,
  onAddKeyword,
  onRemoveKeyword,
  // 白块遮挡
  whiteMasks,
  selectedMaskId,
  onSelectMask,
  onAddQuickMask,
  onUpdateMask,
  onDeleteMask,
  // 重置与统计
  onResetAll,
  counts,
}) {
  const [expandedGroups, setExpandedGroups] = useState({});
  const [kwInput, setKwInput] = useState('');
  const [kwOnlyStyled, setKwOnlyStyled] = useState(false);

  const toggleExpand = (gid, e) => {
    e.stopPropagation();
    setExpandedGroups((prev) => ({ ...prev, [gid]: !prev[gid] }));
  };

  const handleAddKw = async (e) => {
    e.preventDefault();
    const text = kwInput.trim();
    if (!text) return;
    await onAddKeyword(text, kwOnlyStyled);
    setKwInput('');
  };

  const imageGroups = docInfo?.image_groups || [];
  const stdObjects = docInfo?.standard_objects || [];
  const textCandidates = docInfo?.text_candidates || [];

  return (
    <aside className="inspector">
      <div className="inspector-header">
        <div className="segmented">
          <button
            className={`seg-btn ${activeTab === 'images' ? 'active' : ''}`}
            onClick={() => onChangeTab('images')}
          >
            <IconImage size={13.5} />
            <span>图片</span>
            {counts.images > 0 && <span className="seg-badge">{counts.images}</span>}
          </button>

          <button
            className={`seg-btn ${activeTab === 'objects' ? 'active' : ''}`}
            onClick={() => onChangeTab('objects')}
          >
            <IconSparkles size={13.5} />
            <span>对象/文字</span>
            {counts.objects > 0 && <span className="seg-badge">{counts.objects}</span>}
          </button>

          <button
            className={`seg-btn ${activeTab === 'masks' ? 'active' : ''}`}
            onClick={() => onChangeTab('masks')}
          >
            <IconMask size={13.5} />
            <span>白块</span>
            {counts.masks > 0 && <span className="seg-badge">{counts.masks}</span>}
          </button>
        </div>
      </div>

      <div className="inspector-body">
        {/* ================= TAB 1: 图片水印 ================= */}
        {activeTab === 'images' && (
          <>
            <div className="section-bar">
              <span className="section-title">
                智能分组（{imageGroups.length} 组 · 共 {docInfo?.total_unique_images || 0} 张图）
              </span>
              <div className="section-actions">
                {imageGroups.some((g) => g.likely_watermark) && (
                  <button className="link-btn" onClick={onSelectLikelyImages}>
                    选中疑似水印
                  </button>
                )}
                {selectedImageXrefs.size > 0 && (
                  <button className="link-btn muted" onClick={onClearImages}>
                    清空
                  </button>
                )}
              </div>
            </div>

            {imageGroups.length === 0 ? (
              <div className="empty-note">
                这份 PDF 中未检测到内嵌图片对象。
                <br />
                可切换至「对象/文字」或「白块」处理。
              </div>
            ) : (
              imageGroups.map((group) => {
                const selectedCount = group.xrefs.filter((xr) => selectedImageXrefs.has(xr)).length;
                const allChecked = selectedCount === group.xrefs.length && group.xrefs.length > 0;
                const partial = selectedCount > 0 && !allChecked;
                const isExpanded = !!expandedGroups[group.id];

                return (
                  <div
                    key={group.id}
                    className={`card clickable ${allChecked || partial ? 'selected-del' : ''}`}
                    onClick={() => onToggleImageGroup(group.id)}
                  >
                    <div className="img-group-row">
                      <div className="thumb-box">
                        {group.thumbnail ? (
                          <img src={group.thumbnail} alt="缩略图" />
                        ) : (
                          <IconImage size={18} />
                        )}
                      </div>

                      <div className="group-meta">
                        <div className="group-title-row">
                          <span className="group-title">
                            {group.unique_count > 1
                              ? `相似图组 · ${group.unique_count} 张`
                              : `图片 · ${group.width}×${group.height}`}
                          </span>
                          {group.likely_watermark && (
                            <span className="pill-tag warn">疑似水印</span>
                          )}
                        </div>
                        <div className="group-sub">
                          覆盖 {group.page_count} 页 · 出现 {group.total_instances} 次 · {group.width}×
                          {group.height}
                        </div>
                      </div>

                      <span
                        className={`check-circle ${
                          allChecked ? 'checked' : partial ? 'partial' : ''
                        }`}
                      >
                        <IconCheck size={12} />
                      </span>
                    </div>

                    {group.unique_count > 1 && (
                      <>
                        <div className="group-expand-bar">
                          <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                            {selectedCount > 0
                              ? `已勾选 ${selectedCount} / ${group.unique_count} 张`
                              : '点击整卡一键勾选全部'}
                          </span>
                          <button
                            className="link-btn muted"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}
                            onClick={(e) => toggleExpand(group.id, e)}
                          >
                            {isExpanded ? '收起单张' : '展开微调'}
                            <span
                              style={{
                                display: 'inline-flex',
                                transform: isExpanded ? 'rotate(180deg)' : 'none',
                                transition: 'transform 0.15s',
                              }}
                            >
                              <IconChevronDown size={13} />
                            </span>
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="members-grid" onClick={(e) => e.stopPropagation()}>
                            {group.members.map((m) => {
                              const checked = selectedImageXrefs.has(m.xref);
                              return (
                                <div
                                  key={m.xref}
                                  className={`member-mini ${checked ? 'checked' : ''}`}
                                  onClick={() => onToggleSingleXref(m.xref)}
                                  title={`#${m.xref} · 第 ${m.pages.join('、')} 页`}
                                >
                                  <img src={m.thumbnail} alt="" loading="lazy" />
                                  <span>第 {m.pages[0]} 页</span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })
            )}
          </>
        )}

        {/* ================= TAB 2: 对象与文字水印 ================= */}
        {activeTab === 'objects' && (
          <>
            <div className="section-bar">
              <span className="section-title">标准 PDF 水印 / 页眉页脚对象</span>
            </div>

            {stdObjects.length === 0 ? (
              <div className="empty-note" style={{ padding: '16px 12px' }}>
                未检测到标准 PDF 水印对象或页眉页脚标记
              </div>
            ) : (
              stdObjects.map((obj) => {
                const on = selectedStdIds.has(obj.id);
                return (
                  <div
                    key={obj.id}
                    className={`card clickable ${on ? 'selected-del' : ''}`}
                    onClick={() => onToggleStdObject(obj.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="group-meta">
                        <div className="group-title-row">
                          <span className="group-title" title={obj.title}>
                            {obj.title}
                          </span>
                          {obj.recommended && <span className="pill-tag info">推荐清理</span>}
                        </div>
                        <div className="group-sub">{obj.subtitle}</div>
                      </div>
                      <span className={`apple-switch ${on ? 'on danger' : ''}`} />
                    </div>
                  </div>
                );
              })
            )}

            <div className="section-bar" style={{ marginTop: 4 }}>
              <span className="section-title">检测到的可疑文字（无损擦除）</span>
            </div>

            {textCandidates.length === 0 ? (
              <div className="empty-note" style={{ padding: '14px 12px' }}>
                未发现额外的倾斜、浅色或跨页重复文字
              </div>
            ) : (
              textCandidates.map((cand) => {
                const on = selectedCandidateIds.has(cand.id);
                return (
                  <div
                    key={cand.id}
                    className={`card clickable ${on ? 'selected-del' : ''}`}
                    onClick={() => onToggleTextCandidate(cand.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div className="group-meta">
                        <div className="group-title-row">
                          <span className="group-title" title={cand.text}>
                            {cand.text}
                          </span>
                          <span className="pill-tag warn">
                            {CATEGORY_LABEL[cand.category] || '疑似'}
                          </span>
                        </div>
                        <div className="group-sub">
                          覆盖 {cand.page_count} 页 · 共 {cand.hits} 处 · 字号 {cand.size}pt
                        </div>
                      </div>
                      <span className={`apple-switch ${on ? 'on danger' : ''}`} />
                    </div>
                  </div>
                );
              })
            )}

            <div className="section-bar" style={{ marginTop: 4 }}>
              <span className="section-title">自定义关键词精准删除</span>
            </div>

            <form className="card" onSubmit={handleAddKw} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div className="apple-input-row">
                <input
                  className="apple-input"
                  placeholder="输入要清除的水印文字，回车添加…"
                  value={kwInput}
                  onChange={(e) => setKwInput(e.target.value)}
                />
                <button type="submit" className="btn btn-soft" disabled={!kwInput.trim()}>
                  <IconPlus size={14} />
                  添加
                </button>
              </div>
              <label
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={kwOnlyStyled}
                  onChange={(e) => setKwOnlyStyled(e.target.checked)}
                />
                仅匹配浅色或斜排文字（避免误删正文同词）
              </label>

              {customKeywords.length > 0 && (
                <div className="chip-list" style={{ marginTop: 2 }}>
                  {customKeywords.map((kw) => (
                    <span key={kw.id} className="rule-chip">
                      <span>
                        {kw.text}
                        {typeof kw.hits === 'number' ? ` (${kw.hits}处)` : ''}
                      </span>
                      <button type="button" onClick={() => onRemoveKeyword(kw.id)}>
                        <IconClose size={12} />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </form>
          </>
        )}

        {/* ================= TAB 3: 白块遮挡 ================= */}
        {activeTab === 'masks' && (
          <>
            <div className="section-bar">
              <span className="section-title">白块遮挡列表（{whiteMasks.length}）</span>
              <div className="section-actions">
                <button
                  className="link-btn"
                  onClick={() => onAddQuickMask('header')}
                  title="在页面顶部快速放一个页眉白块"
                >
                  + 页眉白块
                </button>
                <button
                  className="link-btn"
                  onClick={() => onAddQuickMask('footer')}
                  title="在页面底部快速放一个页脚白块"
                >
                  + 页脚白块
                </button>
              </div>
            </div>

            {whiteMasks.length === 0 ? (
              <div className="empty-note">
                在左侧 PDF 页面上直接<strong>按住鼠标拖拽</strong>即可画出白块，
                <br />
                或点击上方快捷按钮添加页眉 / 页脚白块。
              </div>
            ) : (
              whiteMasks.map((mask, idx) => {
                const isSelected = mask.id === selectedMaskId;
                return (
                  <div
                    key={mask.id}
                    className={`card ${isSelected ? 'selected-accent' : ''}`}
                    onClick={() => onSelectMask(mask.id)}
                  >
                    <div className="mask-item-header">
                      <span className="group-title">白块 #{idx + 1}</span>
                      <button
                        className="btn btn-ghost btn-icon"
                        style={{ color: 'var(--danger)' }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteMask(mask.id);
                        }}
                        title="删除此白块"
                      >
                        <IconTrash size={14} />
                      </button>
                    </div>

                    <div className="mask-controls" onClick={(e) => e.stopPropagation()}>
                      <div className="control-row">
                        <span>应用范围</span>
                        <select
                          className="apple-select"
                          value={mask.scope}
                          onChange={(e) => onUpdateMask(mask.id, { scope: e.target.value }, true)}
                        >
                          <option value="all">全部页面</option>
                          <option value="except_first">除首页外全部</option>
                          <option value="current">仅第 {mask.current_page} 页</option>
                          <option value="odd">仅奇数页</option>
                          <option value="even">仅偶数页</option>
                          <option value="custom">自定义页码…</option>
                        </select>
                      </div>

                      {mask.scope === 'custom' && (
                        <div className="control-row">
                          <span>页码</span>
                          <input
                            className="apple-input"
                            placeholder="例如 2-15 或 1,3,5"
                            value={mask.custom_pages || ''}
                            onChange={(e) =>
                              onUpdateMask(mask.id, { custom_pages: e.target.value }, true)
                            }
                          />
                        </div>
                      )}

                      <div className="control-row">
                        <span>处理方式</span>
                        <select
                          className="apple-select"
                          value={mask.mode}
                          onChange={(e) => onUpdateMask(mask.id, { mode: e.target.value }, true)}
                        >
                          <option value="redact">彻底擦除并填白（推荐）</option>
                          <option value="cover">仅纯白矩形覆盖</option>
                        </select>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </div>

      <div className="inspector-footer">
        <span className="summary-text">
          当前生效：<strong>{counts.total}</strong> 项清理规则
        </span>
        {counts.total > 0 && (
          <button className="link-btn muted" onClick={onResetAll}>
            重置全部
          </button>
        )}
      </div>
    </aside>
  );
}
