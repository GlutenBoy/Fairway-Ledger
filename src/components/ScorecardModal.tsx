import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
  Loader2,
  Lock,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  EntryMode,
  FairwayResult,
  GolfRound,
  GolfRoundPayload,
  HoleCount,
  HoleRecord,
  ScannedScorecardPlayer,
  ScannedScorecardResult,
} from '../types/golf.ts';
import { scanScorecardPhotosApi } from '../api/golfApi.ts';
import { computeAutoGir, formatToPar } from '../utils/golfStats.ts';
import { prepareScorecardImage } from '../utils/imageResize.ts';
import { getScoreLabel, ScoreNotation } from './ScoreBadge.tsx';

const MAX_SCAN_PHOTOS = 6;

interface ScannedPhotoItem {
  id: string;
  base64: string;
  mimeType: string;
  previewDataUrl: string;
}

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

interface ScorecardModalProps {
  isOpen: boolean;
  initialRound: GolfRound | null;
  courses: CourseTemplate[];
  activeUserName?: string;
  onClose: () => void;
  onSave: (payload: GolfRoundPayload, editingRoundId?: number) => Promise<void>;
  onAddTeeBox?: (
    courseId: number,
    payload: CourseTeeBoxPayload,
  ) => Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }>;
}

const PRESET_PARS: Record<string, Array<3 | 4 | 5>> = {
  'Par 72 (Standard)': [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5],
  'Par 71': [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 5, 3, 4, 4, 3, 4, 4, 5],
  'Par 70': [4, 4, 3, 4, 4, 4, 3, 4, 5, 4, 4, 3, 4, 4, 3, 4, 4, 5],
  'Par 36 (9H)': [4, 3, 4, 5, 4, 3, 4, 4, 5],
};

function createDefaultHoles(holeCount: HoleCount, pars?: Array<3 | 4 | 5>): HoleRecord[] {
  const basePars =
    pars && pars.length === holeCount
      ? pars
      : holeCount === 9
        ? PRESET_PARS['Par 36 (9H)']
        : PRESET_PARS['Par 72 (Standard)'];

  return basePars.map((par, idx) => ({
    holeNumber: idx + 1,
    par,
    strokes: par,
    putts: 2,
    penalties: 0,
    fairway: par === 3 ? 'na' : 'hit',
    gir: true,
  }));
}

function pickBestPlayerIndex(
  players: ScannedScorecardPlayer[],
  activeUserName?: string,
): number {
  if (players.length <= 1 || !activeUserName?.trim()) return 0;
  const target = activeUserName.trim().toLowerCase();
  const targetTokens = target.split(/\s+/).filter(Boolean);
  const targetFirst = targetTokens[0] ?? '';
  const targetInitials = targetTokens.map((t) => t[0]).join('');

  const exactIdx = players.findIndex((p) => p.name.trim().toLowerCase() === target);
  if (exactIdx >= 0) return exactIdx;

  const firstIdx = players.findIndex((p) => {
    const pName = p.name.trim().toLowerCase();
    return (
      (targetFirst.length >= 2 && pName.includes(targetFirst)) ||
      (pName.length >= 2 && target.includes(pName))
    );
  });
  if (firstIdx >= 0) return firstIdx;

  if (targetInitials.length >= 2) {
    const initialsIdx = players.findIndex((p) => {
      const cleaned = p.name.trim().toLowerCase().replace(/[^a-z]/g, '');
      return cleaned === targetInitials;
    });
    if (initialsIdx >= 0) return initialsIdx;
  }

  return 0;
}

