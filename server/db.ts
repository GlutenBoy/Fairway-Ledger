import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import type {
  CourseTemplate,
  CourseTemplatePayload,
  FairwayResult,
  GolfRound,
  GolfRoundPayload,
  HoleCount,
  HoleRecord,
} from '../src/types/golf.ts';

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

interface RawRoundRow {
  id: number;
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

function mapCourse(row: RawCourseRow): CourseTemplate {
  let parsedPars: Array<3 | 4 | 5> = [];
  try {
    const raw = JSON.parse(row.hole_pars) as unknown;
    if (Array.isArray(raw)) {
      parsedPars = raw.map((val) => (val === 3 || val === 5 ? val : 4));
    }
  } catch {
    parsedPars = Array.from({ length: row.hole_count }, () => 4);
  }
  return {
    id: row.id,
    name: row.name,
    teeName: row.tee_name,
    holeCount: row.hole_count === 9 ? 9 : 18,
    courseRating: row.course_rating,
    slopeRating: row.slope_rating,
    holePars: parsedPars,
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

export function listCourses(): CourseTemplate[] {
  const rows = db
    .prepare('SELECT * FROM courses ORDER BY updated_at DESC, name ASC')
    .all() as RawCourseRow[];
  return rows.map(mapCourse);
}

export function upsertCourse(payload: CourseTemplatePayload): CourseTemplate {
  const now = new Date().toISOString();
  const cleanName = payload.name.trim();
  const cleanTee = payload.teeName.trim() || 'White';
  const parsJson = JSON.stringify(payload.holePars);

  const existing = db
    .prepare(
      'SELECT * FROM courses WHERE LOWER(TRIM(name)) = LOWER(?) AND LOWER(TRIM(tee_name)) = LOWER(?) AND hole_count = ? LIMIT 1',
    )
    .get(cleanName, cleanTee, payload.holeCount) as RawCourseRow | undefined;

  if (existing) {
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
      teeName: cleanTee,
      courseRating: payload.courseRating,
      slopeRating: payload.slopeRating,
      holePars: parsJson,
      updatedAt: now,
    });

    const updatedRow = db
      .prepare('SELECT * FROM courses WHERE id = ?')
      .get(existing.id) as RawCourseRow;
    return mapCourse(updatedRow);
  }

  const info = db.prepare(`
    INSERT INTO courses (name, tee_name, hole_count, course_rating, slope_rating, hole_pars, updated_at)
    VALUES (@name, @teeName, @holeCount, @courseRating, @slopeRating, @holePars, @updatedAt)
  `).run({
    name: cleanName,
    teeName: cleanTee,
    holeCount: payload.holeCount,
    courseRating: payload.courseRating,
    slopeRating: payload.slopeRating,
    holePars: parsJson,
    updatedAt: now,
  });

  const row = db
    .prepare('SELECT * FROM courses WHERE id = ?')
    .get(Number(info.lastInsertRowid)) as RawCourseRow;
  return mapCourse(row);
}

function resolveCourseForRound(
  input: GolfRoundPayload,
  holePars: Array<3 | 4 | 5>,
): CourseTemplate {
  const now = new Date().toISOString();
  const cleanName = input.courseName.trim();
  const cleanTee = input.teeName.trim() || 'White';

  let matched: RawCourseRow | undefined;

  if (typeof input.courseId === 'number' && Number.isInteger(input.courseId) && input.courseId > 0) {
    matched = db.prepare('SELECT * FROM courses WHERE id = ?').get(input.courseId) as RawCourseRow | undefined;
  }

  if (!matched) {
    matched = db
      .prepare(
        'SELECT * FROM courses WHERE LOWER(TRIM(name)) = LOWER(?) AND LOWER(TRIM(tee_name)) = LOWER(?) AND hole_count = ? LIMIT 1',
      )
      .get(cleanName, cleanTee, input.holeCount) as RawCourseRow | undefined;
  }

  if (!matched) {
    matched = db
      .prepare(
        'SELECT * FROM courses WHERE LOWER(TRIM(name)) = LOWER(?) AND hole_count = ? ORDER BY updated_at DESC LIMIT 1',
      )
      .get(cleanName, input.holeCount) as RawCourseRow | undefined;
  }

  if (matched) {
    db.prepare('UPDATE courses SET updated_at = ? WHERE id = ?').run(now, matched.id);
    const refreshed = db.prepare('SELECT * FROM courses WHERE id = ?').get(matched.id) as RawCourseRow;
    return mapCourse(refreshed);
  }

  return upsertCourse({
    name: cleanName,
    teeName: cleanTee,
    holeCount: input.holeCount,
    courseRating: input.courseRating,
    slopeRating: input.slopeRating,
    holePars,
  });
}

export function deleteCourse(
  id: number,
  deleteAssociatedRounds = false,
): { deleted: boolean; deletedRoundsCount: number } {
  const tx = db.transaction((courseId: number, cascadeRounds: boolean) => {
    const course = db
      .prepare('SELECT id, name, hole_count FROM courses WHERE id = ?')
      .get(courseId) as { id: number; name: string; hole_count: number } | undefined;

    if (!course) {
      return { deleted: false, deletedRoundsCount: 0 };
    }

    let deletedRoundsCount = 0;
    if (cascadeRounds) {
      const roundDelInfo = db
        .prepare(
          `DELETE FROM rounds
           WHERE course_id = ?
              OR (course_id IS NULL AND LOWER(TRIM(course_name)) = LOWER(TRIM(?)) AND hole_count = ?)`,
        )
        .run(course.id, course.name, course.hole_count);
      deletedRoundsCount = roundDelInfo.changes;
    }

    const courseDelInfo = db.prepare('DELETE FROM courses WHERE id = ?').run(course.id);
    return {
      deleted: courseDelInfo.changes > 0,
      deletedRoundsCount,
    };
  });

  return tx(id, deleteAssociatedRounds);
}

export function listRounds(): GolfRound[] {
  const roundRows = db
    .prepare('SELECT * FROM rounds ORDER BY played_at DESC, id DESC')
    .all() as RawRoundRow[];

  if (roundRows.length === 0) return [];

  const holeRows = db
    .prepare('SELECT * FROM holes ORDER BY round_id ASC, hole_number ASC')
    .all() as RawHoleRow[];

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

    const roundInfo = db
      .prepare(`
        INSERT INTO rounds (
          course_id, course_name, tee_name, played_at, hole_count,
          course_rating, slope_rating, course_par, entry_mode,
          total_score, total_putts, total_penalties,
          fairways_hit, fairways_possible, greens_hit, notes, created_at
        ) VALUES (
          @courseId, @courseName, @teeName, @playedAt, @holeCount,
          @courseRating, @slopeRating, @coursePar, @entryMode,
          @totalScore, @totalPutts, @totalPenalties,
          @fairwaysHit, @fairwaysPossible, @greensHit, @notes, @createdAt
        )
      `)
      .run({
        courseId: course.id,
        courseName: course.name,
        teeName: input.teeName.trim() || course.teeName || 'White',
        playedAt: input.playedAt,
        holeCount: input.holeCount,
        courseRating: input.courseRating,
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
      courseRating: input.courseRating,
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

export function clearAllRounds(): void {
  db.transaction(() => {
    db.prepare('DELETE FROM holes').run();
    db.prepare('DELETE FROM rounds').run();
    db.prepare(`INSERT OR REPLACE INTO app_meta (key, value) VALUES ('initial_seed_done', '1')`).run();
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

export function seedSampleSeason(force = false): GolfRound[] {
  const seededFlag = db
    .prepare(`SELECT value FROM app_meta WHERE key = 'initial_seed_done'`)
    .get() as { value: string } | undefined;

  const existingCount = (
    db.prepare('SELECT COUNT(*) as cnt FROM rounds').get() as { cnt: number }
  ).cnt;

  if (!force && (seededFlag?.value === '1' || existingCount > 0)) {
    return listRounds();
  }

  db.transaction(() => {
    db.prepare('DELETE FROM holes').run();
    db.prepare('DELETE FROM rounds').run();
    db.prepare('DELETE FROM courses').run();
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
  return listRounds();
}
