import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Upload } from 'lucide-react';
import {
  addCourseTeeBoxApi,
  clearCoursesApi,
  clearRoundsApi,
  createRoundApi,
  createUserApi,
  deleteCourseApi,
  deleteCourseTeeBoxApi,
  deleteRoundApi,
  deleteRoundsBatchApi,
  deleteUserApi,
  fetchCourses,
  fetchRounds,
  fetchUsers,
  mergeDuplicateCoursesApi,
  renameUserApi,
  saveCourseApi,
  seedSeasonApi,
  updateCourseTeeBoxApi,
  updateRoundApi,
} from './api/golfApi.ts';
import { AnalyticsView } from './components/AnalyticsView.tsx';
import { CoursesView } from './components/CoursesView.tsx';
import { GarminImportModal, type GarminImportMode } from './components/GarminImportModal.tsx';
import { RoundInspectorDrawer } from './components/RoundInspectorDrawer.tsx';
import { RoundLedgerTable } from './components/RoundLedgerTable.tsx';
import { ScorecardModal } from './components/ScorecardModal.tsx';
import { StatInfoTooltip } from './components/StatInfoTooltip.tsx';
import { TrendChart } from './components/TrendChart.tsx';
import { UserSwitcher } from './components/UserSwitcher.tsx';
import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  CourseTemplatePayload,
  GolfRound,
  GolfRoundPayload,
  UserProfile,
} from './types/golf.ts';
import {
  computePerformanceAnalytics,
  formatDateWithYear,
  formatToPar,
} from './utils/golfStats.ts';

const ACTIVE_USER_STORAGE_KEY = 'fairway_ledger_active_user_id';

