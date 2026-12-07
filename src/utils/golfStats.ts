import type { GolfRound, HoleRecord } from '../types/golf.ts';

export interface ScoringDistribution {
  eaglesOrBetter: number;
  birdies: number;
  pars: number;
  bogeys: number;
  doublesOrWorse: number;
  total: number;
}

export interface ParTypeStat {
  par: 3 | 4 | 5;
  holesPlayed: number;
  avgScore: number | null;
  avgToPar: number | null;
  girPct: number | null;
  penaltiesPerHole: number | null;
}

export interface TrendPoint {
  id: number;
  playedAt: string;
  shortDate: string;
  courseName: string;
  holeCount: 9 | 18;
  rawScore: number;
  coursePar: number;
  toPar: number;
  equiv18Score: number;
  rolling5Score: number;
  differential: number;
  handicapIndex: number | null;
  lowHandicapIndex: number | null;
  handicapDelta: number | null;
  firPct: number | null;
  girPct: number | null;
  puttsPer18: number | null;
  penaltiesPer18: number;
  rawPutts: number | null;
  rawPenalties: number;
}

export interface PerformanceAnalytics {
  roundCount: number;
  detailedRoundCount: number;
  totalHolesPlayed: number;
  isNineHoleOnly: boolean;
  handicapIndex: number | null;
  lowHandicapIndex: number | null;
  handicapDelta: number | null;
  scoringAverage: number | null;
  scoringDeltaRecent: number | null;
  avgToPar: number | null;
  bestRound: GolfRound | null;
  firPct: number | null;
  firHitCount: number;
  firPossibleCount: number;
  missLeftPct: number | null;
  missRightPct: number | null;
  girPct: number | null;
  girHitCount: number;
  girPossibleCount: number;
  puttsPerRound: number | null;
  puttsPerHole: number | null;
  puttsPerGir: number | null;
  onePuttPct: number | null;
  threePuttPct: number | null;
  scramblingPct: number | null;
  scramblingSuccess: number;
  scramblingAttempts: number;
  totalPenalties: number;
  penaltiesPerRound: number | null;
  penaltiesDeltaRecent: number | null;
  penaltyFreeHolesPct: number | null;
  avgToParCleanHole: number | null;
  avgToParPenaltyHole: number | null;
  parTypeStats: ParTypeStat[];
  scoringDistribution: ScoringDistribution;
  trendSeries: TrendPoint[];
}

export type StrokesGainedBenchmark = 'pga' | 'scratch' | 'hcp10' | 'hcp18';

export interface StrokesGainedRoundPoint {
  id: number;
  playedAt: string;
  shortDate: string;
  courseName: string;
  holeCount: 9 | 18;
  sgTotal: number;
  sgTeeToGreen: number;
  sgBallStriking: number;
  sgAroundGreen: number;
  sgPutting: number;
  sgPenalties: number;
}

export interface StrokesGainedDelta {
  sgTotal: number | null;
  sgTeeToGreen: number | null;
  sgBallStriking: number | null;
  sgAroundGreen: number | null;
  sgPutting: number | null;
  sgPenalties: number | null;
}

export interface StrokesGainedSummary {
  benchmark: StrokesGainedBenchmark;
  benchmarkLabel: string;
  roundCount: number;
  detailedRoundCount: number;
  isNineHoleOnly: boolean;
  sgTotal: number | null;
  sgTeeToGreen: number | null;
  sgBallStriking: number | null;
  sgAroundGreen: number | null;
  sgPutting: number | null;
  sgPenalties: number | null;
  deltas: StrokesGainedDelta;
  rounds: StrokesGainedRoundPoint[];
}

export function getEffectiveCourseRating(
  round: Pick<GolfRound, 'holeCount' | 'courseRating' | 'coursePar'>,
): number {
  const rawRating = round.courseRating > 0 ? round.courseRating : round.coursePar;
  if (round.holeCount === 9 && rawRating > round.coursePar + 12) {
    return Math.round(rawRating * 5) / 10;
  }
  return rawRating;
}

export function computeRoundDifferential(round: GolfRound): number {
  const slope = round.slopeRating > 0 ? round.slopeRating : 113;
  const rating = getEffectiveCourseRating(round);
  const rawDiff = (113 / slope) * (round.totalScore - rating);
  const scaled = round.holeCount === 9 ? rawDiff * 2 : rawDiff;
  return Number(scaled.toFixed(1));
}

