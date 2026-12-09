import { GoogleGenAI, Type } from '@google/genai';
import type {
  CourseTemplate,
  FairwayResult,
  HoleCount,
  HoleRecord,
  ScannedScorecardPlayer,
  ScannedScorecardResult,
} from '../src/types/golf.ts';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);

export const MAX_SCORECARD_IMAGES = 6;
const MAX_SINGLE_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_TOTAL_IMAGES_BYTES = 20 * 1024 * 1024;

export interface ScorecardImageInput {
  imageBase64: string;
  mimeType: string;
}

const DEFAULT_PARS_18: Array<3 | 4 | 5> = [
  4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5,
];
const DEFAULT_PARS_9: Array<3 | 4 | 5> = [4, 3, 4, 5, 4, 3, 4, 4, 5];

export class ScorecardScanError extends Error {
  status: number;

  constructor(message: string, status = 500) {
    super(message);
    this.name = 'ScorecardScanError';
    this.status = status;
  }
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new ScorecardScanError(
      'Scorecard scanning is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets (or your Docker environment).',
      503,
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function normalizeNameForMatch(value: string): string {
  return value
    .toLowerCase()
    .replace(/\b(golf|club|course|country|links|gc|cc|resort|municipal|muni)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function clampPar(val: unknown): 3 | 4 | 5 {
  const n = typeof val === 'number' ? Math.round(val) : Number(val);
  if (n === 3 || n === 4 || n === 5) return n;
  return 4;
}

function isValidIsoDate(val: unknown): val is string {
  if (typeof val !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return false;
  const parsed = new Date(`${val.trim()}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime());
}

function normalizeFairway(val: unknown, par: 3 | 4 | 5): FairwayResult {
  if (par === 3) return 'na';
  if (val === 'hit' || val === 'left' || val === 'right' || val === 'na') {
    return val;
  }
  return 'na';
}

function matchSavedCourse(
  extractedCourseName: string | null,
  extractedTeeName: string | null,
  holeCount: HoleCount,
  savedCourses: CourseTemplate[],
): { matchedCourseId: number | null; matchedTeeName: string | null } {
  if (!extractedCourseName || savedCourses.length === 0) {
    return { matchedCourseId: null, matchedTeeName: null };
  }

  const rawNeedle = extractedCourseName.trim().toLowerCase();
  const normNeedle = normalizeNameForMatch(extractedCourseName);

  const scoreCourse = (course: CourseTemplate): number => {
    const rawName = course.name.trim().toLowerCase();
    const normName = normalizeNameForMatch(course.name);
    let score = 0;

    if (rawName === rawNeedle) {
      score += 100;
    } else if (normNeedle && normName === normNeedle) {
      score += 90;
    } else if (
      normNeedle.length >= 4 &&
      (normName.includes(normNeedle) || normNeedle.includes(normName))
    ) {
      score += 70;
    } else if (normNeedle) {
      const needleTokens = new Set(normNeedle.split(' ').filter((t) => t.length >= 3));
      const courseTokens = new Set(normName.split(' ').filter((t) => t.length >= 3));
      if (needleTokens.size > 0 && courseTokens.size > 0) {
        let overlap = 0;
        for (const t of needleTokens) {
          if (courseTokens.has(t)) overlap += 1;
        }
        const ratio = overlap / Math.max(needleTokens.size, courseTokens.size);
        if (ratio >= 0.6) {
          score += Math.round(ratio * 65);
        }
      }
    }

    if (score > 0 && course.holeCount === holeCount) {
      score += 15;
    }
    return score;
  };

  let bestCourse: CourseTemplate | null = null;
  let bestScore = 0;
  for (const course of savedCourses) {
    const s = scoreCourse(course);
    if (s > bestScore) {
      bestScore = s;
      bestCourse = course;
    }
  }

  if (!bestCourse || bestScore < 60) {
    return { matchedCourseId: null, matchedTeeName: null };
  }

  let matchedTeeName: string | null = null;
  if (extractedTeeName) {
    const teeNeedle = extractedTeeName.trim().toLowerCase();
    const matchedTee = bestCourse.teeBoxes.find(
      (tb) =>
        tb.name.trim().toLowerCase() === teeNeedle ||
        tb.name.trim().toLowerCase().includes(teeNeedle) ||
        teeNeedle.includes(tb.name.trim().toLowerCase()),
    );
    if (matchedTee) {
      matchedTeeName = matchedTee.name;
    }
  }

  return {
    matchedCourseId: bestCourse.id,
    matchedTeeName,
  };
}

interface RawScanHole {
  holeNumber?: unknown;
  strokes?: unknown;
  putts?: unknown;
  penalties?: unknown;
  fairway?: unknown;
  gir?: unknown;
  uncertain?: unknown;
}

interface RawScanPlayer {
  name?: unknown;
  holes?: RawScanHole[];
}

interface RawScanResponse {
  courseName?: unknown;
  teeName?: unknown;
  playedAt?: unknown;
  holeCount?: unknown;
  courseRating?: unknown;
  slopeRating?: unknown;
  holePars?: unknown[];
  players?: RawScanPlayer[];
  notes?: unknown;
}

const SCORECARD_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    courseName: {
      type: Type.STRING,
      nullable: true,
      description: 'Golf course name printed or written on the scorecard, or null if not visible.',
    },
    teeName: {
      type: Type.STRING,
      nullable: true,
      description: 'Tee box name played (e.g., White, Blue, Gold, Red) if circled/marked, else null.',
    },
    playedAt: {
      type: Type.STRING,
      nullable: true,
      description: 'Date played in YYYY-MM-DD format if clearly written on the card, otherwise null.',
    },
    holeCount: {
      type: Type.INTEGER,
      description: 'Number of holes played on this card: 9 or 18.',
    },
    courseRating: {
      type: Type.NUMBER,
      nullable: true,
      description: 'Printed USGA/WHS Course Rating for the played tees if visible (25.0 to 85.0), else null.',
    },
    slopeRating: {
      type: Type.INTEGER,
      nullable: true,
      description: 'Printed Slope Rating for the played tees if visible (55 to 155), else null.',
    },
    holePars: {
      type: Type.ARRAY,
      items: { type: Type.INTEGER },
      description: 'Printed Par value (3, 4, or 5) for each played hole in order from hole 1 to holeCount.',
    },
    players: {
      type: Type.ARRAY,
      description: 'Every player row that has handwritten or printed scores on the scorecard.',
      items: {
        type: Type.OBJECT,
        properties: {
          name: {
            type: Type.STRING,
            description: 'Player name or initials written at the start of the row (e.g., Martin, Player 1).',
          },
          holes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                holeNumber: {
                  type: Type.INTEGER,
                  description: 'Sequential hole index 1..holeCount.',
                },
                strokes: {
                  type: Type.INTEGER,
                  nullable: true,
                  description: 'Gross strokes for this hole (1..20), or null if unreadable/blank.',
                },
                putts: {
                  type: Type.INTEGER,
                  nullable: true,
                  description: 'Putts for this hole ONLY if explicitly written on the scorecard, otherwise null.',
                },
                penalties: {
                  type: Type.INTEGER,
                  nullable: true,
                  description: 'Penalty strokes ONLY if explicitly marked on the scorecard, otherwise null.',
                },
                fairway: {
                  type: Type.STRING,
                  nullable: true,
                  description: 'One of hit, left, right, na ONLY if fairway tracking is marked on the card, else null.',
                },
                gir: {
                  type: Type.BOOLEAN,
                  nullable: true,
                  description: 'True/false ONLY if GIR is explicitly marked on the card, otherwise null.',
                },
                uncertain: {
                  type: Type.BOOLEAN,
                  description: 'True if the handwritten number for this hole is smudged, crossed out, or hard to read.',
                },
              },
              required: ['holeNumber', 'uncertain'],
            },
          },
        },
        required: ['name', 'holes'],
      },
    },
    notes: {
      type: Type.STRING,
      nullable: true,
      description: 'Brief helpful review note (e.g., if back 9 was mapped to 9 holes or if glare obscured a section), or null.',
    },
  },
  required: ['holeCount', 'holePars', 'players'],
};

async function callVisionWithRetry(
  ai: GoogleGenAI,
  images: Array<{ data: string; mimeType: string }>,
  promptText: string,
): Promise<string> {
  const maxAttempts = 2;
  let lastError: unknown;

  const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
  images.forEach((img, index) => {
    if (images.length > 1) {
      parts.push({ text: `Scorecard Photo ${index + 1} of ${images.length}:` });
    }
    parts.push({
      inlineData: {
        mimeType: img.mimeType,
        data: img.data,
      },
    });
  });
  parts.push({ text: promptText });

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: { parts },
        config: {
          systemInstruction:
            'You are an expert golf scorecard OCR assistant. You may receive one or multiple photos of the same round (for example, Front 9 on one page and Back 9 on another, zoomed halves of a wide card, or the cover with course ratings plus the score grid). Combine all photos into a single unified round. Match players across pages by name or row order and merge their scores into one player entry without duplicating players. Never invent putts, fairways, or penalties if they are not written on the card—return null for untracked stats. Mark any smudged, crossed-out, or ambiguous score with uncertain: true. Use printed OUT/IN/TOT subtotals to cross-check your hole-by-hole reading.',
          responseMimeType: 'application/json',
          responseSchema: SCORECARD_RESPONSE_SCHEMA,
        },
      });

      const text = response.text?.trim();
      if (!text) {
        throw new ScorecardScanError('The vision model returned an empty response. Please retake the photo.', 502);
      }
      return text;
    } catch (err) {
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isRetryable =
        attempt < maxAttempts &&
        (/503|502|500|429|ECONNRESET|ETIMEDOUT|overloaded|temporarily/i.test(msg));
      if (!isRetryable) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }

  if (lastError instanceof ScorecardScanError) {
    throw lastError;
  }

  const rawMsg = lastError instanceof Error ? lastError.message : String(lastError);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403|401/i.test(rawMsg)) {
    throw new ScorecardScanError(
      'Unable to authenticate with Gemini API. Please check GEMINI_API_KEY in Settings > Secrets.',
      403,
    );
  }
  if (/RESOURCE_EXHAUSTED|429|quota/i.test(rawMsg)) {
    throw new ScorecardScanError(
      'Gemini API rate limit or quota reached. Please wait a moment and try again.',
      429,
    );
  }
  throw new ScorecardScanError(
    'Unable to read the scorecard image right now. Please try clearer, well-lit photos.',
    502,
  );
}

export async function scanScorecardImages(
  images: ScorecardImageInput[],
  savedCourses: CourseTemplate[],
): Promise<ScannedScorecardResult> {
  if (!Array.isArray(images) || images.length === 0) {
    throw new ScorecardScanError('Please provide at least one scorecard photo to scan.', 400);
  }
  if (images.length > MAX_SCORECARD_IMAGES) {
    throw new ScorecardScanError(
      `You can scan up to ${MAX_SCORECARD_IMAGES} scorecard photos at once.`,
      400,
    );
  }

  const sanitizedImages: Array<{ data: string; mimeType: string }> = [];
  let totalApproxBytes = 0;

  for (let i = 0; i < images.length; i++) {
    const item = images[i];
    if (!item || typeof item.mimeType !== 'string' || !ALLOWED_MIME_TYPES.has(item.mimeType)) {
      throw new ScorecardScanError(
        `Photo ${i + 1} has an unsupported image format. Please use JPEG, PNG, or WebP photos.`,
        400,
      );
    }
    if (typeof item.imageBase64 !== 'string') {
      throw new ScorecardScanError(`Photo ${i + 1} is missing image data.`, 400);
    }
    const cleanedBase64 = item.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
    if (!cleanedBase64 || cleanedBase64.length < 100) {
      throw new ScorecardScanError(`Photo ${i + 1} does not contain valid image data.`, 400);
    }
    const approxBytes = Math.floor((cleanedBase64.length * 3) / 4);
    if (approxBytes > MAX_SINGLE_IMAGE_BYTES) {
      throw new ScorecardScanError(`Photo ${i + 1} is too large (max 10 MB per photo).`, 400);
    }
    totalApproxBytes += approxBytes;
    if (totalApproxBytes > MAX_TOTAL_IMAGES_BYTES) {
      throw new ScorecardScanError(
        'Combined photo size is too large (max 20 MB total). Try fewer or smaller photos.',
        400,
      );
    }
    sanitizedImages.push({ data: cleanedBase64, mimeType: item.mimeType });
  }

  const ai = getGeminiClient();

  const savedCourseSummary =
    savedCourses.length > 0
      ? savedCourses
          .slice(0, 40)
          .map((c) => `- ${c.name} (${c.holeCount}H; tees: ${c.teeBoxes.map((tb) => tb.name).join(', ') || c.teeName})`)
          .join('\n')
      : 'None yet';

  const multiPhotoRule =
    sanitizedImages.length > 1
      ? `0. You are given ${sanitizedImages.length} photos from the SAME golf round (e.g., Front 9 on one page and Back 9 on another, or course/tee info on one page and scores on another). Merge all pages into a single round: combine holes 1–9 and 10–18 into 18 holes for each matching player, deduplicate any overlapping holes by choosing the clearest image, and pull course name/tees/ratings/date from whichever photo shows them.`
      : '0. Read this golf scorecard photo carefully.';

  const promptText = [
    `Read ${sanitizedImages.length > 1 ? 'these golf scorecard photos' : 'this golf scorecard photo'} and extract the course details, hole pars, and every player row with scores.`,
    'Rules:',
    multiPhotoRule,
    '1. If only 9 holes have scores across all photos (front 9 or back 9), set holeCount to 9 and number the played holes sequentially 1..9.',
    '2. If 18 holes have scores (including Front 9 on one photo and Back 9 on another), set holeCount to 18 and number holes 1..18.',
    '3. Include EVERY player row that has scores (up to 6 players). Use the written player name/initials, or "Player 1", "Player 2", etc. if unnamed. Merge the same player across pages rather than listing them twice.',
    '4. Do NOT mistake yardage rows, handicap/stroke-index rows, or par rows for a player row.',
    '5. Cross-check each player row against any written OUT, IN, or TOT totals on the card to minimize OCR mistakes.',
    '6. If a score cell is illegible, smudged, or blank, set uncertain: true.',
    '7. Only populate putts, penalties, fairway, or gir if they are explicitly recorded on the card; otherwise set them to null.',
    '8. Here are the user’s saved golf courses for spelling reference (match exact name if the card is clearly one of these):',
    savedCourseSummary,
  ].join('\n');

  const rawJsonText = await callVisionWithRetry(ai, sanitizedImages, promptText);

  let parsed: RawScanResponse;
  try {
    parsed = JSON.parse(rawJsonText) as RawScanResponse;
  } catch {
    throw new ScorecardScanError(
      'Could not parse the scorecard data cleanly. Please retake the photo with flat lighting.',
      502,
    );
  }

  const rawPlayers = Array.isArray(parsed.players) ? parsed.players : [];
  const maxPopulatedHole = rawPlayers.reduce((maxH, p) => {
    const holesArr = Array.isArray(p.holes) ? p.holes : [];
    const countWithStrokes = holesArr.filter(
      (h) => typeof h?.strokes === 'number' && Number.isFinite(h.strokes) && h.strokes > 0,
    ).length;
    return Math.max(maxH, countWithStrokes);
  }, 0);

  let holeCount: HoleCount = parsed.holeCount === 9 ? 9 : 18;
  if (maxPopulatedHole > 0 && maxPopulatedHole <= 9 && parsed.holeCount !== 18) {
    holeCount = 9;
  } else if (maxPopulatedHole > 9) {
    holeCount = 18;
  }

  const defaultPars = holeCount === 9 ? DEFAULT_PARS_9 : DEFAULT_PARS_18;
  const rawPars = Array.isArray(parsed.holePars) ? parsed.holePars : [];
  const holePars: Array<3 | 4 | 5> = Array.from({ length: holeCount }, (_, idx) =>
    idx < rawPars.length ? clampPar(rawPars[idx]) : defaultPars[idx],
  );

  const courseName =
    typeof parsed.courseName === 'string' && parsed.courseName.trim()
      ? parsed.courseName.trim().slice(0, 120)
      : null;

  const teeName =
    typeof parsed.teeName === 'string' && parsed.teeName.trim()
      ? parsed.teeName.trim().slice(0, 40)
      : null;

  const playedAt = isValidIsoDate(parsed.playedAt) ? parsed.playedAt.trim() : null;

  const rawCourseRating =
    typeof parsed.courseRating === 'number' && Number.isFinite(parsed.courseRating)
      ? parsed.courseRating
      : null;
  let courseRating =
    rawCourseRating !== null && rawCourseRating >= 25 && rawCourseRating <= 85
      ? Number(rawCourseRating.toFixed(1))
      : null;
  if (courseRating !== null && holeCount === 9 && courseRating > 48) {
    courseRating = Math.round(courseRating * 5) / 10;
  }

  const rawSlopeRating =
    typeof parsed.slopeRating === 'number' && Number.isFinite(parsed.slopeRating)
      ? Math.round(parsed.slopeRating)
      : null;
  const slopeRating =
    rawSlopeRating !== null && rawSlopeRating >= 55 && rawSlopeRating <= 155
      ? rawSlopeRating
      : null;

  const { matchedCourseId, matchedTeeName } = matchSavedCourse(
    courseName,
    teeName,
    holeCount,
    savedCourses,
  );

  // If matched to a saved course & tee, prefer its canonical hole pars for auto-GIR accuracy
  const matchedCourse =
    matchedCourseId !== null
      ? savedCourses.find((c) => c.id === matchedCourseId) ?? null
      : null;
  const matchedTeeBox =
    matchedCourse && matchedTeeName
      ? matchedCourse.teeBoxes.find((tb) => tb.name === matchedTeeName) ?? null
      : null;
  const canonicalPars: Array<3 | 4 | 5> =
    matchedTeeBox && matchedTeeBox.holePars.length === holeCount
      ? matchedTeeBox.holePars
      : matchedCourse && matchedCourse.holePars.length === holeCount
        ? matchedCourse.holePars
        : holePars;

  const sanitizedPlayers: ScannedScorecardPlayer[] = rawPlayers
    .slice(0, 8)
    .map((p, playerIdx) => {
      const name =
        typeof p.name === 'string' && p.name.trim()
          ? p.name.trim().slice(0, 40)
          : `Player ${playerIdx + 1}`;
      const rawHoles = Array.isArray(p.holes) ? p.holes : [];
      const byHoleNum = new Map<number, RawScanHole>();
      rawHoles.forEach((h, i) => {
        const num =
          typeof h?.holeNumber === 'number' && Number.isInteger(h.holeNumber)
            ? h.holeNumber
            : i + 1;
        if (num >= 1 && num <= holeCount && !byHoleNum.has(num)) {
          byHoleNum.set(num, h);
        } else if (holeCount === 9 && num >= 10 && num <= 18 && !byHoleNum.has(num - 9)) {
          byHoleNum.set(num - 9, h);
        }
      });

      let hasPutts = false;
      let hasPenalties = false;
      let hasFairways = false;
      const uncertainHoles: number[] = [];

      const holes: HoleRecord[] = Array.from({ length: holeCount }, (_, idx) => {
        const holeNumber = idx + 1;
        const par = canonicalPars[idx] ?? 4;
        const raw = byHoleNum.get(holeNumber);

        let strokes: number;
        const rawStrokes =
          typeof raw?.strokes === 'number' && Number.isFinite(raw.strokes)
            ? Math.round(raw.strokes)
            : null;
        if (rawStrokes !== null && rawStrokes >= 1 && rawStrokes <= 20) {
          strokes = rawStrokes;
        } else {
          strokes = par;
          uncertainHoles.push(holeNumber);
        }

        if (raw?.uncertain === true && !uncertainHoles.includes(holeNumber)) {
          uncertainHoles.push(holeNumber);
        }

        const rawPutts =
          typeof raw?.putts === 'number' && Number.isFinite(raw.putts)
            ? Math.round(raw.putts)
            : null;
        let putts: number;
        if (rawPutts !== null && rawPutts >= 0 && rawPutts <= 10) {
          hasPutts = true;
          putts = Math.min(rawPutts, strokes);
        } else {
          putts = Math.min(2, strokes);
        }

        const rawPen =
          typeof raw?.penalties === 'number' && Number.isFinite(raw.penalties)
            ? Math.round(raw.penalties)
            : null;
        let penalties = 0;
        if (rawPen !== null && rawPen >= 0 && rawPen <= 10) {
          hasPenalties = true;
          penalties = Math.min(rawPen, Math.max(0, strokes - putts));
        }

        const rawFairway = normalizeFairway(raw?.fairway, par);
        if (par !== 3 && rawFairway !== 'na') {
          hasFairways = true;
        }

        const gir =
          typeof raw?.gir === 'boolean'
            ? raw.gir
            : strokes - putts <= par - 2;

        return {
          holeNumber,
          par,
          strokes,
          putts,
          penalties,
          fairway: par === 3 ? 'na' : rawFairway === 'na' ? 'hit' : rawFairway,
          gir,
        };
      });

      const totalScore = holes.reduce((sum, h) => sum + h.strokes, 0);

      return {
        name,
        totalScore,
        holes,
        uncertainHoles,
        hasPutts,
        hasPenalties,
        hasFairways,
      };
    });

  if (sanitizedPlayers.length === 0) {
    throw new ScorecardScanError(
      'No player scores were detected in that photo. Try flattening the scorecard and taking a closer photo in good light.',
      422,
    );
  }

  const notes =
    typeof parsed.notes === 'string' && parsed.notes.trim()
      ? parsed.notes.trim().slice(0, 240)
      : null;

  return {
    courseName: matchedCourse ? matchedCourse.name : courseName,
    teeName: matchedTeeName ?? teeName,
    playedAt,
    holeCount,
    courseRating:
      matchedTeeBox?.courseRating ??
      matchedCourse?.courseRating ??
      courseRating,
    slopeRating:
      matchedTeeBox?.slopeRating ??
      matchedCourse?.slopeRating ??
      slopeRating,
    holePars: canonicalPars,
    matchedCourseId,
    matchedTeeName,
    players: sanitizedPlayers,
    notes,
  };
}

export async function scanScorecardImage(
  imageBase64: string,
  mimeType: string,
  savedCourses: CourseTemplate[],
): Promise<ScannedScorecardResult> {
  return scanScorecardImages([{ imageBase64, mimeType }], savedCourses);
}
