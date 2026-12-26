import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTINE_DURATIONS, type RoutineType, type Song } from "./types";

export function addProject(db: SupabaseClient, userId: string, name: string) {
  return db.from("cs_projects").insert({ user_id: userId, name: name.trim() });
}

export function changeProjectName(db: SupabaseClient, id: string, name: string) {
  return db.from("cs_projects").update({ name: name.trim() }).eq("id", id);
}

export function routine(type: RoutineType, customMs: number | null) {
  return { routine_type: type, target_duration_ms: type === "custom" ? customMs : ROUTINE_DURATIONS[type] };
}

export function validLength(minutes: number, seconds: number) {
  return Number.isInteger(minutes) && Number.isInteger(seconds) &&
    minutes >= 0 && minutes <= 10 && seconds >= 0 && seconds <= 59 && minutes + seconds > 0;
}

export const SONG_CHANGED = "This song changed elsewhere. Check the saved settings and try again.";

type SongEdit = Partial<Pick<Song, "routine_type" | "target_duration_ms" | "section_tags">>;

// The editor sends a complete map for display. Only the differences are this gesture.
// A stale clear must leave choices the person never saw alone.
export function mergeSongEdit(shown: Song, latest: Song, edit: SongEdit): SongEdit | null {
  if (!edit.section_tags) {
    // Routine and length are one setting. Never put a custom time onto a newer preset.
    return shown.routine_type === latest.routine_type && shown.target_duration_ms === latest.target_duration_ms
      ? edit : null;
  }
  if (latest.analysis_status !== "ready" ||
      JSON.stringify(shown.analysis?.sections) !== JSON.stringify(latest.analysis?.sections)) return null;

  const before = shown.section_tags ?? {};
  const tags = { ...latest.section_tags };
  for (const name of new Set([...Object.keys(before), ...Object.keys(edit.section_tags)])) {
    const next = edit.section_tags[name];
    if (before[name] === next || tags[name] === next) continue;
    if (tags[name] !== before[name]) return null; // the same part changed elsewhere
    if (next) tags[name] = next;
    else delete tags[name];
  }
  return { section_tags: tags };
}

export function editSong(db: SupabaseClient, id: string, changes: SongEdit, updatedAt?: string) {
  const query = db.from("cs_songs").update(changes).eq("id", id);
  return updatedAt ? query.eq("updated_at", updatedAt) : query;
}

export function cutFilename(original: string) {
  return `cut-${original.replace(/\.[^.]+$/, "")}.mp3`;
}

export function recitalDetails(song: Song) {
  if (song.cut_status !== "ready" || !song.cut_duration_ms || song.cut_duration_ms <= 0) return null;
  return {
    version: 1,
    source: "choreosync",
    projectId: song.project_id,
    songId: song.id,
    songTitle: song.original_filename.replace(/\.[^.]+$/, ""),
    cutDurationMs: song.cut_duration_ms,
    cutFilename: cutFilename(song.original_filename),
    sourceUpdatedAt: song.updated_at,
  };
}
