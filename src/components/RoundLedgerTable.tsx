import { useMemo, useState } from 'react';
import { ArrowDownUp, Search } from 'lucide-react';
import type { GolfRound } from '../types/golf.ts';
import { computeRoundDifferential, formatShortDate, formatToPar } from '../utils/golfStats.ts';

interface RoundLedgerTableProps {
  rounds: GolfRound[];
  compact?: boolean;
  onInspectRound: (round: GolfRound) => void;
  onLogRound?: () => void;
  onImportGarmin?: () => void;
}

type SortKey = 'date' | 'score' | 'diff' | 'penalties';

export function RoundLedgerTable({
  rounds,
  compact = false,
  onInspectRound,
  onLogRound,
  onImportGarmin,
}: RoundLedgerTableProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortAsc, setSortAsc] = useState(false);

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
      } else if (sortKey === 'diff') {
        cmp = computeRoundDifferential(a) - computeRoundDifferential(b);
      } else {
        cmp = a.totalPenalties - b.totalPenalties;
      }
      return sortAsc ? cmp : -cmp;
    });

    return compact ? sorted.slice(0, 6) : sorted;
  }, [rounds, searchQuery, sortKey, sortAsc, compact]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === 'score' || key === 'diff' || key === 'penalties');
    }
  };

  return (
    <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-[#1F4A38] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#F5C451]">
            {compact ? 'Recent Rounds' : 'Round Ledger'}
          </h2>
          <p className="text-xs text-[#B4C4BC] mt-0.5">
            {rounds.length} recorded round{rounds.length === 1 ? '' : 's'} · Click any row to open full scorecard
          </p>
        </div>

        {!compact && (
          <div className="flex flex-wrap items-center gap-2.5">
            {onImportGarmin && (
              <button
                type="button"
                onClick={onImportGarmin}
                className="h-9 px-3.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Import Garmin
              </button>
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
          {rounds.length === 0 && onLogRound && (
            <button
              type="button"
              onClick={onLogRound}
              className="mt-4 min-h-[40px] px-4 py-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer"
            >
              Log First Round
            </button>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#1F4A38] bg-[#123528] text-[11px] font-medium text-[#B4C4BC]">
                <th className="py-2.5 px-5 whitespace-nowrap">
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
                  <button
                    type="button"
                    onClick={() => toggleSort('diff')}
                    className="inline-flex items-center gap-1 hover:text-[#F5C451] cursor-pointer ml-auto"
                  >
                    Diff
                    <ArrowDownUp className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">FIR</th>
                <th className="py-2.5 px-4 whitespace-nowrap text-right">GIR</th>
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
              {visibleRounds.map((round) => {
                const toPar = round.totalScore - round.coursePar;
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
                    className="h-[44px] hover:bg-[#163F2F] transition-colors cursor-pointer"
                  >
                    <td className="py-2.5 px-5 font-mono text-xs tabular-nums text-[#B4C4BC] whitespace-nowrap">
                      {formatShortDate(round.playedAt)}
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
    </section>
  );
}
