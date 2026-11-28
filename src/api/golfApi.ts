import type {
  CourseTemplate,
  CourseTemplatePayload,
  GolfRound,
  GolfRoundPayload,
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

export async function fetchRounds(): Promise<GolfRound[]> {
  const data = await handleResponse<{ rounds: GolfRound[] }>(await fetch('/api/rounds'));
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

export async function clearRoundsApi(): Promise<void> {
  await handleResponse<{ cleared: boolean }>(
    await fetch('/api/rounds', { method: 'DELETE' }),
  );
}

export async function seedSeasonApi(): Promise<{ rounds: GolfRound[]; courses: CourseTemplate[] }> {
  return handleResponse<{ rounds: GolfRound[]; courses: CourseTemplate[] }>(
    await fetch('/api/seed', { method: 'POST' }),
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

export async function deleteCourseApi(
  id: number,
  deleteRounds = true,
): Promise<{ deletedRoundsCount: number }> {
  return handleResponse<{ deleted: boolean; deletedRoundsCount: number }>(
    await fetch(`/api/courses/${id}?deleteRounds=${deleteRounds ? 'true' : 'false'}`, {
      method: 'DELETE',
    }),
  );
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

export async function importRoundsBatchApi(rounds: GolfRoundPayload[]): Promise<GolfRound[]> {
  const data = await handleResponse<{ rounds: GolfRound[] }>(
    await fetch('/api/import/rounds', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rounds }),
    }),
  );
  return data.rounds;
}