type NavTab = 'overview' | 'rounds' | 'analytics' | 'courses';
type TimeWindow = '5' | '10' | 'all';
type HoleFilter = 'all' | '18' | '9';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [activeUserId, setActiveUserId] = useState<number | null>(null);
  const [rounds, setRounds] = useState<GolfRound[]>([]);
  const [courses, setCourses] = useState<CourseTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [timeWindow, setTimeWindow] = useState<TimeWindow>('all');
  const [holeFilter, setHoleFilter] = useState<HoleFilter>('all');
  const [courseFilter, setCourseFilter] = useState<string>('all');

  const [scorecardOpen, setScorecardOpen] = useState(false);
  const [garminImportMode, setGarminImportMode] = useState<GarminImportMode | null>(null);
  const [editingRound, setEditingRound] = useState<GolfRound | null>(null);
  const [inspectedRoundId, setInspectedRoundId] = useState<number | null>(null);

  const activeUser = useMemo(
    () => users.find((u) => u.id === activeUserId) ?? users[0] ?? null,
    [users, activeUserId],
  );

  const showToast = useCallback((message: string) => {
    setToastMsg(message);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === message ? null : prev));
    }, 3200);
  }, []);

  const loadData = useCallback(async (preferredUserId?: number) => {
    try {
      setLoading(true);
      setErrorMsg(null);
      const [loadedUsers, loadedCourses] = await Promise.all([fetchUsers(), fetchCourses()]);
      setUsers(loadedUsers);
      setCourses(loadedCourses);

      let storedId: number | null = null;
      try {
        const raw = window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY);
        if (raw) {
          const parsed = Number(raw);
          if (Number.isInteger(parsed) && parsed > 0) storedId = parsed;
        }
      } catch {
        // Ignore storage restrictions
      }

      const candidateId = preferredUserId ?? storedId;
      const resolvedUser =
        loadedUsers.find((u) => u.id === candidateId) ?? loadedUsers[0] ?? null;
      const nextUserId = resolvedUser ? resolvedUser.id : null;
      setActiveUserId(nextUserId);
      if (nextUserId !== null) {
        try {
          window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(nextUserId));
        } catch {
          // Ignore storage restrictions
        }
        const loadedRounds = await fetchRounds(nextUserId);
        setRounds(loadedRounds);
      } else {
        setRounds([]);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to connect to SQLite database');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleSelectUser = useCallback(
    async (userId: number) => {
      if (userId === activeUserId) return;
      setActiveUserId(userId);
      setInspectedRoundId(null);
      setEditingRound(null);
      setCourseFilter('all');
      try {
        window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(userId));
      } catch {
        // Ignore storage restrictions
      }
      try {
        setLoading(true);
        setErrorMsg(null);
        const loadedRounds = await fetchRounds(userId);
        setRounds(loadedRounds);
        const target = users.find((u) => u.id === userId);
        if (target) {
          showToast(`Switched to ${target.name}`);
        }
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Unable to load player rounds');
      } finally {
        setLoading(false);
      }
    },
    [activeUserId, users, showToast],
  );

  const handleCreateUser = async (name: string): Promise<UserProfile> => {
    const created = await createUserApi(name);
    const updatedUsers = await fetchUsers();
    setUsers(updatedUsers);
    setActiveUserId(created.id);
    setInspectedRoundId(null);
    setEditingRound(null);
    setCourseFilter('all');
    try {
      window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(created.id));
    } catch {
      // Ignore storage restrictions
    }
    const loadedRounds = await fetchRounds(created.id);
    setRounds(loadedRounds);
    showToast(`Created and switched to ${created.name}`);
    return created;
  };

  const handleRenameUser = async (id: number, name: string): Promise<UserProfile> => {
    const updated = await renameUserApi(id, name);
    setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    showToast(`Renamed profile to ${updated.name}`);
    return updated;
  };

  const handleDeleteUser = async (id: number): Promise<void> => {
    const target = users.find((u) => u.id === id);
    await deleteUserApi(id);
    const updatedUsers = await fetchUsers();
    setUsers(updatedUsers);
    if (activeUserId === id) {
      const fallback = updatedUsers[0] ?? null;
      setActiveUserId(fallback?.id ?? null);
      setInspectedRoundId(null);
      setEditingRound(null);
      setCourseFilter('all');
      if (fallback) {
        try {
          window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, String(fallback.id));
        } catch {
          // Ignore storage restrictions
        }
        const loadedRounds = await fetchRounds(fallback.id);
        setRounds(loadedRounds);
      } else {
        setRounds([]);
      }
    }
    showToast(target ? `Deleted profile ${target.name}` : 'Deleted profile');
  };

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
    () => computePerformanceAnalytics(filteredRounds, rounds),
    [filteredRounds, rounds],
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
    const scopedPayload: GolfRoundPayload = {
      ...payload,
      userId: activeUser?.id ?? payload.userId,
    };
    if (editingId) {
      await updateRoundApi(editingId, scopedPayload);
      showToast('Round updated in SQLite');
    } else {
      await createRoundApi(scopedPayload);
      showToast(activeUser ? `Round saved for ${activeUser.name}` : 'Round saved to SQLite');
    }
    const [updatedRounds, updatedCourses, updatedUsers] = await Promise.all([
      fetchRounds(activeUser?.id),
      fetchCourses(),
      fetchUsers(),
    ]);
    setRounds(updatedRounds);
    setCourses(updatedCourses);
    setUsers(updatedUsers);
  };

  const handleDeleteRound = async (id: number) => {
    await deleteRoundApi(id);
    setRounds((prev) => prev.filter((r) => r.id !== id));
    const updatedUsers = await fetchUsers();
    setUsers(updatedUsers);
    showToast('Round deleted');
  };

  const handleDeleteSelectedRounds = async (ids: number[]) => {
    if (ids.length === 0) return;
    const res = await deleteRoundsBatchApi(ids, activeUser?.id);
    const deletedSet = new Set(ids);
    setRounds((prev) => prev.filter((r) => !deletedSet.has(r.id)));
    if (inspectedRoundId !== null && deletedSet.has(inspectedRoundId)) {
      setInspectedRoundId(null);
    }
    const updatedUsers = await fetchUsers();
    setUsers(updatedUsers);
    const count = res.deletedCount || ids.length;
    showToast(`Deleted ${count} selected round${count === 1 ? '' : 's'}`);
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
    const res = await deleteCourseApi(id, deleteRounds, activeUser?.id);
    setCourses((prev) => prev.filter((c) => c.id !== id));
    if (deleteRounds && res.deletedRoundsCount > 0) {
      const [updatedRounds, updatedUsers] = await Promise.all([
        fetchRounds(activeUser?.id),
        fetchUsers(),
      ]);
      setRounds(updatedRounds);
      setUsers(updatedUsers);
      showToast(
        `Course and ${res.deletedRoundsCount} associated round${res.deletedRoundsCount === 1 ? '' : 's'} deleted`,
      );
    } else {
      showToast('Course template removed');
    }
  };

  const handleMergeDuplicateCourses = async () => {
    const res = await mergeDuplicateCoursesApi(activeUser?.id);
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
    const res = await seedSeasonApi(activeUser?.id);
    const updatedUsers = await fetchUsers();
    setRounds(res.rounds);
    setCourses(res.courses);
    setUsers(updatedUsers);
    setTimeWindow('all');
    setHoleFilter('all');
    setCourseFilter('all');
    showToast(
      activeUser ? `Loaded 8-round sample season for ${activeUser.name}` : 'Loaded 8-round sample season',
    );
  };

  const handleClearAllRounds = async () => {
    await clearRoundsApi(activeUser?.id);
    setRounds([]);
    const updatedUsers = await fetchUsers();
    setUsers(updatedUsers);
    showToast(activeUser ? `Cleared all rounds for ${activeUser.name}` : 'All rounds cleared');
  };

  const handleDeleteAllCourses = async () => {
    const res = await clearCoursesApi();
    const updatedUsers = await fetchUsers();
    setCourses([]);
    setRounds([]);
    setUsers(updatedUsers);
    setCourseFilter('all');
    showToast(
      `Deleted ${res.deletedCoursesCount} course${res.deletedCoursesCount === 1 ? '' : 's'} and ${res.deletedRoundsCount} round${res.deletedRoundsCount === 1 ? '' : 's'}`,
    );
  };

  const handleGarminImported = async (importedCount: number) => {
    const [updatedRounds, updatedCourses, updatedUsers] = await Promise.all([
      fetchRounds(activeUser?.id),
      fetchCourses(),
      fetchUsers(),
    ]);
    setRounds(updatedRounds);
    setCourses(updatedCourses);
    setUsers(updatedUsers);
    showToast(
      `Imported ${importedCount} Garmin round${importedCount === 1 ? '' : 's'}${activeUser ? ` for ${activeUser.name}` : ''}`,
    );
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
      {/* 3-Zone Top Bar */}
      <header className="bg-[#0D281E] border-b border-[#1F4A38] sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 lg:gap-6">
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

          <nav className="hidden md:flex items-center gap-5 lg:gap-7 text-sm font-medium">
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

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setGarminImportMode('single')}
              aria-label="Import a Round"
              title="Import a Round"
              className="min-h-[40px] px-3 lg:px-3.5 py-2 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] hover:border-[#F5C451]/50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#F5C451]" />
              <span className="hidden lg:inline">Import a Round</span>
              <span className="hidden sm:inline lg:hidden">Import</span>
            </button>
            <button
              type="button"
              onClick={handleOpenNewRound}
              aria-label="Log a Round Manually"
              title="Log a Round Manually"
              className="min-h-[40px] px-3 lg:px-3.5 py-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden lg:inline">Log a Round Manually</span>
              <span className="hidden sm:inline lg:hidden">Log Manual</span>
            </button>
            <UserSwitcher
              users={users}
              activeUser={activeUser}
              onSelectUser={(id) => void handleSelectUser(id)}
              onCreateUser={handleCreateUser}
              onRenameUser={handleRenameUser}
              onDeleteUser={handleDeleteUser}
            />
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
              onClick={() => void loadData(activeUser?.id)}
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
                {activeUser ? `${activeUser.name} · ` : ''}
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
          />
        ) : activeTab === 'rounds' ? (
          <RoundLedgerTable
            rounds={filteredRounds}
            allRounds={rounds}
            totalRoundsCount={rounds.length}
            activeUserName={activeUser?.name}
            onInspectRound={(r) => setInspectedRoundId(r.id)}
            onLogRound={handleOpenNewRound}
            onImportGarmin={() => setGarminImportMode('batch')}
            onDeleteSelectedRounds={handleDeleteSelectedRounds}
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
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-medium text-[#B4C4BC]">Handicap Index</span>
                  <StatInfoTooltip
                    title="WHS Handicap Index"
                    description="Calculated from the lowest score differentials in your trailing 20-round window (requires at least 3 rounds). Low index shows the lowest Handicap Index reached across your currently selected rounds."
                  />
                </div>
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
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-medium text-[#B4C4BC]">
                    Scoring Average {analytics.isNineHoleOnly ? '(9H)' : '(18H Equiv)'}
                  </span>
                  <StatInfoTooltip
                    title="Scoring Average"
                    description="Average gross score across your selected rounds. When mixing 9- and 18-hole rounds, 9-hole scores are doubled to an 18-hole equivalent. 'Recent' compares the newer half of your selected rounds against the earlier half."
                  />
                </div>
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
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-medium text-[#B4C4BC]">Greens & Fairways</span>
                  <StatInfoTooltip
                    title="GIR, FIR & Scrambling"
                    description="GIR (Greens in Regulation) is reaching the green in par minus 2 strokes or fewer. FIR (Fairways in Regulation) is tee shots hitting the fairway on Par 4s and 5s. Scrambling is making par or better after missing a green."
                  />
                </div>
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
                <div className="inline-flex items-center gap-1.5">
                  <span className="text-xs font-medium text-[#B4C4BC]">Putts & Penalties</span>
                  <StatInfoTooltip
                    title="Putts & Penalties"
                    description="Average putts and penalty strokes per round (scaled to 18 holes when mixing 9H and 18H). Putts/GIR is average putts on holes where you hit the green in regulation."
                  />
                </div>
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
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#E6ECE9]">
                      Scoring Mix
                      <StatInfoTooltip
                        title="Scoring Mix"
                        description="Breakdown of individual hole scores relative to par (Birdie or better, Par, Bogey, Double bogey or worse) across your hole-by-hole rounds."
                      />
                    </span>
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
                  <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9]">
                    Average by Par Type
                    <StatInfoTooltip
                      title="Average by Par Type"
                      description="Your average strokes and average score relative to par on Par 3, Par 4, and Par 5 holes across your detailed rounds."
                    />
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
                    <span className="inline-flex items-center gap-1.5 font-medium text-[#E6ECE9]">
                      Penalty Shot Impact
                      <StatInfoTooltip
                        title="Penalty Shot Impact"
                        description="Compares your average score vs. par on holes without penalties (Clean Hole Avg) against holes where you took one or more penalty strokes."
                      />
                    </span>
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
        activeUserName={activeUser?.name}
        onClose={() => setScorecardOpen(false)}
        onSave={handleSaveRound}
        onAddTeeBox={handleAddTeeBox}
      />

      <GarminImportModal
        isOpen={garminImportMode !== null}
        mode={garminImportMode ?? 'batch'}
        existingRounds={rounds}
        courses={courses}
        activeUserId={activeUser?.id}
        activeUserName={activeUser?.name}
        onClose={() => setGarminImportMode(null)}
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
