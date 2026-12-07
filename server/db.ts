import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  CourseTemplatePayload,
  FairwayResult,
  GolfRound,
  GolfRoundPayload,
  HoleCount,
  HoleRecord,
  UserProfile,
} from '../src/types/golf.ts';
import {
  canonicalCourseNameKey,
  findMatchingCourse,
  normalizeCourseNameKey,
} from '../src/utils/garminParser.ts';

const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'fairway-ledger.db');
const db = new Database(dbPath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS app_meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS courses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    tee_name TEXT NOT NULL DEFAULT 'White',
    hole_count INTEGER NOT NULL CHECK (hole_count IN (9, 18)),
    course_rating REAL NOT NULL,
    slope_rating INTEGER NOT NULL,
    hole_pars TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(name, tee_name, hole_count)
  );

  CREATE TABLE IF NOT EXISTS rounds (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
    course_id INTEGER REFERENCES courses(id) ON DELETE SET NULL,
    course_name TEXT NOT NULL,
    tee_name TEXT NOT NULL DEFAULT 'White',
    played_at TEXT NOT NULL,
    hole_count INTEGER NOT NULL CHECK (hole_count IN (9, 18)),
    course_rating REAL NOT NULL,
    slope_rating INTEGER NOT NULL,
    course_par INTEGER NOT NULL,
    entry_mode TEXT NOT NULL CHECK (entry_mode IN ('detailed', 'summary')),
    total_score INTEGER NOT NULL,
    total_putts INTEGER,
    total_penalties INTEGER NOT NULL DEFAULT 0,
    fairways_hit INTEGER,
    fairways_possible INTEGER,
    greens_hit INTEGER,
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS holes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    round_id INTEGER NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
    hole_number INTEGER NOT NULL,
    par INTEGER NOT NULL CHECK (par IN (3, 4, 5)),
    strokes INTEGER NOT NULL,
    putts INTEGER NOT NULL,
    penalties INTEGER NOT NULL DEFAULT 0,
    fairway TEXT NOT NULL CHECK (fairway IN ('hit', 'left', 'right', 'na')),
    gir INTEGER NOT NULL CHECK (gir IN (0, 1)),
    UNIQUE(round_id, hole_number)
  );

  CREATE TABLE IF NOT EXISTS course_tee_boxes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    course_rating REAL NOT NULL,
    slope_rating INTEGER NOT NULL,
    hole_pars TEXT,
    UNIQUE(course_id, name COLLATE NOCASE)
  );
`);

// Add hole_pars column to existing course_tee_boxes tables if missing (idempotent)
const teeBoxColumns = db.prepare(`PRAGMA table_info(course_tee_boxes)`).all() as Array<{ name: string }>;
if (!teeBoxColumns.some((col) => col.name === 'hole_pars')) {
  db.exec(`ALTER TABLE course_tee_boxes ADD COLUMN hole_pars TEXT;`);
}

// Add user_id column to existing rounds tables if missing (idempotent)
const roundColumns = db.prepare(`PRAGMA table_info(rounds)`).all() as Array<{ name: string }>;
if (!roundColumns.some((col) => col.name === 'user_id')) {
  db.exec(`ALTER TABLE rounds ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE CASCADE;`);
}
db.exec(`CREATE INDEX IF NOT EXISTS idx_rounds_user_id ON rounds(user_id);`);

// Ensure at least one default user profile exists and attach any unassigned rounds to it
function ensureDefaultUserId(): number {
  const firstUser = db.prepare('SELECT id FROM users ORDER BY id ASC LIMIT 1').get() as
    | { id: number }
    | undefined;
  if (firstUser) return firstUser.id;
  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO users (name, created_at) VALUES (?, ?)')
    .run('Player 1', now);
  return Number(info.lastInsertRowid);
}

const initialDefaultUserId = ensureDefaultUserId();
db.prepare('UPDATE rounds SET user_id = ? WHERE user_id IS NULL').run(initialDefaultUserId);

// Backfill course_tee_boxes from existing courses and rounds (idempotent)
db.exec(`
  INSERT OR IGNORE INTO course_tee_boxes (course_id, name, course_rating, slope_rating, hole_pars)
  SELECT id, COALESCE(NULLIF(TRIM(tee_name), ''), 'White'), course_rating, slope_rating, hole_pars
  FROM courses;

  INSERT OR IGNORE INTO course_tee_boxes (course_id, name, course_rating, slope_rating, hole_pars)
  SELECT r.course_id, COALESCE(NULLIF(TRIM(r.tee_name), ''), 'White'), r.course_rating, r.slope_rating, c.hole_pars
  FROM rounds r
  JOIN courses c ON c.id = r.course_id
  WHERE r.course_id IS NOT NULL;

  UPDATE course_tee_boxes
  SET hole_pars = (SELECT c.hole_pars FROM courses c WHERE c.id = course_tee_boxes.course_id)
  WHERE hole_pars IS NULL OR TRIM(hole_pars) = '';
`);

// Clear false 0% fairway stats on previously imported detailed rounds where no fairways were tracked
db.prepare(`
  UPDATE rounds
  SET fairways_hit = NULL, fairways_possible = NULL
  WHERE entry_mode = 'detailed'
    AND fairways_hit = 0
    AND EXISTS (SELECT 1 FROM holes h WHERE h.round_id = rounds.id)
    AND NOT EXISTS (
      SELECT 1 FROM holes h
      WHERE h.round_id = rounds.id AND h.par != 3 AND h.fairway != 'na'
    )
`).run();

// Fix 9-hole rounds/courses where an 18-hole course rating (e.g. 68.3) was mistakenly saved
db.exec(`
  UPDATE rounds
  SET course_rating = ROUND(course_rating * 0.5, 1)
  WHERE hole_count = 9 AND course_rating > course_par + 12;

  UPDATE courses
  SET course_rating = ROUND(course_rating * 0.5, 1)
  WHERE hole_count = 9 AND course_rating > 48;

  UPDATE course_tee_boxes
  SET course_rating = ROUND(course_rating * 0.5, 1)
  WHERE course_rating > 48
    AND course_id IN (SELECT id FROM courses WHERE hole_count = 9);
