import type {
  CourseTeeBox,
  CourseTeeBoxPayload,
  CourseTemplate,
  CourseTemplatePayload,
  GolfRound,
  GolfRoundPayload,
  ScannedScorecardResult,
  UserProfile,
} from '../types/golf.ts';

async function handleResponse<T>(res: Response): Promise<T> {
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new Error(res.statusText || 'Unexpected server response');
    }
  }
  if (!res.ok) {
    const msg = typeof data.error === 'string' ? data.error : `Request failed (${res.status})`;
    throw new Error(msg);
  }
  return data as T;
}

export async function fetchUsers(): Promise<UserProfile[]> {
  const data = await handleResponse<{ users: UserProfile[] }>(await fetch('/api/users'));
  return data.users;
}

export async function createUserApi(name: string): Promise<UserProfile> {
  const data = await handleResponse<{ user: UserProfile }>(
    await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  );
  return data.user;
}

export async function renameUserApi(id: number, name: string): Promise<UserProfile> {
  const data = await handleResponse<{ user: UserProfile }>(
    await fetch(`/api/users/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),
  );
  return data.user;
}

export async function deleteUserApi(
  id: number,
): Promise<{ deleted: boolean; deletedRoundsCount: number }> {
  return handleResponse<{ deleted: boolean; deletedRoundsCount: number }>(
    await fetch(`/api/users/${id}`, { method: 'DELETE' }),
  );
}

export async function fetchRounds(userId?: number): Promise<GolfRound[]> {
  const qs = typeof userId === 'number' ? `?userId=${encodeURIComponent(userId)}` : '';
  const data = await handleResponse<{ rounds: GolfRound[] }>(await fetch(`/api/rounds${qs}`));
  return data.rounds;
}

export async function createRoundApi(payload: GolfRoundPayload): Promise<GolfRound> {
  const data = await handleResponse<{ round: GolfRound }>(
    await fetch('/api/rounds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
  return data.round;
}

export async function updateRoundApi(id: number, payload: GolfRoundPayload): Promise<GolfRound> {
  const data = await handleResponse<{ round: GolfRound }>(
    await fetch(`/api/rounds/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
  return data.round;
}

export async function deleteRoundApi(id: number): Promise<void> {
  await handleResponse<{ deleted: boolean }>(
    await fetch(`/api/rounds/${id}`, { method: 'DELETE' }),
  );
}

export async function deleteRoundsBatchApi(
  ids: number[],
  userId?: number,
): Promise<{ deleted: boolean; deletedCount: number }> {
  return handleResponse<{ deleted: boolean; deletedCount: number }>(
    await fetch('/api/rounds/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(
        typeof userId === 'number' ? { ids, userId } : { ids },
      ),
    }),
  );
}

export async function clearRoundsApi(userId?: number): Promise<void> {
  const qs = typeof userId === 'number' ? `?userId=${encodeURIComponent(userId)}` : '';
  await handleResponse<{ cleared: boolean }>(
    await fetch(`/api/rounds${qs}`, { method: 'DELETE' }),
  );
}

export async function seedSeasonApi(
  userId?: number,
): Promise<{ rounds: GolfRound[]; courses: CourseTemplate[] }> {
  return handleResponse<{ rounds: GolfRound[]; courses: CourseTemplate[] }>(
    await fetch('/api/seed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(typeof userId === 'number' ? { userId } : {}),
    }),
  );
}

export async function fetchCourses(): Promise<CourseTemplate[]> {
  const data = await handleResponse<{ courses: CourseTemplate[] }>(await fetch('/api/courses'));
  return data.courses;
}

