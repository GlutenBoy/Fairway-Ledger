import type {
  CourseTemplate,
  FairwayResult,
  GolfRound,
  GolfRoundPayload,
  HoleCount,
  HoleRecord,
} from '../types/golf.ts';
import { computeAutoGir } from './golfStats.ts';

export interface ParsedGarminResult {
  rounds: GolfRoundPayload[];
  warnings: string[];
}

export function extractGarminScorecardId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  if (/^[a-zA-Z0-9-]{4,64}$/.test(trimmed)) {
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.hostname !== 'connect.garmin.com') return null;

    const match = parsed.pathname.match(
      /\/(?:app|modern(?:\/golf)?)\/scorecards?\/([a-zA-Z0-9-]{4,64})/i,
    );
    if (match?.[1]) return match[1];

    const qp = parsed.searchParams.get('scorecard-ids') ?? parsed.searchParams.get('scorecardId');
    if (qp && /^[a-zA-Z0-9-]{4,64}$/.test(qp)) return qp;
  } catch {
    return null;
  }

  return null;
}

export function buildGarminDirectUrls(scorecardId: string): {
  gcApiUrl: string;
  modernProxyUrl: string;
  summaryUrl: string;
} {
  const safeId = encodeURIComponent(scorecardId);
  return {
    modernProxyUrl: `https://connect.garmin.com/modern/proxy/gcs-golfcommunity/api/v2/scorecard/detail?scorecard-ids=${safeId}&include-longest-shot-distance=true`,
    gcApiUrl: `https://connect.garmin.com/gc-api/gcs-golfcommunity/api/v2/scorecard/detail?scorecard-ids=${safeId}&include-longest-shot-distance=true`,
    summaryUrl:
      'https://connect.garmin.com/modern/proxy/gcs-golfcommunity/api/v2/scorecard/summary?per-page=25&user-locale=en',
  };
}

