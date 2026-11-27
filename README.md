<p align="center">
  <img src="assets/icon.png" width="112" height="112" alt="PDF 水印清洗专家图标" />
</p>

<h1 align="center">PDF 水印清洗专家</h1>

<p align="center">
  一款简朴苹果风格的通用无损 PDF 水印清洗桌面工具。<br/>
  支持图片水印智能聚类消除、标准水印对象与文字原页直点无损清除、多页白块涂白遮挡，以及滑动/并排原图对比与批量清洗。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Electron-35-47848F?style=flat-square" alt="Electron" />
  <img src="https://img.shields.io/badge/React-18-61DAFB?style=flat-square" alt="React" />
  <img src="https://img.shields.io/badge/Python-PyMuPDF%20%2B%20FastAPI-0071E3?style=flat-square" alt="Python" />
  <img src="https://img.shields.io/badge/License-MIT-28A745?style=flat-square" alt="MIT License" />
</p>

---

## 核心特性

### 1. 图片水印无损清理
- **智能视觉相似度分组**：双通道特征聚类（兼容透明拍平叠字的水印图块），将平铺重复的上百张图片水印一键归组，同时自动保护正文插图。
- **原页直点 & 展开微调**：既可直接在左侧 PDF 页面点击任意图片选中整组，也可在右侧展开单张缩略图逐张微调。
- **手术级内容流真删图**：直接摘除 PDF 内容流中的 `/<ImageName> Do` 指令并清理资源引用，不留黑块、不重绘正文、不损画质。

### 2. 对象与文字水印无损清理
- **标准 PDF 水印对象识别**：自动检测并无损清理 `/Watermark` Form XObject、`/Artifact /Subtype /Watermark` Marked Content、水印/印章注释、水印 OCG 图层、标准页眉/页脚 Artifact，以及跨页重复矢量 Form XObject。
- **可疑文字识别与自定义关键词**：自动发现倾斜、浅色、跨页重复文字，支持自定义关键词与「仅匹配浅色或斜排」防误删选项，采用透明无白框 Redaction 精确擦除，100% 保留原生可选文字与矢量数学公式。
- **原页面直接点选消除**：在「对象/文字」模式下，直接点击 PDF 页面上的任意水印、文字、页眉或页脚，即可在整份文档中无损消除或再次点击恢复。

### 3. 多页白块遮挡（涂白擦除 / 纯白覆盖）
- **可视化拖拽绘制**：在页面上按住鼠标直接画框，支持多白块叠加、移动、8 方向圆点精细缩放，以及「+ 页眉白块 / + 页脚白块」一键快捷放置。
- **灵活页码范围**：支持「全部页面」「除首页外全部」「仅当前页」「奇数页」「偶数页」「自定义页码（如 `2-15, 18`）」。
- **彻底擦除不透字**：默认采用 PDF Redaction 彻底擦除底层文字/图形/像素并填白，确保导出后复制文字或 PDF 转 Word 时不会透出被遮盖的广告字样；亦支持切换为「仅纯白矩形覆盖」。

### 4. 顺手预览、原图对比与批量处理
- **双视图滚轮翻页**：支持「连续滚动翻页」与「单页显示（滚轮自动翻页）」一键切换，内置按页懒加载与前后端双层 LRU 缓存；支持 `Ctrl + 滚轮` 缩放与点击页码直达。
- **滑动 / 并排原图对比**：开启「原图对比」自动隐藏所有编辑框与白块边框，提供「左右滑动卷帘对比」与「左右并排对照」两种模式；普通编辑态下按住 `空格键` 也可零延迟闪看纯净原图。
- **清洗预设与批量应用**：可将当前组合规则（含图片视觉特征指纹、标准水印开关、文字规则、白块区域）保存为本地预设，并一键批量无损清洗多份同类 PDF。
- **安全就地导出**：默认在原 PDF 同目录生成 `原文件名_去水印.pdf`（重名自动递增编号，绝不覆盖原文件），也支持「另存为…」。

---

## 技术架构

```text
PDF 水印清洗专家
├── electron/          # Electron 主进程（静默拉起本地引擎、父进程守护、原生弹窗、预设存储）
├── src/               # React 18 + Vite 简朴苹果风前端界面与按页缓存渲染器
├── engine/            # Python 无损 PDF 分析与清洗引擎（PyMuPDF + FastAPI + Uvicorn）
└── assets/            # 应用图标资产
```

---

## 快速开始

### 环境要求
- **Node.js** 18+
- **Python** 3.10+

### 1. 克隆仓库并安装依赖

```bash
git clone https://github.com/LOUIS798000/pdf-watermark-cleaner.git
cd pdf-watermark-cleaner

# 安装前端与 Electron 依赖
npm install

# 安装本地 Python PDF 引擎依赖
pip install -r requirements.txt
```

### 2. 构建前端并启动应用

```bash
# 构建渲染层静态资源
npm run build:renderer

# 启动桌面应用
npm start
```

Windows 用户完成上述安装与构建后，也可直接双击根目录的 `启动PDF水印清洗专家.vbs` 静默启动。

---

## 常用快捷键

| 快捷键 | 功能说明 |
| --- | --- |
| `Ctrl + O` | 打开本地 PDF 文件 |
| `Ctrl + S` | 快速无损导出至原文件同目录 |
| `←` / `→` / `PageUp` / `PageDown` | 上一页 / 下一页 |
| `Ctrl + 滚轮` | 缩放页面视图 |
| 按住 `Space`（空格） | 编辑态下临时隐藏白块与标记，零延迟闪看原图 |
| `Esc` | 退出滑动 / 并排原图对比模式 |
| `Delete` / `Backspace` | 删除白块模式下当前选中的白块 |

---

## 开源协议

本项目基于 [MIT License](LICENSE) 开源。