`);

interface RawCourseRow {
  id: number;
  name: string;
  tee_name: string;
  hole_count: number;
  course_rating: number;
  slope_rating: number;
  hole_pars: string;
  updated_at: string;
}

interface RawUserRow {
  id: number;
  name: string;
  created_at: string;
  round_count: number;
}

interface RawRoundRow {
  id: number;
  user_id: number | null;
  course_id: number | null;
  course_name: string;
  tee_name: string;
  played_at: string;
  hole_count: number;
  course_rating: number;
  slope_rating: number;
  course_par: number;
  entry_mode: 'detailed' | 'summary';
  total_score: number;
  total_putts: number | null;
  total_penalties: number;
  fairways_hit: number | null;
  fairways_possible: number | null;
  greens_hit: number | null;
  notes: string;
  created_at: string;
}

interface RawHoleRow {
  id: number;
  round_id: number;
  hole_number: number;
  par: number;
  strokes: number;
  putts: number;
  penalties: number;
  fairway: FairwayResult;
  gir: number;
}

interface RawTeeBoxRow {
  id: number;
  course_id: number;
  name: string;
  course_rating: number;
  slope_rating: number;
  hole_pars: string | null;
}

function parseHoleParsJson(
  rawJson: string | null | undefined,
  holeCount: number,
  fallback?: Array<3 | 4 | 5>,
): Array<3 | 4 | 5> {
  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      if (Array.isArray(parsed) && parsed.length === holeCount) {
        return parsed.map((val) => (val === 3 || val === 5 ? val : 4));
      }
    } catch {
      // Fall through to fallback
    }
  }
  if (fallback && fallback.length === holeCount) {
    return [...fallback];
  }
  return Array.from({ length: holeCount }, () => 4);
}

function mapTeeBox(
  row: RawTeeBoxRow,
  holeCount: number,
  fallbackPars?: Array<3 | 4 | 5>,
): CourseTeeBox {
  return {
    id: row.id,
    courseId: row.course_id,
    name: row.name,
    courseRating: row.course_rating,
    slopeRating: row.slope_rating,
    holePars: parseHoleParsJson(row.hole_pars, holeCount, fallbackPars),
  };
}

function mapCourse(row: RawCourseRow, rawTeeBoxes: RawTeeBoxRow[]): CourseTemplate {
  const holeCount: HoleCount = row.hole_count === 9 ? 9 : 18;
  const parsedPars = parseHoleParsJson(row.hole_pars, holeCount);
  const mappedTeeBoxes = rawTeeBoxes.map((tb) => mapTeeBox(tb, holeCount, parsedPars));
  const normalizedTeeBoxes =
    mappedTeeBoxes.length > 0
      ? mappedTeeBoxes
      : [
          {
            id: 0,
            courseId: row.id,
            name: row.tee_name || 'White',
            courseRating: row.course_rating,
            slopeRating: row.slope_rating,
            holePars: parsedPars,
          },
        ];
  return {
    id: row.id,
    name: row.name,
    teeName: row.tee_name,
    holeCount,
    courseRating: row.course_rating,
    slopeRating: row.slope_rating,
    holePars: parsedPars,
    teeBoxes: normalizedTeeBoxes,
    updatedAt: row.updated_at,
  };
}

function mapHole(row: RawHoleRow): HoleRecord {
  return {
    id: row.id,
    roundId: row.round_id,
    holeNumber: row.hole_number,
    par: row.par === 3 || row.par === 5 ? row.par : 4,
    strokes: row.strokes,
    putts: row.putts,
    penalties: row.penalties,
    fairway: row.fairway,
    gir: row.gir === 1,
  };
}

function mapRound(row: RawRoundRow, holes: HoleRecord[]): GolfRound {
  return {
    id: row.id,
    userId: row.user_id ?? ensureDefaultUserId(),
    courseId: row.course_id,
    courseName: row.course_name,
    teeName: row.tee_name,
    playedAt: row.played_at,
    holeCount: row.hole_count === 9 ? 9 : 18,
    courseRating: row.course_rating,
    slopeRating: row.slope_rating,
    coursePar: row.course_par,
    entryMode: row.entry_mode,
    totalScore: row.total_score,
    totalPutts: row.total_putts,
    totalPenalties: row.total_penalties,
    fairwaysHit: row.fairways_hit,
    fairwaysPossible: row.fairways_possible,
    greensHit: row.greens_hit,
    notes: row.notes,
    createdAt: row.created_at,
    holes,
  };
}

function mapUser(row: RawUserRow): UserProfile {
  return {
    id: row.id,
    name: row.name,
    roundCount: row.round_count ?? 0,
    createdAt: row.created_at,
  };
}

export function listUsers(): UserProfile[] {
  ensureDefaultUserId();
  const rows = db
    .prepare(`
      SELECT u.id, u.name, u.created_at, COUNT(r.id) as round_count
      FROM users u
      LEFT JOIN rounds r ON r.user_id = u.id
      GROUP BY u.id
      ORDER BY u.id ASC
    `)
    .all() as RawUserRow[];
  return rows.map(mapUser);
}

export function getUserById(id: number): UserProfile | null {
  const row = db
    .prepare(`
      SELECT u.id, u.name, u.created_at, COUNT(r.id) as round_count
      FROM users u
      LEFT JOIN rounds r ON r.user_id = u.id
      WHERE u.id = ?
      GROUP BY u.id
    `)
    .get(id) as RawUserRow | undefined;
  return row ? mapUser(row) : null;
}

export function resolveValidUserId(userId?: number): number {
  if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0) {
    const exists = db.prepare('SELECT id FROM users WHERE id = ?').get(userId) as
      | { id: number }
      | undefined;
    if (exists) return exists.id;
  }
  return ensureDefaultUserId();
}

export function createUser(
  name: string,
): { user: UserProfile } | { error: string; status: number } {
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 60) {
    return { error: 'User name must be between 1 and 60 characters', status: 400 };
  }
  const duplicate = db
    .prepare('SELECT id FROM users WHERE LOWER(TRIM(name)) = LOWER(?)')
    .get(cleanName) as { id: number } | undefined;
  if (duplicate) {
    return { error: `A user named "${cleanName}" already exists`, status: 409 };
  }
  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO users (name, created_at) VALUES (?, ?)')
    .run(cleanName, now);
  const created = getUserById(Number(info.lastInsertRowid));
  if (!created) {
    return { error: 'Failed to load created user', status: 500 };
  }
  return { user: created };
}

export function renameUser(
  id: number,
  name: string,
): { user: UserProfile } | { error: string; status: number } {
  const existing = getUserById(id);
  if (!existing) {
    return { error: 'User not found', status: 404 };
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 60) {
    return { error: 'User name must be between 1 and 60 characters', status: 400 };
  }
  const duplicate = db
    .prepare('SELECT id FROM users WHERE id != ? AND LOWER(TRIM(name)) = LOWER(?)')
    .get(id, cleanName) as { id: number } | undefined;
  if (duplicate) {
    return { error: `A user named "${cleanName}" already exists`, status: 409 };
  }
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(cleanName, id);
  const updated = getUserById(id);
  if (!updated) {
    return { error: 'Failed to load updated user', status: 500 };
  }
  return { user: updated };
}

export function deleteUser(
  id: number,
): { deleted: boolean; deletedRoundsCount: number } | { error: string; status: number } {
  const tx = db.transaction((targetId: number) => {
    const existing = db.prepare('SELECT id FROM users WHERE id = ?').get(targetId) as
      | { id: number }
      | undefined;
    if (!existing) {
      return { error: 'User not found', status: 404 };
    }
    const totalUsers = (
      db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number }
    ).cnt;
    if (totalUsers <= 1) {
      return { error: 'At least one user profile must remain', status: 400 };
    }

    const roundsDel = db.prepare('DELETE FROM rounds WHERE user_id = ?').run(targetId);
    const userDel = db.prepare('DELETE FROM users WHERE id = ?').run(targetId);
    return {
      deleted: userDel.changes > 0,
      deletedRoundsCount: roundsDel.changes,
    };
  });

  return tx(id);
}

function listRawTeeBoxesForCourse(courseId: number): RawTeeBoxRow[] {
  return db
    .prepare(
      'SELECT * FROM course_tee_boxes WHERE course_id = ? ORDER BY course_rating DESC, slope_rating DESC, name ASC',
    )
    .all(courseId) as RawTeeBoxRow[];
}

export function getCourseById(courseId: number): CourseTemplate | null {
  const row = db.prepare('SELECT * FROM courses WHERE id = ?').get(courseId) as RawCourseRow | undefined;
  if (!row) return null;
  return mapCourse(row, listRawTeeBoxesForCourse(row.id));
}

export function listCourses(): CourseTemplate[] {
  const rows = db
    .prepare('SELECT * FROM courses ORDER BY updated_at DESC, name ASC')
    .all() as RawCourseRow[];
  if (rows.length === 0) return [];

  const teeRows = db
    .prepare(
      'SELECT * FROM course_tee_boxes ORDER BY course_id ASC, course_rating DESC, slope_rating DESC, name ASC',
    )
    .all() as RawTeeBoxRow[];

  const teeBoxesByCourse = new Map<number, RawTeeBoxRow[]>();
  for (const tr of teeRows) {
    const list = teeBoxesByCourse.get(tr.course_id);
    if (list) list.push(tr);
    else teeBoxesByCourse.set(tr.course_id, [tr]);
  }

  return rows.map((row) => mapCourse(row, teeBoxesByCourse.get(row.id) ?? []));
}

function ensureCourseTeeBox(
  courseId: number,
  name: string,
  courseRating: number,
  slopeRating: number,
  overwriteExisting = false,
  holePars?: Array<3 | 4 | 5>,
): CourseTeeBox {
  const courseRow = db
    .prepare('SELECT hole_count, hole_pars FROM courses WHERE id = ?')
    .get(courseId) as { hole_count: number; hole_pars: string } | undefined;
  const holeCount = courseRow?.hole_count === 9 ? 9 : 18;
  const courseFallbackPars = parseHoleParsJson(courseRow?.hole_pars, holeCount);
  const resolvedHolePars =
    holePars && holePars.length === holeCount ? holePars : courseFallbackPars;
  const resolvedParsJson = JSON.stringify(resolvedHolePars);

  const cleanName = name.trim().slice(0, 40) || 'White';
  const existingRows = db
    .prepare('SELECT * FROM course_tee_boxes WHERE course_id = ?')
    .all(courseId) as RawTeeBoxRow[];

  const targetKey = normalizeCourseNameKey(cleanName);
  const existing = existingRows.find(
    (r) =>
      r.name.trim().toLowerCase() === cleanName.toLowerCase() ||
      (targetKey.length > 0 && normalizeCourseNameKey(r.name) === targetKey),
  );

  if (existing) {
    const shouldUpgradeDefault =
      !overwriteExisting && existing.slope_rating === 113 && slopeRating !== 113;
    const needsParsBackfill = !existing.hole_pars;
    if (overwriteExisting || shouldUpgradeDefault || needsParsBackfill) {
      const nextParsJson =
        overwriteExisting && holePars && holePars.length === holeCount
          ? resolvedParsJson
          : existing.hole_pars || resolvedParsJson;
      db.prepare(`
        UPDATE course_tee_boxes
        SET name = @name, course_rating = @courseRating, slope_rating = @slopeRating, hole_pars = @holePars
        WHERE id = @id
      `).run({
        id: existing.id,
        name: overwriteExisting ? cleanName : existing.name,
        courseRating: overwriteExisting || shouldUpgradeDefault ? courseRating : existing.course_rating,
        slopeRating: overwriteExisting || shouldUpgradeDefault ? slopeRating : existing.slope_rating,
        holePars: nextParsJson,
      });
      const updated = db
        .prepare('SELECT * FROM course_tee_boxes WHERE id = ?')
        .get(existing.id) as RawTeeBoxRow;
      return mapTeeBox(updated, holeCount, courseFallbackPars);
    }
    return mapTeeBox(existing, holeCount, courseFallbackPars);
  }

  const info = db
    .prepare(`
      INSERT INTO course_tee_boxes (course_id, name, course_rating, slope_rating, hole_pars)
      VALUES (@courseId, @name, @courseRating, @slopeRating, @holePars)
    `)
    .run({
      courseId,
      name: cleanName,
      courseRating,
      slopeRating,
      holePars: resolvedParsJson,
    });

  const inserted = db
    .prepare('SELECT * FROM course_tee_boxes WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as RawTeeBoxRow;
  return mapTeeBox(inserted, holeCount, courseFallbackPars);
}

export function upsertCourseTeeBox(
  courseId: number,
  payload: CourseTeeBoxPayload,
): { course: CourseTemplate; teeBox: CourseTeeBox } | { error: string; status: number } {
  const existingCourse = db
    .prepare('SELECT * FROM courses WHERE id = ?')
    .get(courseId) as RawCourseRow | undefined;
  if (!existingCourse) return { error: 'Course not found', status: 404 };

  if (payload.holePars && payload.holePars.length !== existingCourse.hole_count) {
    return {
      error: `Hole pars must contain exactly ${existingCourse.hole_count} entries for this course`,
      status: 400,
    };
  }

  const now = new Date().toISOString();
  const teeBox = db.transaction(() => {
    const saved = ensureCourseTeeBox(
      courseId,
      payload.name,
      payload.courseRating,
      payload.slopeRating,
      true,
      payload.holePars,
    );
    if (existingCourse.tee_name.trim().toLowerCase() === saved.name.trim().toLowerCase()) {
      db.prepare(
        'UPDATE courses SET tee_name = ?, course_rating = ?, slope_rating = ?, hole_pars = ?, updated_at = ? WHERE id = ?',
      ).run(
        saved.name,
        saved.courseRating,
        saved.slopeRating,
        JSON.stringify(saved.holePars),
        now,
        courseId,
      );
    } else {
      db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now, courseId);
    }
    return saved;
  })();

  const course = getCourseById(courseId);
  if (!course) return { error: 'Course not found', status: 404 };
  return { course, teeBox };
}

export function updateCourseTeeBox(
  courseId: number,
  teeBoxId: number,
  payload: CourseTeeBoxPayload,
): { course: CourseTemplate; teeBox: CourseTeeBox } | { error: string; status: number } {
  const existingCourse = db
    .prepare('SELECT * FROM courses WHERE id = ?')
    .get(courseId) as RawCourseRow | undefined;
  if (!existingCourse) return { error: 'Course not found', status: 404 };

  const existingTee = db
    .prepare('SELECT * FROM course_tee_boxes WHERE id = ? AND course_id = ?')
    .get(teeBoxId, courseId) as RawTeeBoxRow | undefined;
  if (!existingTee) return { error: 'Tee box not found', status: 404 };

  if (payload.holePars && payload.holePars.length !== existingCourse.hole_count) {
    return {
      error: `Hole pars must contain exactly ${existingCourse.hole_count} entries for this course`,
      status: 400,
    };
  }

  const cleanName = payload.name.trim().slice(0, 40) || 'White';
  const duplicate = db
    .prepare(
      'SELECT id FROM course_tee_boxes WHERE course_id = ? AND id != ? AND LOWER(TRIM(name)) = LOWER(TRIM(?))',
    )
    .get(courseId, teeBoxId, cleanName) as { id: number } | undefined;
  if (duplicate) {
    return { error: `A "${cleanName}" tee box already exists on this course`, status: 409 };
  }

  const courseHoleCount = existingCourse.hole_count === 9 ? 9 : 18;
  const fallbackPars = parseHoleParsJson(existingCourse.hole_pars, courseHoleCount);
  const nextHolePars = payload.holePars
    ? payload.holePars
    : parseHoleParsJson(existingTee.hole_pars, courseHoleCount, fallbackPars);
  const nextHoleParsJson = JSON.stringify(nextHolePars);

  const now = new Date().toISOString();
  const updatedTee = db.transaction(() => {
    db.prepare(`
      UPDATE course_tee_boxes
      SET name = @name, course_rating = @courseRating, slope_rating = @slopeRating, hole_pars = @holePars
      WHERE id = @id
    `).run({
      id: teeBoxId,
      name: cleanName,
      courseRating: payload.courseRating,
      slopeRating: payload.slopeRating,
      holePars: nextHoleParsJson,
    });

    if (existingCourse.tee_name.trim().toLowerCase() === existingTee.name.trim().toLowerCase()) {
      db.prepare(
        'UPDATE courses SET tee_name = ?, course_rating = ?, slope_rating = ?, hole_pars = ?, updated_at = ? WHERE id = ?',
      ).run(cleanName, payload.courseRating, payload.slopeRating, nextHoleParsJson, now, courseId);
    } else {
      db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now, courseId);
    }

    const row = db
      .prepare('SELECT * FROM course_tee_boxes WHERE id = ?')
      .get(teeBoxId) as RawTeeBoxRow;
    return mapTeeBox(row, courseHoleCount, fallbackPars);
  })();

  const course = getCourseById(courseId);
  if (!course) return { error: 'Course not found', status: 404 };
  return { course, teeBox: updatedTee };
}

export function deleteCourseTeeBox(
  courseId: number,
  teeBoxId: number,
): { course: CourseTemplate } | { error: string; status: number } {
  const existingCourse = db
    .prepare('SELECT * FROM courses WHERE id = ?')
    .get(courseId) as RawCourseRow | undefined;
  if (!existingCourse) return { error: 'Course not found', status: 404 };

  const teeRows = db
    .prepare('SELECT * FROM course_tee_boxes WHERE course_id = ?')
    .all(courseId) as RawTeeBoxRow[];
  const target = teeRows.find((r) => r.id === teeBoxId);
  if (!target) return { error: 'Tee box not found', status: 404 };
  if (teeRows.length <= 1) {
    return { error: 'A course must keep at least one tee box', status: 400 };
  }

  const now = new Date().toISOString();
  db.transaction(() => {
    db.prepare('DELETE FROM course_tee_boxes WHERE id = ?').run(teeBoxId);
    const remaining = db
      .prepare(
        'SELECT * FROM course_tee_boxes WHERE course_id = ? ORDER BY course_rating DESC, slope_rating DESC, name ASC',
      )
      .all(courseId) as RawTeeBoxRow[];
    const nextPrimary = remaining[0];
    if (
      nextPrimary &&
      existingCourse.tee_name.trim().toLowerCase() === target.name.trim().toLowerCase()
    ) {
      db.prepare(
        'UPDATE courses SET tee_name = ?, course_rating = ?, slope_rating = ?, hole_pars = ?, updated_at = ? WHERE id = ?',
      ).run(
        nextPrimary.name,
        nextPrimary.course_rating,
        nextPrimary.slope_rating,
        nextPrimary.hole_pars || existingCourse.hole_pars,
        now,
        courseId,
      );
    } else {
      db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now, courseId);
    }
  })();

  const course = getCourseById(courseId);
  if (!course) return { error: 'Course not found', status: 404 };
  return { course };
}

export function upsertCourse(payload: CourseTemplatePayload): CourseTemplate {
  const now = new Date().toISOString();
  const cleanName = payload.name.trim();
  const cleanTee = payload.teeName.trim() || 'White';
  const parsJson = JSON.stringify(payload.holePars);
  const nameKey = normalizeCourseNameKey(cleanName);

  const teeBoxesToSave: CourseTeeBoxPayload[] =
    payload.teeBoxes && payload.teeBoxes.length > 0
      ? payload.teeBoxes
      : [
          {
            name: cleanTee,
            courseRating: payload.courseRating,
            slopeRating: payload.slopeRating,
          },
        ];
  const primaryTee = teeBoxesToSave[0];

  const existingCourses = listCourses();
  const existing = existingCourses.find(
    (c) => normalizeCourseNameKey(c.name) === nameKey && c.holeCount === payload.holeCount,
  );

  if (existing) {
    db.transaction(() => {
      db.prepare(`
        UPDATE courses SET
          name = @name,
          tee_name = @teeName,
          course_rating = @courseRating,
          slope_rating = @slopeRating,
          hole_pars = @holePars,
          updated_at = @updatedAt
        WHERE id = @id
      `).run({
        id: existing.id,
        name: cleanName,
        teeName: primaryTee.name.trim() || cleanTee,
        courseRating: primaryTee.courseRating,
        slopeRating: primaryTee.slopeRating,
        holePars: parsJson,
        updatedAt: now,
      });

      for (const tb of teeBoxesToSave) {
        ensureCourseTeeBox(
          existing.id,
          tb.name,
          tb.courseRating,
          tb.slopeRating,
          true,
          tb.holePars ?? payload.holePars,
        );
      }
    })();

    return getCourseById(existing.id)!;
  }

  const courseId = db.transaction(() => {
    const info = db
      .prepare(`
        INSERT INTO courses (name, tee_name, hole_count, course_rating, slope_rating, hole_pars, updated_at)
        VALUES (@name, @teeName, @holeCount, @courseRating, @slopeRating, @holePars, @updatedAt)
      `)
      .run({
        name: cleanName,
        teeName: primaryTee.name.trim() || cleanTee,
        holeCount: payload.holeCount,
        courseRating: primaryTee.courseRating,
        slopeRating: primaryTee.slopeRating,
        holePars: parsJson,
        updatedAt: now,
      });
    const insertedId = Number(info.lastInsertRowid);
    for (const tb of teeBoxesToSave) {
      ensureCourseTeeBox(
        insertedId,
        tb.name,
        tb.courseRating,
        tb.slopeRating,
        true,
        tb.holePars ?? payload.holePars,
      );
    }
    return insertedId;
  })();

  return getCourseById(courseId)!;
}

function normalizeCourseRatingForHoleCount(
  courseRating: number,
  holeCount: HoleCount,
  coursePar?: number,
): number {
  const threshold = coursePar && coursePar > 0 ? coursePar + 12 : 48;
  if (holeCount === 9 && courseRating > threshold) {
    return Math.min(85, Math.max(25, Math.round(courseRating * 5) / 10));
  }
  return courseRating;
}

function resolveCourseForRound(
  input: GolfRoundPayload,
  holePars: Array<3 | 4 | 5>,
): CourseTemplate {
  const now = new Date().toISOString();
  const cleanName = input.courseName.trim();
  const cleanTee = input.teeName.trim() || 'White';
  const normalizedRoundRating = normalizeCourseRatingForHoleCount(
    input.courseRating,
    input.holeCount,
    input.coursePar,
  );

  let matchedCourse: CourseTemplate | null = null;

  if (typeof input.courseId === 'number' && Number.isInteger(input.courseId) && input.courseId > 0) {
    matchedCourse = getCourseById(input.courseId);
  }

  if (!matchedCourse) {
    const existingCourses = listCourses();
    matchedCourse = findMatchingCourse(cleanName, input.holeCount, existingCourses, cleanTee);
  }

  if (matchedCourse) {
    // Keep tee box rating aligned with the course's hole count (e.g. a 9H round on an 18H course)
    const teeRatingForCourse =
      matchedCourse.holeCount === 18 && input.holeCount === 9 && normalizedRoundRating <= 48
        ? Math.min(85, Math.max(25, Math.round(normalizedRoundRating * 20) / 10))
        : normalizeCourseRatingForHoleCount(normalizedRoundRating, matchedCourse.holeCount);
    ensureCourseTeeBox(
      matchedCourse.id,
      cleanTee,
      teeRatingForCourse,
      input.slopeRating,
      false,
      holePars.length === matchedCourse.holeCount ? holePars : matchedCourse.holePars,
    );
    db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now, matchedCourse.id);
    return getCourseById(matchedCourse.id)!;
  }

  return upsertCourse({
    name: cleanName,
    teeName: cleanTee,
    holeCount: input.holeCount,
    courseRating: normalizedRoundRating,
    slopeRating: input.slopeRating,
    holePars,
  });
}

export function deleteCourse(
  id: number,
  deleteAssociatedRounds = false,
  userId?: number,
): { deleted: boolean; deletedRoundsCount: number } {
  const tx = db.transaction((courseId: number, cascadeRounds: boolean, targetUserId?: number) => {
    const course = db
      .prepare('SELECT id, name, hole_count FROM courses WHERE id = ?')
      .get(courseId) as { id: number; name: string; hole_count: number } | undefined;

    if (!course) {
      return { deleted: false, deletedRoundsCount: 0 };
    }

    let deletedRoundsCount = 0;
    if (cascadeRounds) {
      if (typeof targetUserId === 'number' && Number.isInteger(targetUserId) && targetUserId > 0) {
        const roundDelInfo = db
          .prepare(
            `DELETE FROM rounds
             WHERE user_id = ?
               AND (
                 course_id = ?
                 OR (course_id IS NULL AND LOWER(TRIM(course_name)) = LOWER(TRIM(?)) AND hole_count = ?)
               )`,
          )
          .run(targetUserId, course.id, course.name, course.hole_count);
        deletedRoundsCount = roundDelInfo.changes;
      } else {
        const roundDelInfo = db
          .prepare(
            `DELETE FROM rounds
             WHERE course_id = ?
                OR (course_id IS NULL AND LOWER(TRIM(course_name)) = LOWER(TRIM(?)) AND hole_count = ?)`,
          )
          .run(course.id, course.name, course.hole_count);
        deletedRoundsCount = roundDelInfo.changes;
      }
    }

    const courseDelInfo = db.prepare('DELETE FROM courses WHERE id = ?').run(course.id);
    return {
      deleted: courseDelInfo.changes > 0,
      deletedRoundsCount,
    };
  });

  return tx(id, deleteAssociatedRounds, userId);
}

export function mergeDuplicateCourses(): {
  mergedGroups: number;
  removedCourses: number;
  updatedRounds: number;
} {
  const tx = db.transaction(() => {
    const rows = db.prepare('SELECT * FROM courses ORDER BY id ASC').all() as RawCourseRow[];
    if (rows.length < 2) {
      return { mergedGroups: 0, removedCourses: 0, updatedRounds: 0 };
    }

    const roundCounts = new Map<number, number>();
    const countRows = db
      .prepare('SELECT course_id, COUNT(*) as cnt FROM rounds WHERE course_id IS NOT NULL GROUP BY course_id')
      .all() as Array<{ course_id: number; cnt: number }>;
    for (const cr of countRows) {
      roundCounts.set(cr.course_id, cr.cnt);
    }

    const groups = new Map<string, RawCourseRow[]>();
    for (const row of rows) {
      const key = canonicalCourseNameKey(row.name) || normalizeCourseNameKey(row.name);
      if (!key || key === 'garmin imported course') continue;
      const list = groups.get(key);
      if (list) list.push(row);
      else groups.set(key, [row]);
    }

    let mergedGroups = 0;
    let removedCourses = 0;
    let updatedRounds = 0;

    for (const group of groups.values()) {
      if (group.length < 2) continue;
      mergedGroups += 1;

      const sorted = [...group].sort((a, b) => {
        if (a.hole_count !== b.hole_count) return b.hole_count - a.hole_count;
        const cntA = roundCounts.get(a.id) ?? 0;
        const cntB = roundCounts.get(b.id) ?? 0;
        if (cntA !== cntB) return cntB - cntA;
        return a.id - b.id;
      });

      const primary = sorted[0];
      const duplicates = sorted.slice(1);

      for (const dup of duplicates) {
        const dupTees = db
          .prepare('SELECT * FROM course_tee_boxes WHERE course_id = ?')
          .all(dup.id) as RawTeeBoxRow[];
        for (const dt of dupTees) {
          const dupPars =
            dup.hole_count === primary.hole_count
              ? parseHoleParsJson(dt.hole_pars, primary.hole_count)
              : undefined;
          ensureCourseTeeBox(primary.id, dt.name, dt.course_rating, dt.slope_rating, false, dupPars);
        }

        const res1 = db
          .prepare('UPDATE rounds SET course_id = ?, course_name = ? WHERE course_id = ?')
          .run(primary.id, primary.name, dup.id);
        const res2 = db
          .prepare(
            'UPDATE rounds SET course_id = ?, course_name = ? WHERE course_id IS NULL AND LOWER(TRIM(course_name)) = LOWER(TRIM(?))',
          )
          .run(primary.id, primary.name, dup.name);
        updatedRounds += res1.changes + res2.changes;

        const delRes = db.prepare('DELETE FROM courses WHERE id = ?').run(dup.id);
        removedCourses += delRes.changes;
      }
    }

    return { mergedGroups, removedCourses, updatedRounds };
  });

  return tx();
}

export function listRounds(userId?: number): GolfRound[] {
  const roundRows = (
    typeof userId === 'number' && Number.isInteger(userId) && userId > 0
      ? db
          .prepare('SELECT * FROM rounds WHERE user_id = ? ORDER BY played_at DESC, id DESC')
          .all(userId)
      : db.prepare('SELECT * FROM rounds ORDER BY played_at DESC, id DESC').all()
  ) as RawRoundRow[];

  if (roundRows.length === 0) return [];

  const holeRows = (
    typeof userId === 'number' && Number.isInteger(userId) && userId > 0
      ? db
          .prepare(
            `SELECT h.* FROM holes h
             JOIN rounds r ON r.id = h.round_id
             WHERE r.user_id = ?
             ORDER BY h.round_id ASC, h.hole_number ASC`,
          )
          .all(userId)
      : db.prepare('SELECT * FROM holes ORDER BY round_id ASC, hole_number ASC').all()
  ) as RawHoleRow[];

  const holesByRound = new Map<number, HoleRecord[]>();
  for (const hr of holeRows) {
    const existing = holesByRound.get(hr.round_id);
    const mapped = mapHole(hr);
    if (existing) {
      existing.push(mapped);
    } else {
      holesByRound.set(hr.round_id, [mapped]);
    }
  }

  return roundRows.map((row) => mapRound(row, holesByRound.get(row.id) ?? []));
}

export function getRoundById(id: number): GolfRound | null {
  const row = db.prepare('SELECT * FROM rounds WHERE id = ?').get(id) as RawRoundRow | undefined;
  if (!row) return null;
  const holes = (
    db
      .prepare('SELECT * FROM holes WHERE round_id = ? ORDER BY hole_number ASC')
      .all(id) as RawHoleRow[]
  ).map(mapHole);
  return mapRound(row, holes);
}

function defaultHolePars(count: HoleCount): Array<3 | 4 | 5> {
  const eighteen: Array<3 | 4 | 5> = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5];
  return count === 9 ? eighteen.slice(0, 9) : eighteen;
}

export function createRound(payload: GolfRoundPayload): GolfRound {
  const insertTx = db.transaction((input: GolfRoundPayload): number => {
    const now = new Date().toISOString();
    const holePars: Array<3 | 4 | 5> =
      input.entryMode === 'detailed' && input.holes.length === input.holeCount
        ? input.holes.map((h) => h.par)
        : defaultHolePars(input.holeCount);

    const course = resolveCourseForRound(input, holePars);
    const targetUserId = resolveValidUserId(input.userId);

    const roundInfo = db
      .prepare(`
        INSERT INTO rounds (
          user_id, course_id, course_name, tee_name, played_at, hole_count,
          course_rating, slope_rating, course_par, entry_mode,
          total_score, total_putts, total_penalties,
          fairways_hit, fairways_possible, greens_hit, notes, created_at
        ) VALUES (
          @userId, @courseId, @courseName, @teeName, @playedAt, @holeCount,
          @courseRating, @slopeRating, @coursePar, @entryMode,
          @totalScore, @totalPutts, @totalPenalties,
          @fairwaysHit, @fairwaysPossible, @greensHit, @notes, @createdAt
        )
      `)
      .run({
        userId: targetUserId,
        courseId: course.id,
        courseName: course.name,
        teeName: input.teeName.trim() || course.teeName || 'White',
        playedAt: input.playedAt,
        holeCount: input.holeCount,
        courseRating: normalizeCourseRatingForHoleCount(
          input.courseRating,
          input.holeCount,
          input.coursePar,
        ),
        slopeRating: input.slopeRating,
        coursePar: input.coursePar,
        entryMode: input.entryMode,
        totalScore: input.totalScore,
        totalPutts: input.totalPutts,
        totalPenalties: input.totalPenalties,
        fairwaysHit: input.fairwaysHit,
        fairwaysPossible: input.fairwaysPossible,
        greensHit: input.greensHit,
        notes: input.notes.trim(),
        createdAt: now,
      });

    const roundId = Number(roundInfo.lastInsertRowid);

    if (input.entryMode === 'detailed' && input.holes.length > 0) {
      const insertHole = db.prepare(`
        INSERT INTO holes (round_id, hole_number, par, strokes, putts, penalties, fairway, gir)
        VALUES (@roundId, @holeNumber, @par, @strokes, @putts, @penalties, @fairway, @gir)
      `);
      for (const h of input.holes) {
        insertHole.run({
          roundId,
          holeNumber: h.holeNumber,
          par: h.par,
          strokes: h.strokes,
          putts: h.putts,
          penalties: h.penalties,
          fairway: h.par === 3 ? 'na' : h.fairway,
          gir: h.gir ? 1 : 0,
        });
      }
    }

    return roundId;
  });

  const roundId = insertTx(payload);
  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seed_done', '1')`).run();
  const created = getRoundById(roundId);
  if (!created) {
    throw new Error('Failed to retrieve created round');
  }
  return created;
}

