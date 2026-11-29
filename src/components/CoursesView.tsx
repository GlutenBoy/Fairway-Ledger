import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  GitMerge,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  CourseTemplatePayload,
  GolfRound,
  HoleCount,
} from '../types/golf.ts';
import { canonicalCourseNameKey, normalizeCourseNameKey } from '../utils/garminParser.ts';
import { exportRoundsToCsv, formatDateWithYear, formatToPar } from '../utils/golfStats.ts';

const STANDARD_TEE_NAMES = [
  'Black',
  'Championship',
  'Gold',
  'Blue',
  'White',
  'Silver',
  'Green',
  'Red',
  'Forward',
] as const;

interface DraftTeeBox {
  preset: string;
  customName: string;
  rating: string;
  slope: string;
}

type CourseSortField = 'name' | 'bestScore' | 'avgScore' | 'roundCount' | 'latestPlayed';
type SortDirection = 'asc' | 'desc';

const SORT_OPTIONS: ReadonlyArray<{
  value: CourseSortField;
  label: string;
  defaultDir: SortDirection;
  ascHint: string;
  descHint: string;
}> = [
  {
    value: 'name',
    label: 'Alphabetical',
    defaultDir: 'asc',
    ascHint: 'A → Z',
    descHint: 'Z → A',
  },
  {
    value: 'bestScore',
    label: 'Best Score',
    defaultDir: 'asc',
    ascHint: 'Best → Worst',
    descHint: 'Worst → Best',
  },
  {
    value: 'avgScore',
    label: 'Average Score',
    defaultDir: 'asc',
    ascHint: 'Best → Worst',
    descHint: 'Worst → Best',
  },
  {
    value: 'roundCount',
    label: 'Number of Rounds',
    defaultDir: 'desc',
    ascHint: 'Fewest → Most',
    descHint: 'Most → Fewest',
  },
  {
    value: 'latestPlayed',
    label: 'Latest Played',
    defaultDir: 'desc',
    ascHint: 'Oldest → Newest',
    descHint: 'Newest → Oldest',
  },
];

interface CoursesViewProps {
  courses: CourseTemplate[];
  rounds: GolfRound[];
  onSelectCourse: (course: CourseTemplate) => void;
  onSaveCourse: (payload: CourseTemplatePayload) => Promise<void>;
  onAddTeeBox: (
    courseId: number,
    payload: CourseTeeBoxPayload,
  ) => Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }>;
  onUpdateTeeBox: (
    courseId: number,
    teeBoxId: number,
    payload: CourseTeeBoxPayload,
  ) => Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }>;
  onDeleteTeeBox: (courseId: number, teeBoxId: number) => Promise<CourseTemplate>;
  onDeleteCourse: (id: number, deleteRounds: boolean) => Promise<void>;
  onDeleteAllCourses: () => Promise<void>;
  onMergeDuplicateCourses: () => Promise<void>;
  onReloadSampleSeason: () => Promise<void>;
  onImportGarmin: () => void;
}

const DEFAULT_18_PARS: Array<3 | 4 | 5> = [
  4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5,
];

function getNextPresetTeeName(existingNames: string[]): string {
  const used = new Set(existingNames.map((n) => n.trim().toLowerCase()));
  const next = STANDARD_TEE_NAMES.find((name) => !used.has(name.toLowerCase()));
  return next ?? 'custom';
}

