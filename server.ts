import 'dotenv/config';
import express from 'express';
import path from 'path';
import {
  clearAllCoursesAndRounds,
  clearAllRounds,
  createRound,
  createUser,
  deleteCourse,
  deleteCourseTeeBox,
  deleteRound,
  deleteRoundsByIds,
  deleteUser,
  getUserById,
  listCourses,
  listRounds,
  listUsers,
  mergeDuplicateCourses,
  renameUser,
  seedSampleSeason,
  updateCourseTeeBox,
  updateRound,
  upsertCourse,
  upsertCourseTeeBox,
} from './server/db.ts';
import {
  MAX_SCORECARD_IMAGES,
  ScorecardScanError,
  scanScorecardImages,
  type ScorecardImageInput,
} from './server/scorecardScanner.ts';
import type {
  CourseTeeBoxPayload,
  CourseTemplatePayload,
  FairwayResult,
  GolfRoundPayload,
  HoleCount,
  HoleRecord,
} from './src/types/golf.ts';

function isValidDateString(val: unknown): val is string {
  return typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val);
}

function asInt(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min || val > max) {
    return null;
  }
  return val;
}

function asNum(val: unknown, min: number, max: number): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max) {
    return null;
  }
  return val;
}

function validateHole(raw: unknown, index: number): HoleRecord | string {
  if (!raw || typeof raw !== 'object') {
    return `Hole ${index + 1} must be an object`;
  }
  const obj = raw as Record<string, unknown>;
  const holeNumber = asInt(obj.holeNumber, 1, 18);
  if (holeNumber === null) return `Invalid hole number at index ${index}`;

  const par = obj.par;
  if (par !== 3 && par !== 4 && par !== 5) {
    return `Hole ${holeNumber} par must be 3, 4, or 5`;
  }

  const strokes = asInt(obj.strokes, 1, 20);
  if (strokes === null) return `Hole ${holeNumber} strokes must be between 1 and 20`;

  const putts = asInt(obj.putts, 0, strokes);
  if (putts === null) return `Hole ${holeNumber} putts must be between 0 and ${strokes}`;

  const penalties = asInt(obj.penalties, 0, strokes);
  if (penalties === null) return `Hole ${holeNumber} penalties must be between 0 and ${strokes}`;

  if (putts + penalties > strokes) {
    return `Hole ${holeNumber} putts plus penalties (${putts + penalties}) cannot exceed strokes (${strokes})`;
  }

  const fairway = obj.fairway as FairwayResult;
  if (fairway !== 'hit' && fairway !== 'left' && fairway !== 'right' && fairway !== 'na') {
    return `Hole ${holeNumber} fairway selection is invalid`;
  }

  const gir = Boolean(obj.gir);

  return {
    holeNumber,
    par,
    strokes,
    putts,
    penalties,
    fairway: par === 3 ? 'na' : fairway,
    gir,
  };
}