export function updateRound(id: number, payload: GolfRoundPayload): GolfRound | null {
  const existing = db.prepare('SELECT id FROM rounds WHERE id = ?').get(id);
  if (!existing) return null;

  const updateTx = db.transaction((roundId: number, input: GolfRoundPayload) => {
    const holePars: Array<3 | 4 | 5> =
      input.entryMode === 'detailed' && input.holes.length === input.holeCount
        ? input.holes.map((h) => h.par)
        : defaultHolePars(input.holeCount);

    const course = resolveCourseForRound(input, holePars);

    db.prepare(`
      UPDATE rounds SET
        course_id = @courseId,
        course_name = @courseName,
        tee_name = @teeName,
        played_at = @playedAt,
        hole_count = @holeCount,
        course_rating = @courseRating,
        slope_rating = @slopeRating,
        course_par = @coursePar,
        entry_mode = @entryMode,
        total_score = @totalScore,
        total_putts = @totalPutts,
        total_penalties = @totalPenalties,
        fairways_hit = @fairwaysHit,
        fairways_possible = @fairwaysPossible,
        greens_hit = @greensHit,
        notes = @notes
      WHERE id = @id
    `).run({
      id: roundId,
      courseId: course.id,
      courseName: course.name,
      teeName: input.teeName.trim() || course.teeName || 'White',
      playedAt: input.playedAt,
      holeCount: input.holeCount,
      courseRating: normalizeCourseRatingForHoleCount(
        input.courseRating,
        input.holeCount,
        input.coursePar,
      ),
      slopeRating: input.slopeRating,
      coursePar: input.coursePar,
      entryMode: input.entryMode,
      totalScore: input.totalScore,
      totalPutts: input.totalPutts,
      totalPenalties: input.totalPenalties,
      fairwaysHit: input.fairwaysHit,
      fairwaysPossible: input.fairwaysPossible,
      greensHit: input.greensHit,
      notes: input.notes.trim(),
    });

    db.prepare('DELETE FROM holes WHERE round_id = ?').run(roundId);

    if (input.entryMode === 'detailed' && input.holes.length > 0) {
      const insertHole = db.prepare(`
        INSERT INTO holes (round_id, hole_number, par, strokes, putts, penalties, fairway, gir)
        VALUES (@roundId, @holeNumber, @par, @strokes, @putts, @penalties, @fairway, @gir)
      `);
      for (const h of input.holes) {
        insertHole.run({
          roundId,
          holeNumber: h.holeNumber,
          par: h.par,
          strokes: h.strokes,
          putts: h.putts,
          penalties: h.penalties,
          fairway: h.par === 3 ? 'na' : h.fairway,
          gir: h.gir ? 1 : 0,
        });
      }
    }
  });

  updateTx(id, payload);
  return getRoundById(id);
}

