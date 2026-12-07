import { useMemo, useState } from 'react';
import { formatToPar, type TrendPoint } from '../utils/golfStats.ts';
import { StatInfoTooltip } from './StatInfoTooltip.tsx';

export type ChartMetric = 'score' | 'handicap' | 'differential' | 'accuracy' | 'shortgame';

interface TrendChartProps {
  series: TrendPoint[];
  isNineHoleOnly: boolean;
  onSelectRound?: (roundId: number) => void;
}

const METRIC_OPTIONS: Array<{ id: ChartMetric; label: string; helpTitle: string; helpText: string }> = [
  {
    id: 'score',
    label: 'Score Trend',
    helpTitle: 'Score Trend',
    helpText:
      'Plots each round’s gross score (scaled to 18 holes when mixing 9H and 18H) alongside a dashed 5-round rolling average.',
  },
  {
    id: 'handicap',
    label: 'Handicap Index',
    helpTitle: 'WHS Handicap Index Over Time',
    helpText:
      'Shows your true WHS Handicap Index after each round (computed from your full chronological history) alongside the dashed running lowest index for the selected rounds.',
  },
  {
    id: 'differential',
    label: 'Differential',
    helpTitle: 'WHS Score Differential',
    helpText:
      'Course-adjusted performance for each round: (113 ÷ Slope) × (Score − Course Rating), scaled to 18 holes for 9-hole rounds. Lower is better.',
  },
  {
    id: 'accuracy',
    label: 'GIR & FIR %',
    helpTitle: 'GIR & FIR Percentage',
    helpText:
      'Tracks your Greens in Regulation (GIR %) and Fairways in Regulation (FIR %) round by round.',
  },
  {
    id: 'shortgame',
    label: 'Putts & Penalties',
    helpTitle: 'Putts & Penalties',
    helpText:
      'Tracks total putts and penalty strokes per round (scaled to 18-hole equivalents when mixing 9H and 18H rounds).',
  },
];