function validateRoundPayload(body: unknown): GolfRoundPayload | string {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object';
  const obj = body as Record<string, unknown>;

  if (typeof obj.courseName !== 'string' || obj.courseName.trim().length === 0 || obj.courseName.trim().length > 100) {
    return 'Course name is required (1–100 characters)';
  }
  let courseId: number | null = null;
  if (obj.courseId !== undefined && obj.courseId !== null) {
    courseId = asInt(obj.courseId, 1, 1_000_000_000);
    if (courseId === null) return 'Invalid course ID';
  }
  const teeName = typeof obj.teeName === 'string' ? obj.teeName.trim().slice(0, 40) : 'White';
  if (!isValidDateString(obj.playedAt)) {
    return 'Played date must be formatted as YYYY-MM-DD';
  }
  const holeCount: HoleCount | null = obj.holeCount === 9 ? 9 : obj.holeCount === 18 ? 18 : null;
  if (!holeCount) return 'Hole count must be 9 or 18';

  const coursePar = asInt(obj.coursePar, holeCount * 3, holeCount * 5);
  if (coursePar === null) return 'Course par is out of range';

  const courseRating = asNum(obj.courseRating, 25, 85);
  if (courseRating === null) return 'Course rating must be between 25 and 85';

  const slopeRating = asInt(obj.slopeRating, 55, 155);
  if (slopeRating === null) return 'Slope rating must be between 55 and 155';

  const entryMode = obj.entryMode === 'detailed' || obj.entryMode === 'summary' ? obj.entryMode : null;
  if (!entryMode) return 'Entry mode must be detailed or summary';

  const notes = typeof obj.notes === 'string' ? obj.notes.slice(0, 500) : '';

  if (entryMode === 'detailed') {
    if (!Array.isArray(obj.holes) || obj.holes.length !== holeCount) {
      return `Detailed rounds require exactly ${holeCount} hole entries`;
    }
    const validatedHoles: HoleRecord[] = [];
    for (let i = 0; i < obj.holes.length; i++) {
      const res = validateHole(obj.holes[i], i);
      if (typeof res === 'string') return res;
      validatedHoles.push(res);
    }

    const totalScore = validatedHoles.reduce((sum, h) => sum + h.strokes, 0);
    const totalPutts = validatedHoles.reduce((sum, h) => sum + h.putts, 0);
    const totalPenalties = validatedHoles.reduce((sum, h) => sum + h.penalties, 0);
    const computedPar = validatedHoles.reduce((sum, h) => sum + h.par, 0);
    const trackedFairwayHoles = validatedHoles.filter((h) => h.par !== 3 && h.fairway !== 'na');
    let fairwaysPossible: number | null =
      trackedFairwayHoles.length > 0 ? trackedFairwayHoles.length : null;
    let fairwaysHit: number | null =
      trackedFairwayHoles.length > 0
        ? trackedFairwayHoles.filter((h) => h.fairway === 'hit').length
        : null;
    if (fairwaysHit === null && obj.fairwaysHit !== null && obj.fairwaysHit !== undefined) {
      const par45Count = validatedHoles.filter((h) => h.par !== 3).length;
      const maxFairways = Math.max(par45Count, holeCount === 9 ? 9 : 18);
      const parsedPossible = asInt(
        obj.fairwaysPossible ?? (par45Count > 0 ? par45Count : holeCount === 9 ? 7 : 14),
        1,
        maxFairways,
      );
      const parsedHit = parsedPossible !== null ? asInt(obj.fairwaysHit, 0, parsedPossible) : null;
      if (parsedPossible !== null && parsedHit !== null) {
        fairwaysPossible = parsedPossible;
        fairwaysHit = parsedHit;
      }
    }
    const greensHit = validatedHoles.filter((h) => h.gir).length;

    const userId =
      typeof obj.userId === 'number' && Number.isInteger(obj.userId) && obj.userId > 0
        ? obj.userId
        : undefined;

    return {
      userId,
      courseId,
      courseName: obj.courseName.trim(),
      teeName: teeName || 'White',
      playedAt: obj.playedAt,
      holeCount,
      courseRating,
      slopeRating,
      coursePar: computedPar,
      entryMode: 'detailed',
      totalScore,
      totalPutts,
      totalPenalties,
      fairwaysHit,
      fairwaysPossible,
      greensHit,
      notes,
      holes: validatedHoles,
    };
  }

  const totalScore = asInt(obj.totalScore, holeCount, holeCount * 10);
  if (totalScore === null) return 'Total score is out of range';

  const totalPenalties = asInt(obj.totalPenalties ?? 0, 0, totalScore);
  if (totalPenalties === null) return 'Total penalties must be between 0 and total score';

  let totalPutts: number | null = null;
  if (obj.totalPutts !== null && obj.totalPutts !== undefined) {
    totalPutts = asInt(obj.totalPutts, 0, totalScore);
    if (totalPutts === null) return 'Total putts is out of range';
  }

  let fairwaysPossible: number | null = null;
  let fairwaysHit: number | null = null;
  if (obj.fairwaysHit !== null && obj.fairwaysHit !== undefined) {
    const maxFairways = holeCount === 9 ? 9 : 18;
    const parsedPossible = asInt(obj.fairwaysPossible ?? (holeCount === 9 ? 7 : 14), 1, maxFairways);
    if (parsedPossible === null) return 'Fairways possible is out of range';
    const parsedHit = asInt(obj.fairwaysHit, 0, parsedPossible);
    if (parsedHit === null) return 'Fairways hit cannot exceed fairways possible';
    fairwaysPossible = parsedPossible;
    fairwaysHit = parsedHit;
  }

  let greensHit: number | null = null;
  if (obj.greensHit !== null && obj.greensHit !== undefined) {
    greensHit = asInt(obj.greensHit, 0, holeCount);
    if (greensHit === null) return `Greens hit must be between 0 and ${holeCount}`;
  }

  const userId =
    typeof obj.userId === 'number' && Number.isInteger(obj.userId) && obj.userId > 0
      ? obj.userId
      : undefined;

  return {
    userId,
    courseId,
    courseName: obj.courseName.trim(),
    teeName: teeName || 'White',
    playedAt: obj.playedAt,
    holeCount,
    courseRating,
    slopeRating,
    coursePar,
    entryMode: 'summary',
    totalScore,
    totalPutts,
    totalPenalties,
    fairwaysHit,
    fairwaysPossible,
    greensHit,
    notes,
    holes: [],
  };
}

