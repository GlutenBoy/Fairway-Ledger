export type FairwayResult = 'hit' | 'left' | 'right' | 'na';

export type EntryMode = 'detailed' | 'summary';

export type HoleCount = 9 | 18;

export interface HoleRecord {
  id?: number;
  roundId?: number;
  holeNumber: number;
  par: 3 | 4 | 5;
  strokes: number;
  putts: number;
  penalties: number;
  fairway: FairwayResult;
  gir: boolean;
}

export interface UserProfile {
  id: number;
  name: string;
  roundCount: number;
  createdAt: string;
}

export interface GolfRound {
  id: number;
  userId: number;
  courseId: number | null;
  courseName: string;
  teeName: string;
  playedAt: string;
  holeCount: HoleCount;
  courseRating: number;
  slopeRating: number;
  coursePar: number;
  entryMode: EntryMode;
  totalScore: number;
  totalPutts: number | null;
  totalPenalties: number;
  fairwaysHit: number | null;
  fairwaysPossible: number | null;
  greensHit: number | null;
  notes: string;
  createdAt: string;
  holes: HoleRecord[];
}

export interface GolfRoundPayload {
  userId?: number;
  courseId?: number | null;
  courseName: string;
  teeName: string;
  playedAt: string;
  holeCount: HoleCount;
  courseRating: number;
  slopeRating: number;
  coursePar: number;
  entryMode: EntryMode;
  totalScore: number;
  totalPutts: number | null;
  totalPenalties: number;
  fairwaysHit: number | null;
  fairwaysPossible: number | null;
  greensHit: number | null;
  notes: string;
  holes: HoleRecord[];
}

export interface CourseTeeBox {
  id: number;
  courseId: number;
  name: string;
  courseRating: number;
  slopeRating: number;
  holePars: Array<3 | 4 | 5>;
}

export interface CourseTeeBoxPayload {
  name: string;
  courseRating: number;
  slopeRating: number;
  holePars?: Array<3 | 4 | 5>;
}

export interface CourseTemplate {
  id: number;
  name: string;
  teeName: string;
  holeCount: HoleCount;
  courseRating: number;
  slopeRating: number;
  holePars: Array<3 | 4 | 5>;
  teeBoxes: CourseTeeBox[];
  updatedAt: string;
}

export interface CourseTemplatePayload {
  name: string;
  teeName: string;
  holeCount: HoleCount;
  courseRating: number;
  slopeRating: number;
  holePars: Array<3 | 4 | 5>;
  teeBoxes?: CourseTeeBoxPayload[];
}

export interface ScannedScorecardPlayer {
  name: string;
  totalScore: number;
  holes: HoleRecord[];
  uncertainHoles: number[];
  hasPutts: boolean;
  hasPenalties: boolean;
  hasFairways: boolean;
}

export interface ScannedScorecardResult {
  courseName: string | null;
  teeName: string | null;
  playedAt: string | null;
  holeCount: HoleCount;
  courseRating: number | null;
  slopeRating: number | null;
  holePars: Array<3 | 4 | 5>;
  matchedCourseId: number | null;
  matchedTeeName: string | null;
  players: ScannedScorecardPlayer[];
  notes: string | null;
}