export function CoursesView({
  courses,
  rounds,
  onSelectCourse,
  onSaveCourse,
  onAddTeeBox,
  onUpdateTeeBox,
  onDeleteTeeBox,
  onDeleteCourse,
  onDeleteAllCourses,
  onMergeDuplicateCourses,
  onReloadSampleSeason,
  onImportGarmin,
}: CoursesViewProps) {
  const [showAddForm, setShowAddForm] = useState(false);
  const [name, setName] = useState('');
  const [holeCount, setHoleCount] = useState<HoleCount>(18);
  const [draftTeeBoxes, setDraftTeeBoxes] = useState<DraftTeeBox[]>([
    { preset: 'White', customName: '', rating: '71.5', slope: '120' },
  ]);
  const [holePars, setHolePars] = useState<Array<3 | 4 | 5>>(DEFAULT_18_PARS);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [coursePendingDelete, setCoursePendingDelete] = useState<{
    course: CourseTemplate;
    roundCount: number;
  } | null>(null);
  const [deleteAssociatedRounds, setDeleteAssociatedRounds] = useState(true);
  const [deletingCourse, setDeletingCourse] = useState(false);
  const [mergingDuplicates, setMergingDuplicates] = useState(false);
  const [confirmDeleteAllCourses, setConfirmDeleteAllCourses] = useState(false);
  const [deletingAllCourses, setDeletingAllCourses] = useState(false);
  const [sortField, setSortField] = useState<CourseSortField>('latestPlayed');
  const [sortDirection, setSortDirection] = useState<SortDirection>('desc');

  // Edit Course & Tee Boxes (with per-tee hole pars) modal state
  const [managingCourseId, setManagingCourseId] = useState<number | null>(null);
  const [activeEditTeeId, setActiveEditTeeId] = useState<number | null>(null);
  const [editingTeeDrafts, setEditingTeeDrafts] = useState<
    Record<number, { name: string; rating: string; slope: string; holePars: Array<3 | 4 | 5> }>
  >({});
  const [newTeePreset, setNewTeePreset] = useState<string>('Blue');
  const [newTeeCustomName, setNewTeeCustomName] = useState<string>('');
  const [newTeeRating, setNewTeeRating] = useState<string>('71.5');
  const [newTeeSlope, setNewTeeSlope] = useState<string>('125');
  const [teeModalError, setTeeModalError] = useState<string | null>(null);
  const [teeModalBusy, setTeeModalBusy] = useState(false);

  const managingCourse = useMemo(
    () => (managingCourseId !== null ? courses.find((c) => c.id === managingCourseId) ?? null : null),
    [courses, managingCourseId],
  );

  const buildTeeDrafts = (course: CourseTemplate) => {
    const drafts: Record<
      number,
      { name: string; rating: string; slope: string; holePars: Array<3 | 4 | 5> }
    > = {};
    for (const tb of course.teeBoxes) {
      drafts[tb.id] = {
        name: tb.name,
        rating: String(tb.courseRating),
        slope: String(tb.slopeRating),
        holePars:
          tb.holePars.length === course.holeCount ? [...tb.holePars] : [...course.holePars],
      };
    }
    return drafts;
  };

  const openEditCourseModal = (course: CourseTemplate, initialTeeId?: number) => {
    setManagingCourseId(course.id);
    setTeeModalError(null);
    setEditingTeeDrafts(buildTeeDrafts(course));
    const chosenTee =
      (initialTeeId !== undefined
        ? course.teeBoxes.find((tb) => tb.id === initialTeeId)
        : undefined) ?? course.teeBoxes[0];
    setActiveEditTeeId(chosenTee?.id ?? null);
    const nextPreset = getNextPresetTeeName(course.teeBoxes.map((tb) => tb.name));
    setNewTeePreset(nextPreset);
    setNewTeeCustomName('');
    setNewTeeRating(String(chosenTee?.courseRating ?? course.courseRating));
    setNewTeeSlope(String(chosenTee?.slopeRating ?? course.slopeRating));
  };

  const duplicateCourseCount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of courses) {
      const key = canonicalCourseNameKey(c.name) || normalizeCourseNameKey(c.name);
      if (!key || key === 'garmin imported course') continue;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    let extra = 0;
    for (const n of counts.values()) {
      if (n > 1) extra += n - 1;
    }
    return extra;
  }, [courses]);

  const sortedCourses = useMemo(() => {
    const teeMatchesRound = (round: GolfRound, teeBox: CourseTeeBox): boolean => {
      const rName = round.teeName.trim().toLowerCase();
      const tName = teeBox.name.trim().toLowerCase();
      if (rName === tName) return true;
      const rKey = normalizeCourseNameKey(round.teeName);
      const tKey = normalizeCourseNameKey(teeBox.name);
      return rKey.length > 0 && rKey === tKey;
    };

    const enriched = courses.map((course) => {
      const courseRounds = rounds.filter(
        (r) =>
          r.courseId === course.id ||
          (r.courseId === null &&
            r.courseName.trim().toLowerCase() === course.name.trim().toLowerCase() &&
            r.holeCount === course.holeCount),
      );
      const sameHoleRounds = courseRounds.filter((r) => r.holeCount === course.holeCount);
      const allScoringRounds = sameHoleRounds.length > 0 ? sameHoleRounds : courseRounds;

      const avgScoreNum =
        allScoringRounds.length > 0
          ? allScoringRounds.reduce((s, r) => s + r.totalScore, 0) / allScoringRounds.length
          : null;

      let bestRound: GolfRound | null = null;
      for (const r of allScoringRounds) {
        if (!bestRound || r.totalScore < bestRound.totalScore) {
          bestRound = r;
        }
      }

      let latestPlayed: string | null = null;
      for (const r of courseRounds) {
        if (!latestPlayed || r.playedAt > latestPlayed) {
          latestPlayed = r.playedAt;
        }
      }

      // Compute stats per tee box
      const matchedRoundIds = new Set<number>();
      const teeStats = course.teeBoxes.map((tb) => {
        const teeRounds = courseRounds.filter((r) => teeMatchesRound(r, tb));
        for (const r of teeRounds) matchedRoundIds.add(r.id);
        const sameHoleTeeRounds = teeRounds.filter((r) => r.holeCount === course.holeCount);
        const teeScoring = sameHoleTeeRounds.length > 0 ? sameHoleTeeRounds : teeRounds;
        const teePars =
          tb.holePars.length === course.holeCount ? tb.holePars : course.holePars;
        const teeParSum = teePars.reduce((s, p) => s + p, 0);
        const teeAvg =
          teeScoring.length > 0
            ? teeScoring.reduce((s, r) => s + r.totalScore, 0) / teeScoring.length
            : null;
        let teeBest: GolfRound | null = null;
        for (const r of teeScoring) {
          if (!teeBest || r.totalScore < teeBest.totalScore) {
            teeBest = r;
          }
        }
        return {
          key: `tb-${tb.id}`,
          teeBoxId: tb.id as number | undefined,
          name: tb.name,
          courseRating: tb.courseRating,
          slopeRating: tb.slopeRating,
          par: teeParSum,
          roundCount: teeRounds.length,
          avgScoreNum: teeAvg,
          bestRound: teeBest,
        };
      });

      // Also include any historical rounds whose tee name isn't in course.teeBoxes
      const orphanByTee = new Map<string, GolfRound[]>();
      for (const r of courseRounds) {
        if (matchedRoundIds.has(r.id)) continue;
        const label = r.teeName.trim() || 'White';
        const key = normalizeCourseNameKey(label) || label.toLowerCase();
        const list = orphanByTee.get(key);
        if (list) list.push(r);
        else orphanByTee.set(key, [r]);
      }
      for (const [key, orphanRounds] of orphanByTee.entries()) {
        const sample = orphanRounds[0];
        const sameHole = orphanRounds.filter((r) => r.holeCount === course.holeCount);
        const scoring = sameHole.length > 0 ? sameHole : orphanRounds;
        const avg = scoring.reduce((s, r) => s + r.totalScore, 0) / scoring.length;
        let best: GolfRound | null = null;
        for (const r of scoring) {
          if (!best || r.totalScore < best.totalScore) best = r;
        }
        teeStats.push({
          key: `orphan-${key}`,
          teeBoxId: undefined,
          name: sample.teeName.trim() || 'White',
          courseRating: sample.courseRating,
          slopeRating: sample.slopeRating,
          par: sample.coursePar,
          roundCount: orphanRounds.length,
          avgScoreNum: avg,
          bestRound: best,
        });
      }

      const playedTeeStats = teeStats
        .filter((ts) => ts.roundCount > 0)
        .sort((a, b) => b.roundCount - a.roundCount);

      const parValues = course.teeBoxes.map((tb) =>
        (tb.holePars.length === course.holeCount ? tb.holePars : course.holePars).reduce(
          (s, p) => s + p,
          0,
        ),
      );
      const minPar = parValues.length > 0 ? Math.min(...parValues) : course.holePars.reduce((s, p) => s + p, 0);
      const maxPar = parValues.length > 0 ? Math.max(...parValues) : minPar;
      const parLabel = minPar === maxPar ? `Par ${minPar}` : `Par ${minPar}–${maxPar}`;

      return {
        course,
        parLabel,
        playedTeeStats,
        roundCount: courseRounds.length,
        avgScoreNum,
        bestRound,
        latestPlayed,
      };
    });

    const dir = sortDirection === 'asc' ? 1 : -1;

    return enriched.sort((a, b) => {
      const cmpName = a.course.name.localeCompare(b.course.name, undefined, {
        sensitivity: 'base',
      });

      if (sortField === 'name') {
        return cmpName * dir;
      }

      if (sortField === 'roundCount') {
        if (a.roundCount !== b.roundCount) {
          return (a.roundCount - b.roundCount) * dir;
        }
        return cmpName;
      }

      if (sortField === 'bestScore') {
        const av = a.bestRound ? a.bestRound.totalScore : null;
        const bv = b.bestRound ? b.bestRound.totalScore : null;
        if (av === null && bv === null) return cmpName;
        if (av === null) return 1;
        if (bv === null) return -1;
        if (av !== bv) return (av - bv) * dir;
        return cmpName;
      }

      if (sortField === 'avgScore') {
        const av = a.avgScoreNum;
        const bv = b.avgScoreNum;
        if (av === null && bv === null) return cmpName;
        if (av === null) return 1;
        if (bv === null) return -1;
        if (av !== bv) return (av - bv) * dir;
        return cmpName;
      }

      // latestPlayed
      const av = a.latestPlayed;
      const bv = b.latestPlayed;
      if (av === null && bv === null) return cmpName;
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmpDate = av.localeCompare(bv);
      if (cmpDate !== 0) return cmpDate * dir;
      return cmpName;
    });
  }, [courses, rounds, sortField, sortDirection]);

  const activeSortMeta =
    SORT_OPTIONS.find((opt) => opt.value === sortField) ?? SORT_OPTIONS[0];

  const handleSortFieldChange = (nextField: CourseSortField) => {
    setSortField(nextField);
    const meta = SORT_OPTIONS.find((opt) => opt.value === nextField);
    if (meta) {
      setSortDirection(meta.defaultDir);
    }
  };

  const handleToggleHoleCount = (cnt: HoleCount) => {
    setHoleCount(cnt);
    if (cnt === 9) {
      setHolePars((prev) => prev.slice(0, 9));
      setDraftTeeBoxes((prev) =>
        prev.map((tb) => ({ ...tb, rating: Number(tb.rating) > 45 ? '35.5' : tb.rating })),
      );
    } else {
      setHolePars((prev) =>
        prev.length === 18 ? prev : [...prev.slice(0, 9), ...DEFAULT_18_PARS.slice(9)],
      );
      setDraftTeeBoxes((prev) =>
        prev.map((tb) => ({ ...tb, rating: Number(tb.rating) < 45 ? '71.5' : tb.rating })),
      );
    }
  };

  const handleCyclePar = (idx: number) => {
    setHolePars((prev) =>
      prev.map((p, i) => (i === idx ? (p === 3 ? 4 : p === 4 ? 5 : 3) : p)),
    );
  };

  const handleAddDraftTeeRow = () => {
    const usedNames = draftTeeBoxes.map((tb) =>
      tb.preset === 'custom' ? tb.customName : tb.preset,
    );
    const nextPreset = getNextPresetTeeName(usedNames);
    setDraftTeeBoxes((prev) => [
      ...prev,
      {
        preset: nextPreset,
        customName: '',
        rating: holeCount === 9 ? '35.5' : '71.5',
        slope: '122',
      },
    ]);
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim()) {
      setFormError('Course name is required.');
      return;
    }

    const parsedTeeBoxes: CourseTeeBoxPayload[] = [];
    const seenNames = new Set<string>();
    for (let i = 0; i < draftTeeBoxes.length; i++) {
      const tb = draftTeeBoxes[i];
      const resolvedName = (tb.preset === 'custom' ? tb.customName : tb.preset).trim();
      if (!resolvedName) {
        setFormError(`Tee box #${i + 1} needs a name.`);
        return;
      }
      const lower = resolvedName.toLowerCase();
      if (seenNames.has(lower)) {
        setFormError(`Duplicate tee box name "${resolvedName}".`);
        return;
      }
      seenNames.add(lower);

      const parsedRating = Number(tb.rating);
      const parsedSlope = Number(tb.slope);
      if (!Number.isFinite(parsedRating) || parsedRating < 25 || parsedRating > 85) {
        setFormError(`Rating for "${resolvedName}" must be between 25.0 and 85.0.`);
        return;
      }
      if (!Number.isInteger(parsedSlope) || parsedSlope < 55 || parsedSlope > 155) {
        setFormError(`Slope for "${resolvedName}" must be a whole number between 55 and 155.`);
        return;
      }
      parsedTeeBoxes.push({
        name: resolvedName,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
      });
    }

    if (parsedTeeBoxes.length === 0) {
      setFormError('Add at least one tee box.');
      return;
    }

    const primary = parsedTeeBoxes[0];
    try {
      setSaving(true);
      await onSaveCourse({
        name: name.trim(),
        teeName: primary.name,
        holeCount,
        courseRating: primary.courseRating,
        slopeRating: primary.slopeRating,
        holePars: holePars.slice(0, holeCount),
        teeBoxes: parsedTeeBoxes,
      });
      setName('');
      setDraftTeeBoxes([{ preset: 'White', customName: '', rating: '71.5', slope: '120' }]);
      setShowAddForm(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save course');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveNewTeeInModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!managingCourse) return;
    setTeeModalError(null);
    const resolvedName = (newTeePreset === 'custom' ? newTeeCustomName : newTeePreset).trim();
    if (!resolvedName) {
      setTeeModalError('Enter a tee box name.');
      return;
    }
    const parsedRating = Number(newTeeRating);
    const parsedSlope = Number(newTeeSlope);
    if (!Number.isFinite(parsedRating) || parsedRating < 25 || parsedRating > 85) {
      setTeeModalError('Course rating must be between 25.0 and 85.0.');
      return;
    }
    if (!Number.isInteger(parsedSlope) || parsedSlope < 55 || parsedSlope > 155) {
      setTeeModalError('Slope rating must be a whole number between 55 and 155.');
      return;
    }

    const basePars =
      (activeEditTeeId !== null ? editingTeeDrafts[activeEditTeeId]?.holePars : undefined) ??
      managingCourse.holePars;

    try {
      setTeeModalBusy(true);
      const { course, teeBox } = await onAddTeeBox(managingCourse.id, {
        name: resolvedName,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
        holePars: basePars.slice(0, managingCourse.holeCount),
      });
      setEditingTeeDrafts(buildTeeDrafts(course));
      setActiveEditTeeId(teeBox.id);
      setNewTeePreset(getNextPresetTeeName(course.teeBoxes.map((tb) => tb.name)));
      setNewTeeCustomName('');
    } catch (err) {
      setTeeModalError(err instanceof Error ? err.message : 'Failed to add tee box');
    } finally {
      setTeeModalBusy(false);
    }
  };

  const handleSaveExistingTeeInModal = async (teeBox: CourseTeeBox) => {
    if (!managingCourse) return;
    const draft = editingTeeDrafts[teeBox.id];
    if (!draft) return;
    setTeeModalError(null);
    const resolvedName = draft.name.trim();
    const parsedRating = Number(draft.rating);
    const parsedSlope = Number(draft.slope);
    if (!resolvedName) {
      setTeeModalError('Tee box name cannot be empty.');
      return;
    }
    if (!Number.isFinite(parsedRating) || parsedRating < 25 || parsedRating > 85) {
      setTeeModalError('Course rating must be between 25.0 and 85.0.');
      return;
    }
    if (!Number.isInteger(parsedSlope) || parsedSlope < 55 || parsedSlope > 155) {
      setTeeModalError('Slope rating must be a whole number between 55 and 155.');
      return;
    }
    try {
      setTeeModalBusy(true);
      const { course } = await onUpdateTeeBox(managingCourse.id, teeBox.id, {
        name: resolvedName,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
        holePars: draft.holePars.slice(0, managingCourse.holeCount),
      });
      setEditingTeeDrafts(buildTeeDrafts(course));
    } catch (err) {
      setTeeModalError(err instanceof Error ? err.message : 'Failed to update tee box');
    } finally {
      setTeeModalBusy(false);
    }
  };

  const handleDeleteTeeInModal = async (teeBox: CourseTeeBox) => {
    if (!managingCourse) return;
    setTeeModalError(null);
    try {
      setTeeModalBusy(true);
      const updated = await onDeleteTeeBox(managingCourse.id, teeBox.id);
      setEditingTeeDrafts(buildTeeDrafts(updated));
      if (updated.teeBoxes[0]) {
        setActiveEditTeeId(updated.teeBoxes[0].id);
      }
    } catch (err) {
      setTeeModalError(err instanceof Error ? err.message : 'Failed to delete tee box');
    } finally {
      setTeeModalBusy(false);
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
            Shared across all player profiles. Per-tee stats show rounds played by the currently selected player.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {duplicateCourseCount > 0 && (
            <button
              type="button"
              disabled={mergingDuplicates}
              onClick={async () => {
                try {
                  setMergingDuplicates(true);
                  await onMergeDuplicateCourses();
                } finally {
                  setMergingDuplicates(false);
                }
              }}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-semibold text-[#F5C451] bg-[#123528] hover:bg-[#163F2F] border border-[#F5C451]/50 rounded-lg transition-colors cursor-pointer disabled:opacity-50"
            >
              <GitMerge className="w-4 h-4" />
              {mergingDuplicates
                ? 'Merging...'
                : `Merge ${duplicateCourseCount} Duplicate Course${duplicateCourseCount === 1 ? '' : 's'}`}
            </button>
          )}
          {courses.length > 0 && (
            <button
              type="button"
              disabled={busyAction || deletingAllCourses}
              onClick={() => setConfirmDeleteAllCourses(true)}
              className="min-h-[40px] px-3.5 inline-flex items-center gap-2 text-xs font-medium text-[#FCA5A5] bg-[#123528] border border-[#F87171]/40 hover:bg-[#7F1D1D]/40 rounded-lg transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
            >
              <Trash2 className="w-4 h-4" />
              Delete All Courses
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowAddForm((prev) => !prev)}
            className="min-h-[40px] px-4 inline-flex items-center gap-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            {showAddForm ? 'Close Form' : 'Add Course Template'}
          </button>
        </div>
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
          <div className="space-y-4">
            <div>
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

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#B4C4BC]">
                  Tee Boxes (each with its own Course Rating &amp; Slope)
                </span>
                <button
                  type="button"
                  onClick={handleAddDraftTeeRow}
                  className="px-2.5 py-1 inline-flex items-center gap-1 text-xs font-medium text-[#F5C451] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-md cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Tee Box
                </button>
              </div>

              <div className="space-y-2">
                {draftTeeBoxes.map((tb, idx) => (
                  <div
                    key={idx}
                    className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end p-3 rounded-lg bg-[#081C15] border border-[#1F4A38]"
                  >
                    <div className={tb.preset === 'custom' ? 'sm:col-span-3' : 'sm:col-span-5'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Tee Box
                      </label>
                      <select
                        value={tb.preset}
                        onChange={(e) =>
                          setDraftTeeBoxes((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, preset: e.target.value } : item,
                            ),
                          )
                        }
                        className="w-full h-9 px-2.5 text-xs border border-[#1F4A38] rounded-lg bg-[#0D281E] text-[#E6ECE9] cursor-pointer"
                      >
                        {STANDARD_TEE_NAMES.map((tName) => (
                          <option key={tName} value={tName}>
                            {tName}
                          </option>
                        ))}
                        <option value="custom">Custom...</option>
                      </select>
                    </div>

                    {tb.preset === 'custom' && (
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                          Custom Name
                        </label>
                        <input
                          type="text"
                          required
                          value={tb.customName}
                          onChange={(e) =>
                            setDraftTeeBoxes((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, customName: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="e.g. Blue/White"
                          className="w-full h-9 px-2.5 text-xs border border-[#1F4A38] rounded-lg bg-[#0D281E] text-[#E6ECE9]"
                        />
                      </div>
                    )}

                    <div className={tb.preset === 'custom' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Rating
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="25"
                        max="85"
                        required
                        value={tb.rating}
                        onChange={(e) =>
                          setDraftTeeBoxes((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, rating: e.target.value } : item,
                            ),
                          )
                        }
                        className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-[#1F4A38] rounded-lg bg-[#0D281E] text-[#E6ECE9]"
                      />
                    </div>

                    <div className={tb.preset === 'custom' ? 'sm:col-span-3' : 'sm:col-span-3'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Slope
                      </label>
                      <input
                        type="number"
                        min="55"
                        max="155"
                        required
                        value={tb.slope}
                        onChange={(e) =>
                          setDraftTeeBoxes((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, slope: e.target.value } : item,
                            ),
                          )
                        }
                        className="w-full h-9 px-2.5 text-xs font-mono tabular-nums border border-[#1F4A38] rounded-lg bg-[#0D281E] text-[#E6ECE9]"
                      />
                    </div>

                    <div className="sm:col-span-1 flex justify-end">
                      {draftTeeBoxes.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setDraftTeeBoxes((prev) => prev.filter((_item, i) => i !== idx))
                          }
                          aria-label="Remove tee box"
                          className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#FCA5A5] hover:bg-[#7F1D1D]/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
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
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0D281E] border border-[#1F4A38] rounded-xl px-4 py-3">
            <span className="text-xs text-[#B4C4BC]">
              <strong className="font-mono tabular-nums text-[#E6ECE9]">{courses.length}</strong>{' '}
              saved course{courses.length === 1 ? '' : 's'} · Click any course to view its rounds
            </span>

            <div className="flex flex-wrap items-center gap-2.5">
              <label className="inline-flex items-center gap-2 text-xs text-[#B4C4BC]">
                <span>Order by</span>
                <select
                  aria-label="Order courses by"
                  value={sortField}
                  onChange={(e) => handleSortFieldChange(e.target.value as CourseSortField)}
                  className="h-9 px-3 text-xs font-medium bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 cursor-pointer"
                >
                  {SORT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <div
                className="inline-flex p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg"
                role="group"
                aria-label="Sort direction"
              >
                <button
                  type="button"
                  onClick={() => setSortDirection('asc')}
                  className={`px-2.5 py-1 inline-flex items-center gap-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    sortDirection === 'asc'
                      ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                      : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                  }`}
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                  Asc
                </button>
                <button
                  type="button"
                  onClick={() => setSortDirection('desc')}
                  className={`px-2.5 py-1 inline-flex items-center gap-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    sortDirection === 'desc'
                      ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                      : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                  }`}
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                  Desc
                </button>
              </div>

              <span className="text-[11px] font-mono text-[#8DA398] hidden sm:inline">
                {sortDirection === 'asc' ? activeSortMeta.ascHint : activeSortMeta.descHint}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {sortedCourses.map(
              ({
                course,
                parLabel,
                playedTeeStats,
                roundCount,
                latestPlayed,
              }) => (
                <article
                  key={course.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCourse(course)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectCourse(course);
                    }
                  }}
                  aria-label={`View rounds played at ${course.name}`}
                  className="bg-[#0D281E] border border-[#1F4A38] hover:border-[#F5C451]/60 hover:bg-[#123528] rounded-xl p-5 flex flex-col justify-between gap-4 transition-colors cursor-pointer group focus:outline-none focus:ring-2 focus:ring-[#F5C451]/40"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-[#F5C451] group-hover:text-[#FCD34D] transition-colors">
                          {course.name}
                        </h3>
                        <p className="text-xs text-[#B4C4BC] mt-0.5">
                          {course.holeCount} Holes · {parLabel}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditCourseModal(course, playedTeeStats[0]?.teeBoxId);
                          }}
                          aria-label={`Edit ${course.name} holes and tee boxes`}
                          title="Edit holes & tee boxes"
                          className="min-h-[34px] px-2.5 inline-flex items-center gap-1 rounded-lg text-[11px] font-medium text-[#B4C4BC] hover:text-[#F5C451] bg-[#081C15] hover:bg-[#163F2F] border border-[#1F4A38] transition-colors cursor-pointer"
                        >
                          <Pencil className="w-3 h-3" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDeleteAssociatedRounds(true);
                            setCoursePendingDelete({
                              course,
                              roundCount,
                            });
                          }}
                          aria-label={`Delete ${course.name}`}
                          className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#FCA5A5] hover:bg-[#7F1D1D]/40 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[#1F4A38] space-y-2.5">
                      {playedTeeStats.length > 0 ? (
                        playedTeeStats.map((ts) => {
                          const avgStr = ts.avgScoreNum !== null ? ts.avgScoreNum.toFixed(1) : '—';
                          const bestStr = ts.bestRound
                            ? `${ts.bestRound.totalScore} (${formatToPar(ts.bestRound.totalScore - ts.bestRound.coursePar)})`
                            : '—';
                          const teeDisplayName = /\btees?\s*$/i.test(ts.name)
                            ? ts.name
                            : `${ts.name} Tees`;
                          return (
                            <div
                              key={ts.key}
                              className="p-2.5 rounded-lg bg-[#081C15]/75 border border-[#1F4A38]/80 space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="font-semibold text-[#E6ECE9]">
                                  {teeDisplayName}
                                </span>
                                <span className="text-[11px] font-mono tabular-nums text-[#8DA398]">
                                  Par {ts.par} · {ts.courseRating} / {ts.slopeRating}
                                </span>
                              </div>
                              <div className="grid grid-cols-3 gap-2 text-xs">
                                <div>
                                  <span className="block text-[10px] text-[#8DA398]">Rounds</span>
                                  <span className="font-mono font-semibold tabular-nums text-[#E6ECE9]">
                                    {ts.roundCount}
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[10px] text-[#8DA398]">Avg Score</span>
                                  <span className="font-mono font-semibold tabular-nums text-[#E6ECE9]">
                                    {avgStr}
                                  </span>
                                </div>
                                <div>
                                  <span className="block text-[10px] text-[#8DA398]">Best</span>
                                  <span className="font-mono font-semibold tabular-nums text-[#4ADE80]">
                                    {bestStr}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })
                      ) : (
                        <div className="p-2.5 rounded-lg bg-[#081C15]/50 border border-[#1F4A38]/60 text-xs text-[#8DA398]">
                          No rounds logged yet ·{' '}
                          {course.teeBoxes.map((tb) => `${tb.name} (${tb.courseRating}/${tb.slopeRating})`).join(', ')}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-[#8DA398] pt-2 border-t border-[#1F4A38]">
                    <span>
                      {course.teeBoxes.length} tee box{course.teeBoxes.length === 1 ? '' : 'es'}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#B4C4BC] group-hover:text-[#F5C451] transition-colors shrink-0">
                      {latestPlayed ? formatDateWithYear(latestPlayed) : 'No rounds'}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                </article>
              ),
            )}
          </div>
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

      {confirmDeleteAllCourses && (
        <div
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-all-courses-title"
        >
          <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div>
              <h3 id="delete-all-courses-title" className="text-base font-semibold text-[#F5C451]">
                Delete all {courses.length} course{courses.length === 1 ? '' : 's'}?
              </h3>
              <p className="text-xs text-[#B4C4BC] mt-1">
                This action will permanently clear your Saved Course Library.
              </p>
            </div>

            <div className="p-3.5 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/30 text-xs text-[#E6ECE9] leading-relaxed">
              Deleting all courses will also{' '}
              <strong className="text-[#FCA5A5]">
                permanently delete all {rounds.length} logged round{rounds.length === 1 ? '' : 's'}
              </strong>{' '}
              and hole-by-hole stats from your SQLite database. This cannot be undone.
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                disabled={deletingAllCourses}
                onClick={() => setConfirmDeleteAllCourses(false)}
                className="min-h-[40px] px-4 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingAllCourses}
                onClick={async () => {
                  try {
                    setDeletingAllCourses(true);
                    await onDeleteAllCourses();
                    setConfirmDeleteAllCourses(false);
                  } finally {
                    setDeletingAllCourses(false);
                  }
                }}
                className="min-h-[40px] px-4 text-xs font-semibold text-white bg-[#B91C1C] hover:bg-[#991B1B] rounded-lg cursor-pointer disabled:opacity-50"
              >
                {deletingAllCourses
                  ? 'Deleting...'
                  : rounds.length > 0
                    ? `Delete ${courses.length} Course${courses.length === 1 ? '' : 's'} & ${rounds.length} Round${rounds.length === 1 ? '' : 's'}`
                    : `Delete All ${courses.length} Course${courses.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </div>
        </div>
      )}
      {managingCourse && (() => {
        const selectedTee =
          managingCourse.teeBoxes.find((tb) => tb.id === activeEditTeeId) ??
          managingCourse.teeBoxes[0];
        const activeDraft = selectedTee
          ? editingTeeDrafts[selectedTee.id] ?? {
              name: selectedTee.name,
              rating: String(selectedTee.courseRating),
              slope: String(selectedTee.slopeRating),
              holePars:
                selectedTee.holePars.length === managingCourse.holeCount
                  ? [...selectedTee.holePars]
                  : [...managingCourse.holePars],
            }
          : null;

        const isDraftDirty =
          selectedTee !== undefined &&
          activeDraft !== null &&
          (activeDraft.name.trim() !== selectedTee.name ||
            Number(activeDraft.rating) !== selectedTee.courseRating ||
            Number(activeDraft.slope) !== selectedTee.slopeRating ||
            activeDraft.holePars.some((p, i) => p !== selectedTee.holePars[i]));

        const activeDraftParSum = activeDraft
          ? activeDraft.holePars.reduce((s, p) => s + p, 0)
          : managingCourse.holePars.reduce((s, p) => s + p, 0);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
            role="dialog"
            aria-modal="true"
            aria-labelledby="manage-tees-title"
          >
            <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden my-auto">
              <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#1F4A38]">
                <div>
                  <h3 id="manage-tees-title" className="text-base font-semibold text-[#F5C451]">
                    Edit Course — {managingCourse.name}
                  </h3>
                  <p className="text-xs text-[#B4C4BC] mt-0.5">
                    {managingCourse.holeCount} Holes · Edit Rating, Slope, and hole-by-hole Pars individually for each tee box.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setManagingCourseId(null)}
                  aria-label="Close course editor"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="p-5 space-y-5 bg-[#081C15] max-h-[78vh] overflow-y-auto">
                {teeModalError && (
                  <div className="px-3 py-2 text-xs text-[#FCA5A5] bg-[#7F1D1D]/40 border border-[#F87171]/40 rounded-lg">
                    {teeModalError}
                  </div>
                )}

                {selectedTee && activeDraft && (
                  <div className="space-y-4 p-4 rounded-xl bg-[#0D281E] border border-[#1F4A38]">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#1F4A38]">
                      <div className="flex items-center gap-2 flex-wrap">
                        <label
                          htmlFor="edit-tee-select"
                          className="text-xs font-medium text-[#B4C4BC]"
                        >
                          Tee Box
                        </label>
                        <select
                          id="edit-tee-select"
                          value={String(selectedTee.id)}
                          onChange={(e) => {
                            const nextId = Number(e.target.value);
                            setActiveEditTeeId(nextId);
                            setTeeModalError(null);
                          }}
                          className="h-9 px-3 text-xs font-semibold bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#F5C451] focus:outline-none focus:ring-1 focus:ring-[#F5C451] cursor-pointer"
                        >
                          {managingCourse.teeBoxes.map((tb) => {
                            const tbPar = tb.holePars.reduce((s, p) => s + p, 0);
                            return (
                              <option key={tb.id} value={String(tb.id)}>
                                {tb.name} Tees · Par {tbPar} ({tb.courseRating} / {tb.slopeRating})
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={!isDraftDirty || teeModalBusy}
                          onClick={() => handleSaveExistingTeeInModal(selectedTee)}
                          className="h-9 px-3 inline-flex items-center gap-1.5 text-xs font-semibold rounded-lg bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Check className="w-3.5 h-3.5" />
                          {teeModalBusy ? 'Saving...' : 'Save Changes'}
                        </button>
                        <button
                          type="button"
                          disabled={managingCourse.teeBoxes.length <= 1 || teeModalBusy}
                          onClick={() => handleDeleteTeeInModal(selectedTee)}
                          aria-label={`Remove ${selectedTee.name} tee box`}
                          title={
                            managingCourse.teeBoxes.length <= 1
                              ? 'A course must keep at least one tee box'
                              : `Remove ${selectedTee.name} tee box`
                          }
                          className="h-9 w-9 flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#FCA5A5] hover:bg-[#7F1D1D]/40 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                      <div className="sm:col-span-6">
                        <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                          Tee Name
                        </label>
                        <input
                          type="text"
                          value={activeDraft.name}
                          onChange={(e) =>
                            setEditingTeeDrafts((prev) => ({
                              ...prev,
                              [selectedTee.id]: { ...activeDraft, name: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 text-xs bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                          Course Rating
                        </label>
                        <input
                          type="number"
                          step="0.1"
                          min="25"
                          max="85"
                          value={activeDraft.rating}
                          onChange={(e) =>
                            setEditingTeeDrafts((prev) => ({
                              ...prev,
                              [selectedTee.id]: { ...activeDraft, rating: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                        />
                      </div>
                      <div className="sm:col-span-3">
                        <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                          Slope Rating
                        </label>
                        <input
                          type="number"
                          min="55"
                          max="155"
                          value={activeDraft.slope}
                          onChange={(e) =>
                            setEditingTeeDrafts((prev) => ({
                              ...prev,
                              [selectedTee.id]: { ...activeDraft, slope: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                        />
                      </div>
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs text-[#B4C4BC]">
                          Hole Pars for <strong className="text-[#E6ECE9]">{activeDraft.name || selectedTee.name} Tees</strong> (click a hole to cycle Par 3 / 4 / 5)
                        </span>
                        <span className="text-xs font-mono tabular-nums text-[#F5C451] font-semibold">
                          Total Par: {activeDraftParSum}
                        </span>
                      </div>

                      <div className="grid grid-cols-9 gap-1.5">
                        {activeDraft.holePars.slice(0, managingCourse.holeCount).map((par, idx) => {
                          const differsFromCourse = par !== managingCourse.holePars[idx];
                          return (
                            <button
                              key={idx}
                              type="button"
                              onClick={() => {
                                const nextPar: 3 | 4 | 5 = par === 3 ? 4 : par === 4 ? 5 : 3;
                                setEditingTeeDrafts((prev) => ({
                                  ...prev,
                                  [selectedTee.id]: {
                                    ...activeDraft,
                                    holePars: activeDraft.holePars.map((p, i) =>
                                      i === idx ? nextPar : p,
                                    ),
                                  },
                                }));
                              }}
                              className={`min-h-[44px] border rounded-lg text-xs font-mono tabular-nums cursor-pointer flex flex-col items-center justify-center transition-colors ${
                                differsFromCourse
                                  ? 'border-[#F5C451]/70 bg-[#163F2F] text-[#F5C451]'
                                  : 'border-[#1F4A38] bg-[#081C15] hover:bg-[#163F2F] text-[#E6ECE9]'
                              }`}
                            >
                              <span className="text-[10px] text-[#8DA398]">H{idx + 1}</span>
                              <span className="font-semibold">P{par}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                <form
                  onSubmit={handleSaveNewTeeInModal}
                  className="p-4 rounded-xl bg-[#0D281E] border border-[#1F4A38] space-y-3"
                >
                  <h4 className="text-xs font-semibold text-[#F5C451]">Add Additional Tee Box</h4>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                    <div className={newTeePreset === 'custom' ? 'sm:col-span-4' : 'sm:col-span-6'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Tee Box
                      </label>
                      <select
                        value={newTeePreset}
                        onChange={(e) => setNewTeePreset(e.target.value)}
                        className="w-full h-9 px-2.5 text-xs bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] cursor-pointer"
                      >
                        {STANDARD_TEE_NAMES.map((tName) => (
                          <option key={tName} value={tName}>
                            {tName}
                          </option>
                        ))}
                        <option value="custom">Custom...</option>
                      </select>
                    </div>

                    {newTeePreset === 'custom' && (
                      <div className="sm:col-span-4">
                        <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                          Custom Name
                        </label>
                        <input
                          type="text"
                          required
                          value={newTeeCustomName}
                          onChange={(e) => setNewTeeCustomName(e.target.value)}
                          placeholder="e.g. Blue/White"
                          className="w-full h-9 px-2.5 text-xs bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                        />
                      </div>
                    )}

                    <div className={newTeePreset === 'custom' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Rating
                      </label>
                      <input
                        type="number"
                        step="0.1"
                        min="25"
                        max="85"
                        required
                        value={newTeeRating}
                        onChange={(e) => setNewTeeRating(e.target.value)}
                        className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                      />
                    </div>

                    <div className={newTeePreset === 'custom' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                      <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                        Slope
                      </label>
                      <input
                        type="number"
                        min="55"
                        max="155"
                        required
                        value={newTeeSlope}
                        onChange={(e) => setNewTeeSlope(e.target.value)}
                        className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={teeModalBusy}
                      className="min-h-[38px] px-4 inline-flex items-center gap-1.5 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {teeModalBusy ? 'Saving...' : 'Add Tee Box'}
                    </button>
                  </div>
                </form>
              </div>

              <div className="px-5 py-3.5 border-t border-[#1F4A38] bg-[#0D281E] flex justify-end">
                <button
                  type="button"
                  onClick={() => setManagingCourseId(null)}
                  className="min-h-[38px] px-4 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-lg cursor-pointer"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
