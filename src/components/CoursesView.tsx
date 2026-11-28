import { useState } from 'react';
import { Download, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { CourseTemplate, CourseTemplatePayload, GolfRound, HoleCount } from '../types/golf.ts';
import { exportRoundsToCsv, formatToPar } from '../utils/golfStats.ts';

interface CoursesViewProps {
  courses: CourseTemplate[];
  rounds: GolfRound[];
  onSaveCourse: (payload: CourseTemplatePayload) => Promise<void>;
  onDeleteCourse: (id: number, deleteRounds: boolean) => Promise<void>;
  onReloadSampleSeason: () => Promise<void>;
  onClearAllRounds: () => Promise<void>;
  onImportGarmin: () => void;
}

const DEFAULT_18_PARS: Array<3 | 4 | 5> = [
  4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5,
];

export function CoursesView({
  courses,
  rounds,
  onSaveCourse,
  onDeleteCourse,
  onReloadSampleSeason,
  onClearAllRounds,
  onImportGarmin,
}: CoursesViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [teeName, setTeeName] = useState('White');
  const [holeCount, setHoleCount] = useState<HoleCount>(18);
  const [rating, setRating] = useState('71.5');
  const [slope, setSlope] = useState('120');
  const [holePars, setHolePars] = useState<Array<3 | 4 | 5>>(DEFAULT_18_PARS);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [coursePendingDelete, setCoursePendingDelete] = useState<{
    course: CourseTemplate;
    roundCount: number;
  } | null>(null);
  const [deleteAssociatedRounds, setDeleteAssociatedRounds] = useState(true);
  const [deletingCourse, setDeletingCourse] = useState(false);

  const handleToggleHoleCount = (cnt: HoleCount) => {
    setHoleCount(cnt);
    if (cnt === 9) {
      setHolePars((prev) => prev.slice(0, 9));
      setRating('35.5');
    } else {
      setHolePars((prev) =>
        prev.length === 18 ? prev : [...prev.slice(0, 9), ...DEFAULT_18_PARS.slice(9)],
      );
      setRating('71.5');
    }
  };

  const handleCyclePar = (idx: number) => {
    setHolePars((prev) =>
      prev.map((p, i) => (i === idx ? (p === 3 ? 4 : p === 4 ? 5 : 3) : p)),
    );
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Course name is required.');
      return;
    }
    try {
      setSaving(true);
      await onSaveCourse({
        name: name.trim(),
        teeName: teeName.trim() || 'White',
        holeCount,
        courseRating: Number(rating),
        slopeRating: Number(slope),
        holePars: holePars.slice(0, holeCount),
      });
      setName('');
      setShowAddForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save course');
    } finally {
      setSaving(false);
    }
  };

  const handleExportCsv = () => {
    const csv = exportRoundsToCsv(rounds);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fairway-ledger-rounds-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleClear = async () => {
    try {
      setBusyAction(true);
      await onClearAllRounds();
      setConfirmClear(false);
    } finally {
      setBusyAction(false);
    }
  };

  const handleReseed = async () => {
    try {
      setBusyAction(true);
      await onReloadSampleSeason();
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDeleteCourse = async () => {
    if (!coursePendingDelete) return;
    try {
      setDeletingCourse(true);
      await onDeleteCourse(
        coursePendingDelete.course.id,
        coursePendingDelete.roundCount > 0 ? deleteAssociatedRounds : false,
      );
      setCoursePendingDelete(null);
    } finally {
      setDeletingCourse(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-[#F5C451]">Saved Course Library</h2>
          <p className="text-xs text-[#B4C4BC] mt-0.5">
            Courses automatically save to SQLite when you log a round, or add templates ahead of time.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((prev) => !prev)}
          className="min-h-[40px] px-4 inline-flex items-center gap-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          {showAddForm ? 'Close Form' : 'Add Course Template'}
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreateCourse}
          className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 space-y-4"
        >
          {formError && (
            <div className="px-3 py-2 text-xs text-[#FCA5A5] bg-[#7F1D1D]/40 border border-[#F87171]/40 rounded-lg">
              {formError}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-[#B4C4BC] mb-1">Course Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Cypress Point"
                className="w-full h-10 px-3 text-sm border border-[#1F4A38] rounded-lg bg-[#081C15] text-[#E6ECE9] placeholder:text-[#8DA398]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#B4C4BC] mb-1">Tees</label>
              <input
                type="text"
                value={teeName}
                onChange={(e) => setTeeName(e.target.value)}
                className="w-full h-10 px-3 text-sm border border-[#1F4A38] rounded-lg bg-[#081C15] text-[#E6ECE9]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#B4C4BC] mb-1">Rating</label>
              <input
                type="number"
                step="0.1"
                value={rating}
                onChange={(e) => setRating(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-[#1F4A38] rounded-lg bg-[#081C15] text-[#E6ECE9]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#B4C4BC] mb-1">Slope</label>
              <input
                type="number"
                value={slope}
                onChange={(e) => setSlope(e.target.value)}
                className="w-full h-10 px-3 text-sm font-mono tabular-nums border border-[#1F4A38] rounded-lg bg-[#081C15] text-[#E6ECE9]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="inline-flex p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg">
              {([18, 9] as const).map((cnt) => (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => handleToggleHoleCount(cnt)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer ${
                    holeCount === cnt
                      ? 'bg-[#163F2F] text-[#F5C451] font-semibold'
                      : 'text-[#B4C4BC]'
                  }`}
                >
                  {cnt} Holes
                </button>
              ))}
            </div>
            <span className="text-xs text-[#B4C4BC]">
              Click any hole below to cycle Par 3 / 4 / 5 · Total Par:{' '}
              <strong className="font-mono text-[#F5C451]">
                {holePars.slice(0, holeCount).reduce((s, p) => s + p, 0)}
              </strong>
            </span>
          </div>

          <div className="grid grid-cols-9 gap-1.5">
            {holePars.slice(0, holeCount).map((par, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => handleCyclePar(idx)}
                className="min-h-[44px] border border-[#1F4A38] rounded-lg bg-[#081C15] hover:bg-[#163F2F] text-xs font-mono tabular-nums cursor-pointer flex flex-col items-center justify-center"
              >
                <span className="text-[10px] text-[#8DA398]">H{idx + 1}</span>
                <span className="font-semibold text-[#E6ECE9]">P{par}</span>
              </button>
            ))}
          </div>

          <div className="flex justify-end gap-3">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="min-h-[40px] px-4 text-xs font-medium border border-[#1F4A38] rounded-lg text-[#B4C4BC] hover:text-[#E6ECE9] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="min-h-[40px] px-4 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer"
            >
              {saving ? 'Saving...' : 'Save Course'}
            </button>
          </div>
        </form>
      )}

      {courses.length === 0 ? (
        <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-10 text-center">
          <p className="text-sm font-medium text-[#E6ECE9]">No saved courses yet</p>
          <p className="text-xs text-[#B4C4BC] mt-1">
            Courses are automatically added when you save a round, or use Add Course Template above.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {courses.map((course) => {
            const matchingRounds = rounds.filter(
              (r) =>
                r.courseId === course.id ||
                (r.courseId === null &&
                  r.courseName.toLowerCase() === course.name.toLowerCase() &&
                  r.holeCount === course.holeCount),
            );
            const totalPar = course.holePars.reduce((s, p) => s + p, 0);
            const avgScore =
              matchingRounds.length > 0
                ? (
                    matchingRounds.reduce((s, r) => s + r.totalScore, 0) / matchingRounds.length
                  ).toFixed(1)
                : null;
            const bestScore =
              matchingRounds.length > 0
                ? Math.min(...matchingRounds.map((r) => r.totalScore))
                : null;

            return (
              <article
                key={course.id}
                className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="text-sm font-semibold text-[#F5C451]">{course.name}</h3>
                      <p className="text-xs text-[#B4C4BC] mt-0.5">
                        {course.teeName} Tees · {course.holeCount} Holes · Par {totalPar}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteAssociatedRounds(true);
                        setCoursePendingDelete({
                          course,
                          roundCount: matchingRounds.length,
                        });
                      }}
                      aria-label={`Delete ${course.name}`}
                      className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#FCA5A5] hover:bg-[#7F1D1D]/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-3 mt-4 pt-3 border-t border-[#1F4A38] text-xs">
                    <div>
                      <span className="block text-[#B4C4BC]">Rounds</span>
                      <span className="font-mono font-semibold tabular-nums text-[#E6ECE9]">
                        {matchingRounds.length}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[#B4C4BC]">Avg Score</span>
                      <span className="font-mono font-semibold tabular-nums text-[#E6ECE9]">
                        {avgScore ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[#B4C4BC]">Best</span>
                      <span className="font-mono font-semibold tabular-nums text-[#4ADE80]">
                        {bestScore !== null
                          ? `${bestScore} (${formatToPar(bestScore - totalPar)})`
                          : '—'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-[11px] font-mono tabular-nums text-[#8DA398] pt-2 border-t border-[#1F4A38]">
                  Rating {course.courseRating} · Slope {course.slopeRating}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <section className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-[#F5C451]">SQLite Database & Export</h3>
          <p className="text-xs text-[#B4C4BC] mt-0.5">
            All rounds, hole stats, penalty strokes, and course templates persist in your local SQLite database.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onImportGarmin}
            className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer"
          >
            Import Garmin
          </button>

          <button
            type="button"
            disabled={rounds.length === 0}
            onClick={handleExportCsv}
            className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-[#E6ECE9] bg-[#123528] border border-[#1F4A38] hover:bg-[#163F2F] rounded-lg disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          <button
            type="button"
            disabled={busyAction}
            onClick={handleReseed}
            className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-[#E6ECE9] bg-[#123528] border border-[#1F4A38] hover:bg-[#163F2F] rounded-lg cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Load Sample Season
          </button>

          {!confirmClear ? (
            <button
              type="button"
              disabled={rounds.length === 0 || busyAction}
              onClick={() => setConfirmClear(true)}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-[#FCA5A5] bg-[#123528] border border-[#F87171]/40 hover:bg-[#7F1D1D]/40 rounded-lg disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Clear All Rounds
            </button>
          ) : (
            <div className="inline-flex items-center gap-2">
              <button
                type="button"
                disabled={busyAction}
                onClick={handleClear}
                className="min-h-[40px] px-3.5 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer"
              >
                Confirm Clear
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="min-h-[40px] px-3 text-xs font-medium text-[#B4C4BC] border border-[#1F4A38] rounded-lg cursor-pointer"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {coursePendingDelete && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-course-title"
        >
          <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div>
              <h3 id="delete-course-title" className="text-base font-semibold text-[#F5C451]">
                Delete {coursePendingDelete.course.name}?
              </h3>
              <p className="text-xs text-[#B4C4BC] mt-1">
                {coursePendingDelete.course.teeName} Tees · {coursePendingDelete.course.holeCount} Holes
              </p>
            </div>

            {coursePendingDelete.roundCount > 0 ? (
              <div className="space-y-3">
                <p className="text-xs text-[#E6ECE9] leading-relaxed">
                  There {coursePendingDelete.roundCount === 1 ? 'is' : 'are'}{' '}
                  <strong className="font-mono text-[#F5C451]">
                    {coursePendingDelete.roundCount}
                  </strong>{' '}
                  logged round{coursePendingDelete.roundCount === 1 ? '' : 's'} associated with this course.
                </p>

                <label className="flex items-start gap-2.5 p-3 rounded-lg border border-[#1F4A38] bg-[#081C15] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deleteAssociatedRounds}
                    onChange={(e) => setDeleteAssociatedRounds(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-[#F5C451] cursor-pointer"
                  />
                  <span className="text-xs text-[#E6ECE9]">
                    Also delete all {coursePendingDelete.roundCount} associated round
                    {coursePendingDelete.roundCount === 1 ? '' : 's'} and hole stats from SQLite
                    <span className="block text-[11px] text-[#8DA398] mt-0.5">
                      Uncheck to keep the historical rounds in your ledger and remove only the course template.
                    </span>
                  </span>
                </label>
              </div>
            ) : (
              <p className="text-xs text-[#B4C4BC]">
                No logged rounds are associated with this course template. This action cannot be undone.
              </p>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deletingCourse}
                onClick={() => setCoursePendingDelete(null)}
                className="min-h-[40px] px-4 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCourse}
                onClick={handleConfirmDeleteCourse}
                className="min-h-[40px] px-4 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deletingCourse
                  ? 'Deleting...'
                  : coursePendingDelete.roundCount > 0 && deleteAssociatedRounds
                    ? `Delete Course & ${coursePendingDelete.roundCount} Round${coursePendingDelete.roundCount === 1 ? '' : 's'}`
                    : 'Delete Course'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
