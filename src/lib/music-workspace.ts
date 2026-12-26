import type { SupabaseClient } from "@supabase/supabase-js";
import { ROUTINE_DURATIONS, type RoutineType, type Song } from "./types";

export function addProject(db: SupabaseClient, userId: string, name: string) {
  return db.from("cs_projects").insert({ user_id: userId, name: name.trim() }).select("id,name,created_at").single();
}

export function changeProjectName(db: SupabaseClient, id: string, name: string) {
  return db.from("cs_projects").update({ name: name.trim() }).eq("id", id).select("id,name,created_at").maybeSingle();
}

export function routine(type: RoutineType, customMs: number | null) {
  return { routine_type: type, target_duration_ms: type === "custom" ? customMs : ROUTINE_DURATIONS[type] };
}

export function validLength(minutes: number, seconds: number) {
  return Number.isInteger(minutes) && Number.isInteger(seconds) &&
    minutes >= 0 && minutes <= 10 && seconds >= 0 && seconds <= 59 && minutes + seconds > 0;
}

export function editSong(db: SupabaseClient, id: string,
  changes: Partial<Pick<Song, "routine_type" | "target_duration_ms" | "section_tags">>, updatedAt?: string) {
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