function validateTeeBoxPayload(
  body: unknown,
  expectedHoleCount?: HoleCount,
): CourseTeeBoxPayload | string {
  if (!body || typeof body !== 'object') return 'Tee box must be a JSON object';
  const obj = body as Record<string, unknown>;
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0 || obj.name.trim().length > 40) {
    return 'Tee box name is required (1–40 characters)';
  }
  const courseRating = asNum(obj.courseRating, 25, 85);
  if (courseRating === null) return 'Course rating must be between 25 and 85';

  const slopeRating = asInt(obj.slopeRating, 55, 155);
  if (slopeRating === null) return 'Slope rating must be between 55 and 155';

  let holePars: Array<3 | 4 | 5> | undefined;
  if (obj.holePars !== undefined) {
    if (!Array.isArray(obj.holePars)) {
      return 'Tee box hole pars must be an array';
    }
    if (expectedHoleCount !== undefined) {
      if (obj.holePars.length !== expectedHoleCount) {
        return `Tee box hole pars must contain ${expectedHoleCount} entries`;
      }
    } else if (obj.holePars.length !== 9 && obj.holePars.length !== 18) {
      return 'Tee box hole pars must contain 9 or 18 entries';
    }
    const parsed: Array<3 | 4 | 5> = [];
    for (const val of obj.holePars) {
      if (val !== 3 && val !== 4 && val !== 5) {
        return 'Each hole par must be 3, 4, or 5';
      }
      parsed.push(val);
    }
    holePars = parsed;
  }

  return {
    name: obj.name.trim(),
    courseRating,
    slopeRating,
    holePars,
  };
}

