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
        if (sumMatch && !it.scorecardSummary) it.scorecardSummary = sumMatch;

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
                indexSnap(fetchedSnap);
                break;
              }
            }
          }
          const matchedSnap = topSnapshots.get(String(snapId));
          if (matchedSnap) it.courseSnapshot = matchedSnap;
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

  const json = JSON.stringify(data, null, 2);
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
  if (typeof raw !== 'string') return 'na';
  const upper = raw.trim().toUpperCase();
  if (upper === 'HIT' || upper === 'CENTER' || upper === 'FAIRWAY') return 'hit';
  if (upper === 'LEFT') return 'left';
  if (upper === 'RIGHT') return 'right';
  if (upper === 'SHORT' || upper === 'LONG') return 'left';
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

  const teeName =
    firstNonEmptyString(
      scorecard.teeBox,
      scorecard.teeBoxName,
      scorecard.teeName,
      summaryObj?.teeBox,
      summaryObj?.teeBoxName,
    ) ?? 'White';

  // Match teeBox inside courseSnapshot.teeBoxes for rating/slope if available
  let matchedTeeBox: Record<string, unknown> | null = null;
  const rawTeeBoxes = courseSnapshot?.teeBoxes ?? courseSnapshot?.tees;
  if (Array.isArray(rawTeeBoxes)) {
    const teeBoxes = rawTeeBoxes.filter((t): t is Record<string, unknown> => Boolean(t && typeof t === 'object'));
    const teeLower = teeName.toLowerCase();
    matchedTeeBox =
      teeBoxes.find((t) => {
        const tName = firstNonEmptyString(t.name, t.teeBoxName, t.teeName);
        return tName ? tName.toLowerCase() === teeLower : false;
      }) ??
      teeBoxes.find((t) => scorecard.teeBoxId !== undefined && t.id === scorecard.teeBoxId) ??
      null;
  }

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

      const fairway = mapFairway(h.fairwayShotOutcome ?? h.fairway ?? h.teeShotOutcome, par);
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
      const fairwaysPossible = parsedHoles.filter((h) => h.par !== 3).length;
      const fairwaysHit = parsedHoles.filter((h) => h.par !== 3 && h.fairway === 'hit').length;
      const greensHit = parsedHoles.filter((h) => h.gir).length;

      const courseRating =
        toNum(
          scorecard.courseRating ??
            scorecard.teeBoxRating ??
            matchedTeeBox?.courseRating ??
            matchedTeeBox?.rating ??
            courseSnapshot?.courseRating,
        ) ?? coursePar;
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
  const courseRating =
    toNum(
      scorecard.courseRating ??
        scorecard.teeBoxRating ??
        matchedTeeBox?.courseRating ??
        matchedTeeBox?.rating ??
        courseSnapshot?.courseRating,
    ) ?? coursePar;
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
    const courseRating = (iRating >= 0 ? toNum(cells[iRating]) : null) ?? coursePar;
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

export function findMatchingCourse(
  courseName: string,
  holeCount: HoleCount,
  courses: CourseTemplate[],
): CourseTemplate | null {
  const key = normalizeCourseNameKey(courseName);
  if (!key || key === 'garmin imported course') return null;

  const sameHoleMatch = courses.find(
    (c) => c.holeCount === holeCount && normalizeCourseNameKey(c.name) === key,
  );
  if (sameHoleMatch) return sameHoleMatch;

  return courses.find((c) => normalizeCourseNameKey(c.name) === key) ?? null;
}

export function isDuplicateRound(candidate: GolfRoundPayload, existingRounds: GolfRound[]): boolean {
  const nameKey = normalizeCourseNameKey(candidate.courseName);
  return existingRounds.some(
    (r) =>
      r.playedAt === candidate.playedAt &&
      r.totalScore === candidate.totalScore &&
      r.holeCount === candidate.holeCount &&
      normalizeCourseNameKey(r.courseName) === nameKey,
  );
}
