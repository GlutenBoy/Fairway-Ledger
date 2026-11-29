import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus } from 'lucide-react';
import {
  addCourseTeeBoxApi,
  clearCoursesApi,
  clearRoundsApi,
  createRoundApi,
  deleteCourseApi,
  deleteCourseTeeBoxApi,
  deleteRoundApi,
  fetchCourses,
  fetchRounds,
  mergeDuplicateCoursesApi,
  saveCourseApi,
  seedSeasonApi,
  updateCourseTeeBoxApi,
  updateRoundApi,
} from './api/golfApi.ts';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { CoursesView } from './components/CoursesView.tsx';
import { GarminImportModal } from './components/GarminImportModal.tsx';
import { RoundInspectorDrawer } from './components/RoundInspectorDrawer.tsx';
import { RoundLedgerTable } from './components/RoundLedgerTable.tsx';
import { ScorecardModal } from './components/ScorecardModal.tsx';
import { TrendChart } from './components/TrendChart.tsx';
import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  CourseTemplatePayload,
  GolfRound,
  GolfRoundPayload,
} from './types/golf.ts';
import {
  computePerformanceAnalytics,
  formatDateWithYear,
  formatToPar,
} from './utils/golfStats.ts';

type NavTab = 'overview' | 'rounds' | 'analytics' | 'courses';
type TimeWindow = '5' | '10' | 'all';
type HoleFilter = 'all' | '18' | '9';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [rounds, setRounds] = useState<GolfRound[]>([]);
  const [courses, setCourses] = useState<CourseTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [holeFilter, setHoleFilter] = useState<HoleFilter>('all');
  const [courseFilter, setCourseFilter] = useState<string>('all');

  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [garminImportOpen, setGarminImportOpen] = useState(false);
  const [editingRound, setEditingRound] = useState<GolfRound | null>(null);
  const [inspectedRoundId, setInspectedRoundId] = useState<number | null>(null);

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const [loadedRounds, loadedCourses] = await Promise.all([fetchRounds(), fetchCourses()]);
      setRounds(loadedRounds);
      setCourses(loadedCourses);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect to SQLite database');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const uniqueCourseNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of courses) {
      const key = c.name.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, c.name.trim());
    }
    for (const r of rounds) {
      const key = r.courseName.trim().toLowerCase();
      if (key && !map.has(key)) map.set(key, r.courseName.trim());
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [rounds, courses]);

  const filteredRounds = useMemo(() => {
    let result = [...rounds].sort((a, b) => {
      const cmp = b.playedAt.localeCompare(a.playedAt);
      return cmp !== 0 ? cmp : b.id - a.id;
    });

    if (holeFilter === '18') {
      result = result.filter((r) => r.holeCount === 18);
    } else if (holeFilter === '9') {
      result = result.filter((r) => r.holeCount === 9);
    }

    if (courseFilter !== 'all') {
      const targetCourse = courseFilter.trim().toLowerCase();
      result = result.filter((r) => r.courseName.trim().toLowerCase() === targetCourse);
    }

    if (timeWindow === '5') {
      result = result.slice(0, 5);
    } else if (timeWindow === '10') {
      result = result.slice(0, 10);
    }

    return result;
  }, [rounds, holeFilter, courseFilter, timeWindow]);

  const analytics = useMemo(
    () => computePerformanceAnalytics(filteredRounds),
    [filteredRounds],
  );

  const inspectedRound = useMemo(
    () => rounds.find((r) => r.id === inspectedRoundId) ?? null,
    [rounds, inspectedRoundId],
  );

  const handleOpenNewRound = () => {
    setEditingRound(null);
    setScorecardOpen(true);
  };

  const handleOpenEditRound = (round: GolfRound) => {
    setEditingRound(round);
    setScorecardOpen(true);
  };

  const handleSaveRound = async (payload: GolfRoundPayload, editingId?: number) => {
    if (editingId) {
      await updateRoundApi(editingId, payload);
      showToast('Round updated in SQLite');
    } else {
      await createRoundApi(payload);
      showToast('Round saved to SQLite');
    }
    const [updatedRounds, updatedCourses] = await Promise.all([fetchRounds(), fetchCourses()]);
    setRounds(updatedRounds);
    setCourses(updatedCourses);
  };

  const handleDeleteRound = async (id: number) => {
    await deleteRoundApi(id);
    setRounds((prev) => prev.filter((r) => r.id !== id));
    showToast('Round deleted');
  };

  const handleSaveCourse = async (payload: CourseTemplatePayload) => {
    const saved = await saveCourseApi(payload);
    setCourses((prev) => {
      const rest = prev.filter((c) => c.id !== saved.id);
      return [saved, ...rest];
    });
    showToast('Course template saved');
  };

  const handleAddTeeBox = async (
    courseId: number,
    payload: CourseTeeBoxPayload,
  ): Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }> => {
    const result = await addCourseTeeBoxApi(courseId, payload);
    setCourses((prev) => prev.map((c) => (c.id === result.course.id ? result.course : c)));
    showToast(`Saved "${result.teeBox.name}" tee box`);
    return result;
  };

  const handleUpdateTeeBox = async (
    courseId: number,
    teeBoxId: number,
    payload: CourseTeeBoxPayload,
  ): Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }> => {
    const result = await updateCourseTeeBoxApi(courseId, teeBoxId, payload);
    setCourses((prev) => prev.map((c) => (c.id === result.course.id ? result.course : c)));
    showToast(`Updated "${result.teeBox.name}" tee box`);
    return result;
  };

  const handleDeleteTeeBox = async (courseId: number, teeBoxId: number): Promise<CourseTemplate> => {
    const updatedCourse = await deleteCourseTeeBoxApi(courseId, teeBoxId);
    setCourses((prev) => prev.map((c) => (c.id === updatedCourse.id ? updatedCourse : c)));
    showToast('Tee box removed');
    return updatedCourse;
  };

  const handleDeleteCourse = async (id: number, deleteRounds: boolean) => {
    const res = await deleteCourseApi(id, deleteRounds);
    setCourses((prev) => prev.filter((c) => c.id !== id));
    if (deleteRounds && res.deletedRoundsCount > 0) {
      const updatedRounds = await fetchRounds();
      setRounds(updatedRounds);
      showToast(
        `Course and ${res.deletedRoundsCount} associated round${res.deletedRoundsCount === 1 ? '' : 's'} deleted`,
      );
    } else {
      showToast('Course template removed');
    }
  };

  const handleMergeDuplicateCourses = async () => {
    const res = await mergeDuplicateCoursesApi();
    setCourses(res.courses);
    setRounds(res.rounds);
    if (res.removedCourses > 0) {
      showToast(
        `Merged ${res.removedCourses} duplicate course${res.removedCourses === 1 ? '' : 's'}`,
      );
    } else {
      showToast('No duplicate courses found');
    }
  };

  const handleReloadSampleSeason = async () => {
    const res = await seedSeasonApi();
    setRounds(res.rounds);
    setCourses(res.courses);
    setTimeWindow('all');
    setHoleFilter('all');
    setCourseFilter('all');
    showToast('Loaded 8-round sample season');
  };

  const handleClearAllRounds = async () => {
    await clearRoundsApi();
    setRounds([]);
    showToast('All rounds cleared');
  };

  const handleDeleteAllCourses = async () => {
    const res = await clearCoursesApi();
    setCourses([]);
    setRounds([]);
    setCourseFilter('all');
    showToast(
      `Deleted ${res.deletedCoursesCount} course${res.deletedCoursesCount === 1 ? '' : 's'} and ${res.deletedRoundsCount} round${res.deletedRoundsCount === 1 ? '' : 's'}`,
    );
  };

  const handleGarminImported = async (importedCount: number) => {
    const [updatedRounds, updatedCourses] = await Promise.all([fetchRounds(), fetchCourses()]);
    setRounds(updatedRounds);
    setCourses(updatedCourses);
    showToast(`Imported ${importedCount} Garmin round${importedCount === 1 ? '' : 's'} to SQLite`);
  };

  const handleSelectCourse = (course: CourseTemplate) => {
    setCourseFilter(course.name);
    setHoleFilter('all');
    setTimeWindow('all');
    setActiveTab('rounds');
  };

  const resetFilters = () => {
    setTimeWindow('all');
    setHoleFilter('all');
    setCourseFilter('all');
  };

  const hasActiveFilters =
    timeWindow !== 'all' || holeFilter !== 'all' || courseFilter !== 'all';

  return (
    <div className="min-h-screen bg-[#081C15] text-[#E6ECE9] flex flex-col">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-[#0D281E] border-b border-[#1F4A38] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#overview"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            className="font-display text-lg font-bold tracking-tight text-[#F5C451] whitespace-nowrap shrink-0"
          >
            Fairway Ledger
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {(
              [
                { id: 'overview', label: 'Overview' },
                { id: 'rounds', label: 'Rounds' },
                { id: 'analytics', label: 'Analytics' },
                { id: 'courses', label: 'Courses' },
              ] as const
            ).map((tab) => {
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-[#F5C451] text-[#F5C451] font-semibold'
                      : 'border-transparent text-[#B4C4BC] hover:text-[#E6ECE9]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleOpenNewRound}
              className="min-h-[40px] px-4 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              Log Round
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav className="md:hidden flex items-center justify-around border-t border-[#1F4A38] bg-[#0D281E] px-2">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'rounds', label: 'Rounds' },
              { id: 'analytics', label: 'Analytics' },
              { id: 'courses', label: 'Courses' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[44px] px-3 text-xs font-medium border-b-2 whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'border-[#F5C451] text-[#F5C451] font-semibold'
                  : 'border-transparent text-[#B4C4BC]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        {errorMsg && (
          <div className="px-4 py-3 rounded-xl border border-[#F87171]/40 bg-[#7F1D1D]/40 flex items-center justify-between gap-4">
            <span className="text-xs font-medium text-[#FCA5A5]">{errorMsg}</span>
            <button
              type="button"
              onClick={loadData}
              className="px-3 py-1.5 text-xs font-semibold text-[#FCA5A5] bg-[#0D281E] border border-[#F87171]/40 rounded-lg cursor-pointer"
            >
              Retry
            </button>
          </div>
        )}

        {activeTab !== 'courses' && (
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold text-[#F5C451] tracking-tight">
                {activeTab === 'overview'
                  ? 'Performance Overview'
                  : activeTab === 'rounds'
                    ? 'Round History'
                    : 'Shot & Penalty Analytics'}
              </h1>
              <p className="text-xs text-[#B4C4BC] mt-0.5">
                {rounds.length > 0
                  ? `${filteredRounds.length} of ${rounds.length} rounds shown · ${analytics.totalHolesPlayed} total holes tracked`
                  : 'Ready to track your first golf round'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex p-1 bg-[#0D281E] border border-[#1F4A38] rounded-lg">
                {(
                  [
                    { id: '5', label: 'Last 5' },
                    { id: '10', label: 'Last 10' },
                    { id: 'all', label: 'All Rounds' },
                  ] as const
                ).map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => setTimeWindow(w.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      timeWindow === w.id
                        ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                        : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex p-1 bg-[#0D281E] border border-[#1F4A38] rounded-lg">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: '18', label: '18H' },
                    { id: '9', label: '9H' },
                  ] as const
                ).map((hf) => (
                  <button
                    key={hf.id}
                    type="button"
                    onClick={() => setHoleFilter(hf.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      holeFilter === hf.id
                        ? 'bg-[#163F2F] text-[#F5C451] font-semibold'
                        : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                    }`}
                  >
                    {hf.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter by course"
                value={courseFilter}
                onChange={(e) => setCourseFilter(e.target.value)}
                className="h-9 px-3 text-xs font-medium bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30"
              >
                <option value="all">All Courses</option>
                {uniqueCourseNames.map((cName) => (
                  <option key={cName} value={cName}>
                    {cName}
                  </option>
                ))}
              </select>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="h-9 px-3 text-xs font-medium text-[#F5C451] hover:text-[#FCD34D] underline underline-offset-4 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[0, 1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-[108px] bg-[#0D281E] border border-[#1F4A38] rounded-xl animate-pulse"
                />
              ))}
            </div>
            <div className="h-[340px] bg-[#0D281E] border border-[#1F4A38] rounded-xl animate-pulse" />
          </div>
        ) : activeTab === 'courses' ? (
          <CoursesView
            courses={courses}
            rounds={rounds}
            onSelectCourse={handleSelectCourse}
            onSaveCourse={handleSaveCourse}
            onAddTeeBox={handleAddTeeBox}
            onUpdateTeeBox={handleUpdateTeeBox}
            onDeleteTeeBox={handleDeleteTeeBox}
            onDeleteCourse={handleDeleteCourse}
            onDeleteAllCourses={handleDeleteAllCourses}
            onMergeDuplicateCourses={handleMergeDuplicateCourses}
            onReloadSampleSeason={handleReloadSampleSeason}
            onImportGarmin={() => setGarminImportOpen(true)}
          />
        ) : activeTab === 'rounds' ? (
          <RoundLedgerTable
            rounds={filteredRounds}
            allRounds={rounds}
            totalRoundsCount={rounds.length}
            onInspectRound={(r) => setInspectedRoundId(r.id)}
            onLogRound={handleOpenNewRound}
            onImportGarmin={() => setGarminImportOpen(true)}
            onClearAllRounds={handleClearAllRounds}
          />
        ) : activeTab === 'analytics' ? (
          <AnalyticsView
            analytics={analytics}
            rounds={filteredRounds}
            onLogRound={handleOpenNewRound}
          />
        ) : (
          <>
            <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5">
                <span className="text-xs font-medium text-[#B4C4BC]">Handicap Index</span>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                    {analytics.handicapIndex !== null
                      ? analytics.handicapIndex.toFixed(1)
                      : 'Need 3 rds'}
                  </span>
                  {analytics.handicapDelta !== null && (
                    <span
                      className={`text-xs font-mono tabular-nums font-medium ${
                        analytics.handicapDelta <= 0 ? 'text-[#4ADE80]' : 'text-[#FB923C]'
                      }`}
                    >
                      {analytics.handicapDelta > 0 ? `+${analytics.handicapDelta}` : analytics.handicapDelta} last rd
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#8DA398] mt-2 font-mono tabular-nums">
                  {analytics.lowHandicapIndex !== null
                    ? `Low index: ${analytics.lowHandicapIndex.toFixed(1)}`
                    : 'WHS-adjusted estimate'}
                </p>
              </div>

              <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5">
                <span className="text-xs font-medium text-[#B4C4BC]">
                  Scoring Average {analytics.isNineHoleOnly ? '(9H)' : '(18H Equiv)'}
                </span>
                <div className="mt-2 flex items-baseline justify-between gap-2">
                  <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                    {analytics.scoringAverage !== null ? analytics.scoringAverage.toFixed(1) : '—'}
                  </span>
                  {analytics.scoringDeltaRecent !== null && (
                    <span
                      className={`text-xs font-mono tabular-nums font-medium ${
                        analytics.scoringDeltaRecent <= 0 ? 'text-[#4ADE80]' : 'text-[#FB923C]'
                      }`}
                    >
                      {analytics.scoringDeltaRecent > 0
                        ? `+${analytics.scoringDeltaRecent}`
                        : analytics.scoringDeltaRecent}{' '}
                      recent
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#8DA398] mt-2 font-mono tabular-nums">
                  {analytics.bestRound
                    ? `Best: ${analytics.bestRound.totalScore} (${formatToPar(analytics.bestRound.totalScore - analytics.bestRound.coursePar)}) · ${formatDateWithYear(analytics.bestRound.playedAt)}`
                    : 'No rounds recorded'}
                </p>
              </div>

              <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5">
                <span className="text-xs font-medium text-[#B4C4BC]">Greens & Fairways</span>
                <div className="mt-2 flex items-baseline gap-4">
                  <div>
                    <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                      {analytics.girPct !== null ? `${analytics.girPct}%` : '—'}
                    </span>
                    <span className="text-xs text-[#8DA398] ml-1">GIR</span>
                  </div>
                  <div>
                    <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                      {analytics.firPct !== null ? `${analytics.firPct}%` : '—'}
                    </span>
                    <span className="text-xs text-[#8DA398] ml-1">FIR</span>
                  </div>
                </div>
                <p className="text-xs text-[#8DA398] mt-2 font-mono tabular-nums">
                  {analytics.girPossibleCount > 0
                    ? `${analytics.girHitCount}/${analytics.girPossibleCount} greens · Scrambling ${analytics.scramblingPct ?? '—'}%`
                    : 'Track hole stats for GIR & FIR'}
                </p>
              </div>

              <div className="bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5">
                <span className="text-xs font-medium text-[#B4C4BC]">Putts & Penalties</span>
                <div className="mt-2 flex items-baseline gap-4">
                  <div>
                    <span className="text-2xl font-mono font-semibold tabular-nums text-[#E6ECE9]">
                      {analytics.puttsPerRound !== null ? analytics.puttsPerRound.toFixed(1) : '—'}
                    </span>
                    <span className="text-xs text-[#8DA398] ml-1">putts</span>
                  </div>
                  <div>
                    <span
                      className={`text-2xl font-mono font-semibold tabular-nums ${
                        (analytics.penaltiesPerRound ?? 0) > 1.5
                          ? 'text-[#FB923C]'
                          : 'text-[#4ADE80]'
                      }`}
                    >
                      {analytics.penaltiesPerRound !== null
                        ? analytics.penaltiesPerRound.toFixed(1)
                        : '—'}
                    </span>
                    <span className="text-xs text-[#8DA398] ml-1">pen/rd</span>
                  </div>
                </div>
                <p className="text-xs text-[#8DA398] mt-2 font-mono tabular-nums">
                  {analytics.penaltyFreeHolesPct !== null
                    ? `${analytics.penaltyFreeHolesPct}% penalty-free holes · ${analytics.puttsPerGir ?? '—'} putts/GIR`
                    : `${analytics.totalPenalties} total penalties logged`}
                </p>
              </div>
            </section>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              <div className="lg:col-span-8 flex flex-col">
                <TrendChart
                  series={analytics.trendSeries}
                  isNineHoleOnly={analytics.isNineHoleOnly}
                  onSelectRound={(id) => setInspectedRoundId(id)}
                />
              </div>

              <aside className="lg:col-span-4 bg-[#0D281E] border border-[#1F4A38] rounded-xl p-5 flex flex-col justify-between gap-5">
                <div>
                  <h2 className="text-base font-semibold text-[#F5C451]">Shot & Penalty Breakdown</h2>
                  <p className="text-xs text-[#B4C4BC] mt-0.5">
                    Where strokes are saved or lost
                  </p>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E6ECE9]">Scoring Mix</span>
                    <span className="font-mono tabular-nums text-[#B4C4BC]">
                      {analytics.scoringDistribution.total} holes
                    </span>
                  </div>
                  {analytics.scoringDistribution.total > 0 ? (
                    <>
                      <div className="h-2.5 w-full rounded-xs overflow-hidden flex bg-[#081C15]">
                        {[
                          {
                            val: analytics.scoringDistribution.eaglesOrBetter,
                            cls: 'bg-[#F5C451]',
                          },
                          { val: analytics.scoringDistribution.birdies, cls: 'bg-[#4ADE80]' },
                          { val: analytics.scoringDistribution.pars, cls: 'bg-[#64748B]' },
                          { val: analytics.scoringDistribution.bogeys, cls: 'bg-[#FB923C]' },
                          {
                            val: analytics.scoringDistribution.doublesOrWorse,
                            cls: 'bg-[#F87171]',
                          },
                        ].map((seg, idx) => (
                          <div
                            key={idx}
                            className={seg.cls}
                            style={{
                              width: `${(seg.val / analytics.scoringDistribution.total) * 100}%`,
                            }}
                          />
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-[#B4C4BC]">
                        <span>
                          Birdie+: {analytics.scoringDistribution.eaglesOrBetter + analytics.scoringDistribution.birdies}
                        </span>
                        <span>Par: {analytics.scoringDistribution.pars}</span>
                        <span>Bogey: {analytics.scoringDistribution.bogeys}</span>
                        <span>Double+: {analytics.scoringDistribution.doublesOrWorse}</span>
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[#B4C4BC]">Log detailed holes to see scoring mix.</p>
                  )}
                </div>

                <div className="pt-3 border-t border-[#1F4A38] space-y-2">
                  <span className="block text-xs font-medium text-[#E6ECE9]">
                    Average by Par Type
                  </span>
                  <div className="grid grid-cols-3 gap-2">
                    {analytics.parTypeStats.map((pt) => (
                      <div
                        key={pt.par}
                        className="p-2.5 rounded-lg bg-[#081C15] border border-[#1F4A38]"
                      >
                        <span className="block text-[11px] text-[#B4C4BC]">Par {pt.par}</span>
                        <span className="text-sm font-mono font-semibold tabular-nums text-[#E6ECE9]">
                          {pt.avgScore !== null ? pt.avgScore.toFixed(2) : '—'}
                        </span>
                        <span className="block text-[10px] font-mono tabular-nums text-[#8DA398]">
                          {pt.avgToPar !== null
                            ? `${pt.avgToPar >= 0 ? '+' : ''}${pt.avgToPar.toFixed(2)}`
                            : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-[#1F4A38] space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#E6ECE9]">Penalty Shot Impact</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('analytics')}
                      className="text-xs font-medium text-[#F5C451] hover:underline cursor-pointer"
                    >
                      Deep dive
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <span className="block text-[#B4C4BC]">Clean Hole Avg</span>
                      <span className="font-mono font-semibold tabular-nums text-[#4ADE80]">
                        {analytics.avgToParCleanHole !== null
                          ? `${analytics.avgToParCleanHole >= 0 ? '+' : ''}${analytics.avgToParCleanHole.toFixed(2)} vs par`
                          : '—'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[#B4C4BC]">Penalty Hole Avg</span>
                      <span className="font-mono font-semibold tabular-nums text-[#FB923C]">
                        {analytics.avgToParPenaltyHole !== null
                          ? `+${analytics.avgToParPenaltyHole.toFixed(2)} vs par`
                          : '0 penalties'}
                      </span>
                    </div>
                  </div>
                </div>
              </aside>
            </div>

            <div className="space-y-3">
              <RoundLedgerTable
                rounds={filteredRounds}
                allRounds={rounds}
                compact
                onInspectRound={(r) => setInspectedRoundId(r.id)}
                onLogRound={handleOpenNewRound}
              />
              {filteredRounds.length > 6 && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveTab('rounds')}
                    className="text-xs font-semibold text-[#F5C451] hover:underline cursor-pointer"
                  >
                    View all {filteredRounds.length} rounds
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </main>

      <ScorecardModal
        isOpen={scorecardOpen}
        initialRound={editingRound}
        courses={courses}
        onClose={() => setScorecardOpen(false)}
        onSave={handleSaveRound}
        onAddTeeBox={handleAddTeeBox}
        onOpenGarminImport={() => setGarminImportOpen(true)}
      />

      <GarminImportModal
        isOpen={garminImportOpen}
        existingRounds={rounds}
        courses={courses}
        onClose={() => setGarminImportOpen(false)}
        onImported={handleGarminImported}
      />

      <RoundInspectorDrawer
        round={inspectedRound}
        onClose={() => setInspectedRoundId(null)}
        onEdit={handleOpenEditRound}
        onDelete={handleDeleteRound}
      />

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 bg-[#123528] border border-[#F5C451]/60 text-[#F5C451] text-xs font-medium rounded-lg shadow-lg"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