export function TrendChart({ series, isNineHoleOnly, onSelectRound }: TrendChartProps) {
  const [metric, setMetric] = useState<ChartMetric>('score');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 760;
  const height = 280;
  const pad = { top: 20, right: 24, bottom: 38, left: 46 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  const chartData = useMemo(() => {
    if (series.length === 0) return null;

    let valuesPrimary: Array<number | null> = [];
    let valuesSecondary: Array<number | null> = [];
    let primaryLabel = '';
    let secondaryLabel = '';

    if (metric === 'score') {
      valuesPrimary = series.map((p) => p.equiv18Score);
      valuesSecondary = series.map((p) => p.rolling5Score);
      primaryLabel = isNineHoleOnly ? '9H Score' : '18H Equiv Score';
      secondaryLabel = '5-Round Rolling Avg';
    } else if (metric === 'handicap') {
      valuesPrimary = series.map((p) => p.handicapIndex);
      valuesSecondary = series.map((p) => p.lowHandicapIndex);
      primaryLabel = 'WHS Handicap Index';
      secondaryLabel = 'Personal-Best Low Index';
    } else if (metric === 'differential') {
      valuesPrimary = series.map((p) => p.differential);
      primaryLabel = 'WHS Differential';
    } else if (metric === 'accuracy') {
      valuesPrimary = series.map((p) => p.girPct);
      valuesSecondary = series.map((p) => p.firPct);
      primaryLabel = 'GIR %';
      secondaryLabel = 'FIR %';
    } else {
      valuesPrimary = series.map((p) => p.puttsPer18);
      valuesSecondary = series.map((p) => p.penaltiesPer18);
      primaryLabel = isNineHoleOnly ? 'Putts (9H)' : 'Putts (18H Equiv)';
      secondaryLabel = isNineHoleOnly ? 'Penalties (9H)' : 'Penalties (18H Equiv)';
    }

    const numericVals = [...valuesPrimary, ...valuesSecondary].filter(
      (v): v is number => v !== null && Number.isFinite(v),
    );
    if (numericVals.length === 0) return null;

    let minVal = Math.min(...numericVals);
    let maxVal = Math.max(...numericVals);

    if (metric === 'accuracy') {
      minVal = 0;
      maxVal = 100;
    } else if (metric === 'shortgame') {
      minVal = 0;
      maxVal = Math.max(36, Math.ceil((maxVal + 3) / 5) * 5);
    } else if (metric === 'handicap') {
      const span = Math.max(2, maxVal - minVal);
      minVal = Math.floor((minVal - span * 0.2) * 2) / 2;
      maxVal = Math.ceil((maxVal + span * 0.2) * 2) / 2;
    } else {
      const span = Math.max(4, maxVal - minVal);
      minVal = Math.floor(minVal - span * 0.18);
      maxVal = Math.ceil(maxVal + span * 0.18);
    }

    const yRange = Math.max(1, maxVal - minVal);
    const xPos = (i: number) =>
      series.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (series.length - 1)) * plotW;
    const yPos = (val: number) => pad.top + ((maxVal - val) / yRange) * plotH;

    const buildPath = (vals: Array<number | null>) => {
      const coords: Array<{ x: number; y: number; val: number; idx: number }> = [];
      vals.forEach((v, idx) => {
        if (v !== null) {
          coords.push({ x: xPos(idx), y: yPos(v), val: v, idx });
        }
      });
      if (coords.length === 0) return { path: '', areaPath: '', coords };
      const path = coords
        .map((c, idx) => `${idx === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
        .join(' ');
      const first = coords[0];
      const last = coords[coords.length - 1];
      const baseY = pad.top + plotH;
      const areaPath = `${path} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`;
      return { path, areaPath, coords };
    };

    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
      const val = minVal + (1 - t) * yRange;
      return {
        y: pad.top + t * plotH,
        label:
          metric === 'accuracy'
            ? `${Math.round(val)}%`
            : val.toFixed(metric === 'differential' || metric === 'handicap' ? 1 : 0),
      };
    });

    return {
      primary: buildPath(valuesPrimary),
      secondary: buildPath(valuesSecondary),
      primaryLabel,
      secondaryLabel,
      yTicks,
      xPos,
    };
  }, [series, metric, isNineHoleOnly, plotW, plotH, pad.left, pad.top]);

  const activeIndex = hoverIdx !== null && hoverIdx < series.length ? hoverIdx : null;
  const activePoint = activeIndex !== null ? series[activeIndex] : null;

  const secondaryStroke =
    metric === 'handicap'
      ? '#4ADE80'
      : metric === 'shortgame'
        ? '#FB923C'
        : metric === 'accuracy'
          ? '#38BDF8'
          : '#B4C4BC';

  const isSecondaryDashed = metric === 'score' || metric === 'handicap';
  const isDenseSeries = series.length > 35;

  const activeMetricOption =
    METRIC_OPTIONS.find((opt) => opt.id === metric) ?? METRIC_OPTIONS[0];

  return (
    <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 flex flex-col justify-between">
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 mb-4">
        <div>
          <div className="inline-flex items-center gap-1.5">
            <h2 className="text-base font-semibold text-[#F5C451]">Performance Progression</h2>
            <StatInfoTooltip
              title={activeMetricOption.helpTitle}
              description={activeMetricOption.helpText}
            />
          </div>
          <p className="text-xs text-[#B4C4BC] mt-0.5">
            {series.length > 0
              ? `${series.length} round${series.length === 1 ? '' : 's'} chronological · Hover or click any round to inspect`
              : 'Log rounds to plot your scoring and shot accuracy trend'}
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-0.5 p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg self-start xl:self-auto">
          {METRIC_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setMetric(opt.id)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metric === opt.id
                  ? 'bg-[#163F2F] text-[#F5C451] font-semibold'
                  : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {!chartData || series.length === 0 ? (
        <div className="h-[260px] flex flex-col items-center justify-center border border-dashed border-[#1F4A38] rounded-lg bg-[#081C15]/60 text-center px-6">
          <p className="text-sm font-medium text-[#E6ECE9]">
            {series.length > 0 && metric === 'handicap'
              ? 'Not enough rounds for Handicap Index'
              : 'No trend data available'}
          </p>
          <p className="text-xs text-[#B4C4BC] mt-1 max-w-sm">
            {series.length === 0
              ? 'Log a round or adjust your active filters to visualize your scoring progression.'
              : metric === 'handicap'
                ? 'At least 3 posted rounds are required to calculate and plot your WHS Handicap Index progression.'
                : 'This metric requires detailed hole stats or putts/fairway tracking.'}
          </p>
        </div>
      ) : (
        <div className="relative">
          <div className="flex flex-wrap items-center gap-5 text-xs text-[#B4C4BC] mb-2">
            <span className="inline-flex items-center gap-2 font-medium text-[#E6ECE9]">
              <span className="w-3.5 h-0.5 bg-[#F5C451] inline-block" />
              {chartData.primaryLabel}
            </span>
            {chartData.secondary.coords.length > 0 && (
              <span className="inline-flex items-center gap-2">
                {isSecondaryDashed ? (
                  <span
                    className="w-3.5 h-0 border-t-2 border-dashed inline-block"
                    style={{ borderColor: secondaryStroke }}
                  />
                ) : (
                  <span
                    className="w-3.5 h-0.5 inline-block"
                    style={{ backgroundColor: secondaryStroke }}
                  />
                )}
                {chartData.secondaryLabel}
              </span>
            )}
          </div>

          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="w-full h-auto overflow-visible select-none"
            onMouseLeave={() => setHoverIdx(null)}
          >
            <defs>
              <linearGradient id="fairwayAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#F5C451" stopOpacity="0.20" />
                <stop offset="100%" stopColor="#F5C451" stopOpacity="0.0" />
              </linearGradient>
            </defs>

            {chartData.yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={pad.left}
                  y1={tick.y}
                  x2={width - pad.right}
                  y2={tick.y}
                  stroke="#1F4A38"
                  strokeWidth="1"
                />
                <text
                  x={pad.left - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  className="fill-[#B4C4BC] text-[11px] font-mono tabular-nums"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {chartData.primary.areaPath && metric !== 'accuracy' && (
              <path d={chartData.primary.areaPath} fill="url(#fairwayAreaGrad)" />
            )}

            {chartData.secondary.path && (
              <path
                d={chartData.secondary.path}
                fill="none"
                stroke={secondaryStroke}
                strokeWidth="2"
                strokeDasharray={isSecondaryDashed ? '5 4' : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {chartData.primary.path && (
              <path
                d={chartData.primary.path}
                fill="none"
                stroke="#F5C451"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}

            {activeIndex !== null && (
              <line
                x1={chartData.xPos(activeIndex)}
                y1={pad.top}
                x2={chartData.xPos(activeIndex)}
                y2={pad.top + plotH}
                stroke="#8DA398"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            )}

            {chartData.secondary.coords.map((pt) => {
              if (metric === 'handicap' && activeIndex !== pt.idx) {
                return null;
              }
              return (
                <circle
                  key={`sec-${pt.idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={activeIndex === pt.idx ? 4.5 : isDenseSeries ? 2 : 3}
                  fill="#0D281E"
                  stroke={secondaryStroke}
                  strokeWidth={isDenseSeries && activeIndex !== pt.idx ? 1.5 : 2}
                />
              );
            })}

            {chartData.primary.coords.map((pt) => (
              <circle
                key={`pri-${pt.idx}`}
                cx={pt.x}
                cy={pt.y}
                r={activeIndex === pt.idx ? 5.5 : isDenseSeries ? 2.25 : 3.75}
                fill={activeIndex === pt.idx ? '#F5C451' : '#0D281E'}
                stroke="#F5C451"
                strokeWidth={isDenseSeries && activeIndex !== pt.idx ? 1.5 : 2.25}
              />
            ))}

            {series.map((pt, idx) => {
              const step = Math.max(1, Math.ceil(series.length / 8));
              const showLabel =
                idx === 0 || idx === series.length - 1 || idx % step === 0;
              return (
                <g key={pt.id}>
                  {showLabel && (
                    <text
                      x={chartData.xPos(idx)}
                      y={height - 10}
                      textAnchor="middle"
                      className="fill-[#B4C4BC] text-[11px] font-mono tabular-nums"
                    >
                      {pt.shortDate}
                    </text>
                  )}
                  <rect
                    x={chartData.xPos(idx) - Math.max(14, plotW / Math.max(1, series.length) / 2)}
                    y={pad.top}
                    width={Math.max(28, plotW / Math.max(1, series.length))}
                    height={plotH + 20}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(idx)}
                    onClick={() => onSelectRound?.(pt.id)}
                  />
                </g>
              );
            })}
          </svg>

          {activePoint && activeIndex !== null && (
            <div
              className="mt-2 px-3.5 py-2.5 bg-[#081C15] border border-[#1F4A38] rounded-lg flex flex-wrap items-center justify-between gap-3 text-xs"
              aria-live="polite"
            >
              <div className="flex flex-wrap items-center gap-2 text-[#E6ECE9]">
                <span className="font-semibold text-[#F5C451]">{activePoint.courseName}</span>
                <span aria-hidden="true" className="text-[#8DA398]">·</span>
                <span className="text-[#B4C4BC]">{activePoint.shortDate}</span>
                <span aria-hidden="true" className="text-[#8DA398]">·</span>
                <span className="text-[#B4C4BC]">{activePoint.holeCount} Holes</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono tabular-nums text-[#E6ECE9]">
                {metric === 'handicap' ? (
                  <>
                    <span>
                      HCP:{' '}
                      <strong className="text-[#F5C451]">
                        {activePoint.handicapIndex !== null
                          ? activePoint.handicapIndex.toFixed(1)
                          : 'Needs 3+ rounds'}
                      </strong>
                      {activePoint.handicapDelta !== null && (
                        <span
                          className={`ml-1.5 ${
                            activePoint.handicapDelta < 0
                              ? 'text-[#4ADE80]'
                              : activePoint.handicapDelta > 0
                                ? 'text-[#FB923C]'
                                : 'text-[#B4C4BC]'
                          }`}
                        >
                          ({activePoint.handicapDelta > 0 ? '+' : ''}
                          {activePoint.handicapDelta.toFixed(1)})
                        </span>
                      )}
                    </span>
                    {activePoint.lowHandicapIndex !== null && (
                      <span className="text-[#4ADE80]">
                        Low: {activePoint.lowHandicapIndex.toFixed(1)}
                      </span>
                    )}
                    <span>
                      Score: <strong>{activePoint.rawScore}</strong> ({formatToPar(activePoint.toPar)})
                    </span>
                    <span>Diff: {activePoint.differential.toFixed(1)}</span>
                  </>
                ) : (
                  <>
                    <span>
                      Score: <strong>{activePoint.rawScore}</strong> ({formatToPar(activePoint.toPar)})
                    </span>
                    <span>Diff: {activePoint.differential.toFixed(1)}</span>
                    {activePoint.girPct !== null && <span>GIR: {activePoint.girPct}%</span>}
                    {activePoint.rawPutts !== null && <span>Putts: {activePoint.rawPutts}</span>}
                    <span className={activePoint.rawPenalties > 0 ? 'text-[#FB923C]' : 'text-[#4ADE80]'}>
                      Penalties: {activePoint.rawPenalties}
                    </span>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
