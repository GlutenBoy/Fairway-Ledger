import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownUp, Layers, Search, Trash2 } from 'lucide-react';
import type { GolfRound } from '../types/golf.ts';
import {
  computeNetScoresByRoundId,
  computeRoundDifferential,
  formatDateWithYear,
  formatToPar,
} from '../utils/golfStats.ts';
import { StatInfoTooltip } from './StatInfoTooltip.tsx';

interface RoundLedgerTableProps {
  rounds: GolfRound[];
  allRounds?: GolfRound[];
  totalRoundsCount?: number;
  activeUserName?: string;
  compact?: boolean;
  onInspectRound: (round: GolfRound) => void;
  onLogRound?: () => void;
  onImportGarmin?: () => void;
  onDeleteSelectedRounds?: (ids: number[]) => Promise<void>;
  onClearAllRounds?: () => Promise<void>;
}

type SortKey = 'date' | 'score' | 'net' | 'diff' | 'penalties';

export function RoundLedgerTable({
  rounds,
  allRounds,
  totalRoundsCount,
  activeUserName,
  compact = false,
  onInspectRound,
  onLogRound,
  onImportGarmin,
  onDeleteSelectedRounds,
  onClearAllRounds,
}: RoundLedgerTableProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortAsc, setSortAsc] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(() => new Set());
  const [lastClickedIdx, setLastClickedIdx] = useState<number | null>(null);
  const [confirmMode, setConfirmMode] = useState<'all' | 'selected' | null>(null);
  const [deleting, setDeleting] = useState(false);
  const selectAllRef = useRef<HTMLInputElement | null>(null);

  const selectionEnabled = !compact && Boolean(onDeleteSelectedRounds);
  const allRoundsCount = totalRoundsCount ?? allRounds?.length ?? rounds.length;

  const netScoreMap = useMemo(
    () => computeNetScoresByRoundId(allRounds ?? rounds),
    [allRounds, rounds],
  );

  const visibleRounds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? rounds.filter(
          (r) =>
            r.courseName.toLowerCase().includes(q) ||
            r.teeName.toLowerCase().includes(q) ||
            r.notes.toLowerCase().includes(q),
        )
      : rounds;

    const sorted = [...filtered].sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'date') {
        cmp = a.playedAt.localeCompare(b.playedAt) || a.id - b.id;
      } else if (sortKey === 'score') {
        cmp = a.totalScore - a.coursePar - (b.totalScore - b.coursePar);
      } else if (sortKey === 'net') {
        const na = netScoreMap.get(a.id)?.netToPar ?? Number.POSITIVE_INFINITY;
        const nb = netScoreMap.get(b.id)?.netToPar ?? Number.POSITIVE_INFINITY;
        cmp = na - nb;
      } else if (sortKey === 'diff') {
        cmp = computeRoundDifferential(a) - computeRoundDifferential(b);
      } else {
        cmp = a.totalPenalties - b.totalPenalties;
      }
      return sortAsc ? cmp : -cmp;
    });

    return compact ? sorted.slice(0, 6) : sorted;
  }, [rounds, netScoreMap, searchQuery, sortKey, sortAsc, compact]);

  // Keep selected rounds strictly aligned to currently visible rounds so hidden/filtered rows are never accidentally deleted
  const selectedVisibleRounds = useMemo(
    () => (selectionEnabled ? visibleRounds.filter((r) => selectedIds.has(r.id)) : []),
    [selectionEnabled, visibleRounds, selectedIds],
  );
  const selectedVisibleIds = useMemo(
    () => selectedVisibleRounds.map((r) => r.id),
    [selectedVisibleRounds],
  );
  const selectedCount = selectedVisibleIds.length;
  const allVisibleSelected =
    selectionEnabled && visibleRounds.length > 0 && selectedCount === visibleRounds.length;
  const someVisibleSelected =
    selectionEnabled && selectedCount > 0 && selectedCount < visibleRounds.length;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someVisibleSelected;
    }
  }, [someVisibleSelected]);

  useEffect(() => {
    const validIds = new Set(rounds.map((r) => r.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<number>();
      for (const id of prev) {
        if (validIds.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rounds]);

  const toggleSelectAllVisible = () => {
    if (!selectionEnabled) return;
    if (allVisibleSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleRounds.map((r) => r.id)));
    }
    setLastClickedIdx(null);
  };

  const toggleSelectRow = (roundId: number, rowIdx: number, shiftKey: boolean) => {
    if (!selectionEnabled) return;
    setSelectedIds((prev) => {
      const next = new Set(prev);
      const willSelect = !prev.has(roundId);

      if (shiftKey && lastClickedIdx !== null && lastClickedIdx < visibleRounds.length) {
        const start = Math.min(lastClickedIdx, rowIdx);
        const end = Math.max(lastClickedIdx, rowIdx);
        for (let i = start; i <= end; i++) {
          const targetId = visibleRounds[i].id;
          if (willSelect) {
            next.add(targetId);
          } else {
            next.delete(targetId);
          }
        }
      } else if (willSelect) {
        next.add(roundId);
      } else {
        next.delete(roundId);
      }
      return next;
    });
    setLastClickedIdx(rowIdx);
  };

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'score' || key === 'net' || key === 'diff' || key === 'penalties');
    }
  };

  return (
    <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-[#1F4A38] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F5C451]">
            {compact ? 'Recent Rounds' : 'Round Ledger'}
          </h2>
          <p className="text-xs text-[#B4C4BC] mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              {rounds.length} recorded round{rounds.length === 1 ? '' : 's'} · Click any row to open full scorecard
            </span>
            {selectedCount > 0 && (
              <>
                <span aria-hidden="true" className="text-[#8DA398]">·</span>
                <span className="font-medium text-[#F5C451]">
                  {selectedCount} selected
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIds(new Set());
                    setLastClickedIdx(null);
                  }}
                  className="text-[#B4C4BC] hover:text-[#E6ECE9] underline cursor-pointer"
                >
                  Clear
                </button>
              </>
            )}
          </p>
        </div>

        {!compact && (
          <div className="flex flex-wrap items-center gap-2.5">
            {onImportGarmin && (
              <button
                type="button"
                onClick={onImportGarmin}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] hover:border-[#F5C451]/50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-[#F5C451]" />
                Garmin Batch Import
              </button>
            )}
            {selectedCount > 0 && onDeleteSelectedRounds ? (
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmMode('selected')}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#FEE2E2] bg-[#7F1D1D]/60 border border-[#F87171]/70 hover:bg-[#991B1B]/80 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Delete Selected Rounds ({selectedCount})
              </button>
            ) : (
              onClearAllRounds &&
              allRoundsCount > 0 && (
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmMode('all')}
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#FCA5A5] bg-[#123528] border border-[#F87171]/40 hover:bg-[#7F1D1D]/40 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete All Rounds
                </button>
              )
            )}
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-[#8DA398] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search course, tees, notes..."
                className="w-full h-9 pl-9 pr-3 text-xs bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
              />
            </div>
          </div>
        )}
      </div>

      {visibleRounds.length === 0 ? (
        <div className="py-12 px-6 text-center">
          <p className="text-sm font-medium text-[#E6ECE9]">
            {rounds.length === 0 ? 'No golf rounds logged yet' : 'No rounds match your search'}
          </p>
          <p className="text-xs text-[#B4C4BC] mt-1">
            {rounds.length === 0
              ? 'Record your first round to start tracking handicap differentials, shot accuracy, and penalty reductions.'
              : 'Clear your search query or adjust your active filters.'}
          </p>
          {rounds.length === 0 && (onLogRound || (!compact && onImportGarmin)) && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2.5">
              {onLogRound && (
                <button
                  type="button"
                  onClick={onLogRound}
                  className="min-h-[40px] px-4 py-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer"
                >
                  Log First Round
                </button>
              )}
              {!compact && onImportGarmin && (
                <button
                  type="button"
                  onClick={onImportGarmin}
                  className="min-h-[40px] px-4 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-lg transition-colors cursor-pointer"
                >
                  <Layers className="w-3.5 h-3.5 text-[#F5C451]" />
                  Garmin Batch Import
                </button>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F4A38] bg-[#123528] text-[11px] font-medium text-[#B4C4BC]">
                {selectionEnabled && (
                  <th className="py-2.5 pl-4 pr-1 w-10">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      checked={allVisibleSelected}
                      onChange={toggleSelectAllVisible}
                      aria-label={
                        allVisibleSelected ? 'Deselect all visible rounds' : 'Select all visible rounds'
                      }
                      className="w-4 h-4 rounded border-[#1F4A38] bg-[#081C15] accent-[#F5C451] cursor-pointer align-middle"
                    />
                  </th>
                )}
                <th className={`py-2.5 ${selectionEnabled ? 'px-3' : 'px-5'} whitespace-nowrap`}>
                  <button
                    type="button"
                    onClick={() => toggleSort('date')}
                    className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer"
                  >
                    Date
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap">Course</th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">Holes</th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('score')}
                    className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer ml-auto"
                  >
                    Score
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">
                  <div className="inline-flex items-center justify-end gap-1 ml-auto">
                    <button
                      type="button"
                      onClick={() => toggleSort('net')}
                      className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer"
                    >
                      Net
                      <ArrowDownUp className="w-3 h-3" />
                    </button>
                    <StatInfoTooltip
                      size="xs"
                      title="Net Score"
                      description="Gross score minus your Course Handicap entering that round (calculated from your prior WHS Handicap Index and the tee's Slope & Course Rating)."
                    />
                  </div>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">
                  <div className="inline-flex items-center justify-end gap-1 ml-auto">
                    <button
                      type="button"
                      onClick={() => toggleSort('diff')}
                      className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer"
                    >
                      Diff
                      <ArrowDownUp className="w-3 h-3" />
                    </button>
                    <StatInfoTooltip
                      size="xs"
                      title="Score Differential"
                      description="WHS Score Differential: (113 ÷ Slope) × (Score − Course Rating), scaled to 18 holes for 9-hole rounds. Used to calculate your Handicap Index."
                    />
                  </div>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">
                  <span className="inline-flex items-center justify-end gap-1">
                    FIR
                    <StatInfoTooltip
                      size="xs"
                      title="Fairways in Regulation"
                      description="Number of tee shots landing in the fairway on Par 4 and Par 5 holes."
                    />
                  </span>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">
                  <span className="inline-flex items-center justify-end gap-1">
                    GIR
                    <StatInfoTooltip
                      size="xs"
                      title="Greens in Regulation"
                      description="Number of greens reached in par minus 2 strokes or fewer (1 on Par 3, 2 on Par 4, 3 on Par 5)."
                    />
                  </span>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">Putts</th>
                <th className="py-2.5 px-5 whitespace-nowrap text-right">
                  <button
                    type="button"
                    onClick={() => toggleSort('penalties')}
                    className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer ml-auto"
                  >
                    Penalties
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F4A38] text-sm">
              {visibleRounds.map((round, rowIdx) => {
                const isSelected = selectionEnabled && selectedIds.has(round.id);
                const toPar = round.totalScore - round.coursePar;
                const netInfo = netScoreMap.get(round.id) ?? null;
                const diff = computeRoundDifferential(round);
                const firStr =
                  round.fairwaysHit !== null && round.fairwaysPossible
                    ? `${Math.round((round.fairwaysHit / round.fairwaysPossible) * 100)}%`
                    : '—';
                const girStr =
                  round.greensHit !== null
                    ? `${Math.round((round.greensHit / round.holeCount) * 100)}%`
                    : '—';

                return (
                  <tr
                    key={round.id}
                    onClick={() => onInspectRound(round)}
                    className={`h-[44px] transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-[#163F2F]/90 hover:bg-[#1B4D3A]'
                        : 'hover:bg-[#163F2F]'
                    }`}
                  >
                    {selectionEnabled && (
                      <td
                        className="py-2.5 pl-4 pr-1 w-10"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelectRow(round.id, rowIdx, e.shiftKey);
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {}}
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleSelectRow(round.id, rowIdx, e.shiftKey);
                          }}
                          aria-label={`Select round on ${formatDateWithYear(round.playedAt)} at ${round.courseName}`}
                          className="w-4 h-4 rounded border-[#1F4A38] bg-[#081C15] accent-[#F5C451] cursor-pointer align-middle"
                        />
                      </td>
                    )}
                    <td
                      className={`py-2.5 ${selectionEnabled ? 'px-3' : 'px-5'} font-mono text-xs tabular-nums text-[#B4C4BC] whitespace-nowrap`}
                    >
                      {formatDateWithYear(round.playedAt)}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span className="font-medium text-[#E6ECE9]">{round.courseName}</span>
                      <span className="text-xs text-[#8DA398] ml-2">
                        · {round.teeName}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[#B4C4BC] whitespace-nowrap">
                      {round.holeCount}H
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className="font-semibold text-[#E6ECE9]">{round.totalScore}</span>
                      <span
                        className={`ml-1.5 text-xs ${
                          toPar <= 0 ? 'text-[#4ADE80] font-medium' : 'text-[#B4C4BC]'
                        }`}
                      >
                        ({formatToPar(toPar)})
                      </span>
                    </td>
                    <td
                      className="py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap"
                      title={
                        netInfo
                          ? `Course HCP ${netInfo.courseHandicap} (Index ${netInfo.handicapIndexUsed.toFixed(1)})`
                          : 'Need at least 3 rounds to calculate Handicap Index'
                      }
                    >
                      {netInfo ? (
                        <>
                          <span className="font-semibold text-[#E6ECE9]">{netInfo.netScore}</span>
                          <span
                            className={`ml-1.5 text-xs ${
                              netInfo.netToPar <= 0 ? 'text-[#4ADE80] font-medium' : 'text-[#B4C4BC]'
                            }`}
                          >
                            ({formatToPar(netInfo.netToPar)})
                          </span>
                        </>
                      ) : (
                        <span className="text-xs text-[#8DA398]">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[#B4C4BC] whitespace-nowrap">
                      {diff}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[#E6ECE9] whitespace-nowrap">
                      {firStr}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[#E6ECE9] whitespace-nowrap">
                      {girStr}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-xs tabular-nums text-[#E6ECE9] whitespace-nowrap">
                      {round.totalPutts ?? '—'}
                    </td>
                    <td
                      className={`py-2.5 px-5 text-right font-mono text-xs tabular-nums whitespace-nowrap ${
                        round.totalPenalties > 0
                          ? 'text-[#FB923C] font-semibold'
                          : 'text-[#4ADE80] font-medium'
                      }`}
                    >
                      {round.totalPenalties}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {confirmMode === 'selected' && onDeleteSelectedRounds && selectedCount > 0 && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-selected-rounds-title"
        >
          <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div>
              <h3 id="delete-selected-rounds-title" className="text-base font-semibold text-[#F5C451]">
                Delete {selectedCount} selected round{selectedCount === 1 ? '' : 's'}
                {activeUserName ? ` for ${activeUserName}` : ''}?
              </h3>
              <p className="text-xs text-[#B4C4BC] mt-1">
                Shared courses, tee boxes, and your remaining rounds will be kept intact.
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/30 text-xs text-[#E6ECE9] space-y-2">
              <p className="leading-relaxed">
                This will{' '}
                <strong className="text-[#FCA5A5]">
                  permanently delete {selectedCount} round{selectedCount === 1 ? '' : 's'}
                </strong>{' '}
                and their hole-by-hole stats from your SQLite database. This cannot be undone.
              </p>
              <ul className="pt-1.5 border-t border-[#F87171]/25 space-y-1 font-mono text-[11px] text-[#E6ECE9]/90">
                {selectedVisibleRounds.slice(0, 5).map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2">
                    <span className="truncate">
                      {formatDateWithYear(r.playedAt)} · {r.courseName}
                    </span>
                    <span className="shrink-0 text-[#B4C4BC]">
                      {r.totalScore} ({formatToPar(r.totalScore - r.coursePar)})
                    </span>
                  </li>
                ))}
                {selectedVisibleRounds.length > 5 && (
                  <li className="text-[#FCA5A5] font-sans">
                    + {selectedVisibleRounds.length - 5} more round
                    {selectedVisibleRounds.length - 5 === 1 ? '' : 's'}
                  </li>
                )}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmMode(null)}
                className="min-h-[40px] px-4 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  try {
                    setDeleting(true);
                    await onDeleteSelectedRounds(selectedVisibleIds);
                    setSelectedIds(new Set());
                    setLastClickedIdx(null);
                    setConfirmMode(null);
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="min-h-[40px] px-4 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deleting
                  ? 'Deleting...'
                  : `Delete ${selectedCount} Selected Round${selectedCount === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmMode === 'all' && onClearAllRounds && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-rounds-title"
        >
          <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div>
              <h3 id="delete-all-rounds-title" className="text-base font-semibold text-[#F5C451]">
                Delete all {allRoundsCount} round{allRoundsCount === 1 ? '' : 's'}
                {activeUserName ? ` for ${activeUserName}` : ''}?
              </h3>
              <p className="text-xs text-[#B4C4BC] mt-1">
                Shared courses, tee boxes, and other players&apos; rounds will be kept intact.
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/30 text-xs text-[#E6ECE9] leading-relaxed">
              This will{' '}
              <strong className="text-[#FCA5A5]">
                permanently delete all {allRoundsCount} logged round{allRoundsCount === 1 ? '' : 's'}
                {activeUserName ? ` for ${activeUserName}` : ''}
              </strong>{' '}
              and hole-by-hole stats from your SQLite database. This cannot be undone.
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmMode(null)}
                className="min-h-[40px] px-4 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  try {
                    setDeleting(true);
                    await onClearAllRounds();
                    setSelectedIds(new Set());
                    setLastClickedIdx(null);
                    setConfirmMode(null);
                  } finally {
                    setDeleting(false);
                  }
                }}
                className="min-h-[40px] px-4 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deleting
                  ? 'Deleting...'
                  : `Delete All ${allRoundsCount} Round${allRoundsCount === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
