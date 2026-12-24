export type RoutineType =
  | "solo"
  | "duo"
  | "small_group"
  | "large_group"
  | "production"
  | "custom";

export type AnalysisStatus = "pending" | "analyzing" | "ready" | "failed";
export type CutStatus = "pending" | "generating" | "ready" | "failed";
export type SectionTag = "KEEP" | "SKIP" | "MUST" | "OPEN" | "FINALE";

export const ROUTINE_DURATIONS: Record<Exclude<RoutineType, "custom">, number> = {
  solo: 150000, // 2:30
  duo: 150000, // 2:30
  small_group: 165000, // 2:45
  large_group: 180000, // 3:00
  production: 240000, // 4:00
};

export const ROUTINE_LABELS: Record<RoutineType, string> = {
  solo: "Solo (2:30)",
  duo: "Duo/Trio (2:30)",
  small_group: "Small Group (2:45)",
  large_group: "Large Group (3:00)",
  production: "Production (4:00)",
  custom: "My own length",
};

export interface Profile {
  id: string;
  display_name: string | null;
  email: string | null;
  plan: "free" | "studio" | "pro";
  created_at: string;
}

export interface Project {
  id: string;
  user_id: string;
  name: string;
  created_at: string;
}

export interface Song {
  id: string;
  project_id: string;
  user_id: string;
  original_filename: string;
  storage_path: string;
  original_duration_ms: number | null;
  bpm: number | null;
  analysis: SongAnalysis | null;
  analysis_status: AnalysisStatus;
  routine_type: RoutineType | null;
  target_duration_ms: number | null;
  section_tags: Record<string, SectionTag>;
  cut_storage_path: string | null;
  cut_duration_ms: number | null;
  cut_status: CutStatus;
  cut_metadata: CutMetadata | null;
  created_at: string;
  updated_at: string;
}

export interface SongSection {
  label: string; // "part": the app knows where a part is, not whether it is a verse or a chorus
  start: number; // seconds
  end: number; // seconds
}

// The server stops a job after 5 minutes.
export const JOB_LIMIT_MS = 310_000;

/** A job that stopped without finishing counts as failed, so its button comes back. */
export function withoutStuckJob(saved: Song): Song {
  // Parts found before the app knew counts of eight have to be found again.
  const song: Song = saved.analysis && !saved.analysis.eights ? { ...saved, analysis: null, analysis_status: "pending", section_tags: {} } : saved;
  if (Date.now() - Date.parse(song.updated_at) < JOB_LIMIT_MS) return song;
  return {
    ...song,
    analysis_status: song.analysis_status === "analyzing" ? "failed" : song.analysis_status,
    cut_status: song.cut_status !== "generating" ? song.cut_status : song.cut_storage_path ? "ready" : "failed",
  };
}

export const MIN_TEMPO = 40;
export const MAX_TEMPO = 220;

/** True when the length, the choices or the beat changed after the cut was made. */
export function isCutOld(song: Song): boolean {
  const made = song.cut_metadata?.made_with;
  if (!song.cut_storage_path) return false;
  if (!made) return true;
  const sorted = (tags: Record<string, SectionTag>) => JSON.stringify(Object.entries(tags ?? {}).sort());
  return (
    made.target_ms !== song.target_duration_ms ||
    sorted(made.tags) !== sorted(song.section_tags) ||
    made.one !== song.analysis?.eights[0] ||
    made.bpm !== song.analysis?.bpm
  );
}

/** Stable per-label section names (part1, part2…). */
export function nameSongSections(sections: SongSection[]) {
  const counts: Record<string, number> = {};
  return sections.map((section) => {
    counts[section.label] = (counts[section.label] || 0) + 1;
    return { ...section, name: `${section.label}${counts[section.label]}` };
  });
}

export interface SongAnalysis {
  sections: SongSection[];
  beat: number; // seconds from one beat to the next
  eights: number[]; // where every count of eight starts, in seconds
  bpm: number | null; // null when no clear beat was found
  wanders?: boolean; // played freely, so an even beat does not fit the whole song
}

export interface CutMetadata {
  sections_used: string[];
  crossfade_points: number[];
  tempo_adjustment_pct: number;
  final_duration_ms: number;
  sections_halved: string[]; // parts of which only one count of eight is used
  made_with: { target_ms: number; tags: Record<string, SectionTag>; one: number; bpm: number | null };
  note: string | null; // why the cut is not the length asked for
}

/** Seconds -> "8 seconds", "1 min 4 sec", "2 min". For sentences; formatDuration is for times on a clock. */
export function durationInWords(seconds: number): string {
  const total = Math.round(seconds);
  if (total < 60) return `${total} second${total === 1 ? "" : "s"}`;
  const rest = total % 60;
  return `${Math.floor(total / 60)} min${rest ? ` ${rest} sec` : ""}`;
}

export function formatDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