export function deleteRound(id: number): boolean {
  const info = db.prepare('DELETE FROM rounds WHERE id = ?').run(id);
  return info.changes > 0;
}

export function deleteRoundsByIds(ids: number[], userId?: number): number {
  const uniqueIds = Array.from(
    new Set(ids.filter((id) => Number.isInteger(id) && id > 0)),
  );
  if (uniqueIds.length === 0) return 0;

  return db.transaction(() => {
    let deletedCount = 0;
    const hasUserScope =
      typeof userId === 'number' && Number.isInteger(userId) && userId > 0;
    const stmt = hasUserScope
      ? db.prepare('DELETE FROM rounds WHERE id = ? AND user_id = ?')
      : db.prepare('DELETE FROM rounds WHERE id = ?');

    for (const id of uniqueIds) {
      const info = hasUserScope ? stmt.run(id, userId) : stmt.run(id);
      deletedCount += info.changes;
    }
    return deletedCount;
  })();
}

export function clearAllRounds(userId?: number): void {
  db.transaction(() => {
    if (typeof userId === 'number' && Number.isInteger(userId) && userId > 0) {
      db.prepare('DELETE FROM rounds WHERE user_id = ?').run(userId);
    } else {
      db.prepare('DELETE FROM holes').run();
      db.prepare('DELETE FROM rounds').run();
    }
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seed_done', '1')`).run();
  })();
}