function validateCoursePayload(body: unknown): CourseTemplatePayload | string {
  if (!body || typeof body !== 'object') return 'Request body must be a JSON object';
  const obj = body as Record<string, unknown>;
  if (typeof obj.name !== 'string' || obj.name.trim().length === 0 || obj.name.trim().length > 100) {
    return 'Course name is required (1–100 characters)';
  }
  const teeName = typeof obj.teeName === 'string' && obj.teeName.trim() ? obj.teeName.trim().slice(0, 40) : 'White';
  const holeCount: HoleCount | null = obj.holeCount === 9 ? 9 : obj.holeCount === 18 ? 18 : null;
  if (!holeCount) return 'Hole count must be 9 or 18';

  const courseRating = asNum(obj.courseRating, 25, 85);
  if (courseRating === null) return 'Course rating must be between 25 and 85';

  const slopeRating = asInt(obj.slopeRating, 55, 155);
  if (slopeRating === null) return 'Slope rating must be between 55 and 155';

  if (!Array.isArray(obj.holePars) || obj.holePars.length !== holeCount) {
    return `Hole pars must contain ${holeCount} entries`;
  }
  const pars: Array<3 | 4 | 5> = [];
  for (const val of obj.holePars) {
    if (val !== 3 && val !== 4 && val !== 5) {
      return 'Each hole par must be 3, 4, or 5';
    }
    pars.push(val);
  }

  let teeBoxes: CourseTeeBoxPayload[] | undefined;
  if (Array.isArray(obj.teeBoxes) && obj.teeBoxes.length > 0) {
    if (obj.teeBoxes.length > 20) return 'Maximum 20 tee boxes per course';
    teeBoxes = [];
    for (const rawTb of obj.teeBoxes) {
      const res = validateTeeBoxPayload(rawTb, holeCount);
      if (typeof res === 'string') return res;
      teeBoxes.push(res);
    }
  }

  return {
    name: obj.name.trim(),
    teeName,
    holeCount,
    courseRating,
    slopeRating,
    holePars: pars,
    teeBoxes,
  };
}