export function buildGarminConsoleSnippet(scorecardId?: string | null): string {
  const idLiteral = scorecardId ? JSON.stringify(scorecardId.replace(/[^a-zA-Z0-9-]/g, '')) : 'null';
  return `(async () => {
  if (!location.hostname.endsWith('garmin.com')) {
    console.error('Run this script inside your logged-in connect.garmin.com browser tab.');
    return;
  }

  const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
  let token = '';
  try {
    const raw = localStorage.getItem('token');
    if (raw) token = JSON.parse(raw).access_token || '';
  } catch {}

  const backends = (window.DI_BACKENDS && typeof window.DI_BACKENDS === 'object') ? window.DI_BACKENDS : {};
  const headerVariants = [
    {
      'Accept': 'application/json, text/plain, */*',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    },
  ];
  if (token) {
    headerVariants.push({
      'Accept': 'application/json, text/plain, */*',
      'Authorization': 'Bearer ' + token,
      'DI-Backend': backends.golf || 'golf.garmin.com',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    });
    headerVariants.push({
      'Accept': 'application/json, text/plain, */*',
      'Authorization': 'Bearer ' + token,
      'DI-Backend': backends.gcapi || 'connectapi.garmin.com',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    });
  }

  const pathMatch = location.pathname.match(/\\/scorecards?\\/([a-zA-Z0-9-]+)/i);
  const targetId = ${idLiteral} || (pathMatch ? pathMatch[1] : null);

  const perfUrls = performance
    .getEntriesByType('resource')
    .map((e) => e.name)
    .filter((u) => u.includes('connect.garmin.com') && /scorecard/i.test(u) && !/\\.(js|css|png|svg|woff2?)(\\?|$)/i.test(u));

  const prefixes = [
    '/golf-api/gcs-golfcommunity/api/v2/scorecard',
    '/gc-api/gcs-golfcommunity/api/v2/scorecard',
    '/golf-api/api/v2/scorecard',
    '/gcs-api/gcs-golfcommunity/api/v2/scorecard',
    '/modern/proxy/gcs-golfcommunity/api/v2/scorecard',
  ];

  const candidateUrls = [...new Set([
    ...perfUrls.filter((u) => /detail/i.test(u)),
    ...(targetId
      ? prefixes.flatMap((p) => [
          p + '/detail?scorecard-ids=' + encodeURIComponent(targetId) + '&include-longest-shot-distance=true',
          p + '/detail?scorecard-ids=' + encodeURIComponent(targetId),
        ])
      : []),
    ...perfUrls,
  ])];

  const hasScorecardData = (d) => Boolean(
    d && (
      (Array.isArray(d.scorecardDetails) && d.scorecardDetails.length > 0) ||
      (Array.isArray(d.scorecardSummaries) && d.scorecardSummaries.length > 0) ||
      (Array.isArray(d.summaries) && d.summaries.length > 0) ||
      d.scorecard ||
      Array.isArray(d.holes) ||
      typeof d.strokes === 'number'
    )
  );

  const failures = [];
  const tryFetchJson = async (url, requireData = true) => {
    for (const headers of headerVariants) {
      try {
        const res = await fetch(url, { credentials: 'include', headers });
        if (!res.ok) {
          failures.push(res.status + ' ' + url);
          continue;
        }
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('json')) {
          failures.push('non-json ' + url);
          continue;
        }
        const parsed = await res.json();
        if (!requireData || hasScorecardData(parsed)) return parsed;
      } catch {}
    }
    return null;
  };

  let data = null;
  for (const url of candidateUrls) {
    data = await tryFetchJson(url, true);
    if (data) break;
  }

  if (!data && !targetId) {
    for (const p of prefixes) {
      const sumData = await tryFetchJson(p + '/summary?per-page=25&user-locale=en', true);
      const list = sumData && (sumData.scorecardSummaries || sumData.summaries || []);
      const ids = Array.isArray(list) ? list.map((s) => s.id || s.scorecardId).filter(Boolean).slice(0, 25) : [];
      if (ids.length) {
        data = await tryFetchJson(p + '/detail?scorecard-ids=' + ids.join(',') + '&include-longest-shot-distance=true', true) || sumData;
        if (data) break;
      }
    }
  }

  if (!data) {
    console.error('Could not fetch scorecard from Garmin session. Ensure you are logged in on connect.garmin.com.', failures.slice(0, 6));
    return;
  }

  // Enrich course names / snapshots if Garmin omitted them from the detail payload
  try {
    const items = Array.isArray(data)
      ? data
      : Array.isArray(data.scorecardDetails)
        ? data.scorecardDetails
        : Array.isArray(data.scorecards)
          ? data.scorecards
          : [data];

    const getName = (it) => {
      const sc = (it && it.scorecard) || it || {};
      const cs = (it && (it.courseSnapshot || it.course)) || {};
      return sc.courseName || cs.name || cs.courseName || it?.courseName || it?.scorecardSummary?.courseName || '';
    };

    const topSnapshots = new Map();
    const indexSnap = (s) => {
      if (!s || typeof s !== 'object') return;
      for (const k of [s.courseSnapshotId, s.id, s.courseGlobalId]) {
        if (k !== undefined && k !== null) topSnapshots.set(String(k), s);
      }
    };
    if (Array.isArray(data.courseSnapshots)) data.courseSnapshots.forEach(indexSnap);
    else if (data.courseSnapshots && typeof data.courseSnapshots === 'object') Object.values(data.courseSnapshots).forEach(indexSnap);

    const needsCourseInfo = items.some((it) => {
      if (getName(it)) return false;
      const sc = (it && it.scorecard) || it || {};
      const sid = sc.courseSnapshotId || sc.courseGlobalId;
      return !sid || !topSnapshots.has(String(sid));
    });

    if (needsCourseInfo) {
      const extraPerfUrls = performance
        .getEntriesByType('resource')
        .map((e) => e.name)
        .filter((u) => u.includes('connect.garmin.com') && /course|snapshot|summary/i.test(u) && !/\\.(js|css|png|svg|woff2?)(\\?|$)/i.test(u));

      const summaryMap = new Map();
      const summaryCandidates = [
        ...extraPerfUrls.filter((u) => /summary/i.test(u)),
        ...prefixes.map((p) => p + '/summary?per-page=50&user-locale=en'),
      ];
      for (const sUrl of [...new Set(summaryCandidates)]) {
        const sData = await tryFetchJson(sUrl, false);
        const list = sData && (sData.scorecardSummaries || sData.summaries || (Array.isArray(sData) ? sData : null));
        if (Array.isArray(list) && list.length) {
          for (const s of list) {
            const sid = s && (s.id || s.scorecardId);
            if (sid !== undefined && sid !== null) summaryMap.set(String(sid), s);
          }
          break;
        }
      }

      const snapCandidates = extraPerfUrls.filter((u) => /course|snapshot/i.test(u));
      for (const cUrl of [...new Set(snapCandidates)]) {
        const cData = await tryFetchJson(cUrl, false);
        if (cData) {
          if (Array.isArray(cData)) cData.forEach(indexSnap);
          else if (Array.isArray(cData.courseSnapshots)) cData.courseSnapshots.forEach(indexSnap);
          else indexSnap(cData);
        }
      }

      for (const it of items) {
        if (!it || typeof it !== 'object') continue;
        const sc = (it.scorecard && typeof it.scorecard === 'object') ? it.scorecard : it;
        const scId = sc.id ?? sc.scorecardId ?? it.id;
        const sumMatch = scId !== undefined && scId !== null ? summaryMap.get(String(scId)) : null;
        if (sumMatch && sumMatch !== it && !it.scorecardSummary) it.scorecardSummary = { ...sumMatch };

        const snapId = sc.courseSnapshotId ?? sc.courseGlobalId;
        if (snapId !== undefined && snapId !== null && !it.courseSnapshot) {
          if (!topSnapshots.has(String(snapId))) {
            const cPrefixes = [
              '/golf-api/gcs-golfcommunity/api/v2/course',
              '/gc-api/gcs-golfcommunity/api/v2/course',
              '/gcs-api/gcs-golfcommunity/api/v2/course',
              '/modern/proxy/gcs-golfcommunity/api/v2/course',
            ];
            for (const cp of cPrefixes) {
              const fetchedSnap = await tryFetchJson(cp + '/snapshot/' + encodeURIComponent(String(snapId)), false)
                || await tryFetchJson(cp + '/' + encodeURIComponent(String(snapId)), false);
              if (fetchedSnap && (fetchedSnap.name || fetchedSnap.courseName || fetchedSnap.holePars)) {
                topSnapshots.set(String(snapId), fetchedSnap);
                indexSnap(fetchedSnap);
                break;
              }
            }
          }
          const matchedSnap = topSnapshots.get(String(snapId));
          if (matchedSnap && matchedSnap !== it) it.courseSnapshot = { ...matchedSnap };
        }

        if (!getName(it) && targetId && items.length === 1) {
          const domCand = Array.from(document.querySelectorAll('h1, h2, [class*="courseName" i], [class*="CourseName" i], [data-testid*="course" i]'))
            .map((el) => (el.textContent || '').trim())
            .find((txt) => txt.length > 2 && txt.length < 90 && !/^(garmin|connect|scorecard|golf|overview|stats)$/i.test(txt));
          if (domCand) it.courseName = domCand;
        }
      }
    }
  } catch {}

  const decycle = (val, stack = new WeakSet()) => {
    if (!val || typeof val !== 'object') return val;
    if (stack.has(val)) return undefined;
    stack.add(val);
    let out;
    if (Array.isArray(val)) {
      out = val.map((v) => decycle(v, stack)).filter((v) => v !== undefined);
    } else {
      out = {};
      for (const [k, v] of Object.entries(val)) {
        const clean = decycle(v, stack);
        if (clean !== undefined) out[k] = clean;
      }
    }
    stack.delete(val);
    return out;
  };

  const json = JSON.stringify(decycle(data), null, 2);
  window.__garminScorecardJson = json;
  console.log(json);

  const oldBar = document.getElementById('fairway-ledger-bar');
  if (oldBar) oldBar.remove();

  const bar = document.createElement('div');
  bar.id = 'fairway-ledger-bar';
  Object.assign(bar.style, {
    position: 'fixed',
    top: '16px',
    right: '16px',
    zIndex: '2147483647',
    background: '#081C15',
    color: '#E6ECE9',
    border: '1px solid #F5C451',
    borderRadius: '12px',
    padding: '12px 14px',
    boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: '13px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
  });

  const label = document.createElement('span');
  label.textContent = 'Garmin Scorecard Ready';
  Object.assign(label.style, { color: '#F5C451', fontWeight: '600' });

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy JSON to Clipboard';
  Object.assign(copyBtn.style, {
    background: '#F5C451',
    color: '#081C15',
    border: 'none',
    borderRadius: '8px',
    padding: '7px 12px',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer',
  });
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(json);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = json;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    copyBtn.textContent = 'Copied! Paste in Fairway Ledger';
    setTimeout(() => bar.remove(), 3000);
  };

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.textContent = 'Download .json';
  Object.assign(dlBtn.style, {
    background: '#123528',
    color: '#E6ECE9',
    border: '1px solid #1F4A38',
    borderRadius: '8px',
    padding: '7px 10px',
    fontWeight: '500',
    fontSize: '12px',
    cursor: 'pointer',
  });
  dlBtn.onclick = () => {
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'garmin-scorecard-' + (targetId || 'export') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'x';
  Object.assign(closeBtn.style, {
    background: 'transparent',
    color: '#B4C4BC',
    border: 'none',
    fontSize: '14px',
    cursor: 'pointer',
    padding: '2px 6px',
  });
  closeBtn.onclick = () => bar.remove();

  bar.append(label, copyBtn, dlBtn, closeBtn);
  document.body.appendChild(bar);
  console.log('Scorecard fetched! Click "Copy JSON to Clipboard" (or "Download .json") in the top-right bar on the page, or run copy(__garminScorecardJson) here.');
})();`;
}