export function ScorecardModal({
  isOpen,
  initialRound,
  courses,
  activeUserName,
  onClose,
  onSave,
  onAddTeeBox,
}: ScorecardModalProps) {
  const today = new Date().toISOString().slice(0, 10);

  const [entryMode, setEntryMode] = useState<EntryMode>('detailed');
  const [selectedCourseId, setSelectedCourseId] = useState<string>('custom');
  const [courseName, setCourseName] = useState('');
  const [teeName, setTeeName] = useState('White');
  const [customTeeMode, setCustomTeeMode] = useState(false);
  const [addingTeeForCourse, setAddingTeeForCourse] = useState(false);
  const [newTeePreset, setNewTeePreset] = useState<string>('Blue');
  const [newTeeCustomName, setNewTeeCustomName] = useState('');
  const [newTeeRating, setNewTeeRating] = useState('71.5');
  const [newTeeSlope, setNewTeeSlope] = useState('125');
  const [savingNewTee, setSavingNewTee] = useState(false);

  const [playedAt, setPlayedAt] = useState(today);
  const [holeCount, setHoleCount] = useState<HoleCount>(18);
  const [courseRating, setCourseRating] = useState<string>('71.2');
  const [slopeRating, setSlopeRating] = useState<string>('122');
  const [notes, setNotes] = useState('');

  const [holes, setHoles] = useState<HoleRecord[]>(() => createDefaultHoles(18));
  const [activeHoleIdx, setActiveHoleIdx] = useState(0);
  const [manualGirOverrides, setManualGirOverrides] = useState<Record<number, boolean>>({});

  const [summaryPar, setSummaryPar] = useState('72');
  const [summaryScore, setSummaryScore] = useState('84');
  const [summaryPutts, setSummaryPutts] = useState('32');
  const [summaryPenalties, setSummaryPenalties] = useState('1');
  const [summaryFirHit, setSummaryFirHit] = useState('7');
  const [summaryFirPossible, setSummaryFirPossible] = useState('14');
  const [summaryGir, setSummaryGir] = useState('7');

  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanResult, setScanResult] = useState<ScannedScorecardResult | null>(null);
  const [selectedPlayerIdx, setSelectedPlayerIdx] = useState(0);
  const [scannedPhotos, setScannedPhotos] = useState<ScannedPhotoItem[]>([]);
  const [photoExpanded, setPhotoExpanded] = useState(false);
  const [zoomPhotoIdx, setZoomPhotoIdx] = useState<number | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);
  const scannedPhotosRef = useRef<ScannedPhotoItem[]>([]);
  scannedPhotosRef.current = scannedPhotos;

  const selectedCourse = useMemo(
    () =>
      selectedCourseId !== 'custom'
        ? courses.find((c) => String(c.id) === selectedCourseId) ?? null
        : null,
    [courses, selectedCourseId],
  );
  const isParLocked = selectedCourse !== null;

  const initializedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen]);

  useEffect(() => {
    if (zoomPhotoIdx === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomPhotoIdx(null);
      } else if (e.key === 'ArrowLeft') {
        setZoomPhotoIdx((idx) => (idx !== null && idx > 0 ? idx - 1 : idx));
      } else if (e.key === 'ArrowRight') {
        setZoomPhotoIdx((idx) =>
          idx !== null && idx < scannedPhotosRef.current.length - 1 ? idx + 1 : idx,
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomPhotoIdx]);

  const resetScanState = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanning(false);
    setScanError(null);
    setScanResult(null);
    setSelectedPlayerIdx(0);
    setScannedPhotos([]);
    setPhotoExpanded(false);
    setZoomPhotoIdx(null);
  };

  useEffect(() => {
    if (!isOpen) {
      initializedKeyRef.current = null;
      scanAbortRef.current?.abort();
      scanAbortRef.current = null;
      return;
    }
    const openKey = initialRound ? `edit:${initialRound.id}` : 'new';
    if (initializedKeyRef.current === openKey) return;
    initializedKeyRef.current = openKey;

    setErrorMsg(null);
    setActiveHoleIdx(0);
    setAddingTeeForCourse(false);
    setCustomTeeMode(false);
    resetScanState();

    if (initialRound) {
      setEntryMode(initialRound.entryMode);
      setCourseName(initialRound.courseName);
      setTeeName(initialRound.teeName);
      setPlayedAt(initialRound.playedAt);
      setHoleCount(initialRound.holeCount);
      setCourseRating(String(initialRound.courseRating));
      setSlopeRating(String(initialRound.slopeRating));
      setNotes(initialRound.notes);

      const matched =
        (initialRound.courseId !== null
          ? courses.find((c) => c.id === initialRound.courseId)
          : undefined) ??
        courses.find(
          (c) =>
            c.name.toLowerCase() === initialRound.courseName.toLowerCase() &&
            c.holeCount === initialRound.holeCount,
        );
      setSelectedCourseId(matched ? String(matched.id) : 'custom');
      if (!matched) {
        const isStandard = STANDARD_TEE_NAMES.some(
          (n) => n.toLowerCase() === initialRound.teeName.trim().toLowerCase(),
        );
        setCustomTeeMode(!isStandard);
      }

      if (initialRound.holes.length === initialRound.holeCount) {
        setHoles(initialRound.holes.map((h) => ({ ...h })));
        const overrides: Record<number, boolean> = {};
        initialRound.holes.forEach((h) => {
          if (h.gir !== computeAutoGir(h.par, h.strokes, h.putts)) {
            overrides[h.holeNumber] = true;
          }
        });
        setManualGirOverrides(overrides);
      } else {
        setHoles(createDefaultHoles(initialRound.holeCount, matched?.holePars));
        setManualGirOverrides({});
      }

      setSummaryPar(String(initialRound.coursePar));
      setSummaryScore(String(initialRound.totalScore));
      setSummaryPutts(initialRound.totalPutts !== null ? String(initialRound.totalPutts) : '');
      setSummaryPenalties(String(initialRound.totalPenalties));
      setSummaryFirHit(
        initialRound.fairwaysHit !== null ? String(initialRound.fairwaysHit) : '',
      );
      setSummaryFirPossible(
        initialRound.fairwaysPossible !== null
          ? String(initialRound.fairwaysPossible)
          : initialRound.holeCount === 9
            ? '7'
            : '14',
      );
      setSummaryGir(initialRound.greensHit !== null ? String(initialRound.greensHit) : '');
    } else {
      const defaultCourse = courses[0];
      setEntryMode('detailed');
      setPlayedAt(today);
      setNotes('');
      setManualGirOverrides({});

      if (defaultCourse) {
        const primaryTee =
          defaultCourse.teeBoxes.find(
            (tb) => tb.name.toLowerCase() === defaultCourse.teeName.toLowerCase(),
          ) ?? defaultCourse.teeBoxes[0];
        const activePars =
          primaryTee && primaryTee.holePars.length === defaultCourse.holeCount
            ? primaryTee.holePars
            : defaultCourse.holePars;
        setSelectedCourseId(String(defaultCourse.id));
        setCourseName(defaultCourse.name);
        setTeeName(primaryTee?.name ?? defaultCourse.teeName);
        setHoleCount(defaultCourse.holeCount);
        setCourseRating(String(primaryTee?.courseRating ?? defaultCourse.courseRating));
        setSlopeRating(String(primaryTee?.slopeRating ?? defaultCourse.slopeRating));
        setHoles(createDefaultHoles(defaultCourse.holeCount, activePars));
        const totalPar = activePars.reduce((s, p) => s + p, 0);
        setSummaryPar(String(totalPar));
        setSummaryScore(String(totalPar + 10));
        setSummaryPutts(defaultCourse.holeCount === 9 ? '16' : '32');
        setSummaryPenalties('1');
        setSummaryFirPossible(String(activePars.filter((p) => p !== 3).length));
      } else {
        setSelectedCourseId('custom');
        setCourseName('');
        setTeeName('White');
        setHoleCount(18);
        setCourseRating('72.0');
        setSlopeRating('118');
        setHoles(createDefaultHoles(18));
        setSummaryPar('72');
        setSummaryScore('84');
        setSummaryPutts('32');
        setSummaryPenalties('1');
        setSummaryFirPossible('14');
      }
    }
  }, [isOpen, initialRound, courses, today]);

  const applyTeeHolePars = (nextPars: Array<3 | 4 | 5>) => {
    setHoles((prev) => {
      if (prev.length !== nextPars.length) {
        return createDefaultHoles(nextPars.length === 9 ? 9 : 18, nextPars);
      }
      return prev.map((h, i) => {
        const par = nextPars[i] ?? h.par;
        const gir = manualGirOverrides[h.holeNumber]
          ? h.gir
          : computeAutoGir(par, h.strokes, h.putts);
        return {
          ...h,
          par,
          fairway: par === 3 ? 'na' : h.fairway === 'na' ? 'hit' : h.fairway,
          gir,
        };
      });
    });
    const totalPar = nextPars.reduce((s, p) => s + p, 0);
    setSummaryPar(String(totalPar));
    setSummaryFirPossible(String(nextPars.filter((p) => p !== 3).length));
  };

  const handleSelectSavedCourse = (value: string) => {
    setSelectedCourseId(value);
    setAddingTeeForCourse(false);
    setCustomTeeMode(false);
    if (value === 'custom') return;
    const found = courses.find((c) => String(c.id) === value);
    if (!found) return;
    const primaryTee =
      found.teeBoxes.find((tb) => tb.name.toLowerCase() === found.teeName.toLowerCase()) ??
      found.teeBoxes[0];
    const activePars =
      primaryTee && primaryTee.holePars.length === found.holeCount
        ? primaryTee.holePars
        : found.holePars;
    setCourseName(found.name);
    setTeeName(primaryTee?.name ?? found.teeName);
    setHoleCount(found.holeCount);
    setCourseRating(String(primaryTee?.courseRating ?? found.courseRating));
    setSlopeRating(String(primaryTee?.slopeRating ?? found.slopeRating));
    setHoles(createDefaultHoles(found.holeCount, activePars));
    setActiveHoleIdx(0);
    setManualGirOverrides({});
    const totalPar = activePars.reduce((s, p) => s + p, 0);
    setSummaryPar(String(totalPar));
    setSummaryFirPossible(String(activePars.filter((p) => p !== 3).length));
  };

  const handleSelectCourseTee = (value: string) => {
    if (!selectedCourse) return;
    if (value === '__add_new__') {
      const used = new Set(selectedCourse.teeBoxes.map((tb) => tb.name.toLowerCase()));
      const nextPreset =
        STANDARD_TEE_NAMES.find((n) => !used.has(n.toLowerCase())) ?? 'custom';
      setNewTeePreset(nextPreset);
      setNewTeeCustomName('');
      setNewTeeRating(courseRating);
      setNewTeeSlope(slopeRating);
      setAddingTeeForCourse(true);
      return;
    }
    setAddingTeeForCourse(false);
    const chosen = selectedCourse.teeBoxes.find((tb) => tb.name === value);
    if (chosen) {
      setTeeName(chosen.name);
      const effectiveTeeRating =
        holeCount === 9 && chosen.courseRating > 45
          ? Math.round(chosen.courseRating * 5) / 10
          : chosen.courseRating;
      setCourseRating(String(effectiveTeeRating));
      setSlopeRating(String(chosen.slopeRating));
      const nextPars =
        chosen.holePars.length === selectedCourse.holeCount
          ? chosen.holePars
          : selectedCourse.holePars;
      applyTeeHolePars(nextPars);
    } else {
      setTeeName(value);
    }
  };

  const handleQuickAddTeeBox = async () => {
    if (!selectedCourse || !onAddTeeBox) return;
    setErrorMsg(null);
    const resolvedName = (newTeePreset === 'custom' ? newTeeCustomName : newTeePreset).trim();
    if (!resolvedName) {
      setErrorMsg('Please enter a name for the new tee box.');
      return;
    }
    const parsedRating = Number(newTeeRating);
    const parsedSlope = Number(newTeeSlope);
    if (!Number.isFinite(parsedRating) || parsedRating < 25 || parsedRating > 85) {
      setErrorMsg('New tee box course rating must be between 25.0 and 85.0.');
      return;
    }
    if (!Number.isInteger(parsedSlope) || parsedSlope < 55 || parsedSlope > 155) {
      setErrorMsg('New tee box slope rating must be a whole number between 55 and 155.');
      return;
    }

    try {
      setSavingNewTee(true);
      const { teeBox } = await onAddTeeBox(selectedCourse.id, {
        name: resolvedName,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
        holePars:
          holes.length === selectedCourse.holeCount
            ? holes.map((h) => h.par)
            : selectedCourse.holePars,
      });
      setTeeName(teeBox.name);
      setCourseRating(String(teeBox.courseRating));
      setSlopeRating(String(teeBox.slopeRating));
      if (teeBox.holePars.length === selectedCourse.holeCount) {
        applyTeeHolePars(teeBox.holePars);
      }
      setAddingTeeForCourse(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to add tee box');
    } finally {
      setSavingNewTee(false);
    }
  };

  const handleChangeHoleCount = (nextCount: HoleCount) => {
    setHoleCount(nextCount);
    setActiveHoleIdx((prev) => Math.min(prev, nextCount - 1));
    setHoles((prev) => {
      if (nextCount === 9) {
        return prev.slice(0, 9);
      }
      if (prev.length === 18) return prev;
      const backNine = PRESET_PARS['Par 72 (Standard)'].slice(9).map((par, i) => ({
        holeNumber: 10 + i,
        par,
        strokes: par,
        putts: 2,
        penalties: 0,
        fairway: (par === 3 ? 'na' : 'hit') as FairwayResult,
        gir: true,
      }));
      return [...prev, ...backNine];
    });
    if (nextCount === 9) {
      setCourseRating((r) => {
        const num = Number(r);
        if (!Number.isFinite(num)) return '35.5';
        return num > 45 ? String(Math.round(num * 5) / 10) : r;
      });
      setSummaryPar('36');
      setSummaryFirPossible('7');
    } else {
      setCourseRating((r) => {
        const num = Number(r);
        if (!Number.isFinite(num)) return '71.5';
        return num < 45 ? String(Math.min(85, Math.round(num * 20) / 10)) : r;
      });
      setSummaryPar('72');
      setSummaryFirPossible('14');
    }
  };

  const applyPresetPars = (presetName: string) => {
    const preset = PRESET_PARS[presetName];
    if (!preset) return;
    const targetCount: HoleCount = preset.length === 9 ? 9 : 18;
    setHoleCount(targetCount);
    setActiveHoleIdx(0);
    setHoles((prev) =>
      preset.map((par, i) => {
        const existing = prev[i];
        const strokes = existing ? existing.strokes : par;
        const putts = existing ? Math.min(existing.putts, strokes) : 2;
        const penalties = existing ? Math.min(existing.penalties, strokes - putts) : 0;
        const gir = manualGirOverrides[i + 1]
          ? (existing?.gir ?? computeAutoGir(par, strokes, putts))
          : computeAutoGir(par, strokes, putts);
        return {
          holeNumber: i + 1,
          par,
          strokes,
          putts,
          penalties,
          fairway: par === 3 ? 'na' : existing && existing.fairway !== 'na' ? existing.fairway : 'hit',
          gir,
        };
      }),
    );
  };

  const updateHoleAt = (idx: number, updater: (prev: HoleRecord) => HoleRecord) => {
    setHoles((prev) => prev.map((h, i) => (i === idx ? updater(h) : h)));
  };

  const handleParChange = (idx: number, newPar: 3 | 4 | 5) => {
    updateHoleAt(idx, (h) => {
      const gir = manualGirOverrides[h.holeNumber]
        ? h.gir
        : computeAutoGir(newPar, h.strokes, h.putts);
      return {
        ...h,
        par: newPar,
        fairway: newPar === 3 ? 'na' : h.fairway === 'na' ? 'hit' : h.fairway,
        gir,
      };
    });
  };

  const handleStrokesDelta = (idx: number, delta: number) => {
    updateHoleAt(idx, (h) => {
      const minStrokes = Math.max(1, h.putts + h.penalties);
      const nextStrokes = Math.min(20, Math.max(minStrokes, h.strokes + delta));
      const gir = manualGirOverrides[h.holeNumber]
        ? h.gir
        : computeAutoGir(h.par, nextStrokes, h.putts);
      return { ...h, strokes: nextStrokes, gir };
    });
  };

  const handlePuttsDelta = (idx: number, delta: number) => {
    updateHoleAt(idx, (h) => {
      const nextPutts = Math.max(0, h.putts + delta);
      const nextStrokes = Math.max(h.strokes, nextPutts + h.penalties, 1);
      const gir = manualGirOverrides[h.holeNumber]
        ? h.gir
        : computeAutoGir(h.par, nextStrokes, nextPutts);
      return { ...h, putts: nextPutts, strokes: nextStrokes, gir };
    });
  };

  const handlePenaltiesDelta = (idx: number, delta: number) => {
    updateHoleAt(idx, (h) => {
      const nextPenalties = Math.max(0, Math.min(10, h.penalties + delta));
      const minRequiredStrokes = Math.max(1, h.putts + nextPenalties);
      const nextStrokes = Math.max(h.strokes, minRequiredStrokes);
      const gir = manualGirOverrides[h.holeNumber]
        ? h.gir
        : computeAutoGir(h.par, nextStrokes, h.putts);
      return { ...h, penalties: nextPenalties, strokes: nextStrokes, gir };
    });
  };

  const handleFairwayChange = (idx: number, fairway: FairwayResult) => {
    updateHoleAt(idx, (h) => ({ ...h, fairway }));
  };

  const handleGirToggle = (idx: number) => {
    const hole = holes[idx];
    if (!hole) return;
    setManualGirOverrides((prev) => ({ ...prev, [hole.holeNumber]: true }));
    updateHoleAt(idx, (h) => ({ ...h, gir: !h.gir }));
  };

  const applyPlayerHoles = (
    player: ScannedScorecardPlayer,
    overridePars?: Array<3 | 4 | 5>,
  ) => {
    const hydrated: HoleRecord[] = player.holes.map((h, i) => {
      const par = overridePars && overridePars[i] ? overridePars[i] : h.par;
      const strokes = Math.max(1, Math.min(20, h.strokes));
      const putts = Math.max(0, Math.min(strokes, h.putts));
      const penalties = Math.max(0, Math.min(10, strokes - putts, h.penalties));
      const fairway: FairwayResult =
        par === 3 ? 'na' : h.fairway === 'na' ? 'na' : h.fairway;
      const gir = computeAutoGir(par, strokes, putts);
      return {
        holeNumber: i + 1,
        par,
        strokes,
        putts,
        penalties,
        fairway,
        gir,
      };
    });

    setHoles(hydrated);
    setManualGirOverrides({});
    setActiveHoleIdx(
      player.uncertainHoles.length > 0
        ? Math.max(0, Math.min(hydrated.length - 1, player.uncertainHoles[0] - 1))
        : 0,
    );

    const parSum = hydrated.reduce((s, h) => s + h.par, 0);
    const scoreSum = hydrated.reduce((s, h) => s + h.strokes, 0);
    const puttsSum = hydrated.reduce((s, h) => s + h.putts, 0);
    const penSum = hydrated.reduce((s, h) => s + h.penalties, 0);
    const trackedFir = hydrated.filter((h) => h.par !== 3 && h.fairway !== 'na');
    const firHit = trackedFir.filter((h) => h.fairway === 'hit').length;
    const girHit = hydrated.filter((h) => h.gir).length;

    setSummaryPar(String(parSum));
    setSummaryScore(String(scoreSum));
    setSummaryPutts(String(puttsSum));
    setSummaryPenalties(String(penSum));
    setSummaryFirHit(trackedFir.length > 0 ? String(firHit) : '');
    setSummaryFirPossible(
      String(trackedFir.length > 0 ? trackedFir.length : hydrated.filter((h) => h.par !== 3).length),
    );
    setSummaryGir(String(girHit));
  };

  const applyScannedScorecard = (scan: ScannedScorecardResult, playerIdx: number) => {
    const safeIdx = Math.max(0, Math.min(scan.players.length - 1, playerIdx));
    const chosenPlayer = scan.players[safeIdx];
    if (!chosenPlayer) return;

    setEntryMode('detailed');
    setAddingTeeForCourse(false);
    setErrorMsg(null);

    if (scan.playedAt) {
      setPlayedAt(scan.playedAt);
    }

    const matchedCourse =
      scan.matchedCourseId !== null
        ? courses.find((c) => c.id === scan.matchedCourseId) ?? null
        : null;

    let overridePars: Array<3 | 4 | 5> | undefined;

    if (matchedCourse && matchedCourse.holeCount === scan.holeCount) {
      const matchedTee =
        (scan.matchedTeeName
          ? matchedCourse.teeBoxes.find(
              (tb) => tb.name.toLowerCase() === scan.matchedTeeName?.toLowerCase(),
            )
          : undefined) ??
        matchedCourse.teeBoxes.find(
          (tb) => tb.name.toLowerCase() === matchedCourse.teeName.toLowerCase(),
        ) ??
        matchedCourse.teeBoxes[0];

      const activePars =
        matchedTee && matchedTee.holePars.length === matchedCourse.holeCount
          ? matchedTee.holePars
          : matchedCourse.holePars;

      overridePars = activePars;
      setSelectedCourseId(String(matchedCourse.id));
      setCourseName(matchedCourse.name);
      setHoleCount(matchedCourse.holeCount);
      setTeeName(matchedTee?.name ?? matchedCourse.teeName);
      setCustomTeeMode(false);
      const rawRating = matchedTee?.courseRating ?? matchedCourse.courseRating;
      const effectiveRating =
        matchedCourse.holeCount === 9 && rawRating > 45
          ? Math.round(rawRating * 5) / 10
          : rawRating;
      setCourseRating(String(effectiveRating));
      setSlopeRating(String(matchedTee?.slopeRating ?? matchedCourse.slopeRating));
    } else {
      setSelectedCourseId('custom');
      setHoleCount(scan.holeCount);
      if (scan.courseName) {
        setCourseName(scan.courseName);
      }
      const nextTee = scan.teeName?.trim() || 'White';
      const isStandard = STANDARD_TEE_NAMES.some(
        (n) => n.toLowerCase() === nextTee.toLowerCase(),
      );
      setCustomTeeMode(!isStandard);
      setTeeName(
        isStandard
          ? (STANDARD_TEE_NAMES.find((n) => n.toLowerCase() === nextTee.toLowerCase()) ?? nextTee)
          : nextTee,
      );
      if (scan.courseRating !== null) {
        setCourseRating(String(scan.courseRating));
      } else {
        setCourseRating(scan.holeCount === 9 ? '35.5' : '71.5');
      }
      if (scan.slopeRating !== null) {
        setSlopeRating(String(scan.slopeRating));
      } else {
        setSlopeRating('120');
      }
    }

    setSelectedPlayerIdx(safeIdx);
    applyPlayerHoles(chosenPlayer, overridePars);
  };

  const handleSelectScannedPlayer = (idx: number) => {
    if (!scanResult) return;
    const chosen = scanResult.players[idx];
    if (!chosen) return;
    setSelectedPlayerIdx(idx);
    const activePars =
      selectedCourse && selectedCourse.holeCount === chosen.holes.length
        ? (selectedCourse.teeBoxes.find(
            (tb) => tb.name.toLowerCase() === teeName.toLowerCase(),
          )?.holePars ?? selectedCourse.holePars)
        : undefined;
    applyPlayerHoles(chosen, activePars);
  };

  const runScorecardScan = async (photos: ScannedPhotoItem[]) => {
    if (photos.length === 0) return;

    scanAbortRef.current?.abort();
    const controller = new AbortController();
    scanAbortRef.current = controller;

    setScanError(null);
    setErrorMsg(null);
    setScanning(true);

    try {
      const scan = await scanScorecardPhotosApi(
        photos.map((p) => ({ imageBase64: p.base64, mimeType: p.mimeType })),
        controller.signal,
      );
      if (controller.signal.aborted) return;

      setScanResult(scan);
      const bestIdx = pickBestPlayerIndex(scan.players, activeUserName);
      applyScannedScorecard(scan, bestIdx);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      setScanError(
        err instanceof Error
          ? err.message
          : 'Could not read those scorecard photos. Try clearer, well-lit shots.',
      );
    } finally {
      if (scanAbortRef.current === controller) {
        scanAbortRef.current = null;
        setScanning(false);
      }
    }
  };

  const handleScorecardFilePicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const pickedFiles = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (pickedFiles.length === 0) return;

    const existing = scannedPhotosRef.current;
    const remainingSlots = MAX_SCAN_PHOTOS - existing.length;
    if (remainingSlots <= 0) {
      setScanError(`Maximum of ${MAX_SCAN_PHOTOS} photos reached. Remove a page to add another.`);
      return;
    }

    const filesToProcess = pickedFiles.slice(0, remainingSlots);
    const trimmedCount = pickedFiles.length - filesToProcess.length;

    setScanError(null);
    setErrorMsg(null);

    try {
      const maxDim = existing.length + filesToProcess.length > 1 ? 1600 : 1800;
      const preparedList = await Promise.all(
        filesToProcess.map((file) => prepareScorecardImage(file, maxDim, 0.85)),
      );
      const addedItems: ScannedPhotoItem[] = preparedList.map((prepared, i) => ({
        id: `${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`,
        base64: prepared.base64,
        mimeType: prepared.mimeType,
        previewDataUrl: prepared.previewDataUrl,
      }));
      const nextPhotos = [...existing, ...addedItems];
      setScannedPhotos(nextPhotos);
      setZoomPhotoIdx(null);

      await runScorecardScan(nextPhotos);

      if (trimmedCount > 0) {
        setScanError(
          `Only the first ${MAX_SCAN_PHOTOS} scorecard pages were included (${trimmedCount} extra skipped).`,
        );
      }
    } catch (err) {
      setScanError(
        err instanceof Error
          ? err.message
          : 'Could not process the selected photo(s). Please try JPEG, PNG, or WebP images.',
      );
    }
  };

  const handleRemoveScannedPhoto = (photoId: string) => {
    const nextPhotos = scannedPhotos.filter((p) => p.id !== photoId);
    if (nextPhotos.length === 0) {
      resetScanState();
      return;
    }
    setScannedPhotos(nextPhotos);
    setZoomPhotoIdx((prev) =>
      prev === null ? null : Math.min(prev, nextPhotos.length - 1),
    );
    void runScorecardScan(nextPhotos);
  };

  const handleCancelScan = () => {
    scanAbortRef.current?.abort();
    scanAbortRef.current = null;
    setScanning(false);
    setScanError(null);
  };

  const totals = useMemo(() => {
    const par = holes.reduce((s, h) => s + h.par, 0);
    const score = holes.reduce((s, h) => s + h.strokes, 0);
    const putts = holes.reduce((s, h) => s + h.putts, 0);
    const penalties = holes.reduce((s, h) => s + h.penalties, 0);
    const trackedFirHoles = holes.filter((h) => h.par !== 3 && h.fairway !== 'na');
    const firOpp = trackedFirHoles.length;
    const firHit = trackedFirHoles.filter((h) => h.fairway === 'hit').length;
    const girHit = holes.filter((h) => h.gir).length;
    return { par, score, toPar: score - par, putts, penalties, firOpp, firHit, girHit };
  }, [holes]);

  if (!isOpen) return null;

  const activeHole = holes[activeHoleIdx] ?? holes[0];
  const selectedScannedPlayer = scanResult ? (scanResult.players[selectedPlayerIdx] ?? null) : null;
  const uncertainHoleSet = new Set(selectedScannedPlayer?.uncertainHoles ?? []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    const trimmedCourse = courseName.trim();
    if (!trimmedCourse) {
      setErrorMsg('Please enter a golf course name.');
      return;
    }

    const parsedRating = Number(courseRating);
    const parsedSlope = Number(slopeRating);
    if (!Number.isFinite(parsedRating) || parsedRating < 25 || parsedRating > 85) {
      setErrorMsg('Course rating must be between 25.0 and 85.0.');
      return;
    }
    if (!Number.isInteger(parsedSlope) || parsedSlope < 55 || parsedSlope > 155) {
      setErrorMsg('Slope rating must be a whole number between 55 and 155.');
      return;
    }

    let payload: GolfRoundPayload;

    if (entryMode === 'detailed') {
      payload = {
        courseId: selectedCourse ? selectedCourse.id : null,
        courseName: trimmedCourse,
        teeName: teeName.trim() || 'White',
        playedAt,
        holeCount,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
        coursePar: totals.par,
        entryMode: 'detailed',
        totalScore: totals.score,
        totalPutts: totals.putts,
        totalPenalties: totals.penalties,
        fairwaysHit: totals.firOpp > 0 ? totals.firHit : null,
        fairwaysPossible: totals.firOpp > 0 ? totals.firOpp : null,
        greensHit: totals.girHit,
        notes,
        holes,
      };
    } else {
      const sPar = Number(summaryPar);
      const sScore = Number(summaryScore);
      const sPen = Number(summaryPenalties || '0');
      const sPutts = summaryPutts.trim() === '' ? null : Number(summaryPutts);
      const sFirHit = summaryFirHit.trim() === '' ? null : Number(summaryFirHit);
      const sFirPoss = summaryFirPossible.trim() === '' ? null : Number(summaryFirPossible);
      const sGir = summaryGir.trim() === '' ? null : Number(summaryGir);

      if (!Number.isInteger(sPar) || sPar < holeCount * 3 || sPar > holeCount * 5) {
        setErrorMsg(`Course par must be between ${holeCount * 3} and ${holeCount * 5}.`);
        return;
      }
      if (!Number.isInteger(sScore) || sScore < holeCount || sScore > holeCount * 10) {
        setErrorMsg('Total score is out of range.');
        return;
      }
      if (!Number.isInteger(sPen) || sPen < 0 || sPen > sScore) {
        setErrorMsg('Penalty shots must be a whole number between 0 and total score.');
        return;
      }

      payload = {
        courseId: selectedCourse ? selectedCourse.id : null,
        courseName: trimmedCourse,
        teeName: teeName.trim() || 'White',
        playedAt,
        holeCount,
        courseRating: parsedRating,
        slopeRating: parsedSlope,
        coursePar: sPar,
        entryMode: 'summary',
        totalScore: sScore,
        totalPutts: sPutts,
        totalPenalties: sPen,
        fairwaysHit: sFirHit,
        fairwaysPossible: sFirHit !== null ? (sFirPoss ?? (holeCount === 9 ? 7 : 14)) : null,
        greensHit: sGir,
        notes,
        holes: [],
      };
    }

    try {
      setSaving(true);
      await onSave(payload, initialRound?.id);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save round');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#081C15] md:bg-black/65 md:backdrop-blur-[2px] flex md:items-center md:justify-center p-0 md:p-4 overflow-hidden md:overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="scorecard-modal-title"
    >
      <div className="bg-[#0D281E] w-full h-[100dvh] md:h-auto md:max-w-5xl md:max-h-[94vh] md:border md:border-[#1F4A38] md:rounded-2xl md:shadow-2xl flex flex-col overflow-hidden md:my-auto">
        <div className="flex items-center justify-between gap-2 md:gap-4 px-3 py-2 md:px-5 md:py-4 border-b border-[#1F4A38] bg-[#0D281E] shrink-0">
          <div className="flex items-center gap-1.5 md:gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              className="md:hidden min-h-[38px] min-w-[38px] -ml-1 flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] transition-colors cursor-pointer shrink-0"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2
                id="scorecard-modal-title"
                className="text-sm md:text-lg font-semibold text-[#F5C451] truncate leading-tight"
              >
                {initialRound ? 'Edit Round' : 'Log Round'}
                {activeUserName ? (
                  <span className="text-xs md:text-lg font-normal md:font-semibold text-[#B4C4BC] md:text-[#F5C451]">
                    {' '}· {activeUserName}
                  </span>
                ) : null}
              </h2>
              <p className="hidden md:block text-xs text-[#B4C4BC] mt-0.5">
                Enter hole-by-hole strokes, putts, penalty shots, fairways, and greens—saved directly to SQLite.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {entryMode === 'detailed' && (
              <span className="md:hidden text-xs font-mono font-semibold tabular-nums text-[#E6ECE9] whitespace-nowrap">
                {totals.score}{' '}
                <span className="text-[#F5C451]">({formatToPar(totals.toPar)})</span>
              </span>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close scorecard"
              className="hidden md:flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-3 py-3 md:p-5 space-y-3 md:space-y-5 bg-[#081C15]">
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={handleScorecardFilePicked}
            className="hidden"
          />
          <input
            ref={uploadInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleScorecardFilePicked}
            className="hidden"
          />

          <div className="rounded-xl border border-[#1F4A38] bg-[#0D281E] overflow-hidden">
            {scanning ? (
              <div className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {scannedPhotos.length > 0 && (
                    <div className="flex items-center -space-x-2 shrink-0">
                      {scannedPhotos.slice(0, 3).map((photo, idx) => (
                        <img
                          key={photo.id}
                          src={photo.previewDataUrl}
                          alt={`Scorecard page ${idx + 1}`}
                          className="w-8 h-7 rounded object-cover border border-[#1F4A38] bg-[#081C15]"
                        />
                      ))}
                    </div>
                  )}
                  <Loader2 className="w-4 h-4 text-[#F5C451] animate-spin shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#E6ECE9] truncate">
                      {scannedPhotos.length > 1
                        ? `Reading ${scannedPhotos.length} scorecard pages...`
                        : 'Reading scorecard photo...'}
                    </p>
                    <p className="text-[11px] text-[#8DA398] truncate">
                      {scannedPhotos.length > 1
                        ? 'Combining pages, players, and hole-by-hole scores'
                        : 'Extracting course, players, and hole-by-hole scores'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleCancelScan}
                  className="min-h-[34px] px-2.5 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer shrink-0"
                >
                  Cancel
                </button>
              </div>
            ) : scannedPhotos.length > 0 ? (
              <div className="divide-y divide-[#1F4A38]">
                <div className="px-3 py-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setPhotoExpanded((prev) => !prev)}
                    className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
                    aria-expanded={photoExpanded}
                  >
                    <div className="flex items-center -space-x-2 shrink-0">
                      {scannedPhotos.slice(0, 3).map((photo, idx) => (
                        <img
                          key={photo.id}
                          src={photo.previewDataUrl}
                          alt={`Scorecard page ${idx + 1}`}
                          className="w-8 h-7 rounded object-cover border border-[#1F4A38] bg-[#081C15]"
                        />
                      ))}
                      {scannedPhotos.length > 3 && (
                        <span className="w-7 h-7 rounded bg-[#163F2F] border border-[#1F4A38] text-[10px] font-mono font-semibold text-[#F5C451] flex items-center justify-center">
                          +{scannedPhotos.length - 3}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="flex items-center gap-1 text-xs font-semibold text-[#E6ECE9] group-hover:text-[#F5C451] transition-colors">
                        <span className="truncate">
                          {scannedPhotos.length > 1
                            ? `Scorecard Photos (${scannedPhotos.length} pages)`
                            : 'Scorecard Photo'}
                        </span>
                        {photoExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-[#8DA398] shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-[#8DA398] shrink-0" />
                        )}
                      </span>
                      <span className="block text-[11px] text-[#8DA398] truncate">
                        {photoExpanded
                          ? 'Tap any page to zoom'
                          : scannedPhotos.length > 1
                            ? 'Tap to preview pages while editing'
                            : 'Need page 2? Tap + Page or preview'}
                      </span>
                    </div>
                  </button>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {scannedPhotos.length < MAX_SCAN_PHOTOS && (
                      <>
                        <button
                          type="button"
                          onClick={() => cameraInputRef.current?.click()}
                          className="md:hidden min-h-[34px] px-2 inline-flex items-center gap-1 text-[11px] font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3 h-3" />
                          Page
                        </button>
                        <button
                          type="button"
                          onClick={() => uploadInputRef.current?.click()}
                          className="hidden md:inline-flex min-h-[34px] px-2.5 items-center gap-1 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Add Page
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void runScorecardScan(scannedPhotos)}
                      aria-label="Rescan scorecard pages"
                      title="Rescan all attached pages"
                      className="hidden sm:inline-flex min-h-[34px] px-2 items-center gap-1 text-[11px] md:text-xs font-medium text-[#B4C4BC] hover:text-[#F5C451] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3 md:w-3.5 md:h-3.5" />
                      Rescan
                    </button>
                    <button
                      type="button"
                      onClick={resetScanState}
                      aria-label="Clear scanned photos"
                      className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-[#8DA398] hover:text-[#E6ECE9] hover:bg-[#163F2F] transition-colors cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {photoExpanded && (
                  <div className="p-2.5 bg-[#081C15] space-y-2.5">
                    <div
                      className={
                        scannedPhotos.length === 1
                          ? 'flex justify-center'
                          : 'grid grid-cols-2 sm:grid-cols-3 gap-2'
                      }
                    >
                      {scannedPhotos.map((photo, idx) => (
                        <div
                          key={photo.id}
                          className="relative group rounded-lg overflow-hidden border border-[#1F4A38] bg-[#0D281E]"
                        >
                          <button
                            type="button"
                            onClick={() => setZoomPhotoIdx(idx)}
                            className="block w-full cursor-zoom-in"
                            aria-label={`Zoom scorecard page ${idx + 1}`}
                          >
                            <img
                              src={photo.previewDataUrl}
                              alt={`Scanned golf scorecard page ${idx + 1}`}
                              className={
                                scannedPhotos.length === 1
                                  ? 'max-h-[240px] md:max-h-[300px] w-auto mx-auto object-contain'
                                  : 'h-32 md:h-40 w-full object-cover'
                              }
                            />
                            <span className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#081C15]/85 border border-[#1F4A38] text-[10px] font-medium text-[#E6ECE9]">
                              <Maximize2 className="w-2.5 h-2.5 text-[#F5C451]" />
                              Zoom
                            </span>
                          </button>
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#081C15]/85 border border-[#1F4A38] text-[10px] font-mono font-semibold text-[#F5C451]">
                            Page {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveScannedPhoto(photo.id)}
                            aria-label={`Remove page ${idx + 1}`}
                            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-md bg-[#081C15]/85 border border-[#1F4A38] text-[#B4C4BC] hover:text-[#FCA5A5] hover:border-[#F87171]/50 flex items-center justify-center cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[#1F4A38]/70">
                      <span className="text-[11px] text-[#8DA398]">
                        {scannedPhotos.length} of {MAX_SCAN_PHOTOS} pages attached
                      </span>
                      <div className="flex items-center gap-1.5">
                        {scannedPhotos.length < MAX_SCAN_PHOTOS && (
                          <>
                            <button
                              type="button"
                              onClick={() => cameraInputRef.current?.click()}
                              className="md:hidden min-h-[32px] px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#E6ECE9] border border-[#1F4A38] bg-[#0D281E] hover:border-[#F5C451]/60 rounded-lg cursor-pointer"
                            >
                              <Camera className="w-3 h-3 text-[#F5C451]" />
                              Take Page
                            </button>
                            <button
                              type="button"
                              onClick={() => uploadInputRef.current?.click()}
                              className="min-h-[32px] px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#E6ECE9] border border-[#1F4A38] bg-[#0D281E] hover:border-[#F5C451]/60 rounded-lg cursor-pointer"
                            >
                              <ImageIcon className="w-3 h-3 text-[#F5C451]" />
                              <span className="md:hidden">Add from Library</span>
                              <span className="hidden md:inline">Add More Photos</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => void runScorecardScan(scannedPhotos)}
                          className="sm:hidden min-h-[32px] px-2.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#B4C4BC] hover:text-[#F5C451] border border-[#1F4A38] bg-[#0D281E] rounded-lg cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Rescan
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {scanResult && scanResult.players.length > 1 ? (
                  <div className="px-3 py-2 space-y-1.5 bg-[#0D281E]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-[#B4C4BC]">
                        Select Your Row ({scanResult.players.length} players detected)
                      </span>
                      <span className="text-[11px] text-[#8DA398] hidden sm:inline">
                        Review scores below before saving
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                      {scanResult.players.map((player, idx) => {
                        const isSelected = idx === selectedPlayerIdx;
                        return (
                          <button
                            key={`${player.name}-${idx}`}
                            type="button"
                            onClick={() => handleSelectScannedPlayer(idx)}
                            className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                              isSelected
                                ? 'bg-[#F5C451] text-[#081C15] border-[#F5C451] font-semibold'
                                : 'bg-[#081C15] text-[#E6ECE9] border-[#1F4A38] hover:border-[#F5C451]/60'
                            }`}
                          >
                            <span>{player.name}</span>
                            <span
                              className={`font-mono tabular-nums text-[11px] ${
                                isSelected ? 'text-[#081C15]/80' : 'text-[#8DA398]'
                              }`}
                            >
                              · {player.totalScore}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : scanResult && selectedScannedPlayer ? (
                  <div className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-[#B4C4BC] bg-[#0D281E]">
                    <span>
                      Pre-filled for{' '}
                      <strong className="text-[#E6ECE9]">{selectedScannedPlayer.name}</strong>{' '}
                      <span className="font-mono tabular-nums text-[#F5C451]">
                        ({selectedScannedPlayer.totalScore})
                      </span>
                    </span>
                    <span className="text-[#8DA398]">Review and revise anything before saving</span>
                  </div>
                ) : null}

                {scanResult &&
                  (uncertainHoleSet.size > 0 ||
                    scanResult.notes ||
                    (selectedScannedPlayer && !selectedScannedPlayer.hasPutts)) && (
                    <div className="px-3 py-2 bg-[#F5C451]/10 border-t border-[#F5C451]/25 space-y-1.5">
                      {uncertainHoleSet.size > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#F5C451]">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span className="font-medium">Double-check handwriting on:</span>
                          {selectedScannedPlayer?.uncertainHoles.map((holeNum) => (
                            <button
                              key={holeNum}
                              type="button"
                              onClick={() => {
                                setEntryMode('detailed');
                                setActiveHoleIdx(Math.max(0, Math.min(holes.length - 1, holeNum - 1)));
                              }}
                              className="px-1.5 py-0.5 rounded bg-[#081C15] border border-[#F5C451]/50 text-[11px] font-mono font-semibold text-[#F5C451] hover:bg-[#163F2F] cursor-pointer"
                            >
                              H{holeNum}
                            </button>
                          ))}
                        </div>
                      )}
                      {scanResult.notes && (
                        <p className="text-[11px] text-[#E6ECE9]/90">{scanResult.notes}</p>
                      )}
                      {selectedScannedPlayer && !selectedScannedPlayer.hasPutts && (
                        <p className="text-[11px] text-[#B4C4BC]">
                          Putts/fairways weren&apos;t listed on the card—defaulted for quick editing below.
                        </p>
                      )}
                    </div>
                  )}
              </div>
            ) : (
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#E6ECE9] truncate">
                    Scan Paper Scorecard
                  </p>
                  <p className="text-[11px] text-[#8DA398] truncate">
                    Take 1 or more pages (Front 9 / Back 9), then revise before saving
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => cameraInputRef.current?.click()}
                    className="md:hidden min-h-[36px] px-2.5 inline-flex items-center gap-1.5 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Take Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => uploadInputRef.current?.click()}
                    className="min-h-[36px] px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] hover:text-[#F5C451] border border-[#1F4A38] bg-[#123528] hover:bg-[#163F2F] rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span className="md:hidden">Library</span>
                    <span className="hidden md:inline">Upload Scorecard Photos</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {scanError && (
            <div className="px-3 py-2 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/40 text-xs font-medium text-[#FCA5A5] flex items-center justify-between gap-2">
              <span>{scanError}</span>
              <button
                type="button"
                onClick={() => {
                  setScanError(null);
                  if (scannedPhotos.length > 0) {
                    void runScorecardScan(scannedPhotos);
                  } else if (window.innerWidth < 768) {
                    cameraInputRef.current?.click();
                  } else {
                    uploadInputRef.current?.click();
                  }
                }}
                className="px-2 py-1 rounded bg-[#081C15]/70 border border-[#F87171]/40 text-[11px] font-semibold text-[#FCA5A5] hover:text-white cursor-pointer shrink-0"
              >
                {scannedPhotos.length > 0 ? 'Retry Scan' : 'Try Again'}
              </button>
            </div>
          )}

          {errorMsg && (
            <div className="px-3 py-2 md:px-4 md:py-3 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/40 text-xs font-medium text-[#FCA5A5]">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-12 gap-2.5 md:gap-4">
            <div className="col-span-2 md:col-span-4">
              <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">
                Saved Course Template
              </label>
              <select
                value={selectedCourseId}
                onChange={(e) => handleSelectSavedCourse(e.target.value)}
                className="w-full h-9 md:h-10 px-2.5 md:px-3 text-xs md:text-sm bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
              >
                <option value="custom">New or Custom Course</option>
                {courses.map((c) => {
                  const parSum = c.holePars.reduce((s, p) => s + p, 0);
                  return (
                    <option key={c.id} value={String(c.id)}>
                      {c.name} ({c.holeCount}H · Par {parSum})
                    </option>
                  );
                })}
              </select>
            </div>

            <div className={`${isParLocked ? 'hidden md:block' : 'col-span-2'} md:col-span-3`}>
              <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">
                Course Name
              </label>
              <input
                type="text"
                required
                readOnly={isParLocked}
                value={courseName}
                onChange={(e) => setCourseName(e.target.value)}
                placeholder="e.g. Pebble Ridge Municipal"
                className={`w-full h-9 md:h-10 px-2.5 md:px-3 text-xs md:text-sm border border-[#1F4A38] rounded-lg placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451] ${
                  isParLocked
                    ? 'bg-[#0D281E]/60 text-[#B4C4BC] cursor-default'
                    : 'bg-[#0D281E] text-[#E6ECE9]'
                }`}
              />
            </div>

            <div className="col-span-1 md:col-span-3">
              <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Tee Box</label>
              {selectedCourse ? (
                <select
                  aria-label="Select tee box"
                  value={addingTeeForCourse ? '__add_new__' : teeName}
                  onChange={(e) => handleSelectCourseTee(e.target.value)}
                  className="w-full h-9 md:h-10 px-2.5 md:px-3 text-xs md:text-sm bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451] cursor-pointer"
                >
                  {!selectedCourse.teeBoxes.some((tb) => tb.name === teeName) && teeName.trim() && (
                    <option value={teeName}>{teeName}</option>
                  )}
                  {selectedCourse.teeBoxes.map((tb) => (
                    <option key={tb.id} value={tb.name}>
                      {tb.name} ({tb.courseRating} / {tb.slopeRating})
                    </option>
                  ))}
                  {onAddTeeBox && <option value="__add_new__">+ Add new tee box...</option>}
                </select>
              ) : (
                <div className="flex gap-1.5">
                  <select
                    aria-label="Select tee box"
                    value={customTeeMode ? 'custom' : teeName}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        setCustomTeeMode(true);
                        setTeeName('');
                      } else {
                        setCustomTeeMode(false);
                        setTeeName(e.target.value);
                      }
                    }}
                    className={`${customTeeMode ? 'w-24 md:w-28' : 'w-full'} h-9 md:h-10 px-2 md:px-2.5 text-xs md:text-sm bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] cursor-pointer`}
                  >
                    {STANDARD_TEE_NAMES.map((tName) => (
                      <option key={tName} value={tName}>
                        {tName}
                      </option>
                    ))}
                    <option value="custom">Custom...</option>
                  </select>
                  {customTeeMode && (
                    <input
                      type="text"
                      required
                      value={teeName}
                      onChange={(e) => setTeeName(e.target.value)}
                      placeholder="Tee name"
                      className="flex-1 min-w-0 h-9 md:h-10 px-2 md:px-2.5 text-xs md:text-sm bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                    />
                  )}
                </div>
              )}
            </div>

            <div className="col-span-1 md:col-span-2">
              <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Date Played</label>
              <input
                type="date"
                required
                value={playedAt}
                onChange={(e) => setPlayedAt(e.target.value)}
                className="w-full h-9 md:h-10 px-2 md:px-3 text-xs md:text-sm font-mono tabular-nums bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
              />
            </div>
          </div>

          {selectedCourse && addingTeeForCourse && onAddTeeBox && (
            <div className="p-3.5 rounded-xl border border-[#F5C451]/45 bg-[#0D281E] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F5C451]">
                  Add New Tee Box to {selectedCourse.name}
                </span>
                <button
                  type="button"
                  onClick={() => setAddingTeeForCourse(false)}
                  className="text-xs text-[#B4C4BC] hover:text-[#E6ECE9] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                <div className={newTeePreset === 'custom' ? 'sm:col-span-3' : 'sm:col-span-5'}>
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
                  <div className="sm:col-span-3">
                    <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                      Custom Name
                    </label>
                    <input
                      type="text"
                      value={newTeeCustomName}
                      onChange={(e) => setNewTeeCustomName(e.target.value)}
                      placeholder="e.g. Blue/White"
                      className="w-full h-9 px-2.5 text-xs bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                    />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                    Rating
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="25"
                    max="85"
                    value={newTeeRating}
                    onChange={(e) => setNewTeeRating(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-[#B4C4BC] mb-1">
                    Slope
                  </label>
                  <input
                    type="number"
                    min="55"
                    max="155"
                    value={newTeeSlope}
                    onChange={(e) => setNewTeeSlope(e.target.value)}
                    className="w-full h-9 px-2.5 text-xs font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                  />
                </div>
                <div className={newTeePreset === 'custom' ? 'sm:col-span-2' : 'sm:col-span-3'}>
                  <button
                    type="button"
                    disabled={savingNewTee}
                    onClick={handleQuickAddTeeBox}
                    className="w-full h-9 px-3 inline-flex items-center justify-center gap-1 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {savingNewTee ? 'Saving...' : 'Save Tee'}
                  </button>
                </div>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-2.5 md:gap-4 pb-3 md:pb-4 border-b border-[#1F4A38]">
            <div className="flex flex-wrap items-end gap-2 md:gap-4">
              <div>
                <span className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Format</span>
                {isParLocked ? (
                  <div className="h-9 md:h-10 px-2.5 md:px-3 inline-flex items-center gap-1.5 bg-[#0D281E]/70 border border-[#1F4A38] rounded-lg text-[11px] md:text-xs font-mono text-[#E6ECE9]">
                    <Lock className="w-3 h-3 text-[#8DA398]" />
                    <span>
                      {holeCount}H · Par {entryMode === 'detailed' ? totals.par : summaryPar}
                    </span>
                  </div>
                ) : (
                  <div className="inline-flex p-0.5 md:p-1 bg-[#0D281E] border border-[#1F4A38] rounded-lg">
                    {([18, 9] as const).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => handleChangeHoleCount(cnt)}
                        className={`px-2.5 py-1 md:px-3 md:py-1.5 text-[11px] md:text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          holeCount === cnt
                            ? 'bg-[#163F2F] text-[#F5C451] font-semibold'
                            : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                        }`}
                      >
                        {cnt} Holes
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="w-[72px] md:w-24">
                <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Rating</label>
                <input
                  type="number"
                  step="0.1"
                  min="25"
                  max="85"
                  value={courseRating}
                  onChange={(e) => setCourseRating(e.target.value)}
                  className="w-full h-9 md:h-10 px-2 md:px-3 text-xs md:text-sm font-mono tabular-nums bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                />
              </div>

              <div className="w-[68px] md:w-24">
                <label className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Slope</label>
                <input
                  type="number"
                  min="55"
                  max="155"
                  value={slopeRating}
                  onChange={(e) => setSlopeRating(e.target.value)}
                  className="w-full h-9 md:h-10 px-2 md:px-3 text-xs md:text-sm font-mono tabular-nums bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                />
              </div>
            </div>

            <div>
              <span className="block text-[11px] md:text-xs font-medium text-[#B4C4BC] mb-0.5 md:mb-1">Entry Mode</span>
              <div className="inline-flex p-0.5 md:p-1 bg-[#0D281E] border border-[#1F4A38] rounded-lg">
                <button
                  type="button"
                  onClick={() => setEntryMode('detailed')}
                  className={`px-2.5 py-1 md:px-3 md:py-1.5 text-[11px] md:text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    entryMode === 'detailed'
                      ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                      : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                  }`}
                >
                  Hole-by-Hole
                </button>
                <button
                  type="button"
                  onClick={() => setEntryMode('summary')}
                  className={`px-2.5 py-1 md:px-3 md:py-1.5 text-[11px] md:text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    entryMode === 'summary'
                      ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                      : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
                  }`}
                >
                  Quick Summary
                </button>
              </div>
            </div>
          </div>

          {entryMode === 'detailed' ? (
            <div className="space-y-3 md:space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] md:text-xs font-medium text-[#B4C4BC]">
                  <span className="md:hidden">Tap a hole below to edit stats</span>
                  <span className="hidden md:inline">
                    Select a hole below to edit stats, or tap any cell in the scorecard grid
                  </span>
                </span>
                {!isParLocked && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] md:text-xs text-[#8DA398] mr-1">Par layout:</span>
                    {Object.keys(PRESET_PARS)
                      .filter((key) =>
                        holeCount === 9 ? key.includes('9H') : !key.includes('9H'),
                      )
                      .map((presetKey) => (
                        <button
                          key={presetKey}
                          type="button"
                          onClick={() => applyPresetPars(presetKey)}
                          className="px-2 py-1 md:px-2.5 text-[11px] md:text-xs font-medium text-[#B4C4BC] hover:text-[#F5C451] bg-[#0D281E] hover:bg-[#163F2F] border border-[#1F4A38] rounded-md transition-colors cursor-pointer"
                        >
                          {presetKey}
                        </button>
                      ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-6 sm:grid-cols-9 gap-1 sm:gap-1.5">
                {holes.map((h, idx) => {
                  const isActive = idx === activeHoleIdx;
                  const isUncertain = uncertainHoleSet.has(h.holeNumber);
                  return (
                    <button
                      key={h.holeNumber}
                      type="button"
                      onClick={() => setActiveHoleIdx(idx)}
                      title={
                        isUncertain
                          ? `Hole ${h.holeNumber}: scanned handwriting had low confidence — verify score`
                          : undefined
                      }
                      className={`relative min-h-[46px] sm:min-h-[54px] p-1 sm:p-1.5 rounded-lg border text-center transition-colors cursor-pointer flex flex-col items-center justify-center gap-0.5 ${
                        isActive
                          ? 'border-[#F5C451] bg-[#163F2F] ring-1 ring-[#F5C451]'
                          : isUncertain
                            ? 'border-[#F5C451]/60 bg-[#0D281E] hover:bg-[#123528]'
                            : 'border-[#1F4A38] bg-[#0D281E] hover:bg-[#123528]'
                      }`}
                    >
                      {isUncertain && (
                        <span
                          aria-label="Verify scanned score"
                          className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#F5C451]"
                        />
                      )}
                      <span className="text-[10px] font-mono tabular-nums text-[#B4C4BC]">
                        H{h.holeNumber} · P{h.par}
                      </span>
                      <div className="flex items-center gap-1">
                        <ScoreNotation strokes={h.strokes} par={h.par} size="sm" />
                        {h.penalties > 0 && (
                          <span className="text-[10px] font-mono font-semibold text-[#FB923C] tabular-nums">
                            +{h.penalties}P
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="border border-[#1F4A38] rounded-xl p-3 md:p-4 bg-[#0D281E]">
                <div className="flex flex-wrap items-center justify-between gap-2 md:gap-3 pb-2.5 mb-3 md:pb-3 md:mb-4 border-b border-[#1F4A38]">
                  <div className="flex items-center gap-2 md:gap-3">
                    <span className="text-sm md:text-base font-semibold text-[#F5C451] font-mono tabular-nums">
                      Hole {activeHole.holeNumber}
                    </span>
                    <span aria-hidden="true" className="text-[#8DA398]">·</span>
                    <span className="text-xs md:text-sm font-medium text-[#E6ECE9]">
                      {getScoreLabel(activeHole.strokes, activeHole.par)}
                    </span>
                    {activeHole.penalties > 0 && (
                      <>
                        <span aria-hidden="true" className="text-[#8DA398]">·</span>
                        <span className="text-[11px] md:text-xs font-medium text-[#FB923C] font-mono tabular-nums">
                          {activeHole.penalties} pen
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 md:gap-2">
                    <button
                      type="button"
                      disabled={activeHoleIdx === 0}
                      onClick={() => setActiveHoleIdx((i) => Math.max(0, i - 1))}
                      className="min-h-[38px] md:min-h-[40px] px-2.5 md:px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-[#1F4A38] bg-[#123528] text-[#E6ECE9] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      Prev
                    </button>
                    <button
                      type="button"
                      disabled={activeHoleIdx === holes.length - 1}
                      onClick={() => setActiveHoleIdx((i) => Math.min(holes.length - 1, i + 1))}
                      className="min-h-[38px] md:min-h-[40px] px-2.5 md:px-3 inline-flex items-center gap-1 text-xs font-medium rounded-lg border border-[#1F4A38] bg-[#123528] text-[#E6ECE9] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                    >
                      Next
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 md:gap-4">
                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">Par</span>
                    {isParLocked ? (
                      <div
                        title="Course par is locked to the course template"
                        className="min-h-[48px] px-3 flex items-center justify-center gap-1.5 bg-[#081C15]/70 border border-[#1F4A38] rounded-lg text-sm font-mono font-semibold text-[#E6ECE9]"
                      >
                        <Lock className="w-3.5 h-3.5 text-[#8DA398]" />
                        <span>Par {activeHole.par}</span>
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-1 p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg">
                        {([3, 4, 5] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => handleParChange(activeHoleIdx, p)}
                            className={`min-h-[40px] text-sm font-mono font-semibold rounded-md transition-colors cursor-pointer ${
                              activeHole.par === p
                                ? 'bg-[#F5C451] text-[#081C15]'
                                : 'text-[#B4C4BC] hover:bg-[#163F2F]'
                            }`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">
                      Total Strokes
                    </span>
                    <div className="flex items-center justify-between bg-[#081C15] border border-[#1F4A38] rounded-lg p-1">
                      <button
                        type="button"
                        aria-label="Decrease strokes"
                        onClick={() => handleStrokesDelta(activeHoleIdx, -1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-[#163F2F] text-[#E6ECE9] cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                        {activeHole.strokes}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase strokes"
                        onClick={() => handleStrokesDelta(activeHoleIdx, 1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-[#163F2F] text-[#E6ECE9] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">Putts</span>
                    <div className="flex items-center justify-between bg-[#081C15] border border-[#1F4A38] rounded-lg p-1">
                      <button
                        type="button"
                        aria-label="Decrease putts"
                        onClick={() => handlePuttsDelta(activeHoleIdx, -1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-[#163F2F] text-[#E6ECE9] cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="text-lg font-mono font-semibold tabular-nums text-[#E6ECE9]">
                        {activeHole.putts}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase putts"
                        onClick={() => handlePuttsDelta(activeHoleIdx, 1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-[#163F2F] text-[#E6ECE9] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">
                      Penalty Shots
                    </span>
                    <div
                      className={`flex items-center justify-between border rounded-lg p-1 ${
                        activeHole.penalties > 0
                          ? 'bg-[#9A3412]/35 border-[#FB923C]'
                          : 'bg-[#081C15] border-[#1F4A38]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-label="Decrease penalty shots"
                        onClick={() => handlePenaltiesDelta(activeHoleIdx, -1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-white/10 text-[#E6ECE9] cursor-pointer"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span
                        className={`text-lg font-mono font-semibold tabular-nums ${
                          activeHole.penalties > 0 ? 'text-[#FB923C]' : 'text-[#E6ECE9]'
                        }`}
                      >
                        {activeHole.penalties}
                      </span>
                      <button
                        type="button"
                        aria-label="Increase penalty shots"
                        onClick={() => handlePenaltiesDelta(activeHoleIdx, 1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-md hover:bg-white/10 text-[#E6ECE9] cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">
                      Fairway
                    </span>
                    {activeHole.par === 3 ? (
                      <div className="min-h-[48px] flex items-center justify-center rounded-lg border border-dashed border-[#1F4A38] bg-[#081C15]/50 text-xs text-[#8DA398]">
                        Par 3 (N/A)
                      </div>
                    ) : (
                      <div className="grid grid-cols-3 gap-0.5 md:gap-1 p-1 bg-[#081C15] border border-[#1F4A38] rounded-lg">
                        {(
                          [
                            { id: 'left', label: 'Left' },
                            { id: 'hit', label: 'Hit' },
                            { id: 'right', label: 'Right' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => handleFairwayChange(activeHoleIdx, opt.id)}
                            className={`min-h-[40px] text-[11px] md:text-xs font-medium rounded-md transition-colors cursor-pointer ${
                              activeHole.fairway === opt.id
                                ? opt.id === 'hit'
                                  ? 'bg-[#4ADE80] text-[#081C15] font-semibold'
                                  : 'bg-[#F5C451] text-[#081C15] font-semibold'
                                : 'text-[#B4C4BC] hover:bg-[#163F2F]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-[#B4C4BC] mb-1.5">
                      Green (GIR)
                    </span>
                    <button
                      type="button"
                      onClick={() => handleGirToggle(activeHoleIdx)}
                      className={`w-full min-h-[48px] px-3 rounded-lg border text-xs font-semibold transition-colors cursor-pointer ${
                        activeHole.gir
                          ? 'bg-[#166534]/60 border-[#4ADE80] text-[#86EFAC]'
                          : 'bg-[#081C15] border-[#1F4A38] text-[#B4C4BC] hover:text-[#E6ECE9]'
                      }`}
                    >
                      {activeHole.gir ? 'GIR Hit' : 'Missed Green'}
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#8DA398] mt-3">
                  Penalty shots (OB, water hazard, unplayable lie) are included in Total Strokes for the hole; incrementing Penalties or Putts adjusts Strokes automatically if needed.
                </p>
              </div>

              <div className="overflow-x-auto border border-[#1F4A38] rounded-xl bg-[#0D281E]">
                <table className="w-full text-xs font-mono tabular-nums border-collapse">
                  <thead>
                    <tr className="bg-[#123528] border-b border-[#1F4A38] text-[#B4C4BC]">
                      <th className="py-2 px-3 text-left font-sans font-medium">Hole</th>
                      {holes.map((h, idx) => (
                        <th
                          key={h.holeNumber}
                          onClick={() => setActiveHoleIdx(idx)}
                          className={`py-2 px-2 text-center cursor-pointer ${
                            idx === activeHoleIdx ? 'bg-[#163F2F] text-[#F5C451] font-semibold' : ''
                          }`}
                        >
                          {h.holeNumber}
                        </th>
                      ))}
                      <th className="py-2 px-3 text-right font-sans font-semibold text-[#F5C451] border-l border-[#1F4A38]">
                        Total
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                      <td className="py-2 px-3 font-sans font-medium">Par</td>
                      {holes.map((h, idx) => (
                        <td
                          key={h.holeNumber}
                          onClick={() => setActiveHoleIdx(idx)}
                          className="py-2 px-2 text-center cursor-pointer"
                        >
                          {h.par}
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                        {totals.par}
                      </td>
                    </tr>
                    <tr className="border-b border-[#1F4A38]">
                      <td className="py-2 px-3 font-sans font-medium text-[#E6ECE9]">Score</td>
                      {holes.map((h, idx) => (
                        <td
                          key={h.holeNumber}
                          onClick={() => setActiveHoleIdx(idx)}
                          className={`py-1.5 px-1 text-center cursor-pointer ${
                            idx === activeHoleIdx ? 'bg-[#163F2F]' : ''
                          }`}
                        >
                          <ScoreNotation strokes={h.strokes} par={h.par} />
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                        {totals.score} ({formatToPar(totals.toPar)})
                      </td>
                    </tr>
                    <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                      <td className="py-2 px-3 font-sans font-medium">Putts</td>
                      {holes.map((h, idx) => (
                        <td
                          key={h.holeNumber}
                          onClick={() => setActiveHoleIdx(idx)}
                          className="py-2 px-2 text-center cursor-pointer"
                        >
                          {h.putts}
                        </td>
                      ))}
                      <td className="py-2 px-3 text-right font-semibold text-[#E6ECE9] border-l border-[#1F4A38]">
                        {totals.putts}
                      </td>
                    </tr>
                    <tr className="text-[#B4C4BC]">
                      <td className="py-2 px-3 font-sans font-medium">Penalties</td>
                      {holes.map((h, idx) => (
                        <td
                          key={h.holeNumber}
                          onClick={() => setActiveHoleIdx(idx)}
                          className={`py-2 px-2 text-center cursor-pointer ${
                            h.penalties > 0 ? 'text-[#FB923C] font-semibold bg-[#9A3412]/30' : ''
                          }`}
                        >
                          {h.penalties}
                        </td>
                      ))}
                      <td
                        className={`py-2 px-3 text-right font-semibold border-l border-[#1F4A38] ${
                          totals.penalties > 0 ? 'text-[#FB923C]' : 'text-[#E6ECE9]'
                        }`}
                      >
                        {totals.penalties}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 p-4 rounded-xl border border-[#1F4A38] bg-[#0D281E]">
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Course Par
                </label>
                {isParLocked ? (
                  <div
                    title="Course par is locked to the course template"
                    className="w-full h-10 px-3 flex items-center justify-between text-sm font-mono tabular-nums bg-[#081C15]/70 border border-[#1F4A38] rounded-lg text-[#B4C4BC]"
                  >
                    <span>{summaryPar}</span>
                    <Lock className="w-3.5 h-3.5 text-[#8DA398]" />
                  </div>
                ) : (
                  <input
                    type="number"
                    required
                    value={summaryPar}
                    onChange={(e) => setSummaryPar(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                  />
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Total Gross Score
                </label>
                <input
                  type="number"
                  required
                  value={summaryScore}
                  onChange={(e) => setSummaryScore(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Penalty Shots
                </label>
                <input
                  type="number"
                  min="0"
                  value={summaryPenalties}
                  onChange={(e) => setSummaryPenalties(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Total Putts (Optional)
                </label>
                <input
                  type="number"
                  min="0"
                  value={summaryPutts}
                  onChange={(e) => setSummaryPutts(e.target.value)}
                  placeholder="e.g. 32"
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Fairways Hit / Possible (Optional)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min="0"
                    value={summaryFirHit}
                    onChange={(e) => setSummaryFirHit(e.target.value)}
                    placeholder="7"
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398]"
                  />
                  <span className="text-[#8DA398]">/</span>
                  <input
                    type="number"
                    min="1"
                    value={summaryFirPossible}
                    onChange={(e) => setSummaryFirPossible(e.target.value)}
                    placeholder="14"
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
                  Greens in Regulation (Optional)
                </label>
                <input
                  type="number"
                  min="0"
                  max={holeCount}
                  value={summaryGir}
                  onChange={(e) => setSummaryGir(e.target.value)}
                  placeholder={`0–${holeCount}`}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398]"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#B4C4BC] mb-1">
              Round Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={500}
              placeholder="Weather, club adjustments, putting feel, or takeaways..."
              className="w-full h-10 px-3 text-sm bg-[#0D281E] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
            />
          </div>

          <div className="pt-3 md:pt-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] md:pb-0 border-t border-[#1F4A38] flex flex-wrap items-center justify-between gap-3 md:gap-4">
            {entryMode === 'detailed' ? (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 md:gap-4 text-xs font-mono tabular-nums text-[#B4C4BC]">
                <span>
                  Gross:{' '}
                  <strong className="text-[#F5C451] text-sm">
                    {totals.score} ({formatToPar(totals.toPar)})
                  </strong>
                </span>
                <span>Putts: {totals.putts}</span>
                <span className={totals.penalties > 0 ? 'text-[#FB923C] font-semibold' : ''}>
                  Penalties: {totals.penalties}
                </span>
                <span>
                  FIR: {totals.firHit}/{totals.firOpp}
                </span>
                <span>
                  GIR: {totals.girHit}/{holes.length}
                </span>
              </div>
            ) : (
              <div className="text-xs text-[#B4C4BC]">
                Course template and round stats will be saved to SQLite.
              </div>
            )}

            <div className="flex items-center gap-2.5 md:gap-3 w-full sm:w-auto sm:ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 sm:flex-none min-h-[44px] md:min-h-[40px] px-4 py-2 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#0D281E] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 sm:flex-none min-h-[44px] md:min-h-[40px] px-5 py-2 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg transition-colors disabled:opacity-60 cursor-pointer"
              >
                {saving ? 'Saving...' : initialRound ? 'Update Round' : 'Save Round'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {zoomPhotoIdx !== null && scannedPhotos[zoomPhotoIdx] && (
        <div
          className="fixed inset-0 z-[60] bg-black/90 flex flex-col items-center justify-center p-3 md:p-6"
          onClick={() => setZoomPhotoIdx(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Zoomed scorecard photo"
        >
          <div
            className="w-full max-w-5xl flex items-center justify-between gap-2 pb-2.5 text-xs text-[#E6ECE9]"
            onClick={(e) => e.stopPropagation()}
          >
            <span className="font-medium">
              {scannedPhotos.length > 1
                ? `Scorecard Page ${zoomPhotoIdx + 1} of ${scannedPhotos.length}`
                : 'Scorecard Photo · Tap photo to close'}
            </span>
            <div className="flex items-center gap-1.5">
              {scannedPhotos.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={zoomPhotoIdx === 0}
                    onClick={() => setZoomPhotoIdx((idx) => (idx !== null ? Math.max(0, idx - 1) : 0))}
                    aria-label="Previous scorecard page"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-[#0D281E] border border-[#1F4A38] text-[#E6ECE9] hover:text-[#F5C451] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={zoomPhotoIdx >= scannedPhotos.length - 1}
                    onClick={() =>
                      setZoomPhotoIdx((idx) =>
                        idx !== null ? Math.min(scannedPhotos.length - 1, idx + 1) : 0,
                      )
                    }
                    aria-label="Next scorecard page"
                    className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-[#0D281E] border border-[#1F4A38] text-[#E6ECE9] hover:text-[#F5C451] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => setZoomPhotoIdx(null)}
                aria-label="Close zoomed photo"
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg bg-[#0D281E] border border-[#1F4A38] text-[#E6ECE9] hover:text-[#F5C451] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div
            className="flex-1 w-full max-w-5xl overflow-auto flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            <img
              src={scannedPhotos[zoomPhotoIdx].previewDataUrl}
              alt={`Full-size scanned golf scorecard page ${zoomPhotoIdx + 1}`}
              onClick={() => setZoomPhotoIdx(null)}
              className="max-w-full max-h-[82dvh] object-contain rounded-lg border border-[#1F4A38] cursor-zoom-out"
            />
          </div>
          {scannedPhotos.length > 1 && (
            <div
              className="pt-2.5 flex items-center gap-1.5 overflow-x-auto max-w-full"
              onClick={(e) => e.stopPropagation()}
            >
              {scannedPhotos.map((photo, idx) => (
                <button
                  key={photo.id}
                  type="button"
                  onClick={() => setZoomPhotoIdx(idx)}
                  className={`min-h-[32px] px-2.5 rounded-lg border text-xs font-mono font-semibold cursor-pointer whitespace-nowrap ${
                    idx === zoomPhotoIdx
                      ? 'bg-[#F5C451] text-[#081C15] border-[#F5C451]'
                      : 'bg-[#0D281E] text-[#E6ECE9] border-[#1F4A38] hover:border-[#F5C451]/60'
                  }`}
                >
                  Page {idx + 1}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