async function startServer() {
  seedSampleSeason(false);

  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, database: 'sqlite' });
  });

  const parseOptionalUserId = (raw: unknown): number | undefined | 'invalid' => {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const num = Number(raw);
    if (!Number.isInteger(num) || num <= 0) return 'invalid';
    return num;
  };

  app.get('/api/users', (_req, res) => {
    try {
      res.json({ users: listUsers() });
    } catch (err) {
      console.error('Failed to list users:', err);
      res.status(500).json({ error: 'Failed to load user profiles' });
    }
  });

  app.post('/api/users', (req, res) => {
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    try {
      const result = createUser(name);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      console.error('Failed to create user:', err);
      res.status(500).json({ error: 'Failed to create user profile' });
    }
  });

  app.put('/api/users/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }
    const name = typeof req.body?.name === 'string' ? req.body.name : '';
    try {
      const result = renameUser(id, name);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Failed to rename user:', err);
      res.status(500).json({ error: 'Failed to rename user profile' });
    }
  });

  app.delete('/api/users/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid user ID' });
      return;
    }
    try {
      const result = deleteUser(id);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Failed to delete user:', err);
      res.status(500).json({ error: 'Failed to delete user profile' });
    }
  });

  app.get('/api/rounds', (req, res) => {
    const userId = parseOptionalUserId(req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId filter' });
      return;
    }
    if (userId !== undefined && !getUserById(userId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    try {
      res.json({ rounds: listRounds(userId) });
    } catch (err) {
      console.error('Failed to list rounds:', err);
      res.status(500).json({ error: 'Failed to load rounds from SQLite database' });
    }
  });

  app.post('/api/rounds', (req, res) => {
    const validated = validateRoundPayload(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }
    if (validated.userId !== undefined && !getUserById(validated.userId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    try {
      const round = createRound(validated);
      res.status(201).json({ round });
    } catch (err) {
      console.error('Failed to create round:', err);
      res.status(500).json({ error: 'Failed to save round to SQLite database' });
    }
  });

  app.put('/api/rounds/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid round ID' });
      return;
    }
    const validated = validateRoundPayload(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }
    try {
      const updated = updateRound(id, validated);
      if (!updated) {
        res.status(404).json({ error: 'Round not found' });
        return;
      }
      res.json({ round: updated });
    } catch (err) {
      console.error('Failed to update round:', err);
      res.status(500).json({ error: 'Failed to update round in SQLite database' });
    }
  });

  app.delete('/api/rounds/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid round ID' });
      return;
    }
    try {
      const deleted = deleteRound(id);
      if (!deleted) {
        res.status(404).json({ error: 'Round not found' });
        return;
      }
      res.json({ deleted: true });
    } catch (err) {
      console.error('Failed to delete round:', err);
      res.status(500).json({ error: 'Failed to delete round' });
    }
  });

  app.post('/api/rounds/batch-delete', (req, res) => {
    const rawIds = req.body?.ids;
    if (!Array.isArray(rawIds) || rawIds.length === 0 || rawIds.length > 1000) {
      res.status(400).json({ error: 'Provide between 1 and 1000 valid round IDs to delete' });
      return;
    }

    const ids: number[] = [];
    for (const item of rawIds) {
      if (typeof item !== 'number' || !Number.isInteger(item) || item <= 0) {
        res.status(400).json({ error: 'All round IDs must be positive integers' });
        return;
      }
      ids.push(item);
    }

    const userId = parseOptionalUserId(req.body?.userId ?? req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    if (userId !== undefined && !getUserById(userId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    try {
      const deletedCount = deleteRoundsByIds(ids, userId);
      res.json({ deleted: true, deletedCount });
    } catch (err) {
      console.error('Failed to batch delete rounds:', err);
      res.status(500).json({ error: 'Failed to delete selected rounds' });
    }
  });

  app.delete('/api/rounds', (req, res) => {
    const userId = parseOptionalUserId(req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    if (userId !== undefined && !getUserById(userId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    try {
      clearAllRounds(userId);
      res.json({ cleared: true });
    } catch (err) {
      console.error('Failed to clear rounds:', err);
      res.status(500).json({ error: 'Failed to clear rounds' });
    }
  });

  app.post('/api/seed', (req, res) => {
    const userId = parseOptionalUserId(req.body?.userId ?? req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    if (userId !== undefined && !getUserById(userId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }
    try {
      const rounds = seedSampleSeason(true, userId);
      res.json({ rounds, courses: listCourses() });
    } catch (err) {
      console.error('Failed to seed sample season:', err);
      res.status(500).json({ error: 'Failed to load sample season' });
    }
  });

  app.get('/api/courses', (_req, res) => {
    try {
      res.json({ courses: listCourses() });
    } catch (err) {
      console.error('Failed to list courses:', err);
      res.status(500).json({ error: 'Failed to load courses' });
    }
  });

  app.post('/api/courses', (req, res) => {
    const validated = validateCoursePayload(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }
    try {
      const course = upsertCourse(validated);
      res.status(201).json({ course });
    } catch (err) {
      console.error('Failed to save course:', err);
      res.status(500).json({ error: 'Failed to save course template' });
    }
  });

  app.post('/api/courses/merge-duplicates', (req, res) => {
    const userId = parseOptionalUserId(req.body?.userId ?? req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    try {
      const result = mergeDuplicateCourses();
      res.json({
        ...result,
        courses: listCourses(),
        rounds: listRounds(userId),
      });
    } catch (err) {
      console.error('Failed to merge duplicate courses:', err);
      res.status(500).json({ error: 'Failed to merge duplicate courses' });
    }
  });

  app.delete('/api/courses', (_req, res) => {
    try {
      const result = clearAllCoursesAndRounds();
      res.json({ deleted: true, ...result });
    } catch (err) {
      console.error('Failed to delete all courses:', err);
      res.status(500).json({ error: 'Failed to delete all courses' });
    }
  });

  app.post('/api/courses/:id/tee-boxes', (req, res) => {
    const courseId = Number(req.params.id);
    if (!Number.isInteger(courseId) || courseId <= 0) {
      res.status(400).json({ error: 'Invalid course ID' });
      return;
    }
    const validated = validateTeeBoxPayload(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }
    try {
      const result = upsertCourseTeeBox(courseId, validated);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.status(201).json(result);
    } catch (err) {
      console.error('Failed to add course tee box:', err);
      res.status(500).json({ error: 'Failed to save course tee box' });
    }
  });

  app.put('/api/courses/:id/tee-boxes/:teeBoxId', (req, res) => {
    const courseId = Number(req.params.id);
    const teeBoxId = Number(req.params.teeBoxId);
    if (!Number.isInteger(courseId) || courseId <= 0 || !Number.isInteger(teeBoxId) || teeBoxId <= 0) {
      res.status(400).json({ error: 'Invalid course or tee box ID' });
      return;
    }
    const validated = validateTeeBoxPayload(req.body);
    if (typeof validated === 'string') {
      res.status(400).json({ error: validated });
      return;
    }
    try {
      const result = updateCourseTeeBox(courseId, teeBoxId, validated);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Failed to update course tee box:', err);
      res.status(500).json({ error: 'Failed to update course tee box' });
    }
  });

  app.delete('/api/courses/:id/tee-boxes/:teeBoxId', (req, res) => {
    const courseId = Number(req.params.id);
    const teeBoxId = Number(req.params.teeBoxId);
    if (!Number.isInteger(courseId) || courseId <= 0 || !Number.isInteger(teeBoxId) || teeBoxId <= 0) {
      res.status(400).json({ error: 'Invalid course or tee box ID' });
      return;
    }
    try {
      const result = deleteCourseTeeBox(courseId, teeBoxId);
      if ('error' in result) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      console.error('Failed to delete course tee box:', err);
      res.status(500).json({ error: 'Failed to delete course tee box' });
    }
  });

  app.delete('/api/courses/:id', (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'Invalid course ID' });
      return;
    }
    const userId = parseOptionalUserId(req.query.userId);
    if (userId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    const deleteRounds = req.query.deleteRounds === 'true';
    try {
      const result = deleteCourse(id, deleteRounds, userId);
      if (!result.deleted) {
        res.status(404).json({ error: 'Course not found' });
        return;
      }
      res.json({ deleted: true, deletedRoundsCount: result.deletedRoundsCount });
    } catch (err) {
      console.error('Failed to delete course:', err);
      res.status(500).json({ error: 'Failed to delete course template' });
    }
  });

  app.post('/api/import/garmin-url', async (req, res) => {
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Please enter a Garmin Connect scorecard URL.' });
      return;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid URL format.' });
      return;
    }

    // Strict SSRF allowlist: only HTTPS on connect.garmin.com
    if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'connect.garmin.com') {
      res.status(400).json({
        error: 'Only https://connect.garmin.com/ scorecard URLs are permitted.',
      });
      return;
    }

    const match = parsedUrl.pathname.match(
      /\/(?:app|modern(?:\/golf)?)\/scorecards?\/([a-zA-Z0-9-]{4,64})/i,
    );
    const scorecardId =
      match?.[1] ??
      parsedUrl.searchParams.get('scorecard-ids') ??
      parsedUrl.searchParams.get('scorecardId');

    if (!scorecardId || !/^[a-zA-Z0-9-]{4,64}$/.test(scorecardId)) {
      res.status(400).json({
        error:
          'Could not find a valid Garmin scorecard ID in that URL (expected /app/scorecard/<id> or /app/scorecards/<id>).',
      });
      return;
    }

    const candidateEndpoints = [
      `https://connect.garmin.com/gc-api/gcs-golfcommunity/api/v2/scorecard/detail?scorecard-ids=${encodeURIComponent(scorecardId)}&include-longest-shot-distance=true`,
      `https://connect.garmin.com/modern/proxy/gcs-golfcommunity/api/v2/scorecard/detail?scorecard-ids=${encodeURIComponent(scorecardId)}&include-longest-shot-distance=true`,
    ];

    for (const endpoint of candidateEndpoints) {
      try {
        const upstream = await fetch(endpoint, {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(6000),
          headers: {
            Accept: 'application/json',
            'User-Agent': 'FairwayLedger/1.0',
          },
        });

        if (upstream.ok) {
          const contentType = upstream.headers.get('content-type') ?? '';
          if (contentType.includes('application/json')) {
            const data = (await upstream.json()) as unknown;
            res.json({ ok: true, scorecardId, rawData: data });
            return;
          }
        }

        if (
          upstream.status === 401 ||
          upstream.status === 403 ||
          (upstream.status >= 300 && upstream.status < 400)
        ) {
          res.json({
            ok: false,
            requiresAuth: true,
            scorecardId,
            message:
              'This Garmin Connect scorecard requires your logged-in Garmin session (or setting the scorecard privacy to Everyone).',
          });
          return;
        }
      } catch {
        // Fall through to auth guidance if upstream timed out or blocked unauthenticated request
      }
    }

    res.json({
      ok: false,
      requiresAuth: true,
      scorecardId,
      message:
        'Garmin Connect requires an authenticated browser session to view this scorecard.',
    });
  });

  app.post('/api/import/rounds', (req, res) => {
    const batchUserId = parseOptionalUserId(req.body?.userId);
    if (batchUserId === 'invalid') {
      res.status(400).json({ error: 'Invalid userId' });
      return;
    }
    if (batchUserId !== undefined && !getUserById(batchUserId)) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    const rawList = req.body?.rounds;
    if (!Array.isArray(rawList) || rawList.length === 0 || rawList.length > 500) {
      res.status(400).json({ error: 'Provide between 1 and 500 rounds to import.' });
      return;
    }

    const validatedRounds: GolfRoundPayload[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const result = validateRoundPayload(rawList[i]);
      if (typeof result === 'string') {
        res.status(400).json({ error: `Round ${i + 1}: ${result}` });
        return;
      }
      validatedRounds.push({
        ...result,
        userId: batchUserId ?? result.userId,
      });
    }

    try {
      const created = validatedRounds.map((payload) => createRound(payload));
      res.status(201).json({ rounds: created });
    } catch (err) {
      console.error('Failed to batch import rounds:', err);
      res.status(500).json({ error: 'Failed to import rounds into SQLite database' });
    }
  });

  app.post('/api/scorecards/scan', async (req, res) => {
    const rawImages = req.body?.images;
    let images: ScorecardImageInput[] = [];

    if (Array.isArray(rawImages)) {
      if (rawImages.length === 0) {
        res.status(400).json({ error: 'Please provide at least one scorecard photo to scan.' });
        return;
      }
      if (rawImages.length > MAX_SCORECARD_IMAGES) {
        res.status(400).json({
          error: `You can scan up to ${MAX_SCORECARD_IMAGES} scorecard photos at once.`,
        });
        return;
      }
      for (let i = 0; i < rawImages.length; i++) {
        const entry = rawImages[i] as Record<string, unknown> | null;
        const b64 = entry?.imageBase64;
        const mime = entry?.mimeType;
        if (typeof b64 !== 'string' || !b64.trim()) {
          res.status(400).json({ error: `Photo ${i + 1} is missing image data.` });
          return;
        }
        if (typeof mime !== 'string' || !mime.trim()) {
          res.status(400).json({ error: `Photo ${i + 1} is missing image MIME type.` });
          return;
        }
        images.push({ imageBase64: b64, mimeType: mime });
      }
    } else {
      const rawImage = req.body?.imageBase64;
      const rawMime = req.body?.mimeType;
      if (typeof rawImage !== 'string' || !rawImage.trim()) {
        res.status(400).json({ error: 'Please provide at least one scorecard photo to scan.' });
        return;
      }
      if (typeof rawMime !== 'string' || !rawMime.trim()) {
        res.status(400).json({ error: 'Missing image MIME type.' });
        return;
      }
      images = [{ imageBase64: rawImage, mimeType: rawMime }];
    }

    try {
      const savedCourses = listCourses();
      const scan = await scanScorecardImages(images, savedCourses);
      res.json({ scan });
    } catch (err) {
      if (err instanceof ScorecardScanError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      console.error('Unexpected scorecard scan error:', err);
      res.status(500).json({ error: 'Unable to scan scorecard photo right now. Please try again.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT) || 3000;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Fairway Ledger server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server error:', err);
  process.exit(1);
});