export function buildGarminBatchConsoleSnippet(): string {
  return `(async () => {
  if (!location.hostname.endsWith('garmin.com')) {
    console.error('Run this script inside your logged-in connect.garmin.com browser tab.');
    return;
  }

  const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') || '';
  let token = '';
  try {
    const raw = localStorage.getItem('token');
    if (raw) token = JSON.parse(raw).access_token || '';
  } catch {}

  const backends = (window.DI_BACKENDS && typeof window.DI_BACKENDS === 'object') ? window.DI_BACKENDS : {};
  const headerVariants = [
    {
      'Accept': 'application/json, text/plain, */*',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    },
  ];
  if (token) {
    headerVariants.push({
      'Accept': 'application/json, text/plain, */*',
      'Authorization': 'Bearer ' + token,
      'DI-Backend': backends.golf || 'golf.garmin.com',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    });
    headerVariants.push({
      'Accept': 'application/json, text/plain, */*',
      'Authorization': 'Bearer ' + token,
      'DI-Backend': backends.gcapi || 'connectapi.garmin.com',
      ...(csrf ? { 'Connect-Csrf-Token': csrf } : {}),
      'NK': 'NT',
    });
  }

  const oldBar = document.getElementById('fairway-ledger-bar');
  if (oldBar) oldBar.remove();

  const bar = document.createElement('div');
  bar.id = 'fairway-ledger-bar';
  Object.assign(bar.style, {
    position: 'fixed',
    top: '16px',
    right: '16px',
    zIndex: '2147483647',
    background: '#081C15',
    color: '#E6ECE9',
    border: '1px solid #F5C451',
    borderRadius: '12px',
    padding: '12px 14px',
    boxShadow: '0 12px 32px rgba(0,0,0,0.45)',
    fontFamily: 'system-ui, -apple-system, sans-serif',
    fontSize: '13px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flexWrap: 'wrap',
    maxWidth: '92vw',
  });

  const label = document.createElement('span');
  label.textContent = 'Fairway Ledger: Discovering Garmin rounds...';
  Object.assign(label.style, { color: '#F5C451', fontWeight: '600' });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.textContent = 'x';
  Object.assign(closeBtn.style, {
    background: 'transparent',
    color: '#B4C4BC',
    border: 'none',
    fontSize: '14px',
    cursor: 'pointer',
    padding: '2px 6px',
  });
  closeBtn.onclick = () => bar.remove();

  bar.append(label, closeBtn);
  document.body.appendChild(bar);

  const setStatus = (msg) => {
    label.textContent = msg;
  };

  const prefixes = [
    '/golf-api/gcs-golfcommunity/api/v2/scorecard',
    '/gc-api/gcs-golfcommunity/api/v2/scorecard',
    '/golf-api/api/v2/scorecard',
    '/gcs-api/gcs-golfcommunity/api/v2/scorecard',
    '/modern/proxy/gcs-golfcommunity/api/v2/scorecard',
  ];

  const coursePrefixes = [
    '/golf-api/gcs-golfcommunity/api/v2/course',
    '/gc-api/gcs-golfcommunity/api/v2/course',
    '/golf-api/api/v2/course',
    '/gcs-api/gcs-golfcommunity/api/v2/course',
    '/modern/proxy/gcs-golfcommunity/api/v2/course',
  ];

  let activePrefix = null;
  let activeCoursePrefix = null;
  let activeHeaders = headerVariants[0];

  const tryFetch = async (url, preferredHeaders) => {
    const ordered = preferredHeaders
      ? [preferredHeaders, ...headerVariants.filter((h) => h !== preferredHeaders)]
      : headerVariants;
    for (const headers of ordered) {
      try {
        const res = await fetch(url, { credentials: 'include', headers });
        if (!res.ok) continue;
        const ct = res.headers.get('content-type') || '';
        if (!ct.includes('json')) continue;
        const parsed = await res.json();
        return { parsed, headers };
      } catch {}
    }
    return null;
  };

  const extractSummaries = (d) => {
    if (!d) return [];
    if (Array.isArray(d)) return d;
    if (Array.isArray(d.scorecardSummaries)) return d.scorecardSummaries;
    if (Array.isArray(d.summaries)) return d.summaries;
    if (Array.isArray(d.scorecardDetails)) return d.scorecardDetails;
    return [];
  };

  let firstPageData = null;
  for (let i = 0; i < prefixes.length; i++) {
    const p = prefixes[i];
    const hit = await tryFetch(p + '/summary?per-page=10000&user-locale=en');
    if (hit && extractSummaries(hit.parsed).length > 0) {
      activePrefix = p;
      activeCoursePrefix = coursePrefixes[i];
      activeHeaders = hit.headers;
      firstPageData = hit.parsed;
      break;
    }
  }

  if (!activePrefix || !firstPageData) {
    setStatus('No Garmin rounds found (check login on connect.garmin.com).');
    console.error('Could not fetch Garmin scorecard summary list. Ensure you are logged in on connect.garmin.com.');
    return;
  }

  const allSummaries = [];
  const seenIds = new Set();
  const snapshotCache = new Map();

  const indexSnap = (s) => {
    if (!s || typeof s !== 'object') return;
    for (const k of [s.courseSnapshotId, s.id, s.courseGlobalId]) {
      if (k !== undefined && k !== null) snapshotCache.set(String(k), s);
    }
  };

  const ingestSummaryPage = (pageData) => {
    if (Array.isArray(pageData.courseSnapshots)) pageData.courseSnapshots.forEach(indexSnap);
    else if (pageData.courseSnapshots && typeof pageData.courseSnapshots === 'object') {
      Object.values(pageData.courseSnapshots).forEach(indexSnap);
    }
    const list = extractSummaries(pageData);
    let added = 0;
    for (const s of list) {
      if (!s || typeof s !== 'object') continue;
      const sc = s.scorecard && typeof s.scorecard === 'object' ? s.scorecard : s;
      const sid = sc.id ?? sc.scorecardId ?? s.id ?? s.scorecardId;
      if (sid === undefined || sid === null) continue;
      const key = String(sid);
      if (!seenIds.has(key)) {
        seenIds.add(key);
        allSummaries.push(s);
        added++;
      }
    }
    return { count: list.length, added };
  };

  const firstStats = ingestSummaryPage(firstPageData);

  // Paginate if Garmin capped the per-page response
  if (firstStats.count > 0 && (firstPageData.hasNextPage === true || firstStats.count === 20 || firstStats.count === 25 || firstStats.count === 50 || firstStats.count === 100)) {
    for (let page = 2; page <= 50; page++) {
      setStatus('Loading round index (page ' + page + ', ' + allSummaries.length + ' found)...');
      const nextHit = await tryFetch(activePrefix + '/summary?per-page=' + firstStats.count + '&page=' + page + '&user-locale=en', activeHeaders);
      if (!nextHit) break;
      const stats = ingestSummaryPage(nextHit.parsed);
      if (stats.added === 0) break;
    }
  }

  const allIds = Array.from(seenIds);
  const summaryById = new Map();
  for (const s of allSummaries) {
    const sc = s.scorecard && typeof s.scorecard === 'object' ? s.scorecard : s;
    const sid = sc.id ?? sc.scorecardId ?? s.id ?? s.scorecardId;
    if (sid !== undefined && sid !== null) summaryById.set(String(sid), s);
  }

  const detailById = new Map();
  const ingestDetailPayload = (pd) => {
    if (!pd || typeof pd !== 'object') return 0;
    if (Array.isArray(pd.courseSnapshots)) pd.courseSnapshots.forEach(indexSnap);
    else if (pd.courseSnapshots && typeof pd.courseSnapshots === 'object') Object.values(pd.courseSnapshots).forEach(indexSnap);
    const dList = Array.isArray(pd.scorecardDetails)
      ? pd.scorecardDetails
      : Array.isArray(pd.scorecards)
        ? pd.scorecards
        : Array.isArray(pd)
          ? pd
          : pd.scorecard
            ? [pd]
            : [];
    let added = 0;
    for (const item of dList) {
      if (!item || typeof item !== 'object') continue;
      const sc = item.scorecard && typeof item.scorecard === 'object' ? item.scorecard : item;
      const sid = sc.id ?? sc.scorecardId ?? item.id ?? item.scorecardId;
      if (sid !== undefined && sid !== null) {
        const key = String(sid);
        if (!detailById.has(key)) added++;
        detailById.set(key, item);
      }
    }
    return added;
  };

  // Garmin rejects comma-separated scorecard-ids; try repeated params first, then fall back to per-ID requests
  let supportsMultiParam = allIds.length > 1;
  const chunkSize = 10;
  if (supportsMultiParam) {
    for (let i = 0; i < allIds.length; i += chunkSize) {
      const chunk = allIds.slice(i, i + chunkSize);
      setStatus('Fetching scorecard details: ' + detailById.size + ' / ' + allIds.length + '...');
      const qs = chunk.map((id) => 'scorecard-ids=' + encodeURIComponent(id)).join('&');
      const detailHit = await tryFetch(
        activePrefix + '/detail?' + qs + '&include-longest-shot-distance=true',
        activeHeaders,
      );
      const added = detailHit && detailHit.parsed ? ingestDetailPayload(detailHit.parsed) : 0;
      if (i === 0 && added < chunk.length) {
        supportsMultiParam = false;
        break;
      }
    }
  }

  const missingDetailIds = allIds.filter((id) => !detailById.has(id));
  if (missingDetailIds.length > 0) {
    let cursor = 0;
    let processed = allIds.length - missingDetailIds.length;
    const concurrency = 4;
    const worker = async () => {
      while (cursor < missingDetailIds.length) {
        const id = missingDetailIds[cursor++];
        const enc = encodeURIComponent(id);
        const detailHit =
          (await tryFetch(activePrefix + '/detail?scorecard-ids=' + enc + '&include-longest-shot-distance=true', activeHeaders)) ||
          (await tryFetch(activePrefix + '/detail?scorecard-ids=' + enc, activeHeaders));
        if (detailHit && detailHit.parsed) {
          ingestDetailPayload(detailHit.parsed);
        }
        processed++;
        setStatus('Fetching full scorecards: ' + processed + ' / ' + allIds.length + ' (' + detailById.size + ' detailed)...');
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, missingDetailIds.length) }, worker));
  }

  try {
    // Build ordered list of shallow-cloned rounds, falling back to summary record if detail was unavailable
    const finalDetails = allIds
      .map((id) => {
        const raw = detailById.get(id) || summaryById.get(id);
        return raw && typeof raw === 'object' ? { ...raw } : null;
      })
      .filter(Boolean);

    // Fetch each unique missing course snapshot once
    const missingSnapIds = new Set();
    for (const item of finalDetails) {
      const sc = item.scorecard && typeof item.scorecard === 'object' ? item.scorecard : item;
      const snapId = sc.courseSnapshotId ?? sc.courseGlobalId ?? item.courseSnapshotId;
      if (snapId !== undefined && snapId !== null && !item.courseSnapshot && !snapshotCache.has(String(snapId))) {
        missingSnapIds.add(String(snapId));
      }
    }

    const snapList = Array.from(missingSnapIds);
    const orderedCoursePrefixes = [activeCoursePrefix, ...coursePrefixes.filter((cp) => cp !== activeCoursePrefix)].filter(Boolean);
    for (let i = 0; i < snapList.length; i++) {
      const snapId = snapList[i];
      setStatus('Resolving course names: ' + (i + 1) + ' / ' + snapList.length + '...');
      for (const cp of orderedCoursePrefixes) {
        const snapHit = await tryFetch(cp + '/snapshot/' + encodeURIComponent(snapId), activeHeaders)
          || await tryFetch(cp + '/' + encodeURIComponent(snapId), activeHeaders);
        const sd = snapHit && snapHit.parsed;
        if (sd && (sd.name || sd.courseName || sd.holePars)) {
          snapshotCache.set(String(snapId), sd);
          indexSnap(sd);
          break;
        }
      }
    }

    for (const item of finalDetails) {
      const sc = item.scorecard && typeof item.scorecard === 'object' ? item.scorecard : item;
      const sid = sc.id ?? sc.scorecardId ?? item.id ?? item.scorecardId;
      const sumMatch = sid !== undefined && sid !== null ? summaryById.get(String(sid)) : null;
      if (sumMatch && sumMatch !== item && !item.scorecardSummary && detailById.has(String(sid))) {
        item.scorecardSummary = { ...sumMatch };
      }
      const snapId = sc.courseSnapshotId ?? sc.courseGlobalId ?? item.courseSnapshotId;
      const snapMatch = snapId !== undefined && snapId !== null ? snapshotCache.get(String(snapId)) : null;
      if (snapMatch && snapMatch !== item && !item.courseSnapshot) {
        item.courseSnapshot = { ...snapMatch };
      }
    }

    const decycle = (val, stack = new WeakSet()) => {
      if (!val || typeof val !== 'object') return val;
      if (stack.has(val)) return undefined;
      stack.add(val);
      let out;
      if (Array.isArray(val)) {
        out = val.map((v) => decycle(v, stack)).filter((v) => v !== undefined);
      } else {
        out = {};
        for (const [k, v] of Object.entries(val)) {
          const clean = decycle(v, stack);
          if (clean !== undefined) out[k] = clean;
        }
      }
      stack.delete(val);
      return out;
    };

    const exportPayload = decycle({
      exportedAt: new Date().toISOString(),
      source: 'garmin-connect-batch',
      totalRounds: finalDetails.length,
      scorecardDetails: finalDetails,
      scorecardSummaries: allSummaries,
      courseSnapshots: Array.from(new Set(snapshotCache.values())),
    });

    const json = JSON.stringify(exportPayload, null, 2);
    window.__garminAllRoundsJson = json;
    console.log('Fairway Ledger batch export ready (' + finalDetails.length + ' rounds).');

    setStatus('All ' + finalDetails.length + ' Garmin Rounds Ready (' + detailById.size + ' full details)');

  const dlBtn = document.createElement('button');
  dlBtn.type = 'button';
  dlBtn.textContent = 'Download All Rounds (.json)';
  Object.assign(dlBtn.style, {
    background: '#F5C451',
    color: '#081C15',
    border: 'none',
    borderRadius: '8px',
    padding: '7px 12px',
    fontWeight: '600',
    fontSize: '12px',
    cursor: 'pointer',
  });
  dlBtn.onclick = () => {
    const blob = new Blob([json], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'garmin-all-rounds-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    dlBtn.textContent = 'Downloaded!';
  };

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.textContent = 'Copy All JSON';
  Object.assign(copyBtn.style, {
    background: '#123528',
    color: '#E6ECE9',
    border: '1px solid #1F4A38',
    borderRadius: '8px',
    padding: '7px 10px',
    fontWeight: '500',
    fontSize: '12px',
    cursor: 'pointer',
  });
  copyBtn.onclick = async () => {
    try {
      await navigator.clipboard.writeText(json);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = json;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    copyBtn.textContent = 'Copied!';
  };

    bar.insertBefore(dlBtn, closeBtn);
    bar.insertBefore(copyBtn, closeBtn);
  } catch (err) {
    setStatus('Export failed: ' + (err && err.message ? err.message : String(err)));
    console.error('Fairway Ledger batch export failed:', err);
  }
})();`;
}

