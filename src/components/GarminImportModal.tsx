import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Layers, Upload, X } from 'lucide-react';
import { fetchGarminUrlApi, importRoundsBatchApi } from '../api/golfApi.ts';
import type { CourseTemplate, GolfRound, GolfRoundPayload } from '../types/golf.ts';
import {
  buildGarminBatchConsoleSnippet,
  buildGarminConsoleSnippet,
  extractGarminScorecardId,
  findMatchingCourse,
  isDuplicateRound,
  normalizeCourseNameKey,
  parseGarminInput,
} from '../utils/garminParser.ts';
import { formatToPar } from '../utils/golfStats.ts';

interface GarminImportModalProps {
  isOpen: boolean;
  existingRounds: GolfRound[];
  courses: CourseTemplate[];
  activeUserId?: number;
  activeUserName?: string;
  onClose: () => void;
  onImported: (importedCount: number) => Promise<void>;
}

type ImportTab = 'batch' | 'url' | 'file';

export function GarminImportModal({
  isOpen,
  existingRounds,
  courses,
  activeUserId,
  activeUserName,
  onClose,
  onImported,
}: GarminImportModalProps) {
  const [tab, setTab] = useState<ImportTab>('batch');
  const [garminUrl, setGarminUrl] = useState('');
  const [fetchingUrl, setFetchingUrl] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [rawText, setRawText] = useState('');
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [copiedScript, setCopiedScript] = useState(false);
  const [copiedBatchScript, setCopiedBatchScript] = useState(false);
  const [showScriptPreview, setShowScriptPreview] = useState(false);
  const [showBatchScriptPreview, setShowBatchScriptPreview] = useState(false);
  const [selectedIndexes, setSelectedIndexes] = useState<Record<number, boolean>>({});
  const [courseMappings, setCourseMappings] = useState<Record<number, string>>({});
  const [customCourseNames, setCustomCourseNames] = useState<Record<number, string>>({});
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setTab('batch');
    setGarminUrl('');
    setAuthNotice(null);
    setUrlError(null);
    setRawText('');
    setUploadedFileName(null);
    setCopiedScript(false);
    setCopiedBatchScript(false);
    setShowScriptPreview(false);
    setShowBatchScriptPreview(false);
    setSelectedIndexes({});
    setCourseMappings({});
    setCustomCourseNames({});
    setImportProgress(null);
    setImportError(null);
  }, [isOpen]);

  const detectedScorecardId = useMemo(
    () => extractGarminScorecardId(garminUrl),
    [garminUrl],
  );

  const consoleSnippet = useMemo(
    () => buildGarminConsoleSnippet(detectedScorecardId),
    [detectedScorecardId],
  );

  const batchConsoleSnippet = useMemo(
    () => buildGarminBatchConsoleSnippet(),
    [],
  );

  const scorecardPageUrl = useMemo(() => {
    try {
      const parsed = new URL(garminUrl.trim());
      if (parsed.protocol === 'https:' && parsed.hostname === 'connect.garmin.com') {
        return parsed.toString();
      }
    } catch {
      // Fall back to ID-based URL below
    }
    if (detectedScorecardId) {
      const segment = detectedScorecardId.includes('-') ? 'scorecards' : 'scorecard';
      return `https://connect.garmin.com/app/${segment}/${encodeURIComponent(detectedScorecardId)}`;
    }
    return 'https://connect.garmin.com/app/scorecards';
  }, [garminUrl, detectedScorecardId]);

  const parsedResult = useMemo(() => {
    if (!rawText.trim()) return { rounds: [], warnings: [] };
    return parseGarminInput(rawText);
  }, [rawText]);

  useEffect(() => {
    const nextSel: Record<number, boolean> = {};
    const nextMap: Record<number, string> = {};
    const nextCustom: Record<number, string> = {};

    parsedResult.rounds.forEach((r, idx) => {
      const matched = findMatchingCourse(r.courseName, r.holeCount, courses, r.teeName);
      nextMap[idx] = matched ? String(matched.id) : 'custom';
      nextCustom[idx] = r.courseName;
      const effectiveRound: GolfRoundPayload = matched
        ? { ...r, courseId: matched.id, courseName: matched.name }
        : r;
      nextSel[idx] = !isDuplicateRound(effectiveRound, existingRounds);
    });

    setCourseMappings(nextMap);
    setCustomCourseNames(nextCustom);
    setSelectedIndexes(nextSel);
  }, [parsedResult.rounds, courses, existingRounds]);

  const resolvedRounds: GolfRoundPayload[] = useMemo(() => {
    return parsedResult.rounds.map((r, idx) => {
      const mapping = courseMappings[idx] ?? 'custom';
      if (mapping !== 'custom') {
        const matchedCourse = courses.find((c) => String(c.id) === mapping);
        if (matchedCourse) {
          const teeKey = normalizeCourseNameKey(r.teeName);
          const matchedTee = matchedCourse.teeBoxes.find(
            (tb) => normalizeCourseNameKey(tb.name) === teeKey,
          );
          const fallbackRating = matchedTee?.courseRating ?? matchedCourse.courseRating;
          const fallbackSlope = matchedTee?.slopeRating ?? matchedCourse.slopeRating;
          return {
            ...r,
            courseId: matchedCourse.id,
            courseName: matchedCourse.name,
            teeName: matchedTee?.name ?? r.teeName,
            courseRating: r.courseRating === r.coursePar ? fallbackRating : r.courseRating,
            slopeRating: r.slopeRating === 113 ? fallbackSlope : r.slopeRating,
          };
        }
      }
      const editedName = (customCourseNames[idx] ?? r.courseName).trim();
      return {
        ...r,
        courseId: null,
        courseName: editedName || r.courseName,
      };
    });
  }, [parsedResult.rounds, courseMappings, customCourseNames, courses]);

  const duplicateFlags = useMemo(
    () => resolvedRounds.map((r) => isDuplicateRound(r, existingRounds)),
    [resolvedRounds, existingRounds],
  );

  const newRoundsCount = useMemo(
    () => duplicateFlags.filter((isDup) => !isDup).length,
    [duplicateFlags],
  );

  const duplicateCount = resolvedRounds.length - newRoundsCount;

  if (!isOpen) return null;

  const selectedRounds: GolfRoundPayload[] = resolvedRounds.filter(
    (_r, idx) => selectedIndexes[idx],
  );

  const handleTryFetchUrl = async () => {
    setUrlError(null);
    setAuthNotice(null);

    if (!garminUrl.trim()) {
      setUrlError('Paste a Garmin Connect scorecard URL first.');
      return;
    }

    try {
      setFetchingUrl(true);
      const res = await fetchGarminUrlApi(garminUrl);
      if (res.ok && res.rawData) {
        setRawText(JSON.stringify(res.rawData, null, 2));
        setAuthNotice(null);
      } else if (res.requiresAuth) {
        setAuthNotice(
          res.message ||
            'This Garmin Connect scorecard requires your logged-in Garmin session.',
        );
      }
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'Unable to check Garmin URL');
    } finally {
      setFetchingUrl(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(consoleSnippet);
      setCopiedScript(true);
      window.setTimeout(() => setCopiedScript(false), 2500);
    } catch {
      setShowScriptPreview(true);
      setUrlError('Clipboard write blocked—copy the script shown below manually.');
    }
  };

  const handleCopyBatchSnippet = async () => {
    setImportError(null);
    try {
      await navigator.clipboard.writeText(batchConsoleSnippet);
      setCopiedBatchScript(true);
      window.setTimeout(() => setCopiedBatchScript(false), 2500);
    } catch {
      setShowBatchScriptPreview(true);
      setImportError('Clipboard write blocked—copy the batch script shown below manually.');
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 15 * 1024 * 1024) {
      setImportError('File size must be under 15 MB.');
      return;
    }
    try {
      const content = await file.text();
      setUploadedFileName(file.name);
      setRawText(content);
    } catch {
      setImportError('Could not read the selected file.');
    }
  };

  const handleConfirmImport = async () => {
    if (selectedRounds.length === 0) return;
    setImportError(null);
    try {
      setImporting(true);
      setImportProgress(`Importing 0 / ${selectedRounds.length}...`);
      const saved = await importRoundsBatchApi(
        selectedRounds,
        (done, total) => {
          setImportProgress(`Importing ${done} / ${total}...`);
        },
        activeUserId,
      );
      await onImported(saved.length);
      onClose();
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to import rounds');
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const toggleIndex = (idx: number) => {
    setSelectedIndexes((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const selectNewOnly = () => {
    const next: Record<number, boolean> = {};
    duplicateFlags.forEach((isDup, idx) => {
      next[idx] = !isDup;
    });
    setSelectedIndexes(next);
  };

  const selectAll = () => {
    const next: Record<number, boolean> = {};
    resolvedRounds.forEach((_r, idx) => {
      next[idx] = true;
    });
    setSelectedIndexes(next);
  };

  const clearSelection = () => {
    setSelectedIndexes({});
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="garmin-import-title"
    >
      <div className="bg-[#0D281E] border border-[#1F4A38] rounded-2xl w-full max-w-4xl max-h-[92vh] flex flex-col shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-[#1F4A38] bg-[#0D281E] shrink-0">
          <div>
            <h2 id="garmin-import-title" className="text-lg font-semibold text-[#F5C451]">
              Import from Garmin Connect{activeUserName ? ` · ${activeUserName}` : ''}
            </h2>
            <p className="text-xs text-[#B4C4BC] mt-0.5">
              Batch export all your Garmin golf rounds to JSON or import a single scorecard—no Garmin password required.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Garmin importer"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#B4C4BC] hover:text-[#F5C451] hover:bg-[#163F2F] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5 bg-[#081C15]">
          <div className="inline-flex flex-wrap p-1 bg-[#0D281E] border border-[#1F4A38] rounded-lg gap-1">
            <button
              type="button"
              onClick={() => setTab('batch')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                tab === 'batch'
                  ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                  : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              Batch All Rounds
            </button>
            <button
              type="button"
              onClick={() => setTab('url')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'url'
                  ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                  : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
              }`}
            >
              Single Scorecard URL
            </button>
            <button
              type="button"
              onClick={() => setTab('file')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                tab === 'file'
                  ? 'bg-[#F5C451] text-[#081C15] font-semibold'
                  : 'text-[#B4C4BC] hover:text-[#E6ECE9]'
              }`}
            >
              Upload Export File (.json / .csv)
            </button>
          </div>

          {tab === 'batch' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-[#1F4A38] bg-[#0D281E] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F5C451]">
                      1. Export All Rounds from Logged-In Garmin Connect
                    </h3>
                    <p className="text-xs text-[#B4C4BC] mt-0.5">
                      Fetches your complete Garmin golf history (scores, hole-by-hole stats, and course names) into one downloadable JSON file.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="https://connect.garmin.com/app/scorecards"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[36px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-lg"
                    >
                      Open Garmin Scorecards
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyBatchSnippet}
                      className="min-h-[36px] px-3.5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer"
                    >
                      {copiedBatchScript ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          Copied All-Rounds Script
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          Copy All-Rounds Script
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <ol className="text-xs text-[#B4C4BC] space-y-1.5 list-decimal list-inside bg-[#081C15] p-3.5 rounded-lg border border-[#1F4A38]">
                  <li>
                    Open your logged-in <span className="font-mono text-[#E6ECE9]">connect.garmin.com</span> tab using <span className="text-[#E6ECE9] font-medium">Open Garmin Scorecards</span>.
                  </li>
                  <li>
                    Open DevTools Console (<span className="font-mono text-[#E6ECE9]">F12</span> or <span className="font-mono text-[#E6ECE9]">Cmd+Option+J</span>), paste the copied script (type <span className="font-mono text-[#E6ECE9]">allow pasting</span> if Chrome prompts), and press <span className="font-mono text-[#E6ECE9]">Enter</span>.
                  </li>
                  <li>
                    Wait for the top-right bar on Garmin to finish loading your rounds, then click <span className="font-mono text-[#F5C451]">Download All Rounds (.json)</span> (or <span className="font-mono text-[#E6ECE9]">Copy All JSON</span>).
                  </li>
                </ol>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowBatchScriptPreview((prev) => !prev)}
                    className="text-[11px] font-medium text-[#F5C451] hover:underline cursor-pointer"
                  >
                    {showBatchScriptPreview ? 'Hide all-rounds script' : 'View all-rounds script code'}
                  </button>
                  {showBatchScriptPreview && (
                    <pre className="mt-2 p-3 rounded-lg bg-[#081C15] border border-[#1F4A38] text-[11px] font-mono text-[#E6ECE9] overflow-x-auto max-h-56 select-all">
                      {batchConsoleSnippet}
                    </pre>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl border border-[#1F4A38] bg-[#0D281E] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#E6ECE9]">
                      2. Batch Upload JSON File or Paste Export
                    </h3>
                    <p className="text-xs text-[#B4C4BC] mt-0.5">
                      Duplicates already stored in your SQLite ledger are automatically unchecked below.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-1.5 justify-center min-h-[38px] px-4 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadedFileName ? 'Replace .json File' : 'Upload Batch .json File'}
                    <input
                      type="file"
                      accept=".json,.csv,application/json,text/csv"
                      onChange={handleFileUpload}
                      className="sr-only"
                    />
                  </label>
                </div>

                {uploadedFileName && (
                  <p className="text-xs text-[#4ADE80] font-mono">
                    Loaded file: {uploadedFileName}
                  </p>
                )}

                <textarea
                  rows={4}
                  value={rawText}
                  onChange={(e) => {
                    setUploadedFileName(null);
                    setRawText(e.target.value);
                  }}
                  placeholder='Upload your garmin-all-rounds-*.json above, or paste copied batch JSON here...'
                  className="w-full p-3 text-xs font-mono bg-[#081C15] border border-[#1F4A38] rounded-xl text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
                />
              </div>
            </div>
          ) : tab === 'url' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl border border-[#1F4A38] bg-[#0D281E] space-y-3">
                <label className="block text-xs font-medium text-[#E6ECE9]">
                  1. Paste your Garmin Connect Scorecard URL
                </label>
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <input
                    type="url"
                    value={garminUrl}
                    onChange={(e) => {
                      setGarminUrl(e.target.value);
                      setUrlError(null);
                    }}
                    placeholder="https://connect.garmin.com/app/scorecard/391739668"
                    className="flex-1 h-10 px-3 text-xs font-mono bg-[#081C15] border border-[#1F4A38] rounded-lg text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
                  />
                  <button
                    type="button"
                    disabled={fetchingUrl}
                    onClick={handleTryFetchUrl}
                    className="min-h-[40px] px-4 text-xs font-semibold bg-[#F5C451] hover:bg-[#FCD34D] text-[#081C15] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
                  >
                    {fetchingUrl ? 'Checking...' : 'Fetch Scorecard'}
                  </button>
                </div>

                {urlError && (
                  <p className="text-xs text-[#FCA5A5]">{urlError}</p>
                )}

                {authNotice && (
                  <div className="p-3.5 rounded-lg border border-[#F5C451]/40 bg-[#123528] space-y-1.5 text-xs">
                    <p className="text-[#F5C451] font-medium">{authNotice}</p>
                    <p className="text-[#B4C4BC]">
                      Garmin Connect blocks direct server requests and address-bar API links without your browser&apos;s bearer token. Use the 3-step quick-copy below right from your logged-in Garmin Connect tab.
                    </p>
                  </div>
                )}

                <div className="p-3.5 rounded-lg border border-[#1F4A38] bg-[#081C15] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#F5C451]">
                      Quick-Copy from Logged-In Garmin Connect Tab
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={scorecardPageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-medium text-[#E6ECE9] bg-[#123528] hover:bg-[#163F2F] border border-[#1F4A38] rounded-lg"
                      >
                        {detectedScorecardId
                          ? `Open Round #${detectedScorecardId} in Garmin`
                          : 'Open Garmin Scorecards'}
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={handleCopySnippet}
                        className="min-h-[34px] px-3 inline-flex items-center gap-1.5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer"
                      >
                        {copiedScript ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Copied Script
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy {detectedScorecardId ? 'Scorecard' : '25-Round'} Script
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <ol className="text-xs text-[#B4C4BC] space-y-1 list-decimal list-inside">
                    <li>
                      Open your logged-in <span className="font-mono text-[#E6ECE9]">connect.garmin.com</span> round tab (use the link above if needed).
                    </li>
                    <li>
                      Open Browser DevTools Console (<span className="font-mono text-[#E6ECE9]">F12</span> or <span className="font-mono text-[#E6ECE9]">Cmd+Option+J</span>), paste the copied script (type <span className="font-mono text-[#E6ECE9]">allow pasting</span> first if Chrome asks), and press <span className="font-mono text-[#E6ECE9]">Enter</span>.
                    </li>
                    <li>
                      Click the gold <span className="font-mono text-[#E6ECE9]">Copy JSON to Clipboard</span> (or <span className="font-mono text-[#E6ECE9]">Download .json</span>) button that appears at the top-right of the Garmin page, then paste below.
                    </li>
                  </ol>

                  <div>
                    <button
                      type="button"
                      onClick={() => setShowScriptPreview((prev) => !prev)}
                      className="text-[11px] font-medium text-[#F5C451] hover:underline cursor-pointer"
                    >
                      {showScriptPreview ? 'Hide script code' : 'View script code'}
                    </button>
                    {showScriptPreview && (
                      <pre className="mt-2 p-3 rounded-lg bg-[#0D281E] border border-[#1F4A38] text-[11px] font-mono text-[#E6ECE9] overflow-x-auto select-all">
                        {consoleSnippet}
                      </pre>
                    )}
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#B4C4BC] mb-1.5">
                  2. Paste Garmin Scorecard JSON
                </label>
                <textarea
                  rows={5}
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder='Paste Garmin JSON here (e.g. {"scorecardDetails": [...]} or {"courseName": "...", "holes": [...]})'
                  className="w-full p-3 text-xs font-mono bg-[#0D281E] border border-[#1F4A38] rounded-xl text-[#E6ECE9] placeholder:text-[#8DA398] focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30 focus:border-[#F5C451]"
                />
              </div>
            </div>
          ) : (
            <div className="p-6 rounded-xl border border-dashed border-[#1F4A38] bg-[#0D281E] text-center space-y-3">
              <Upload className="w-7 h-7 text-[#F5C451] mx-auto" />
              <div>
                <p className="text-sm font-medium text-[#E6ECE9]">
                  Upload Garmin Connect Golf Export (.json or .csv)
                </p>
                <p className="text-xs text-[#B4C4BC] mt-1">
                  Supports Fairway Ledger batch exports, Garmin Data Export Golf-Scorecard JSON files, or Garmin Golf CSV exports (up to 15 MB).
                </p>
              </div>
              <label className="inline-flex items-center justify-center min-h-[40px] px-4 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg cursor-pointer">
                Choose File
                <input
                  type="file"
                  accept=".json,.csv,application/json,text/csv"
                  onChange={handleFileUpload}
                  className="sr-only"
                />
              </label>
              {uploadedFileName && (
                <p className="text-xs text-[#4ADE80] font-mono">
                  Loaded: {uploadedFileName}
                </p>
              )}
            </div>
          )}

          {parsedResult.warnings.length > 0 && (
            <div className="px-4 py-3 rounded-lg border border-[#FB923C]/40 bg-[#9A3412]/25 text-xs text-[#FDBA74] space-y-1">
              {parsedResult.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          )}

          {importError && (
            <div className="px-4 py-3 rounded-lg border border-[#F87171]/40 bg-[#7F1D1D]/40 text-xs text-[#FCA5A5]">
              {importError}
            </div>
          )}

          {parsedResult.rounds.length > 0 && (
            <div className="border border-[#1F4A38] rounded-xl overflow-hidden bg-[#0D281E]">
              <div className="px-4 py-3 bg-[#123528] border-b border-[#1F4A38] flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-[#F5C451]">
                    Parsed Garmin Rounds ({parsedResult.rounds.length})
                  </span>
                  <span className="font-mono tabular-nums text-[#B4C4BC]">
                    {newRoundsCount} new{duplicateCount > 0 ? ` · ${duplicateCount} already in ledger` : ''} · {selectedRounds.length} selected
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={selectNewOnly}
                    className="px-2.5 py-1 text-[11px] font-medium bg-[#081C15] hover:bg-[#163F2F] text-[#E6ECE9] border border-[#1F4A38] rounded-md cursor-pointer"
                  >
                    Select New Only
                  </button>
                  <button
                    type="button"
                    onClick={selectAll}
                    className="px-2.5 py-1 text-[11px] font-medium bg-[#081C15] hover:bg-[#163F2F] text-[#E6ECE9] border border-[#1F4A38] rounded-md cursor-pointer"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={clearSelection}
                    className="px-2.5 py-1 text-[11px] font-medium bg-[#081C15] hover:bg-[#163F2F] text-[#B4C4BC] border border-[#1F4A38] rounded-md cursor-pointer"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto max-h-[380px]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#123528] z-10">
                    <tr className="border-b border-[#1F4A38] text-[#B4C4BC]">
                      <th className="py-2 px-3 w-10">Import</th>
                      <th className="py-2 px-3">Date</th>
                      <th className="py-2 px-3">Course</th>
                      <th className="py-2 px-3">Tee</th>
                      <th className="py-2 px-3 text-right">Holes</th>
                      <th className="py-2 px-3 text-right">Score</th>
                      <th className="py-2 px-3 text-right">FIR</th>
                      <th className="py-2 px-3 text-right">Putts</th>
                      <th className="py-2 px-3 text-right">Penalties</th>
                      <th className="py-2 px-3 text-right">Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F4A38] font-mono tabular-nums">
                    {resolvedRounds.map((r, idx) => {
                      const dup = duplicateFlags[idx];
                      const checked = Boolean(selectedIndexes[idx]);
                      const mapping = courseMappings[idx] ?? 'custom';
                      const toPar = r.totalScore - r.coursePar;
                      const isGenericFallback =
                        mapping === 'custom' && r.courseName === 'Garmin Imported Course';
                      return (
                        <tr
                          key={idx}
                          onClick={() => toggleIndex(idx)}
                          className="hover:bg-[#163F2F] cursor-pointer align-top"
                        >
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleIndex(idx)}
                              onClick={(e) => e.stopPropagation()}
                              className="w-4 h-4 accent-[#F5C451] cursor-pointer mt-1"
                            />
                          </td>
                          <td className="py-3 px-3 text-[#B4C4BC] whitespace-nowrap">
                            {r.playedAt}
                          </td>
                          <td
                            className="py-2.5 px-3 font-sans min-w-[230px]"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="space-y-1.5">
                              <select
                                value={mapping}
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  const sourceNameKey = normalizeCourseNameKey(
                                    parsedResult.rounds[idx]?.courseName ?? '',
                                  );
                                  setCourseMappings((prev) => {
                                    const updated = { ...prev, [idx]: nextVal };
                                    if (nextVal !== 'custom' && sourceNameKey) {
                                      parsedResult.rounds.forEach((other, otherIdx) => {
                                        if (
                                          otherIdx !== idx &&
                                          (prev[otherIdx] ?? 'custom') === 'custom' &&
                                          normalizeCourseNameKey(other.courseName) === sourceNameKey
                                        ) {
                                          updated[otherIdx] = nextVal;
                                        }
                                      });
                                    }
                                    return updated;
                                  });
                                }}
                                aria-label={`Course mapping for round ${idx + 1}`}
                                className="w-full h-8 px-2 text-xs bg-[#081C15] border border-[#1F4A38] rounded-md text-[#E6ECE9] focus:outline-none focus:ring-1 focus:ring-[#F5C451]"
                              >
                                <option value="custom">
                                  New / Custom course name
                                </option>
                                {courses.map((c) => (
                                  <option key={c.id} value={String(c.id)}>
                                    Existing: {c.name} ({c.holeCount}H · {c.teeBoxes.length} tee{c.teeBoxes.length === 1 ? '' : 's'})
                                  </option>
                                ))}
                              </select>

                              {mapping === 'custom' && (
                                <input
                                  type="text"
                                  value={customCourseNames[idx] ?? r.courseName}
                                  onChange={(e) =>
                                    setCustomCourseNames((prev) => ({
                                      ...prev,
                                      [idx]: e.target.value,
                                    }))
                                  }
                                  placeholder="Enter golf course name"
                                  className={`w-full h-8 px-2 text-xs bg-[#081C15] rounded-md text-[#E6ECE9] focus:outline-none focus:ring-1 focus:ring-[#F5C451] border ${
                                    isGenericFallback ? 'border-[#F5C451]/70' : 'border-[#1F4A38]'
                                  }`}
                                />
                              )}

                              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                {mapping !== 'custom' && (
                                  <span className="text-[#4ADE80]">
                                    Mapped to existing course
                                  </span>
                                )}
                                {isGenericFallback && (
                                  <span className="text-[#F5C451]">
                                    Name missing in JSON—pick an existing course or type name
                                  </span>
                                )}
                                {dup && (
                                  <span className="text-[#FB923C]">
                                    · Already in ledger
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-3 px-3 font-sans text-[#E6ECE9] whitespace-nowrap">
                            {r.teeName}
                          </td>
                          <td className="py-3 px-3 text-right text-[#B4C4BC]">
                            {r.holeCount}H
                          </td>
                          <td className="py-3 px-3 text-right text-[#E6ECE9] font-semibold">
                            {r.totalScore} ({formatToPar(toPar)})
                          </td>
                          <td className="py-3 px-3 text-right text-[#B4C4BC]">
                            {r.fairwaysHit !== null && r.fairwaysPossible
                              ? `${r.fairwaysHit}/${r.fairwaysPossible}`
                              : '—'}
                          </td>
                          <td className="py-3 px-3 text-right text-[#E6ECE9]">
                            {r.totalPutts ?? '—'}
                          </td>
                          <td
                            className={`py-3 px-3 text-right ${
                              r.totalPenalties > 0 ? 'text-[#FB923C] font-semibold' : 'text-[#4ADE80]'
                            }`}
                          >
                            {r.totalPenalties}
                          </td>
                          <td className="py-3 px-3 text-right font-sans text-[#B4C4BC]">
                            {r.entryMode === 'detailed' ? 'Hole-by-hole' : 'Summary'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        <div className="px-5 py-4 border-t border-[#1F4A38] bg-[#0D281E] flex items-center justify-between gap-3">
          <span className="text-xs text-[#B4C4BC]">
            Imported rounds include per-hole strokes, putts, penalties, fairways, and GIR when present.
          </span>
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] px-4 text-xs font-medium text-[#B4C4BC] hover:text-[#E6ECE9] border border-[#1F4A38] rounded-lg bg-[#081C15] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={selectedRounds.length === 0 || importing}
              onClick={handleConfirmImport}
              className="min-h-[40px] px-5 text-xs font-semibold text-[#081C15] bg-[#F5C451] hover:bg-[#FCD34D] rounded-lg disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
            >
              {importing
                ? importProgress || 'Importing...'
                : `Import ${selectedRounds.length} Round${selectedRounds.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
