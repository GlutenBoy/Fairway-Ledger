import { useMemo, useState } from 'react';
import type { GolfRound } from '../types/golf.ts';
import {
  computeEstimatedStrokesGained,
  type PerformanceAnalytics,
  type StrokesGainedBenchmark,
} from '../utils/golfStats.ts';

interface AnalyticsViewProps {
  analytics: PerformanceAnalytics;
  rounds: GolfRound[];
  onLogRound: () => void;
}

function formatSg(val: number | null): string {
  if (val === null) return '—';
  const sign = val > 0 ? '+' : '';
  return `${sign}${val.toFixed(2)}`;
}

function sgColorClass(val: number | null): string {
  if (val === null) return 'text-[#B4C4BC]';
  if (val >= 0.05) return 'text-[#4ADE80]';
  if (val <= -0.05) return 'text-[#FB923C]';
  return 'text-[#E6ECE9]';
}

const BENCHMARK_OPTIONS: Array<{ id: StrokesGainedBenchmark; label: string }> = [
  { id: 'scratch', label: 'Scratch (0)' },
  { id: 'hcp10', label: '10 HCP' },
  { id: 'hcp18', label: '18 HCP' },
  { id: 'pga', label: 'PGA Tour' },
];

export function AnalyticsView({ analytics, rounds, onLogRound }: AnalyticsViewProps) {
  const [sgBenchmark, setSgBenchmark] = useState<StrokesGainedBenchmark>('scratch');

  const sgSummary = useMemo(
    () => computeEstimatedStrokesGained(rounds, sgBenchmark),
    [rounds, sgBenchmark],
  );

  if (rounds.length === 0) {
    return (
      <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl py-16 px-6 text-center">
        <h2 className="text-base font-semibold text-[#F5C451]">No Analytics Data Yet</h2>
        <p className="text-xs text-[#B4C4BC] mt-1 max-w-md mx-auto">
          Log at least one hole-by-hole round to inspect Estimated Strokes Gained, Par 3/4/5 scoring averages, fairway miss tendencies, putting conversion, and penalty stroke costs.
        </p>
        <button
          type="button"
          onClick={onLogRound}
          className="mt-4 min-h-[40px] px-4 py-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer"
        >
          Log First Round
        </button>
      </div>
    );
  }

  const dist = analytics.scoringDistribution;
  const distItems = [
    { label: 'Eagles+', count: dist.eaglesOrBetter, color: 'bg-[#F5C451]' },
    { label: 'Birdies', count: dist.birdies, color: 'bg-[#4ADE80]' },
    { label: 'Pars', count: dist.pars, color: 'bg-[#64748B]' },
    { label: 'Bogeys', count: dist.bogeys, color: 'bg-[#FB923C]' },
    { label: 'Double+', count: dist.doublesOrWorse, color: 'bg-[#F87171]' },
  ];

  const fairwayHitPct = analytics.firPct ?? 0;
  const missLeftPct = analytics.missLeftPct ?? 0;
  const missRightPct = analytics.missRightPct ?? 0;

  const maxPenalties = Math.max(
    1,
    ...analytics.trendSeries.map((pt) => pt.penaltiesPer18),
  );

  const sgCategories = [
    {
      label: 'Tee & Approach (Est.)',
      hint: 'Reaching greens in regulation vs. par expectations',
      value: sgSummary.sgBallStriking,
      delta: sgSummary.deltas.sgBallStriking,
    },
    {
      label: 'Around-the-Green (Est.)',
      hint: 'Short-game efficiency & scrambling on missed greens',
      value: sgSummary.sgAroundGreen,
      delta: sgSummary.deltas.sgAroundGreen,
    },
    {
      label: 'Putting (Est.)',
      hint: 'Putts taken on GIR and missed-GIR holes vs. benchmark',
      value: sgSummary.sgPutting,
      delta: sgSummary.deltas.sgPutting,
    },
    {
      label: 'Penalty Avoidance',
      hint: 'Penalty strokes saved or lost relative to benchmark',
      value: sgSummary.sgPenalties,
      delta: sgSummary.deltas.sgPenalties,
    },
  ];

  const maxSgAbs = Math.max(
    1.5,
    ...sgCategories.map((c) => Math.abs(c.value ?? 0)),
    Math.abs(sgSummary.sgTeeToGreen ?? 0),
  );

  return (
    <div className="space-y-6">
      {/* Estimated Strokes Gained Section */}
      <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F5C451]">
              Estimated Strokes Gained ({sgSummary.isNineHoleOnly ? 'Per 9 Holes' : 'Per 18 Holes'})
            </h2>
            <p className="text-xs text-[#B4C4BC] mt-0.5">
              Additive estimate vs. <span className="text-[#E6ECE9] font-medium">{sgSummary.benchmarkLabel}</span> using Course Rating, Slope, Putts, GIR, and Penalties (no shot distances needed).
            </p>
          </div>

          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg self-start lg:self-auto">
            {BENCHMARK_OPTIONS.map((opt) => {
              const active = sgBenchmark === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSgBenchmark(opt.id)}
                  className={`px-3 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                      : 'text-[#B4C4BC] hover:text-[#E6ECE9] font-medium'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4 py-3.5 border-y border-[#1F4A38]">
          <div>
            <span className="block text-xs text-[#B4C4BC]">SG: Total</span>
            <span className={`text-xl font-mono font-semibold tabular-nums ${sgColorClass(sgSummary.sgTotal)}`}>
              {formatSg(sgSummary.sgTotal)}
            </span>
            {sgSummary.deltas.sgTotal !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-[#B4C4BC] mt-0.5">
                {formatSg(sgSummary.deltas.sgTotal)} recent
              </span>
            )}
          </div>
          <div>
            <span className="block text-xs text-[#B4C4BC]">SG: Tee &amp; Approach</span>
            <span className={`text-xl font-mono font-semibold tabular-nums ${sgColorClass(sgSummary.sgBallStriking)}`}>
              {formatSg(sgSummary.sgBallStriking)}
            </span>
            {sgSummary.deltas.sgBallStriking !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-[#B4C4BC] mt-0.5">
                {formatSg(sgSummary.deltas.sgBallStriking)} recent
              </span>
            )}
          </div>
          <div>
            <span className="block text-xs text-[#B4C4BC]">SG: Around Green</span>
            <span className={`text-xl font-mono font-semibold tabular-nums ${sgColorClass(sgSummary.sgAroundGreen)}`}>
              {formatSg(sgSummary.sgAroundGreen)}
            </span>
            {sgSummary.deltas.sgAroundGreen !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-[#B4C4BC] mt-0.5">
                {formatSg(sgSummary.deltas.sgAroundGreen)} recent
              </span>
            )}
          </div>
          <div>
            <span className="block text-xs text-[#B4C4BC]">SG: Putting</span>
            <span className={`text-xl font-mono font-semibold tabular-nums ${sgColorClass(sgSummary.sgPutting)}`}>
              {formatSg(sgSummary.sgPutting)}
            </span>
            {sgSummary.deltas.sgPutting !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-[#B4C4BC] mt-0.5">
                {formatSg(sgSummary.deltas.sgPutting)} recent
              </span>
            )}
          </div>
          <div>
            <span className="block text-xs text-[#B4C4BC]">SG: Penalties</span>
            <span className={`text-xl font-mono font-semibold tabular-nums ${sgColorClass(sgSummary.sgPenalties)}`}>
              {formatSg(sgSummary.sgPenalties)}
            </span>
            {sgSummary.deltas.sgPenalties !== null && (
              <span className="block text-[11px] font-mono tabular-nums text-[#B4C4BC] mt-0.5">
                {formatSg(sgSummary.deltas.sgPenalties)} recent
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left: Diverging bar chart */}
          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center justify-between text-xs text-[#B4C4BC]">
              <span className="font-medium text-[#E6ECE9]">Category Impact vs. {sgSummary.benchmarkLabel}</span>
              <span className="font-mono tabular-nums">
                Tee-to-Green: <strong className={sgColorClass(sgSummary.sgTeeToGreen)}>{formatSg(sgSummary.sgTeeToGreen)}</strong>
              </span>
            </div>

            <div className="space-y-3 pt-1">
              {sgCategories.map((cat) => {
                const val = cat.value ?? 0;
                const pctHalf = Math.min(50, Math.round((Math.abs(val) / maxSgAbs) * 50));
                const isPos = val >= 0;
                return (
                  <div key={cat.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#E6ECE9] font-medium">{cat.label}</span>
                      <span className={`font-mono font-semibold tabular-nums ${sgColorClass(cat.value)}`}>
                        {formatSg(cat.value)}
                      </span>
                    </div>
                    <div className="relative h-3 bg-[#081C15] rounded-xs overflow-hidden border border-[#1F4A38]/70">
                      <div className="absolute inset-y-0 left-1/2 w-px bg-[#8DA398]/50 z-10" />
                      {val !== 0 && (
                        <div
                          className={`absolute inset-y-0 transition-all ${
                            isPos ? 'bg-[#4ADE80]' : 'bg-[#FB923C]'
                          }`}
                          style={{
                            left: isPos ? '50%' : `${50 - pctHalf}%`,
                            width: `${Math.max(2, pctHalf)}%`,
                          }}
                        />
                      )}
                    </div>
                    <p className="text-[11px] text-[#8DA398]">{cat.hint}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right: Round-by-round SG ledger */}
          <div className="lg:col-span-6 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E6ECE9]">Round-by-Round Strokes Gained</span>
              <span className="text-[#B4C4BC] font-mono tabular-nums">
                {sgSummary.roundCount} round{sgSummary.roundCount === 1 ? '' : 's'}
              </span>
            </div>
            <div className="border border-[#1F4A38] rounded-lg overflow-hidden bg-[#081C15]">
              <div className="overflow-x-auto max-h-[245px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#123528] text-[#B4C4BC] border-b border-[#1F4A38]">
                    <tr>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Course</th>
                      <th className="py-2 px-2.5 text-right">Total</th>
                      <th className="py-2 px-2.5 text-right">T2G</th>
                      <th className="py-2 px-2.5 text-right">Putt</th>
                      <th className="py-2 px-3 text-right">Pen</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F4A38] font-mono tabular-nums">
                    {[...sgSummary.rounds].reverse().map((pt) => (
                      <tr key={pt.id} className="hover:bg-[#123528]/70">
                        <td className="py-2 px-3 text-[#B4C4BC] whitespace-nowrap">
                          {pt.shortDate} · {pt.holeCount}H
                        </td>
                        <td className="py-2 px-3 font-sans text-[#E6ECE9] truncate max-w-[140px]" title={pt.courseName}>
                          {pt.courseName}
                        </td>
                        <td className={`py-2 px-2.5 text-right font-semibold ${sgColorClass(pt.sgTotal)}`}>
                          {formatSg(pt.sgTotal)}
                        </td>
                        <td className={`py-2 px-2.5 text-right ${sgColorClass(pt.sgTeeToGreen)}`}>
                          {formatSg(pt.sgTeeToGreen)}
                        </td>
                        <td className={`py-2 px-2.5 text-right ${sgColorClass(pt.sgPutting)}`}>
                          {formatSg(pt.sgPutting)}
                        </td>
                        <td className={`py-2 px-3 text-right ${sgColorClass(pt.sgPenalties)}`}>
                          {formatSg(pt.sgPenalties)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#F5C451]">Penalty Shot Discipline</h2>
              <p className="text-xs text-[#B4C4BC] mt-0.5">
                How penalty strokes impact your scorecard across {analytics.roundCount} round{analytics.roundCount === 1 ? '' : 's'}
              </p>
            </div>
            <span className="font-mono text-xs tabular-nums text-[#FB923C] font-semibold">
              {analytics.totalPenalties} total
            </span>
          </div>

          <div className="grid grid-cols-3 gap-4 py-3 border-y border-[#1F4A38]">
            <div>
              <span className="block text-xs text-[#B4C4BC]">Penalties / Rd</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {analytics.penaltiesPerRound ?? '—'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#B4C4BC]">Penalty-Free Holes</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#4ADE80]">
                {analytics.penaltyFreeHolesPct !== null ? `${analytics.penaltyFreeHolesPct}%` : '—'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#B4C4BC]">Avg Penalty Hole</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#FB923C]">
                {analytics.avgToParPenaltyHole !== null
                  ? `+${analytics.avgToParPenaltyHole.toFixed(1)}`
                  : '—'}
              </span>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between text-xs text-[#B4C4BC] mb-2">
              <span>Penalties per round ({analytics.isNineHoleOnly ? '9H' : '18H equiv'})</span>
              {analytics.penaltiesDeltaRecent !== null && (
                <span
                  className={`font-mono tabular-nums font-medium ${
                    analytics.penaltiesDeltaRecent <= 0 ? 'text-[#4ADE80]' : 'text-[#FB923C]'
                  }`}
                >
                  {analytics.penaltiesDeltaRecent <= 0 ? '' : '+'}
                  {analytics.penaltiesDeltaRecent} recent vs early
                </span>
              )}
            </div>
            <div className="space-y-2">
              {analytics.trendSeries.map((pt) => {
                const widthPct = Math.round((pt.penaltiesPer18 / maxPenalties) * 100);
                return (
                  <div key={pt.id} className="grid grid-cols-12 items-center gap-3 text-xs">
                    <span className="col-span-3 font-mono tabular-nums text-[#B4C4BC] truncate">
                      {pt.shortDate} · {pt.holeCount}H
                    </span>
                    <div className="col-span-7 h-2.5 bg-[#081C15] rounded-xs overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          pt.rawPenalties === 0 ? 'bg-[#4ADE80]' : 'bg-[#FB923C]'
                        }`}
                        style={{ width: `${pt.rawPenalties === 0 ? 4 : Math.max(8, widthPct)}%` }}
                      />
                    </div>
                    <span
                      className={`col-span-2 text-right font-mono tabular-nums font-medium ${
                        pt.rawPenalties === 0 ? 'text-[#4ADE80]' : 'text-[#E6ECE9]'
                      }`}
                    >
                      {pt.rawPenalties} pen
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-[#F5C451]">Putting & Tee Shot Profile</h2>
            <p className="text-xs text-[#B4C4BC] mt-0.5">
              Fairway dispersion, green-side scrambling, and putting conversion rates
            </p>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-3 border-y border-[#1F4A38]">
            <div>
              <span className="block text-xs text-[#B4C4BC]">Putts / GIR</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {analytics.puttsPerGir ?? '—'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#B4C4BC]">1-Putt Rate</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#4ADE80]">
                {analytics.onePuttPct !== null ? `${analytics.onePuttPct}%` : '—'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#B4C4BC]">3-Putt Rate</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#FB923C]">
                {analytics.threePuttPct !== null ? `${analytics.threePuttPct}%` : '—'}
              </span>
            </div>
            <div>
              <span className="block text-xs text-[#B4C4BC]">Scrambling</span>
              <span className="text-xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {analytics.scramblingPct !== null ? `${analytics.scramblingPct}%` : '—'}
              </span>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E6ECE9]">Fairway Dispersion (Par 4 & Par 5)</span>
              <span className="font-mono tabular-nums text-[#B4C4BC]">
                {analytics.firHitCount}/{analytics.firPossibleCount} hit
              </span>
            </div>
            {analytics.missLeftPct !== null && analytics.missRightPct !== null ? (
              <>
                <div className="h-3 w-full rounded-xs overflow-hidden flex bg-[#081C15]">
                  <div
                    className="bg-[#64748B]"
                    style={{ width: `${missLeftPct}%` }}
                    title={`Left: ${missLeftPct}%`}
                  />
                  <div
                    className="bg-[#4ADE80]"
                    style={{ width: `${fairwayHitPct}%` }}
                    title={`Hit: ${fairwayHitPct}%`}
                  />
                  <div
                    className="bg-[#FB923C]"
                    style={{ width: `${missRightPct}%` }}
                    title={`Right: ${missRightPct}%`}
                  />
                </div>
                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#B4C4BC]">
                  <span>Miss Left: {missLeftPct}%</span>
                  <span className="text-[#4ADE80] font-semibold">Fairway Hit: {fairwayHitPct}%</span>
                  <span>Miss Right: {missRightPct}%</span>
                </div>
              </>
            ) : (
              <p className="text-xs text-[#B4C4BC]">
                Log hole-by-hole rounds to track left vs. right fairway miss tendencies.
              </p>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t border-[#1F4A38]">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-[#E6ECE9]">Hole Scoring Distribution</span>
              <span className="font-mono tabular-nums text-[#B4C4BC]">
                {dist.total} detailed holes
              </span>
            </div>
            {dist.total > 0 ? (
              <>
                <div className="h-3 w-full rounded-xs overflow-hidden flex bg-[#081C15]">
                  {distItems.map((item) => (
                    <div
                      key={item.label}
                      className={item.color}
                      style={{ width: `${(item.count / dist.total) * 100}%` }}
                    />
                  ))}
                </div>
                <div className="grid grid-cols-5 gap-2 pt-1">
                  {distItems.map((item) => (
                    <div key={item.label} className="text-xs">
                      <span className="block text-[#B4C4BC] truncate">{item.label}</span>
                      <span className="font-mono font-semibold tabular-nums text-[#E6ECE9]">
                        {item.count}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-[#8DA398] ml-1">
                        ({Math.round((item.count / dist.total) * 100)}%)
                      </span>
                    </div>
                  ))}
                </div>
              </>
            ) : (
              <p className="text-xs text-[#B4C4BC]">
                Requires hole-by-hole rounds.
              </p>
            )}
          </div>
        </section>
      </div>

      <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#1F4A38]">
          <h2 className="text-base font-semibold text-[#F5C451]">Par 3 / Par 4 / Par 5 Scoring Breakdown</h2>
          <p className="text-xs text-[#B4C4BC] mt-0.5">
            Identify which hole lengths cost or save the most strokes across your detailed rounds
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F4A38] bg-[#123528] text-[11px] font-medium text-[#B4C4BC]">
                <th className="py-2.5 px-5">Hole Type</th>
                <th className="py-2.5 px-4 text-right">Holes Played</th>
                <th className="py-2.5 px-4 text-right">Scoring Avg</th>
                <th className="py-2.5 px-4 text-right">Avg vs Par</th>
                <th className="py-2.5 px-4 text-right">GIR %</th>
                <th className="py-2.5 px-5 text-right">Penalties / Hole</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F4A38] text-sm font-mono tabular-nums">
              {analytics.parTypeStats.map((row) => (
                <tr key={row.par} className="h-[42px]">
                  <td className="py-2.5 px-5 font-sans font-semibold text-[#E6ECE9]">
                    Par {row.par}s
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#B4C4BC]">{row.holesPlayed}</td>
                  <td className="py-2.5 px-4 text-right font-semibold text-[#E6ECE9]">
                    {row.avgScore !== null ? row.avgScore.toFixed(2) : '—'}
                  </td>
                  <td className="py-2.5 px-4 text-right">
                    {row.avgToPar !== null ? (
                      <span
                        className={
                          row.avgToPar <= 0.1 ? 'text-[#4ADE80] font-semibold' : 'text-[#E6ECE9]'
                        }
                      >
                        {row.avgToPar >= 0 ? `+${row.avgToPar.toFixed(2)}` : row.avgToPar.toFixed(2)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2.5 px-4 text-right text-[#E6ECE9]">
                    {row.girPct !== null ? `${row.girPct}%` : '—'}
                  </td>
                  <td
                    className={`py-2.5 px-5 text-right ${
                      row.penaltiesPerHole !== null && row.penaltiesPerHole > 0.1
                        ? 'text-[#FB923C] font-semibold'
                        : 'text-[#B4C4BC]'
                    }`}
                  >
                    {row.penaltiesPerHole !== null ? row.penaltiesPerHole.toFixed(2) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
