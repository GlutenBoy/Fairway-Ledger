import { useState } from 'react';
import { Pencil, Trash2, X } from 'lucide-react';
import type { GolfRound } from '../types/golf.ts';
import {
  computeRoundDifferential,
  formatShortDate,
  formatToPar,
  getEffectiveCourseRating,
} from '../utils/golfStats.ts';
import { ScoreNotation } from './ScoreBadge.tsx';

interface RoundInspectorDrawerProps {
  round: GolfRound | null;
  onClose: () => void;
  onEdit: (round: GolfRound) => void;
  onDelete: (id: number) => Promise<void>;
}

export function RoundInspectorDrawer({
  round,
  onClose,
  onEdit,
  onDelete,
}: RoundInspectorDrawerProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  if (!round) return null;

  const toPar = round.totalScore - round.coursePar;
  const differential = computeRoundDifferential(round);
  const frontNine = round.holes.slice(0, 9);
  const backNine = round.holes.slice(9, 18);

  const handleConfirmDelete = async () => {
    try {
      setDeleting(true);
      await onDelete(round.id);
      setConfirmDelete(false);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  const renderNineTable = (label: string, slice: typeof frontNine) => {
    if (slice.length === 0) return null;
    const sumPar = slice.reduce((s, h) => s + h.par, 0);
    const sumStrokes = slice.reduce((s, h) => s + h.strokes, 0);
    const sumPutts = slice.reduce((s, h) => s + h.putts, 0);
    const sumPenalties = slice.reduce((s, h) => s + h.penalties, 0);

    return (
      <div className="border border-[#1F4A38] rounded-xl overflow-hidden bg-[#0D281E]">
        <div className="px-3.5 py-2 bg-[#123528] border-b border-[#1F4A38] flex items-center justify-between text-xs font-semibold">
          <span className="text-[#F5C451]">{label}</span>
          <span className="font-mono tabular-nums text-[#E6ECE9]">
            {sumStrokes} ({formatToPar(sumStrokes - sumPar)})
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs font-mono tabular-nums border-collapse">
            <thead>
              <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                <th className="py-2 px-3 text-left font-sans font-medium">Hole</th>
                {slice.map((h) => (
                  <th key={h.holeNumber} className="py-2 px-2 text-center font-medium">
                    {h.holeNumber}
                  </th>
                ))}
                <th className="py-2 px-3 text-right font-sans font-semibold text-[#F5C451] border-l border-[#1F4A38]">
                  Sum
                </th>
              </tr>
            </thead>
            <tbody>
              <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                <td className="py-2 px-3 font-sans">Par</td>
                {slice.map((h) => (
                  <td key={h.holeNumber} className="py-2 px-2 text-center">
                    {h.par}
                  </td>
                ))}
                <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                  {sumPar}
                </td>
              </tr>
              <tr className="border-b border-[#1F4A38]">
                <td className="py-2 px-3 font-sans font-medium text-[#E6ECE9]">Score</td>
                {slice.map((h) => (
                  <td key={h.holeNumber} className="py-1.5 px-1 text-center">
                    <ScoreNotation strokes={h.strokes} par={h.par} />
                  </td>
                ))}
                <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                  {sumStrokes}
                </td>
              </tr>
              <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                <td className="py-2 px-3 font-sans">Putts</td>
                {slice.map((h) => (
                  <td key={h.holeNumber} className="py-2 px-2 text-center">
                    {h.putts}
                  </td>
                ))}
                <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                  {sumPutts}
                </td>
              </tr>
              <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                <td className="py-2 px-3 font-sans">Penalties</td>
                {slice.map((h) => (
                  <td
                    key={h.holeNumber}
                    className={`py-2 px-2 text-center ${
                      h.penalties > 0 ? 'text-[#FB923C] font-semibold bg-[#9A3412]/30' : ''
                    }`}
                  >
                    {h.penalties}
                  </td>
                ))}
                <td
                  className={`py-2 px-3 text-right font-semibold border-l border-[#1F4A38] ${
                    sumPenalties > 0 ? 'text-[#FB923C]' : 'text-[#E6ECE9]'
                  }`}
                >
                  {sumPenalties}
                </td>
              </tr>
              <tr className="text-[#B4C4BC]">
                <td className="py-2 px-3 font-sans">FIR / GIR</td>
                {slice.map((h) => (
                  <td key={h.holeNumber} className="py-2 px-1 text-center text-[10px]">
                    <span>
                      {h.par === 3 || h.fairway === 'na'
                        ? '—'
                        : h.fairway === 'hit'
                          ? 'F'
                          : h.fairway === 'left'
                            ? 'L'
                            : 'R'}
                    </span>
                    <span className="text-[#3A6B56]">/</span>
                    <span className={h.gir ? 'text-[#4ADE80] font-semibold' : ''}>
                      {h.gir ? 'G' : '·'}
                    </span>
                  </td>
                ))}
                <td className="py-2 px-3 text-right text-[11px] border-l border-[#1F4A38]">
                  {slice.filter((h) => h.gir).length}G
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex justify-end">
      <div className="bg-[#081C15] w-full max-w-2xl h-full border-l border-[#1F4A38] flex flex-col shadow-2xl">
        <div className="px-6 py-4 bg-[#0D281E] border-b border-[#1F4A38] flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-[#F5C451]">{round.courseName}</h2>
            <p className="text-xs text-[#B4C4BC] mt-0.5">
              {formatShortDate(round.playedAt)} ({round.playedAt}) · {round.teeName} Tees ·{' '}
              {round.holeCount} Holes · Rating {getEffectiveCourseRating(round)} / Slope{' '}
              {round.slopeRating}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setConfirmDelete(false);
              onClose();
            }}
            aria-label="Close round inspector"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-3 border border-[#1F4A38] rounded-xl p-4 bg-[#0D281E]">
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">Score</span>
              <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {round.totalScore}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">To Par</span>
              <span
                className={`text-lg font-mono font-semibold tabular-nums ${
                  toPar <= 0 ? 'text-[#4ADE80]' : 'text-[#E6ECE9]'
                }`}
              >
                {formatToPar(toPar)}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">Diff</span>
              <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {differential}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">Putts</span>
              <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {round.totalPutts ?? '—'}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">Penalties</span>
              <span
                className={`text-lg font-mono font-semibold tabular-nums ${
                  round.totalPenalties > 0 ? 'text-[#FB923C]' : 'text-[#4ADE80]'
                }`}
              >
                {round.totalPenalties}
              </span>
            </div>
            <div>
              <span className="block text-[11px] text-[#B4C4BC]">GIR</span>
              <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                {round.greensHit !== null ? `${round.greensHit}/${round.holeCount}` : '—'}
              </span>
            </div>
          </div>

          {round.notes && (
            <div className="text-sm text-[#E6ECE9] border border-[#1F4A38] rounded-xl p-4 bg-[#0D281E]">
              <span className="block text-xs font-medium text-[#F5C451] mb-1">Round Notes</span>
              {round.notes}
            </div>
          )}

          {round.entryMode === 'detailed' && round.holes.length > 0 ? (
            <div className="space-y-4">
              {renderNineTable('Front Nine', frontNine)}
              {renderNineTable('Back Nine', backNine)}
              <p className="text-xs text-[#8DA398]">
                Scorecard notation: Double circle = Eagle or better · Circle = Birdie · Square = Bogey · Double square = Double Bogey+ · FIR/GIR: F/L/R = Fairway Hit/Left/Right, G = Green in Regulation.
              </p>
            </div>
          ) : (
            <div className="border border-dashed border-[#1F4A38] rounded-xl p-6 text-center bg-[#0D281E]">
              <p className="text-sm font-medium text-[#E6ECE9]">Quick Summary Round</p>
              <p className="text-xs text-[#B4C4BC] mt-1">
                Logged without hole-by-hole breakdown. Click Edit Round to switch to Hole-by-Hole mode and add per-hole details.
              </p>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#1F4A38] bg-[#0D281E] flex flex-wrap items-center justify-between gap-3">
          {!confirmDelete ? (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-[#FCA5A5] hover:bg-[#7F1D1D]/40 rounded-lg border border-[#F87171]/40 bg-[#123528] transition-colors cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Round
            </button>
          ) : (
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#FCA5A5] font-medium">Remove this round?</span>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmDelete}
                className="min-h-[36px] px-3 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer"
              >
                {deleting ? 'Deleting...' : 'Confirm'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="min-h-[36px] px-3 text-xs font-medium text-[#B4C4BC] bg-[#123528] border border-[#1F4A38] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              onClose();
              onEdit(round);
            }}
            className="min-h-[40px] px-4 inline-flex items-center gap-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
            Edit Round
          </button>
        </div>
      </div>
    </div>
  );
}
