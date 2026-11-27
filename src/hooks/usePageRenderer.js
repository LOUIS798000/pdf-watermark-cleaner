import { useEffect, useMemo, useRef, useState } from 'react';

const MAX_CLEAN_CACHE = 36;
const MAX_ORIG_CACHE = 44;
const MAX_CONCURRENCY = 2;

function touchAndTrim(map, key, val, limit, protectedSet) {
  if (map.has(key)) {
    const old = map.get(key);
    map.delete(key);
    if (old && old !== val && !protectedSet.has(old)) {
      URL.revokeObjectURL(old);
    }
  }
  map.set(key, val);
  while (map.size > limit) {
    const firstKey = map.keys().next().value;
    const url = map.get(firstKey);
    map.delete(firstKey);
    if (url && !protectedSet.has(url)) {
      URL.revokeObjectURL(url);
    }
  }
}

/**
 * 按页异步渲染与缓存 Hook：
 * - 清洗后预览图与原图分离缓存，原图在文档未切换时永久复用，支持 0ms 切换与 60fps 卷帘对比
 * - 规则变更或缩放时保留旧图直到新图就绪，杜绝闪白
 * - 使用最新引用校验（而非简单取消回调），确保飞行中的原图/新图响应不会丢失
 */
export default function usePageRenderer({
  engineUrl,
  docInfo,
  plan,
  planKey,
  dpi,
  cleanPages,
  origPages,
  primaryPageIndex,
}) {
  const [cleanUrls, setCleanUrls] = useState({});
  const [origUrls, setOrigUrls] = useState({});
  const [primaryLoading, setPrimaryLoading] = useState(false);

  const cleanCacheRef = useRef(new Map());
  const origCacheRef = useRef(new Map());
  const displayCleanRef = useRef({});
  const displayOrigRef = useRef({});
  const inFlightRef = useRef(new Set());
  const controllersRef = useRef(new Set());
  const mountedRef = useRef(true);

  const docPath = docInfo?.path || '';
  const pageCount = docInfo?.page_count || 0;

  const latestRef = useRef({ docPath, planKey, dpi, primaryPageIndex, cleanSet: new Set(), origSet: new Set() });
  const planRef = useRef(plan);
  planRef.current = plan;
  const prevDocPathRef = useRef('');

  const cleanPagesSig = cleanPages.join(',');
  const origPagesSig = origPages.join(',');

  const cleanList = useMemo(
    () =>
      cleanPagesSig
        ? cleanPagesSig
            .split(',')
            .map((s) => parseInt(s, 10))
            .filter((n) => !Number.isNaN(n) && n >= 0 && n < pageCount)
        : [],
    [cleanPagesSig, pageCount]
  );

  const origList = useMemo(
    () =>
      origPagesSig
        ? origPagesSig
            .split(',')
            .map((s) => parseInt(s, 10))
            .filter((n) => !Number.isNaN(n) && n >= 0 && n < pageCount)
        : [],
    [origPagesSig, pageCount]
  );

  latestRef.current = {
    docPath,
    planKey,
    dpi,
    primaryPageIndex,
    cleanSet: new Set(cleanList),
    origSet: new Set(origList),
  };

  // 文档切换时彻底回收旧文档的 ObjectURL
  useEffect(() => {
    if (prevDocPathRef.current && prevDocPathRef.current !== docPath) {
      for (const ctrl of controllersRef.current) ctrl.abort();
      controllersRef.current.clear();
      inFlightRef.current.clear();
      for (const url of cleanCacheRef.current.values()) URL.revokeObjectURL(url);
      for (const url of origCacheRef.current.values()) URL.revokeObjectURL(url);
      cleanCacheRef.current.clear();
      origCacheRef.current.clear();
      displayCleanRef.current = {};
      displayOrigRef.current = {};
      setCleanUrls({});
      setOrigUrls({});
    }
    prevDocPathRef.current = docPath;
  }, [docPath]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const ctrl of controllersRef.current) ctrl.abort();
      controllersRef.current.clear();
      for (const url of cleanCacheRef.current.values()) URL.revokeObjectURL(url);
      for (const url of origCacheRef.current.values()) URL.revokeObjectURL(url);
      cleanCacheRef.current.clear();
      origCacheRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!engineUrl || !docPath || pageCount <= 0) {
      setPrimaryLoading(false);
      return;
    }

    let queueStopped = false;
    const planSnapshot = planRef.current;

    const cleanKeyOf = (pIdx, pk = planKey, d = dpi, dp = docPath) => `${dp}|${pk}|${d}|${pIdx}`;
    const origKeyOf = (pIdx, d = dpi, dp = docPath) => `${dp}|ORIG|${d}|${pIdx}`;

    const refreshPrimaryLoading = () => {
      if (!mountedRef.current) return;
      const cur = latestRef.current;
      const needClean = cur.cleanSet.has(cur.primaryPageIndex) && !cleanCacheRef.current.has(cleanKeyOf(cur.primaryPageIndex, cur.planKey, cur.dpi, cur.docPath));
      const needOrig = cur.origSet.has(cur.primaryPageIndex) && !origCacheRef.current.has(origKeyOf(cur.primaryPageIndex, cur.dpi, cur.docPath));
      setPrimaryLoading(needClean || needOrig);
    };

    // 将已命中缓存的页面立刻同步到当前显示态
    let cleanChanged = false;
    const nextClean = { ...displayCleanRef.current };
    for (const pIdx of cleanList) {
      const hit = cleanCacheRef.current.get(cleanKeyOf(pIdx));
      if (hit && nextClean[pIdx] !== hit) {
        nextClean[pIdx] = hit;
        cleanChanged = true;
      }
    }
    if (cleanChanged) {
      displayCleanRef.current = nextClean;
      setCleanUrls(nextClean);
    }

    let origChanged = false;
    const nextOrig = { ...displayOrigRef.current };
    for (const pIdx of origList) {
      const hit = origCacheRef.current.get(origKeyOf(pIdx));
      if (hit && nextOrig[pIdx] !== hit) {
        nextOrig[pIdx] = hit;
        origChanged = true;
      }
    }
    if (origChanged) {
      displayOrigRef.current = nextOrig;
      setOrigUrls(nextOrig);
    }

    refreshPrimaryLoading();

    // 整理待请求的队列（主页面清洗图 -> 主页面原图 -> 其余可见清洗图 -> 其余原图）
    const queue = [];
    const seenTask = new Set();

    const enqueue = (kind, pIdx) => {
      const key = kind === 'clean' ? cleanKeyOf(pIdx) : origKeyOf(pIdx);
      const cache = kind === 'clean' ? cleanCacheRef.current : origCacheRef.current;
      if (cache.has(key) || inFlightRef.current.has(key) || seenTask.has(key)) return;
      seenTask.add(key);
      queue.push({ kind, pIdx, key, reqDocPath: docPath, reqPlanKey: planKey, reqDpi: dpi });
    };

    if (cleanList.includes(primaryPageIndex)) enqueue('clean', primaryPageIndex);
    if (origList.includes(primaryPageIndex)) enqueue('orig', primaryPageIndex);
    for (const pIdx of cleanList) enqueue('clean', pIdx);
    for (const pIdx of origList) enqueue('orig', pIdx);

    if (queue.length === 0) return;

    const timer = setTimeout(() => {
      if (queueStopped) return;

      let cursor = 0;
      let active = 0;

      const pump = () => {
        while (!queueStopped && active < MAX_CONCURRENCY && cursor < queue.length) {
          const task = queue[cursor++];
          if (inFlightRef.current.has(task.key)) continue;
          inFlightRef.current.add(task.key);
          active += 1;

          const ctrl = new AbortController();
          controllersRef.current.add(ctrl);

          fetch(`${engineUrl}/api/preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: ctrl.signal,
            body: JSON.stringify({
              path: task.reqDocPath,
              page_index: task.pIdx,
              dpi: task.reqDpi,
              show_original: task.kind === 'orig',
              plan: task.kind === 'orig' ? null : planSnapshot,
            }),
          })
            .then((resp) => (resp.ok ? resp.blob() : null))
            .then((blob) => {
              if (!blob || !mountedRef.current) return;
              const cur = latestRef.current;
              if (cur.docPath !== task.reqDocPath) return;

              const url = URL.createObjectURL(blob);
              const protectedUrls = new Set([
                ...Object.values(displayCleanRef.current),
                ...Object.values(displayOrigRef.current),
              ]);

              if (task.kind === 'clean') {
                touchAndTrim(cleanCacheRef.current, task.key, url, MAX_CLEAN_CACHE, protectedUrls);
                if (cur.planKey === task.reqPlanKey && cur.dpi === task.reqDpi) {
                  const updated = { ...displayCleanRef.current, [task.pIdx]: url };
                  displayCleanRef.current = updated;
                  setCleanUrls(updated);
                }
              } else {
                touchAndTrim(origCacheRef.current, task.key, url, MAX_ORIG_CACHE, protectedUrls);
                if (cur.dpi === task.reqDpi) {
                  const updated = { ...displayOrigRef.current, [task.pIdx]: url };
                  displayOrigRef.current = updated;
                  setOrigUrls(updated);
                }
              }
            })
            .catch((err) => {
              if (err?.name !== 'AbortError') {
                console.error('预览渲染失败:', err);
              }
            })
            .finally(() => {
              inFlightRef.current.delete(task.key);
              controllersRef.current.delete(ctrl);
              active -= 1;
              refreshPrimaryLoading();
              pump();
            });
        }
      };

      pump();
    }, 45);

    return () => {
      queueStopped = true;
      clearTimeout(timer);
    };
  }, [engineUrl, docPath, pageCount, planKey, dpi, cleanList, origList, primaryPageIndex]);

  return {
    cleanUrls,
    origUrls,
    primaryLoading,
  };
}
