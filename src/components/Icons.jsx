import React from 'react';

const base = (size = 16, extra = {}) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.7,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  style: { flexShrink: 0, ...extra },
});

export const IconDocument = ({ size = 16 }) => (
  <svg {...base(size)}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="8" y1="13" x2="16" y2="13" />
    <line x1="8" y1="17" x2="13" y2="17" />
  </svg>
);

export const IconFolderOpen = ({ size = 16 }) => (
  <svg {...base(size)}>
    <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
  </svg>
);

export const IconImage = ({ size = 15 }) => (
  <svg {...base(size)}>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <circle cx="8.5" cy="8.5" r="1.5" />
    <polyline points="21 15 16 10 5 21" />
  </svg>
);

export const IconSparkles = ({ size = 15 }) => (
  <svg {...base(size)}>
    <path d="M12 3l1.8 4.2L18 9l-4.2 1.8L12 15l-1.8-4.2L6 9l4.2-1.8L12 3z" />
    <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
  </svg>
);

export const IconMask = ({ size = 15 }) => (
  <svg {...base(size)}>
    <rect x="3" y="5" width="18" height="14" rx="2.5" strokeDasharray="3 2.5" />
    <rect x="7" y="9" width="10" height="6" rx="1" fill="currentColor" fillOpacity="0.16" />
  </svg>
);

export const IconChevronLeft = ({ size = 16 }) => (
  <svg {...base(size)}>
    <polyline points="15 18 9 12 15 6" />
  </svg>
);

export const IconChevronRight = ({ size = 16 }) => (
  <svg {...base(size)}>
    <polyline points="9 18 15 12 9 6" />
  </svg>
);

export const IconChevronDown = ({ size = 14 }) => (
  <svg {...base(size)}>
    <polyline points="6 9 12 15 18 9" />
  </svg>
);

export const IconZoomIn = ({ size = 15 }) => (
  <svg {...base(size)}>
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
    <line x1="11" y1="8" x2="11" y2="14" />
    <line x1="8" y1="11" x2="14" y2="11" />
  </svg>
);

export const IconZoomOut = ({ size = 15 }) => (
  <svg {...base(size)}>
    <circle cx="11" cy="11" r="7" />
    <line x1="21" y1="21" x2="16.65" y2="16.65" />
    <line x1="8" y1="11" x2="14" y2="11" />
  </svg>
);

export const IconEye = ({ size = 15 }) => (
  <svg {...base(size)}>
    <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z" />
    <circle cx="12" cy="12" r="3" />
  </svg>
);

export const IconExport = ({ size = 15 }) => (
  <svg {...base(size)}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </svg>
);

export const IconLayers = ({ size = 15 }) => (
  <svg {...base(size)}>
    <polygon points="12 2 2 7 12 12 22 7 12 2" />
    <polyline points="2 12 12 17 22 12" />
    <polyline points="2 17 12 22 22 17" />
  </svg>
);

export const IconTrash = ({ size = 14 }) => (
  <svg {...base(size)}>
    <polyline points="3 6 5 6 21 6" />
    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    <path d="M10 11v6" />
    <path d="M14 11v6" />
  </svg>
);

export const IconPlus = ({ size = 15 }) => (
  <svg {...base(size)}>
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
);

export const IconCheck = ({ size = 14 }) => (
  <svg {...base(size)} strokeWidth={2.2}>
    <polyline points="20 6 9 17 4 12" />
  </svg>
);

export const IconClose = ({ size = 15 }) => (
  <svg {...base(size)}>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

export const IconUpload = ({ size = 34 }) => (
  <svg {...base(size)} strokeWidth={1.35}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <polyline points="9 14 12 11 15 14" />
    <line x1="12" y1="11" x2="12" y2="18" />
  </svg>
);

export const IconExternal = ({ size = 14 }) => (
  <svg {...base(size)}>
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
);

export const IconSinglePage = ({ size = 14 }) => (
  <svg {...base(size)}>
    <rect x="5" y="3" width="14" height="18" rx="2" />
    <line x1="9" y1="9" x2="15" y2="9" />
    <line x1="9" y1="13" x2="13" y2="13" />
  </svg>
);

export const IconContinuousPages = ({ size = 14 }) => (
  <svg {...base(size)}>
    <rect x="5" y="2.5" width="14" height="8.5" rx="1.8" />
    <rect x="5" y="13" width="14" height="8.5" rx="1.8" />
  </svg>
);

export const IconCompareSplit = ({ size = 14 }) => (
  <svg {...base(size)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <line x1="12" y1="2.5" x2="12" y2="21.5" />
    <polyline points="8.5 9.5 6 12 8.5 14.5" />
    <polyline points="15.5 9.5 18 12 15.5 14.5" />
  </svg>
);

export const IconCompareSide = ({ size = 14 }) => (
  <svg {...base(size)}>
    <rect x="2.5" y="4.5" width="8" height="15" rx="1.8" />
    <rect x="13.5" y="4.5" width="8" height="15" rx="1.8" />
  </svg>
);