function normalizeDate(raw: unknown): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    const ymd = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
    if (ymd?.[1]) return ymd[1];
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

function parseHoleParsArray(rawPars: unknown, expectedLen: number): Array<3 | 4 | 5> | null {
  if (typeof rawPars === 'string') {
    const digits = rawPars
      .replace(/[^345]/g, '')
      .split('')
      .map((ch) => Number(ch) as 3 | 4 | 5);
    if (digits.length >= expectedLen) return digits.slice(0, expectedLen);
  }
  if (Array.isArray(rawPars)) {
    const parsed = rawPars
      .map((v) => Number(v))
      .filter((n): n is 3 | 4 | 5 => n === 3 || n === 4 || n === 5);
    if (parsed.length >= expectedLen) return parsed.slice(0, expectedLen);
  }
  return null;
}

function mapFairway(raw: unknown, par: 3 | 4 | 5): FairwayResult {
  if (par === 3) return 'na';
  if (raw === true) return 'hit';
  if (typeof raw !== 'string') return 'na';
  const upper = raw.trim().toUpperCase();
  if (
    upper === 'HIT' ||
    upper === 'H' ||
    upper === 'F' ||
    upper === 'CENTER' ||
    upper === 'FAIRWAY' ||
    upper === 'HIT_FAIRWAY' ||
    upper === 'FAIRWAY_HIT' ||
    upper === 'ON_FAIRWAY'
  ) {
    return 'hit';
  }
  if (
    upper === 'LEFT' ||
    upper === 'L' ||
    upper === 'MISS_LEFT' ||
    upper === 'MISSED_LEFT' ||
    upper === 'LEFT_MISS' ||
    upper === 'LEFT_ROUGH' ||
    upper === 'ROUGH_LEFT'
  ) {
    return 'left';
  }
  if (
    upper === 'RIGHT' ||
    upper === 'R' ||
    upper === 'MISS_RIGHT' ||
    upper === 'MISSED_RIGHT' ||
    upper === 'RIGHT_MISS' ||
    upper === 'RIGHT_ROUGH' ||
    upper === 'ROUGH_RIGHT'
  ) {
    return 'right';
  }
  if (upper === 'SHORT' || upper === 'LONG' || upper === 'MISS_SHORT' || upper === 'MISS_LONG') {
    return 'left';
  }
  return 'na';
}