export function clearAllCoursesAndRounds(): {
  deletedCoursesCount: number;
  deletedRoundsCount: number;
} {
  return db.transaction(() => {
    db.prepare('DELETE FROM holes').run();
    const roundsInfo = db.prepare('DELETE FROM rounds').run();
    const coursesInfo = db.prepare('DELETE FROM courses').run();
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seed_done', '1')`).run();
    return {
      deletedCoursesCount: coursesInfo.changes,
      deletedRoundsCount: roundsInfo.changes,
    };
  })();
}

function buildSeedHoles(
  pars: Array<3 | 4 | 5>,
  specs: Array<{ strokesDelta: number; putts: number; penalties: number; fairway: FairwayResult; gir: boolean }>,
): HoleRecord[] {
  return pars.map((par, index) => {
    const spec = specs[index];
    const strokes = Math.max(1, par + spec.strokesDelta);
    const penalties = Math.min(spec.penalties, Math.max(0, strokes - 1));
    const putts = Math.min(spec.putts, Math.max(0, strokes - penalties));
    return {
      holeNumber: index + 1,
      par,
      strokes,
      putts,
      penalties,
      fairway: par === 3 ? 'na' : spec.fairway,
      gir: spec.gir,
    };
  });
}

export function seedSampleSeason(force = false, userId?: number): GolfRound[] {
  const targetUserId = resolveValidUserId(userId);
  const seededFlag = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'initial_seed_done'`)
    .get() as { value: string } | undefined;

  const existingCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM rounds').get() as { cnt: number }
  ).cnt;

  if (!force && (seededFlag?.value === '1' || existingCount > 0)) {
    return listRounds(targetUserId);
  }

  db.transaction(() => {
    db.prepare('DELETE FROM rounds WHERE user_id = ?').run(targetUserId);
  })();

  const pebblePars: Array<3 | 4 | 5> = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 5, 3, 4, 4, 4, 3, 4, 5]; // Par 72
  const oakmontPars: Array<3 | 4 | 5> = [4, 4, 3, 4, 5, 4, 3, 4, 4, 4, 5, 3, 4, 4, 3, 4, 4, 5]; // Par 71
  const harborPars: Array<3 | 4 | 5> = [4, 3, 4, 5, 4, 3, 4, 4, 5]; // Par 36

  const sampleDefs: Array<{
    courseName: string;
    teeName: string;
    playedAt: string;
    holeCount: HoleCount;
    courseRating: number;
    slopeRating: number;
    pars: Array<3 | 4 | 5>;
    notes: string;
    specs: Array<{ strokesDelta: number; putts: number; penalties: number; fairway: FairwayResult; gir: boolean }>;
  }> = [
    {
      courseName: 'Pebble Ridge Municipal',
      teeName: 'White',
      playedAt: '2026-09-12',
      holeCount: 18,
      courseRating: 70.4,
      slopeRating: 124,
      pars: pebblePars,
      notes: 'Early fall opener — two tee shots found lateral hazards on the back nine.',
      specs: [
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 2, putts: 3, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 1, putts: 3, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
      ],
    },
    {
      courseName: 'Oakmont Pines',
      teeName: 'Blue',
      playedAt: '2026-09-20',
      holeCount: 18,
      courseRating: 71.8,
      slopeRating: 131,
      pars: oakmontPars,
      notes: 'Tight tree-lined fairways; focused on keeping driver in play.',
      specs: [
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 2, putts: 3, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
      ],
    },
    {
      courseName: 'Harbor Links Executive',
      teeName: 'White',
      playedAt: '2026-10-03',
      holeCount: 9,
      courseRating: 35.1,
      slopeRating: 116,
      pars: harborPars,
      notes: 'Quick 9-hole twilight loop working on wedge distances.',
      specs: [
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
      ],
    },
    {
      courseName: 'Pebble Ridge Municipal',
      teeName: 'White',
      playedAt: '2026-10-11',
      holeCount: 18,
      courseRating: 70.4,
      slopeRating: 124,
      pars: pebblePars,
      notes: 'Switched to 3-wood on narrow par 4s; cut penalties in half.',
      specs: [
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: -1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
      ],
    },
    {
      courseName: 'Oakmont Pines',
      teeName: 'Blue',
      playedAt: '2026-10-24',
      holeCount: 18,
      courseRating: 71.8,
      slopeRating: 131,
      pars: oakmontPars,
      notes: 'Solid iron contact; scrambling kept doubles off the card.',
      specs: [
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 0, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: -1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
      ],
    },
    {
      courseName: 'Harbor Links Executive',
      teeName: 'White',
      playedAt: '2026-11-02',
      holeCount: 9,
      courseRating: 35.1,
      slopeRating: 116,
      pars: harborPars,
      notes: 'First penalty-free round of the autumn stretch.',
      specs: [
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: -1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 2, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
      ],
    },
    {
      courseName: 'Pebble Ridge Municipal',
      teeName: 'White',
      playedAt: '2026-11-14',
      holeCount: 18,
      courseRating: 70.4,
      slopeRating: 124,
      pars: pebblePars,
      notes: 'Lag putting dialed in; only one penalty stroke all day.',
      specs: [
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 0, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 2, putts: 2, penalties: 1, fairway: 'right', gir: false },
        { strokesDelta: -1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'hit', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 0, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: true },
      ],
    },
    {
      courseName: 'Oakmont Pines',
      teeName: 'Blue',
      playedAt: '2026-11-24',
      holeCount: 18,
      courseRating: 71.8,
      slopeRating: 131,
      pars: oakmontPars,
      notes: 'Personal best 80 with zero penalties and 10 greens in regulation.',
      specs: [
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'na', gir: true },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: -1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 0, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 0, putts: 1, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'right', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'na', gir: false },
        { strokesDelta: 1, putts: 2, penalties: 0, fairway: 'hit', gir: true },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'left', gir: false },
        { strokesDelta: 1, putts: 1, penalties: 0, fairway: 'hit', gir: true },
      ],
    },
  ];

  for (const def of sampleDefs) {
    const holes = buildSeedHoles(def.pars, def.specs);
    const coursePar = def.pars.reduce((acc, p) => acc + p, 0);
    const totalScore = holes.reduce((acc, h) => acc + h.strokes, 0);
    const totalPutts = holes.reduce((acc, h) => acc + h.putts, 0);
    const totalPenalties = holes.reduce((acc, h) => acc + h.penalties, 0);
    const fairwaysPossible = holes.filter((h) => h.par !== 3).length;
    const fairwaysHit = holes.filter((h) => h.par !== 3 && h.fairway === 'hit').length;
    const greensHit = holes.filter((h) => h.gir).length;

    createRound({
      userId: targetUserId,
      courseName: def.courseName,
      teeName: def.teeName,
      playedAt: def.playedAt,
      holeCount: def.holeCount,
      courseRating: def.courseRating,
      slopeRating: def.slopeRating,
      coursePar,
      entryMode: 'detailed',
      totalScore,
      totalPutts,
      totalPenalties,
      fairwaysHit,
      fairwaysPossible,
      greensHit,
      notes: def.notes,
      holes,
    });
  }

  db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seed_done', '1')`).run();
  return listRounds(targetUserId);
}