function calcWhsIndexFromSortedAsc(diffs: number[]): number | null {
  const count = diffs.length;
  if (count < 3) return null;

  let take = 1;
  let adjustment = 0;

  if (count === 3) {
    take = 1;
    adjustment = -2.0;
  } else if (count === 4) {
    take = 1;
    adjustment = -1.0;
  } else if (count === 5) {
    take = 1;
  } else if (count === 6) {
    take = 2;
    adjustment = -1.0;
  } else if (count <= 8) {
    take = 2;
  } else if (count <= 11) {
    take = 3;
  } else if (count <= 14) {
    take = 4;
  } else if (count <= 16) {
    take = 5;
  } else if (count <= 18) {
    take = 6;
  } else if (count === 19) {
    take = 7;
  } else {
    take = 8;
  }

  const lowest = diffs.slice(0, take);
  const avg = lowest.reduce((sum, val) => sum + val, 0) / lowest.length;
  const result = Math.max(-5, avg + adjustment);
  return Number(result.toFixed(1));
}

export function computeHandicapIndex(rounds: GolfRound[]): {
  current: number | null;
  low: number | null;
  delta: number | null;
} {
  if (rounds.length < 3) {
    return { current: null, low: null, delta: null };
  }

  const chronological = [...rounds].sort((a, b) => {
    const cmp = a.playedAt.localeCompare(b.playedAt);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  const history = computeHandicapHistoryByRoundId(chronological);
  const latest = history.get(chronological[chronological.length - 1].id);
  return {
    current: latest?.handicapIndex ?? null,
    low: latest?.lowHandicapIndex ?? null,
    delta: latest?.handicapDelta ?? null,
  };
}

export interface RoundHandicapSnapshot {
  handicapIndex: number | null;
  lowHandicapIndex: number | null;
  handicapDelta: number | null;
}

export function computeHandicapHistoryByRoundId(
  allRounds: GolfRound[],
): Map<number, RoundHandicapSnapshot> {
  const map = new Map<number, RoundHandicapSnapshot>();
  if (allRounds.length === 0) return map;

  const chronological = [...allRounds].sort((a, b) => {
    const cmp = a.playedAt.localeCompare(b.playedAt);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  const diffs = chronological.map(computeRoundDifferential);
  let runningLow: number | null = null;
  let prevIndex: number | null = null;

  for (let i = 0; i < chronological.length; i++) {
    const round = chronological[i];
    if (i < 2) {
      map.set(round.id, {
        handicapIndex: null,
        lowHandicapIndex: null,
        handicapDelta: null,
      });
      continue;
    }

    const windowStart = Math.max(0, i - 19);
    const windowDiffs = diffs.slice(windowStart, i + 1).sort((a, b) => a - b);
    const current = calcWhsIndexFromSortedAsc(windowDiffs);

    if (current !== null) {
      runningLow = runningLow === null ? current : Math.min(runningLow, current);
    }

    const delta =
      current !== null && prevIndex !== null
        ? Number((current - prevIndex).toFixed(1))
        : null;

    map.set(round.id, {
      handicapIndex: current,
      lowHandicapIndex: runningLow,
      handicapDelta: delta,
    });

    prevIndex = current;
  }

  return map;
}

export interface RoundNetScoreInfo {
  netScore: number;
  netToPar: number;
  courseHandicap: number;
  handicapIndexUsed: number;
}

export function computeCourseHandicap(handicapIndex: number, round: GolfRound): number {
  const slope = round.slopeRating > 0 ? round.slopeRating : 113;
  const rating = getEffectiveCourseRating(round);
  if (round.holeCount === 9) {
    return Math.round((handicapIndex / 2) * (slope / 113) + (rating - round.coursePar));
  }
  return Math.round(handicapIndex * (slope / 113) + (rating - round.coursePar));
}

export function computeNetScoresByRoundId(allRounds: GolfRound[]): Map<number, RoundNetScoreInfo> {
  const map = new Map<number, RoundNetScoreInfo>();
  if (allRounds.length < 3) return map;

  const chronological = [...allRounds].sort((a, b) => {
    const cmp = a.playedAt.localeCompare(b.playedAt);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  const diffs = chronological.map(computeRoundDifferential);
  const initialIndex = calcWhsIndexFromSortedAsc(diffs.slice(0, 3).sort((a, b) => a - b));

  for (let i = 0; i < chronological.length; i++) {
    const round = chronological[i];
    let indexUsed: number | null = null;
    if (i >= 3) {
      const windowStart = Math.max(0, i - 20);
      const priorDiffs = diffs.slice(windowStart, i).sort((a, b) => a - b);
      indexUsed = calcWhsIndexFromSortedAsc(priorDiffs);
    } else {
      indexUsed = initialIndex;
    }

    if (indexUsed === null) continue;
    const courseHandicap = computeCourseHandicap(indexUsed, round);
    const netScore = round.totalScore - courseHandicap;
    map.set(round.id, {
      netScore,
      netToPar: netScore - round.coursePar,
      courseHandicap,
      handicapIndexUsed: indexUsed,
    });
  }

  return map;
}

export function formatToPar(diff: number): string {
  if (diff === 0) return 'E';
  return diff > 0 ? `+${diff}` : `${diff}`;
}

export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const date = new Date(year, month, day);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateWithYear(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1;
  const day = Number(parts[2]);
  const date = new Date(year, month, day);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function computeAutoGir(par: 3 | 4 | 5, strokes: number, putts: number): boolean {
  return strokes - putts <= par - 2;
}

export function computePerformanceAnalytics(
  rounds: GolfRound[],
  allRounds?: GolfRound[],
): PerformanceAnalytics {
  if (rounds.length === 0) {
    return {
      roundCount: 0,
      detailedRoundCount: 0,
      totalHolesPlayed: 0,
      isNineHoleOnly: false,
      handicapIndex: null,
      lowHandicapIndex: null,
      handicapDelta: null,
      scoringAverage: null,
      scoringDeltaRecent: null,
      avgToPar: null,
      bestRound: null,
      firPct: null,
      firHitCount: 0,
      firPossibleCount: 0,
      missLeftPct: null,
      missRightPct: null,
      girPct: null,
      girHitCount: 0,
      girPossibleCount: 0,
      puttsPerRound: null,
      puttsPerHole: null,
      puttsPerGir: null,
      onePuttPct: null,
      threePuttPct: null,
      scramblingPct: null,
      scramblingSuccess: 0,
      scramblingAttempts: 0,
      totalPenalties: 0,
      penaltiesPerRound: null,
      penaltiesDeltaRecent: null,
      penaltyFreeHolesPct: null,
      avgToParCleanHole: null,
      avgToParPenaltyHole: null,
      parTypeStats: [3, 4, 5].map((par) => ({
        par: par as 3 | 4 | 5,
        holesPlayed: 0,
        avgScore: null,
        avgToPar: null,
        girPct: null,
        penaltiesPerHole: null,
      })),
      scoringDistribution: {
        eaglesOrBetter: 0,
        birdies: 0,
        pars: 0,
        bogeys: 0,
        doublesOrWorse: 0,
        total: 0,
      },
      trendSeries: [],
    };
  }

  const chronological = [...rounds].sort((a, b) => {
    const cmp = a.playedAt.localeCompare(b.playedAt);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  const isNineHoleOnly = chronological.every((r) => r.holeCount === 9);
  const scaleFactor = (r: GolfRound) => (!isNineHoleOnly && r.holeCount === 9 ? 2 : 1);

  const equivScores = chronological.map((r) => r.totalScore * scaleFactor(r));
  const scoringAverage = Number(
    (equivScores.reduce((sum, val) => sum + val, 0) / equivScores.length).toFixed(1),
  );

  const avgToPar = Number(
    (
      chronological.reduce((sum, r) => sum + (r.totalScore - r.coursePar) * scaleFactor(r), 0) /
      chronological.length
    ).toFixed(1),
  );

  let scoringDeltaRecent: number | null = null;
  if (chronological.length >= 4) {
    const split = Math.floor(chronological.length / 2);
    const earlyAvg = equivScores.slice(0, split).reduce((s, v) => s + v, 0) / split;
    const lateSlice = equivScores.slice(split);
    const lateAvg = lateSlice.reduce((s, v) => s + v, 0) / lateSlice.length;
    scoringDeltaRecent = Number((lateAvg - earlyAvg).toFixed(1));
  }

  const bestRound = [...chronological].sort((a, b) => {
    const relA = (a.totalScore - a.coursePar) * scaleFactor(a);
    const relB = (b.totalScore - b.coursePar) * scaleFactor(b);
    if (relA !== relB) return relA - relB;
    return a.totalScore * scaleFactor(a) - b.totalScore * scaleFactor(b);
  })[0];

  let firHitCount = 0;
  let firPossibleCount = 0;
  let girHitCount = 0;
  let girPossibleCount = 0;

  let puttsEquivSum = 0;
  let puttsEquivRounds = 0;
  let totalRawPutts = 0;
  let totalPuttsHoles = 0;

  let totalPenalties = 0;
  const penaltiesPerRoundSeries: number[] = [];

  for (const r of chronological) {
    const factor = scaleFactor(r);
    if (r.fairwaysHit !== null && r.fairwaysPossible !== null && r.fairwaysPossible > 0) {
      firHitCount += r.fairwaysHit;
      firPossibleCount += r.fairwaysPossible;
    }
    if (r.greensHit !== null) {
      girHitCount += r.greensHit;
      girPossibleCount += r.holeCount;
    }
    if (r.totalPutts !== null) {
      puttsEquivSum += r.totalPutts * factor;
      puttsEquivRounds += 1;
      totalRawPutts += r.totalPutts;
      totalPuttsHoles += r.holeCount;
    }
    totalPenalties += r.totalPenalties;
    penaltiesPerRoundSeries.push(r.totalPenalties * factor);
  }

  const penaltiesPerRound = Number(
    (
      penaltiesPerRoundSeries.reduce((s, v) => s + v, 0) / penaltiesPerRoundSeries.length
    ).toFixed(1),
  );

  let penaltiesDeltaRecent: number | null = null;
  if (penaltiesPerRoundSeries.length >= 4) {
    const split = Math.floor(penaltiesPerRoundSeries.length / 2);
    const earlyPen =
      penaltiesPerRoundSeries.slice(0, split).reduce((s, v) => s + v, 0) / split;
    const lateSlice = penaltiesPerRoundSeries.slice(split);
    const latePen = lateSlice.reduce((s, v) => s + v, 0) / lateSlice.length;
    penaltiesDeltaRecent = Number((latePen - earlyPen).toFixed(1));
  }

  const allHoles: HoleRecord[] = chronological.flatMap((r) => r.holes);
  const detailedRoundCount = chronological.filter((r) => r.holes.length > 0).length;
  const totalHolesPlayed = chronological.reduce((sum, r) => sum + r.holeCount, 0);

  let missLeftCount = 0;
  let missRightCount = 0;
  let detailedFairwayOpps = 0;

  let puttsOnGirSum = 0;
  let girHoleCount = 0;
  let onePuttCount = 0;
  let threePuttCount = 0;
  let scramblingAttempts = 0;
  let scramblingSuccess = 0;
  let penaltyFreeHoles = 0;
  let cleanToParSum = 0;
  let cleanHoleCount = 0;
  let penaltyToParSum = 0;
  let penaltyHoleCount = 0;

  const dist: ScoringDistribution = {
    eaglesOrBetter: 0,
    birdies: 0,
    pars: 0,
    bogeys: 0,
    doublesOrWorse: 0,
    total: allHoles.length,
  };

  const parBuckets: Record<3 | 4 | 5, HoleRecord[]> = { 3: [], 4: [], 5: [] };

  for (const h of allHoles) {
    parBuckets[h.par].push(h);

    const diff = h.strokes - h.par;
    if (diff <= -2) dist.eaglesOrBetter += 1;
    else if (diff === -1) dist.birdies += 1;
    else if (diff === 0) dist.pars += 1;
    else if (diff === 1) dist.bogeys += 1;
    else dist.doublesOrWorse += 1;

    if (h.par !== 3 && h.fairway !== 'na') {
      detailedFairwayOpps += 1;
      if (h.fairway === 'left') missLeftCount += 1;
      else if (h.fairway === 'right') missRightCount += 1;
    }

    if (h.gir) {
      girHoleCount += 1;
      puttsOnGirSum += h.putts;
    } else {
      scramblingAttempts += 1;
      if (h.strokes <= h.par) {
        scramblingSuccess += 1;
      }
    }

    if (h.putts <= 1) onePuttCount += 1;
    if (h.putts >= 3) threePuttCount += 1;

    if (h.penalties === 0) {
      penaltyFreeHoles += 1;
      cleanHoleCount += 1;
      cleanToParSum += diff;
    } else {
      penaltyHoleCount += 1;
      penaltyToParSum += diff;
    }
  }

  const parTypeStats: ParTypeStat[] = ([3, 4, 5] as const).map((parVal) => {
    const bucket = parBuckets[parVal];
    if (bucket.length === 0) {
      return {
        par: parVal,
        holesPlayed: 0,
        avgScore: null,
        avgToPar: null,
        girPct: null,
        penaltiesPerHole: null,
      };
    }
    const avgScore = bucket.reduce((s, h) => s + h.strokes, 0) / bucket.length;
    const girCount = bucket.filter((h) => h.gir).length;
    const penCount = bucket.reduce((s, h) => s + h.penalties, 0);
    return {
      par: parVal,
      holesPlayed: bucket.length,
      avgScore: Number(avgScore.toFixed(2)),
      avgToPar: Number((avgScore - parVal).toFixed(2)),
      girPct: Math.round((girCount / bucket.length) * 100),
      penaltiesPerHole: Number((penCount / bucket.length).toFixed(2)),
    };
  });

  const handicapHistoryMap = computeHandicapHistoryByRoundId(allRounds ?? rounds);
  let selectedRunningLow: number | null = null;
  let latestSelectedHcp: number | null = null;
  let latestSelectedDelta: number | null = null;

  const trendSeries: TrendPoint[] = chronological.map((r, idx) => {
    const factor = scaleFactor(r);
    const equivScore = r.totalScore * factor;
    const windowStart = Math.max(0, idx - 4);
    const slice = chronological.slice(windowStart, idx + 1);
    const rolling5 =
      slice.reduce((sum, item) => sum + item.totalScore * scaleFactor(item), 0) / slice.length;
    const hcpSnapshot = handicapHistoryMap.get(r.id);
    const roundHcp = hcpSnapshot?.handicapIndex ?? null;
    const roundHcpDelta = hcpSnapshot?.handicapDelta ?? null;

    if (roundHcp !== null) {
      selectedRunningLow =
        selectedRunningLow === null ? roundHcp : Math.min(selectedRunningLow, roundHcp);
      latestSelectedHcp = roundHcp;
      latestSelectedDelta = roundHcpDelta;
    }

    return {
      id: r.id,
      playedAt: r.playedAt,
      shortDate: formatShortDate(r.playedAt),
      courseName: r.courseName,
      holeCount: r.holeCount,
      rawScore: r.totalScore,
      coursePar: r.coursePar,
      toPar: r.totalScore - r.coursePar,
      equiv18Score: equivScore,
      rolling5Score: Number(rolling5.toFixed(1)),
      differential: computeRoundDifferential(r),
      handicapIndex: roundHcp,
      lowHandicapIndex: selectedRunningLow,
      handicapDelta: roundHcpDelta,
      firPct:
        r.fairwaysHit !== null && r.fairwaysPossible
          ? Math.round((r.fairwaysHit / r.fairwaysPossible) * 100)
          : null,
      girPct: r.greensHit !== null ? Math.round((r.greensHit / r.holeCount) * 100) : null,
      puttsPer18: r.totalPutts !== null ? r.totalPutts * factor : null,
      penaltiesPer18: r.totalPenalties * factor,
      rawPutts: r.totalPutts,
      rawPenalties: r.totalPenalties,
    };
  });

  return {
    roundCount: chronological.length,
    detailedRoundCount,
    totalHolesPlayed,
    isNineHoleOnly,
    handicapIndex: latestSelectedHcp,
    lowHandicapIndex: selectedRunningLow,
    handicapDelta: latestSelectedDelta,
    scoringAverage,
    scoringDeltaRecent,
    avgToPar,
    bestRound,
    firPct: firPossibleCount > 0 ? Math.round((firHitCount / firPossibleCount) * 100) : null,
    firHitCount,
    firPossibleCount,
    missLeftPct:
      detailedFairwayOpps > 0 ? Math.round((missLeftCount / detailedFairwayOpps) * 100) : null,
    missRightPct:
      detailedFairwayOpps > 0 ? Math.round((missRightCount / detailedFairwayOpps) * 100) : null,
    girPct: girPossibleCount > 0 ? Math.round((girHitCount / girPossibleCount) * 100) : null,
    girHitCount,
    girPossibleCount,
    puttsPerRound:
      puttsEquivRounds > 0 ? Number((puttsEquivSum / puttsEquivRounds).toFixed(1)) : null,
    puttsPerHole:
      totalPuttsHoles > 0 ? Number((totalRawPutts / totalPuttsHoles).toFixed(2)) : null,
    puttsPerGir: girHoleCount > 0 ? Number((puttsOnGirSum / girHoleCount).toFixed(2)) : null,
    onePuttPct: allHoles.length > 0 ? Math.round((onePuttCount / allHoles.length) * 100) : null,
    threePuttPct: allHoles.length > 0 ? Math.round((threePuttCount / allHoles.length) * 100) : null,
    scramblingPct:
      scramblingAttempts > 0 ? Math.round((scramblingSuccess / scramblingAttempts) * 100) : null,
    scramblingSuccess,
    scramblingAttempts,
    totalPenalties,
    penaltiesPerRound,
    penaltiesDeltaRecent,
    penaltyFreeHolesPct:
      allHoles.length > 0 ? Math.round((penaltyFreeHoles / allHoles.length) * 100) : null,
    avgToParCleanHole:
      cleanHoleCount > 0 ? Number((cleanToParSum / cleanHoleCount).toFixed(2)) : null,
    avgToParPenaltyHole:
      penaltyHoleCount > 0 ? Number((penaltyToParSum / penaltyHoleCount).toFixed(2)) : null,
    parTypeStats,
    scoringDistribution: dist,
    trendSeries,
  };
}

export function exportRoundsToCsv(rounds: GolfRound[]): string {
  const headers = [
    'Date',
    'Course',
    'Tees',
    'Holes',
    'Par',
    'Score',
    'To Par',
    'Differential',
    'Putts',
    'Penalties',
    'FIR',
    'GIR',
    'Mode',
    'Notes',
  ];

  const escapeCsv = (val: string | number | null): string => {
    const str = val === null ? '' : String(val);
    if (/[",\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = rounds.map((r) => [
    r.playedAt,
    r.courseName,
    r.teeName,
    r.holeCount,
    r.coursePar,
    r.totalScore,
    formatToPar(r.totalScore - r.coursePar),
    computeRoundDifferential(r),
    r.totalPutts,
    r.totalPenalties,
    r.fairwaysHit !== null && r.fairwaysPossible !== null
      ? `${r.fairwaysHit}/${r.fairwaysPossible}`
      : '',
    r.greensHit !== null ? `${r.greensHit}/${r.holeCount}` : '',
    r.entryMode,
    r.notes,
  ]);

  return [headers, ...rows].map((row) => row.map(escapeCsv).join(',')).join('\n');
}

interface BenchmarkProfile {
  label: string;
  targetHandicap: number;
  ratingOffset18: number;
  puttsOnGir: number;
  puttsOnMiss: number;
  penaltiesPer18: number;
  girRate: number;
}

const SG_BENCHMARKS: Record<StrokesGainedBenchmark, BenchmarkProfile> = {
  pga: {
    label: 'PGA Tour',
    targetHandicap: -4,
    ratingOffset18: -2.2,
    puttsOnGir: 1.75,
    puttsOnMiss: 1.38,
    penaltiesPer18: 0.4,
    girRate: 0.67,
  },
  scratch: {
    label: 'Scratch (0 HCP)',
    targetHandicap: 0,
    ratingOffset18: 0,
    puttsOnGir: 1.86,
    puttsOnMiss: 1.58,
    penaltiesPer18: 0.8,
    girRate: 0.56,
  },
  hcp10: {
    label: '10 Handicap',
    targetHandicap: 10,
    ratingOffset18: 0,
    puttsOnGir: 1.96,
    puttsOnMiss: 1.7,
    penaltiesPer18: 1.8,
    girRate: 0.36,
  },
  hcp18: {
    label: '18 Handicap',
    targetHandicap: 18,
    ratingOffset18: 0,
    puttsOnGir: 2.08,
    puttsOnMiss: 1.8,
    penaltiesPer18: 3.0,
    girRate: 0.22,
  },
};

export function computeEstimatedStrokesGained(
  rounds: GolfRound[],
  benchmark: StrokesGainedBenchmark = 'scratch',
): StrokesGainedSummary {
  const profile = SG_BENCHMARKS[benchmark];
  const emptyDeltas: StrokesGainedDelta = {
    sgTotal: null,
    sgTeeToGreen: null,
    sgBallStriking: null,
    sgAroundGreen: null,
    sgPutting: null,
    sgPenalties: null,
  };

  if (rounds.length === 0) {
    return {
      benchmark,
      benchmarkLabel: profile.label,
      roundCount: 0,
      detailedRoundCount: 0,
      isNineHoleOnly: false,
      sgTotal: null,
      sgTeeToGreen: null,
      sgBallStriking: null,
      sgAroundGreen: null,
      sgPutting: null,
      sgPenalties: null,
      deltas: emptyDeltas,
      rounds: [],
    };
  }

  const chronological = [...rounds].sort((a, b) => {
    const cmp = a.playedAt.localeCompare(b.playedAt);
    return cmp !== 0 ? cmp : a.id - b.id;
  });

  const isNineHoleOnly = chronological.every((r) => r.holeCount === 9);
  const scaleFactor = (r: GolfRound) => (!isNineHoleOnly && r.holeCount === 9 ? 2 : 1);
  const round2 = (n: number) => Number(n.toFixed(2));

  const perRound: StrokesGainedRoundPoint[] = [];
  let detailedRoundCount = 0;

  for (const r of chronological) {
    const factor = scaleFactor(r);
    const holeScale = r.holeCount / 18;
    const slope = r.slopeRating > 0 ? r.slopeRating : 113;
    const baseRating = getEffectiveCourseRating(r);
    const expectedRoundScore =
      baseRating +
      (profile.targetHandicap > 0 ? profile.targetHandicap * (slope / 113) * holeScale : profile.ratingOffset18 * holeScale);

    const penPerHole = profile.penaltiesPer18 / 18;

    let sgTotalRaw = 0;
    let sgPuttingRaw = 0;
    let sgBallStrikingRaw = 0;
    let sgAroundGreenRaw = 0;
    let sgPenaltiesRaw = 0;

    if (r.holes.length === r.holeCount) {
      detailedRoundCount += 1;
      const toParPerHole = (expectedRoundScore - r.coursePar) / r.holeCount;

      for (const h of r.holes) {
        const expHoleScore = h.par + toParPerHole;
        const expPutts = h.gir ? profile.puttsOnGir : profile.puttsOnMiss;
        const expCleanTtg = expHoleScore - expPutts - penPerHole;
        const cleanTtg = h.strokes - h.putts - h.penalties;

        const holeTotal = expHoleScore - h.strokes;
        const holePen = penPerHole - h.penalties;

        let holePutting = 0;
        let holeBall = 0;
        let holeAround = 0;

        if (h.gir) {
          holePutting = expPutts - h.putts;
          holeBall = expCleanTtg - cleanTtg;
          holeAround = 0;
        } else if (h.putts === 0) {
          // Holed out from off the green: credit full short-game gain rather than putting
          holePutting = 0;
          holeBall = expCleanTtg - (h.par - 1);
          holeAround = h.par - 1 - cleanTtg + expPutts;
        } else {
          holePutting = expPutts - h.putts;
          holeBall = expCleanTtg - (h.par - 1);
          holeAround = h.par - 1 - cleanTtg;
        }

        sgTotalRaw += holeTotal;
        sgPuttingRaw += holePutting;
        sgBallStrikingRaw += holeBall;
        sgAroundGreenRaw += holeAround;
        sgPenaltiesRaw += holePen;
      }
    } else {
      const girCount =
        r.greensHit !== null ? r.greensHit : Math.round(r.holeCount * profile.girRate);
      const missCount = Math.max(0, r.holeCount - girCount);
      const expPuttsTotal = girCount * profile.puttsOnGir + missCount * profile.puttsOnMiss;
      const actualPutts = r.totalPutts !== null ? r.totalPutts : expPuttsTotal;
      const expPenTotal = r.holeCount * penPerHole;

      sgTotalRaw = expectedRoundScore - r.totalScore;
      sgPuttingRaw = expPuttsTotal - actualPutts;
      sgPenaltiesRaw = expPenTotal - r.totalPenalties;

      const cleanTtgTotal = r.totalScore - actualPutts - r.totalPenalties;
      const expCleanTtgTotal = expectedRoundScore - expPuttsTotal - expPenTotal;
      const nonGirTargetTtg = missCount * 3; // ~par-1 avg clean strokes on missed greens relative to gir
      const ttgCleanDiff = expCleanTtgTotal - cleanTtgTotal;

      // Split clean tee-to-green proportionally between approach/GIR and scrambling when summary only
      if (r.greensHit !== null) {
        const girDelta = (girCount / r.holeCount - profile.girRate) * r.holeCount;
        sgBallStrikingRaw = Math.max(
          -r.holeCount * 1.5,
          Math.min(r.holeCount * 1.5, girDelta * 1.05 + (ttgCleanDiff - girDelta * 1.05) * 0.55),
        );
        sgAroundGreenRaw = ttgCleanDiff - sgBallStrikingRaw;
      } else {
        void nonGirTargetTtg;
        sgBallStrikingRaw = ttgCleanDiff * 0.65;
        sgAroundGreenRaw = ttgCleanDiff * 0.35;
      }
    }

    const sgTotal = round2(sgTotalRaw * factor);
    const sgPutting = round2(sgPuttingRaw * factor);
    const sgPenalties = round2(sgPenaltiesRaw * factor);
    const sgBallStriking = round2(sgBallStrikingRaw * factor);
    const sgAroundGreen = round2(sgAroundGreenRaw * factor);
    const sgTeeToGreen = round2(sgTotal - sgPutting);

    perRound.push({
      id: r.id,
      playedAt: r.playedAt,
      shortDate: formatShortDate(r.playedAt),
      courseName: r.courseName,
      holeCount: r.holeCount,
      sgTotal,
      sgTeeToGreen,
      sgBallStriking,
      sgAroundGreen,
      sgPutting,
      sgPenalties,
    });
  }

  const avgField = (key: keyof Pick<
    StrokesGainedRoundPoint,
    'sgTotal' | 'sgTeeToGreen' | 'sgBallStriking' | 'sgAroundGreen' | 'sgPutting' | 'sgPenalties'
  >) => round2(perRound.reduce((sum, item) => sum + item[key], 0) / perRound.length);

  const deltaField = (
    key: keyof Pick<
      StrokesGainedRoundPoint,
      'sgTotal' | 'sgTeeToGreen' | 'sgBallStriking' | 'sgAroundGreen' | 'sgPutting' | 'sgPenalties'
    >,
  ): number | null => {
    if (perRound.length < 4) return null;
    const split = Math.floor(perRound.length / 2);
    const early = perRound.slice(0, split).reduce((s, x) => s + x[key], 0) / split;
    const lateSlice = perRound.slice(split);
    const late = lateSlice.reduce((s, x) => s + x[key], 0) / lateSlice.length;
    return round2(late - early);
  };

  return {
    benchmark,
    benchmarkLabel: profile.label,
    roundCount: perRound.length,
    detailedRoundCount,
    isNineHoleOnly,
    sgTotal: avgField('sgTotal'),
    sgTeeToGreen: avgField('sgTeeToGreen'),
    sgBallStriking: avgField('sgBallStriking'),
    sgAroundGreen: avgField('sgAroundGreen'),
    sgPutting: avgField('sgPutting'),
    sgPenalties: avgField('sgPenalties'),
    deltas: {
      sgTotal: deltaField('sgTotal'),
      sgTeeToGreen: deltaField('sgTeeToGreen'),
      sgBallStriking: deltaField('sgBallStriking'),
      sgAroundGreen: deltaField('sgAroundGreen'),
      sgPutting: deltaField('sgPutting'),
      sgPenalties: deltaField('sgPenalties'),
    },
    rounds: perRound,
  };
}