function toInt(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.round(val);
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

function toNum(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

interface GarminLookupContext {
  snapshotsById: Map<string, Record<string, unknown>>;
  summariesById: Map<string, Record<string, unknown>>;
}

function firstNonEmptyString(...values: unknown[]): string | null {
  for (const val of values) {
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function parseSingleGarminObject(
  item: Record<string, unknown>,
  warnings: string[],
  context?: GarminLookupContext,
): GolfRoundPayload | null {
  // Garmin detail objects often nest `scorecard` and `courseSnapshot`
  const scorecard =
    item.scorecard && typeof item.scorecard === 'object'
      ? (item.scorecard as Record<string, unknown>)
      : item;

  const scorecardId = scorecard.id ?? scorecard.scorecardId ?? item.id ?? item.scorecardId;
  const summaryObj =
    (item.scorecardSummary && typeof item.scorecardSummary === 'object'
      ? (item.scorecardSummary as Record<string, unknown>)
      : null) ??
    (item.summary && typeof item.summary === 'object'
      ? (item.summary as Record<string, unknown>)
      : null) ??
    (scorecardId !== undefined && scorecardId !== null
      ? context?.summariesById.get(String(scorecardId)) ?? null
      : null);

  const snapshotId =
    scorecard.courseSnapshotId ??
    scorecard.courseGlobalId ??
    item.courseSnapshotId ??
    item.courseGlobalId;

  const courseSnapshot =
    (item.courseSnapshot && typeof item.courseSnapshot === 'object'
      ? (item.courseSnapshot as Record<string, unknown>)
      : null) ??
    (item.course && typeof item.course === 'object'
      ? (item.course as Record<string, unknown>)
      : null) ??
    (scorecard.course && typeof scorecard.course === 'object'
      ? (scorecard.course as Record<string, unknown>)
      : null) ??
    (snapshotId !== undefined && snapshotId !== null
      ? context?.snapshotsById.get(String(snapshotId)) ?? null
      : null);

  const courseName =
    firstNonEmptyString(
      scorecard.courseName,
      scorecard.golfCourseName,
      (scorecard.course as Record<string, unknown> | undefined)?.name,
      (scorecard.course as Record<string, unknown> | undefined)?.courseName,
      courseSnapshot?.name,
      courseSnapshot?.courseName,
      courseSnapshot?.golfCourseName,
      courseSnapshot?.displayName,
      summaryObj?.courseName,
      summaryObj?.name,
      item.courseName,
      item.golfCourseName,
      (item.course as Record<string, unknown> | undefined)?.name,
      (item.course as Record<string, unknown> | undefined)?.courseName,
    ) ?? 'Garmin Imported Course';

  const formatGarminTeeName = (raw: string): string => {
    const cleaned = raw.trim().replace(/[_]+/g, ' ').replace(/\s+/g, ' ');
    if (!cleaned) return 'White';
    // Convert ALL CAPS enum values like "BLUE" or "CHAMPIONSHIP" into Title Case
    if (cleaned === cleaned.toUpperCase() && /[A-Z]/.test(cleaned)) {
      return cleaned
        .toLowerCase()
        .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
    }
    return cleaned;
  };

  const rawTeeName = firstNonEmptyString(
    scorecard.teeBox,
    scorecard.teeBoxName,
    scorecard.teeName,
    scorecard.teeType,
    scorecard.teeBoxColor,
    summaryObj?.teeBox,
    summaryObj?.teeBoxName,
    summaryObj?.teeType,
    item.teeBox,
    item.teeBoxName,
    item.teeType,
  );

  // Match teeBox inside courseSnapshot.teeBoxes for rating/slope and canonical name if available
  let matchedTeeBox: Record<string, unknown> | null = null;
  const rawTeeBoxes = courseSnapshot?.teeBoxes ?? courseSnapshot?.tees;
  if (Array.isArray(rawTeeBoxes)) {
    const teeBoxes = rawTeeBoxes.filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'));
    const teeLower = rawTeeName ? formatGarminTeeName(rawTeeName).toLowerCase() : '';
    matchedTeeBox =
      (teeLower
        ? teeBoxes.find((t) => {
            const tName = firstNonEmptyString(t.name, t.teeBoxName, t.teeName, t.teeType, t.color);
            return tName ? formatGarminTeeName(tName).toLowerCase() === teeLower : false;
          })
        : null) ??
      teeBoxes.find(
        (t) =>
          scorecard.teeBoxId !== undefined &&
          scorecard.teeBoxId !== null &&
          (t.id === scorecard.teeBoxId || t.teeBoxId === scorecard.teeBoxId),
      ) ??
      null;
  }

  const matchedTeeBoxName = matchedTeeBox
    ? firstNonEmptyString(
        matchedTeeBox.name,
        matchedTeeBox.teeBoxName,
        matchedTeeBox.teeName,
        matchedTeeBox.teeType,
        matchedTeeBox.color,
      )
    : null;

  const teeName = formatGarminTeeName(rawTeeName ?? matchedTeeBoxName ?? 'White');

  const playedAt = normalizeDate(
    scorecard.startTime ??
      scorecard.startTimeGmt ??
      scorecard.roundDate ??
      scorecard.playedAt ??
      scorecard.startTimeLocal ??
      item.startTime ??
      item.roundDate,
  );

  const rawHoles = Array.isArray(scorecard.holes)
    ? scorecard.holes
    : Array.isArray(scorecard.holeScores)
      ? scorecard.holeScores
      : Array.isArray(item.holes)
        ? item.holes
        : null;

  const declaredHoleCount =
    toInt(scorecard.holesCompleted ?? scorecard.holesPlayed ?? scorecard.holeCount ?? rawHoles?.length) ?? 18;
  const holeCount: HoleCount = declaredHoleCount <= 9 ? 9 : 18;

  const snapshotPars =
    parseHoleParsArray(
      courseSnapshot?.holePars ?? scorecard.holePars ?? item.holePars,
      holeCount,
    ) ?? null;

  const defaultPars: Array<3 | 4 | 5> =
    holeCount === 9
      ? [4, 3, 4, 5, 4, 3, 4, 4, 5]
      : [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];

  if (rawHoles && rawHoles.length > 0) {
    const holeSlice = rawHoles.slice(0, holeCount);
    const parsedHoles: HoleRecord[] = [];

    for (let i = 0; i < holeSlice.length; i++) {
      const rawHole = holeSlice[i];
      if (!rawHole || typeof rawHole !== 'object') continue;
      const h = rawHole as Record<string, unknown>;
      const holeNumber = toInt(h.holeNumber ?? h.number ?? h.holeNum) ?? i + 1;
      const rawPar = toInt(h.par) ?? snapshotPars?.[i] ?? defaultPars[i] ?? 4;
      const par: 3 | 4 | 5 = rawPar === 3 || rawPar === 5 ? rawPar : 4;

      const rawStrokes = toInt(h.strokes ?? h.strokeCount ?? h.score ?? h.grossScore) ?? par;
      const strokes = Math.max(1, Math.min(20, rawStrokes));

      const rawPenalties = Math.max(0, toInt(h.penalties ?? h.penaltyStrokes ?? h.penaltyCount) ?? 0);
      const penalties = Math.min(rawPenalties, Math.max(0, strokes - 1));

      const rawPutts = Math.max(0, toInt(h.putts ?? h.puttCount) ?? Math.min(2, strokes - penalties));
      const putts = Math.min(rawPutts, Math.max(0, strokes - penalties));

      const fairway = mapFairway(
        h.fairwayShotOutcome ?? h.fairway ?? h.fairwayHit ?? h.teeShotOutcome,
        par,
      );
      const girVal = h.gir ?? h.greenInRegulation ?? h.greensInRegulation;
      const gir =
        typeof girVal === 'boolean'
          ? girVal
          : typeof girVal === 'string'
            ? girVal.trim().toUpperCase() === 'HIT'
            : computeAutoGir(par, strokes, putts);

      parsedHoles.push({
        holeNumber,
        par,
        strokes,
        putts,
        penalties,
        fairway,
        gir,
      });
    }

    if (parsedHoles.length === 9 || parsedHoles.length === 18) {
      const effectiveHoleCount: HoleCount = parsedHoles.length === 9 ? 9 : 18;
      const coursePar = parsedHoles.reduce((s, h) => s + h.par, 0);
      const totalScore = parsedHoles.reduce((s, h) => s + h.strokes, 0);
      const totalPutts = parsedHoles.reduce((s, h) => s + h.putts, 0);
      const totalPenalties = parsedHoles.reduce((s, h) => s + h.penalties, 0);
      const trackedFairwayHoles = parsedHoles.filter((h) => h.par !== 3 && h.fairway !== 'na');
      let fairwaysPossible: number | null =
        trackedFairwayHoles.length > 0 ? trackedFairwayHoles.length : null;
      let fairwaysHit: number | null =
        trackedFairwayHoles.length > 0
          ? trackedFairwayHoles.filter((h) => h.fairway === 'hit').length
          : null;
      if (fairwaysHit === null) {
        const topFirHit = toInt(
          scorecard.fairwaysHit ??
            scorecard.fairwaysInRegulation ??
            summaryObj?.fairwaysHit ??
            summaryObj?.fairwaysInRegulation,
        );
        if (topFirHit !== null && topFirHit >= 0) {
          const par45Count = parsedHoles.filter((h) => h.par !== 3).length;
          fairwaysPossible =
            toInt(scorecard.fairwaysPossible ?? summaryObj?.fairwaysPossible) ??
            (par45Count > 0 ? par45Count : effectiveHoleCount === 9 ? 7 : 14);
          fairwaysHit = Math.min(topFirHit, fairwaysPossible);
        }
      }
      const greensHit = parsedHoles.filter((h) => h.gir).length;

      const rawCourseRating =
        toNum(
          scorecard.courseRating ??
            scorecard.teeBoxRating ??
            matchedTeeBox?.courseRating ??
            matchedTeeBox?.rating ??
            courseSnapshot?.courseRating,
        ) ?? coursePar;
      const courseRating =
        effectiveHoleCount === 9 && rawCourseRating > coursePar + 12
          ? Math.round(rawCourseRating * 5) / 10
          : rawCourseRating;
      const slopeRating = Math.min(
        155,
        Math.max(
          55,
          toInt(
            scorecard.slopeValue ??
              scorecard.slopeRating ??
              scorecard.teeBoxSlope ??
              matchedTeeBox?.slopeValue ??
              matchedTeeBox?.slopeRating ??
              matchedTeeBox?.slope ??
              courseSnapshot?.slopeValue,
          ) ?? 113,
        ),
      );

      return {
        courseName: courseName.slice(0, 100),
        teeName: teeName.slice(0, 40),
        playedAt,
        holeCount: effectiveHoleCount,
        courseRating: Math.min(85, Math.max(25, Number(courseRating.toFixed(1)))),
        slopeRating,
        coursePar,
        entryMode: 'detailed',
        totalScore,
        totalPutts,
        totalPenalties,
        fairwaysHit,
        fairwaysPossible,
        greensHit,
        notes: 'Imported from Garmin Connect',
        holes: parsedHoles.sort((a, b) => a.holeNumber - b.holeNumber),
      };
    } else if (parsedHoles.length > 0) {
      warnings.push(
        `Round at "${courseName}" had ${parsedHoles.length} holes (imported as summary instead of 9/18-hole detail).`,
      );
    }
  }

  // Fallback: Summary round object
  const totalScore = toInt(scorecard.strokes ?? scorecard.totalStrokes ?? scorecard.score);
  if (totalScore === null || totalScore < holeCount) {
    return null;
  }

  const coursePar =
    toInt(scorecard.coursePar ?? scorecard.par) ??
    (snapshotPars ? snapshotPars.reduce((s, p) => s + p, 0) : holeCount === 9 ? 36 : 72);

  const totalPutts = toInt(scorecard.putts ?? scorecard.totalPutts);
  const totalPenalties = Math.max(0, toInt(scorecard.penalties ?? scorecard.totalPenalties) ?? 0);
  const fairwaysHit = toInt(scorecard.fairwaysHit ?? scorecard.fairwaysInRegulation);
  const fairwaysPossible =
    fairwaysHit !== null
      ? toInt(scorecard.fairwaysPossible) ?? (holeCount === 9 ? 7 : 14)
      : null;
  const greensHit = toInt(scorecard.greensInRegulation ?? scorecard.greensHit);
  const rawCourseRating =
    toNum(
      scorecard.courseRating ??
        scorecard.teeBoxRating ??
        matchedTeeBox?.courseRating ??
        matchedTeeBox?.rating ??
        courseSnapshot?.courseRating,
    ) ?? coursePar;
  const courseRating =
    holeCount === 9 && rawCourseRating > coursePar + 12
      ? Math.round(rawCourseRating * 5) / 10
      : rawCourseRating;
  const slopeRating = Math.min(
    155,
    Math.max(
      55,
      toInt(
        scorecard.slopeValue ??
          scorecard.slopeRating ??
          matchedTeeBox?.slopeValue ??
          matchedTeeBox?.slopeRating ??
          matchedTeeBox?.slope,
      ) ?? 113,
    ),
  );

  return {
    courseName: courseName.slice(0, 100),
    teeName: teeName.slice(0, 40),
    playedAt,
    holeCount,
    courseRating: Math.min(85, Math.max(25, Number(courseRating.toFixed(1)))),
    slopeRating,
    coursePar,
    entryMode: 'summary',
    totalScore,
    totalPutts,
    totalPenalties: Math.min(totalPenalties, totalScore),
    fairwaysHit,
    fairwaysPossible,
    greensHit,
    notes: 'Imported from Garmin Connect',
    holes: [],
  };
}

function parseGarminCsv(text: string): ParsedGarminResult {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length < 2) {
    return { rounds: [], warnings: ['CSV file must contain a header row and at least one round row.'] };
  }

  const splitRow = (line: string): string[] => {
    const cells: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        cells.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    cells.push(current.trim());
    return cells;
  };

  const headers = splitRow(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const col = (...names: string[]) => headers.findIndex((h) => names.some((n) => h.includes(n)));

  const iDate = col('date', 'time');
  const iCourse = col('course', 'club');
  const iTee = col('tee');
  const iHoles = col('hole');
  const iPar = col('par');
  const iScore = col('score', 'strokes', 'total');
  const iPutts = col('putt');
  const iPenalties = col('penalt');
  const iRating = col('rating');
  const iSlope = col('slope');

  if (iCourse === -1 || iScore === -1) {
    return {
      rounds: [],
      warnings: ['Could not locate Course and Score columns in the CSV file.'],
    };
  }

  const rounds: GolfRoundPayload[] = [];
  const warnings: string[] = [];

  for (let r = 1; r < lines.length; r++) {
    const cells = splitRow(lines[r]);
    const courseName = cells[iCourse]?.trim();
    const totalScore = toInt(cells[iScore]);
    if (!courseName || totalScore === null) continue;

    const rawHoles = iHoles >= 0 ? toInt(cells[iHoles]) : 18;
    const holeCount: HoleCount = rawHoles === 9 ? 9 : 18;
    const coursePar = (iPar >= 0 ? toInt(cells[iPar]) : null) ?? (holeCount === 9 ? 36 : 72);
    const totalPutts = iPutts >= 0 ? toInt(cells[iPutts]) : null;
    const totalPenalties = Math.max(0, (iPenalties >= 0 ? toInt(cells[iPenalties]) : null) ?? 0);
    const rawCourseRating = (iRating >= 0 ? toNum(cells[iRating]) : null) ?? coursePar;
    const courseRating =
      holeCount === 9 && rawCourseRating > coursePar + 12
        ? Math.round(rawCourseRating * 5) / 10
        : rawCourseRating;
    const slopeRating = Math.min(155, Math.max(55, (iSlope >= 0 ? toInt(cells[iSlope]) : null) ?? 113));

    rounds.push({
      courseName: courseName.slice(0, 100),
      teeName: (iTee >= 0 && cells[iTee] ? cells[iTee] : 'White').slice(0, 40),
      playedAt: iDate >= 0 ? normalizeDate(cells[iDate]) : normalizeDate(null),
      holeCount,
      courseRating: Math.min(85, Math.max(25, Number(courseRating.toFixed(1)))),
      slopeRating,
      coursePar,
      entryMode: 'summary',
      totalScore,
      totalPutts,
      totalPenalties: Math.min(totalPenalties, totalScore),
      fairwaysHit: null,
      fairwaysPossible: null,
      greensHit: null,
      notes: 'Imported from Garmin CSV',
      holes: [],
    });
  }

  if (rounds.length === 0) {
    warnings.push('No valid golf rounds could be extracted from the CSV file.');
  }

  return { rounds, warnings };
}

export function parseGarminInput(rawText: string): ParsedGarminResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { rounds: [], warnings: ['Paste Garmin JSON or upload an exported file to preview rounds.'] };
  }

  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) {
    return parseGarminCsv(trimmed);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return {
      rounds: [],
      warnings: ['Invalid JSON format. Make sure you copied the full JSON response from Garmin Connect.'],
    };
  }

  const warnings: string[] = [];
  let candidates: Array<Record<string, unknown>> = [];
  const context: GarminLookupContext = {
    snapshotsById: new Map(),
    summariesById: new Map(),
  };

  const indexSnapshot = (snap: unknown) => {
    if (!snap || typeof snap !== 'object') return;
    const rec = snap as Record<string, unknown>;
    for (const key of [rec.courseSnapshotId, rec.id, rec.courseGlobalId]) {
      if (key !== undefined && key !== null) {
        context.snapshotsById.set(String(key), rec);
      }
    }
  };

  const indexSummary = (sum: unknown) => {
    if (!sum || typeof sum !== 'object') return;
    const rec = sum as Record<string, unknown>;
    for (const key of [rec.id, rec.scorecardId]) {
      if (key !== undefined && key !== null) {
        context.summariesById.set(String(key), rec);
      }
    }
  };

  if (Array.isArray(parsed)) {
    candidates = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;

    if (Array.isArray(obj.courseSnapshots)) {
      obj.courseSnapshots.forEach(indexSnapshot);
    } else if (obj.courseSnapshots && typeof obj.courseSnapshots === 'object') {
      Object.entries(obj.courseSnapshots as Record<string, unknown>).forEach(([k, v]) => {
        if (v && typeof v === 'object') {
          context.snapshotsById.set(k, v as Record<string, unknown>);
          indexSnapshot(v);
        }
      });
    }
    if (Array.isArray(obj.courses)) {
      obj.courses.forEach(indexSnapshot);
    }
    if (Array.isArray(obj.scorecardSummaries)) {
      obj.scorecardSummaries.forEach(indexSummary);
    }
    if (Array.isArray(obj.summaries)) {
      obj.summaries.forEach(indexSummary);
    }

    const arrayField =
      obj.scorecardDetails ??
      obj.scorecards ??
      obj.scorecardSummaries ??
      obj.summaries ??
      obj.rounds;
    if (Array.isArray(arrayField)) {
      candidates = arrayField.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'));

      // Also include any summary-only rounds missing from scorecardDetails
      if (Array.isArray(obj.scorecardDetails) && Array.isArray(obj.scorecardSummaries)) {
        const detailIds = new Set<string>();
        for (const item of candidates) {
          const sc = item.scorecard && typeof item.scorecard === 'object'
            ? (item.scorecard as Record<string, unknown>)
            : item;
          const sid = sc.id ?? sc.scorecardId ?? item.id ?? item.scorecardId;
          if (sid !== undefined && sid !== null) detailIds.add(String(sid));
        }
        for (const sum of obj.scorecardSummaries) {
          if (!sum || typeof sum !== 'object') continue;
          const rec = sum as Record<string, unknown>;
          const sid = rec.id ?? rec.scorecardId;
          if (sid !== undefined && sid !== null && !detailIds.has(String(sid))) {
            candidates.push(rec);
          }
        }
      }
    } else {
      candidates = [obj];
    }
  }

  const rounds: GolfRoundPayload[] = [];
  for (const candidate of candidates) {
    const round = parseSingleGarminObject(candidate, warnings, context);
    if (round) {
      rounds.push(round);
    }
  }

  if (rounds.length === 0 && warnings.length === 0) {
    warnings.push(
      'No golf scorecards were recognized in this JSON. Ensure it contains Garmin scorecard or hole data.',
    );
  }

  return { rounds, warnings };
}

export function normalizeCourseNameKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function canonicalCourseNameKey(name: string): string {
  const base = normalizeCourseNameKey(name);
  if (!base) return '';
  const stripped = base
    .replace(
      /\b(club de golf|terrain de golf|parcours de golf|golf and country club|golf country club|country club|golf course|golf club|golf links|front 9|back 9|front nine|back nine|18 holes?|9 holes?|18h|9h)\b/g,
      ' ',
    )
    .replace(/\b(golf|club|links|parcours|gc|cc)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length >= 2 ? stripped : base;
}

export function findMatchingCourse(
  courseName: string,
  holeCount: HoleCount,
  courses: CourseTemplate[],
  teeName?: string,
): CourseTemplate | null {
  const key = normalizeCourseNameKey(courseName);
  if (!key || key === 'garmin imported course') return null;

  const teeKey = teeName ? normalizeCourseNameKey(teeName) : '';

  if (teeKey) {
    const exactMatch = courses.find(
      (c) =>
        c.holeCount === holeCount &&
        normalizeCourseNameKey(c.name) === key &&
        normalizeCourseNameKey(c.teeName) === teeKey,
    );
    if (exactMatch) return exactMatch;
  }

  const sameHoleMatch = courses.find(
    (c) => c.holeCount === holeCount && normalizeCourseNameKey(c.name) === key,
  );
  if (sameHoleMatch) return sameHoleMatch;

  const anyHoleMatch = courses.find((c) => normalizeCourseNameKey(c.name) === key);
  if (anyHoleMatch) return anyHoleMatch;

  const canonKey = canonicalCourseNameKey(courseName);
  if (canonKey) {
    const canonMatches = courses.filter((c) => canonicalCourseNameKey(c.name) === canonKey);
    if (canonMatches.length > 0) {
      if (teeKey) {
        const canonTee = canonMatches.find(
          (c) => c.holeCount === holeCount && normalizeCourseNameKey(c.teeName) === teeKey,
        );
        if (canonTee) return canonTee;
      }
      const canonHole = canonMatches.find((c) => c.holeCount === holeCount);
      return canonHole ?? canonMatches[0];
    }
  }

  return null;
}

export function isDuplicateRound(candidate: GolfRoundPayload, existingRounds: GolfRound[]): boolean {
  const nameKey = normalizeCourseNameKey(candidate.courseName);
  const canonKey = canonicalCourseNameKey(candidate.courseName);
  return existingRounds.some((r) => {
    if (
      r.playedAt !== candidate.playedAt ||
      r.totalScore !== candidate.totalScore ||
      r.holeCount !== candidate.holeCount
    ) {
      return false;
    }
    const existingNameKey = normalizeCourseNameKey(r.courseName);
    if (existingNameKey === nameKey) return true;
    const existingCanonKey = canonicalCourseNameKey(r.courseName);
    return Boolean(canonKey && existingCanonKey && canonKey === existingCanonKey);
  });
}