export async function saveCourseApi(payload: CourseTemplatePayload): Promise<CourseTemplate> {
  const data = await handleResponse<{ course: CourseTemplate }>(
    await fetch('/api/courses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
  return data.course;
}

export async function addCourseTeeBoxApi(
  courseId: number,
  payload: CourseTeeBoxPayload,
): Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }> {
  return handleResponse<{ course: CourseTemplate; teeBox: CourseTeeBox }>(
    await fetch(`/api/courses/${courseId}/tee-boxes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
}

export async function updateCourseTeeBoxApi(
  courseId: number,
  teeBoxId: number,
  payload: CourseTeeBoxPayload,
): Promise<{ course: CourseTemplate; teeBox: CourseTeeBox }> {
  return handleResponse<{ course: CourseTemplate; teeBox: CourseTeeBox }>(
    await fetch(`/api/courses/${courseId}/tee-boxes/${teeBoxId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  );
}

export async function deleteCourseTeeBoxApi(
  courseId: number,
  teeBoxId: number,
): Promise<CourseTemplate> {
  const data = await handleResponse<{ course: CourseTemplate }>(
    await fetch(`/api/courses/${courseId}/tee-boxes/${teeBoxId}`, {
      method: 'DELETE',
    }),
  );
  return data.course;
}

export async function deleteCourseApi(
  id: number,
  deleteRounds = true,
  userId?: number,
): Promise<{ deletedRoundsCount: number }> {
  const params = new URLSearchParams({ deleteRounds: deleteRounds ? 'true' : 'false' });
  if (typeof userId === 'number') {
    params.set('userId', String(userId));
  }
  return handleResponse<{ deleted: boolean; deletedRoundsCount: number }>(
    await fetch(`/api/courses/${id}?${params.toString()}`, {
      method: 'DELETE',
    }),
  );
}

export async function mergeDuplicateCoursesApi(userId?: number): Promise<{
  mergedGroups: number;
  removedCourses: number;
  updatedRounds: number;
  courses: CourseTemplate[];
  rounds: GolfRound[];
}> {
  return handleResponse<{
    mergedGroups: number;
    removedCourses: number;
    updatedRounds: number;
    courses: CourseTemplate[];
    rounds: GolfRound[];
  }>(
    await fetch('/api/courses/merge-duplicates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(typeof userId === 'number' ? { userId } : {}),
    }),
  );
}

export async function clearCoursesApi(): Promise<{
  deletedCoursesCount: number;
  deletedRoundsCount: number;
}> {
  return handleResponse<{
    deleted: boolean;
    deletedCoursesCount: number;
    deletedRoundsCount: number;
  }>(await fetch('/api/courses', { method: 'DELETE' }));
}

export interface GarminUrlFetchResult {
  ok: boolean;
  requiresAuth?: boolean;
  scorecardId: string;
  rawData?: unknown;
  message?: string;
}

export async function fetchGarminUrlApi(url: string): Promise<GarminUrlFetchResult> {
  return handleResponse<GarminUrlFetchResult>(
    await fetch('/api/import/garmin-url', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    }),
  );
}

export async function importRoundsBatchApi(
  rounds: GolfRoundPayload[],
  onProgress?: (importedSoFar: number, total: number) => void,
  userId?: number,
): Promise<GolfRound[]> {
  const chunkSize = 50;
  const imported: GolfRound[] = [];

  for (let i = 0; i < rounds.length; i += chunkSize) {
    const chunk = rounds.slice(i, i + chunkSize);
    const data = await handleResponse<{ rounds: GolfRound[] }>(
      await fetch('/api/import/rounds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          typeof userId === 'number' ? { userId, rounds: chunk } : { rounds: chunk },
        ),
      }),
    );
    imported.push(...data.rounds);
    onProgress?.(imported.length, rounds.length);
  }

  return imported;
}

export async function scanScorecardPhotosApi(
  images: Array<{ imageBase64: string; mimeType: string }>,
  signal?: AbortSignal,
): Promise<ScannedScorecardResult> {
  const data = await handleResponse<{ scan: ScannedScorecardResult }>(
    await fetch('/api/scorecards/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images }),
      signal,
    }),
  );
  return data.scan;
}

export async function scanScorecardPhotoApi(
  imageBase64: string,
  mimeType: string,
  signal?: AbortSignal,
): Promise<ScannedScorecardResult> {
  return scanScorecardPhotosApi([{ imageBase64, mimeType }], signal);
}

