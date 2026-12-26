import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { ROUTINE_DURATIONS, isCutOld, nameSongSections, withoutStuckJob, type Song } from "@/lib/types";
import { editSong, routine, validLength } from "@/lib/music-workspace";
import { ApiError, defineOperation, listInput, listOutput, notFound } from "../kit";

const routineType = z.enum(["solo", "duo", "small_group", "large_group", "production", "custom"]);
const choice = z.enum(["KEEP", "SKIP", "MUST", "OPEN", "FINALE"]);
const updated = z.iso.datetime({ offset: true }).describe("Time of the last song change.");
const projectId = z.uuid().describe("Project from list_projects.");
const songId = z.uuid().describe("Song from list_songs.");
export const oneSong = z.object({ song_id: songId });
export const inProject = z.object({ project_id: projectId, ...listInput });

const summary = z.object({
  song_id: songId, project_id: projectId,
  filename: z.string().describe("Original filename."),
  duration_seconds: z.number().nullable().describe("Full length when measured."),
  bpm: z.number().nullable().describe("Beats per minute when known."),
  analysis_status: z.enum(["pending", "analyzing", "ready", "failed"]).describe("Progress finding parts."),
  routine_type: routineType.nullable().describe("Selected routine, if any."),
  target_seconds: z.number().nullable().describe("Length requested for the next cut."),
  cut_status: z.enum(["pending", "generating", "ready", "failed"]).describe("Progress making the cut."),
  cut_seconds: z.number().nullable().describe("Length of the saved cut."),
  cut_is_old: z.boolean().describe("Whether choices have changed since the cut was made."),
  updated_at: updated,
});

const seconds = (ms: number | null) => ms == null ? null : ms / 1000;

function describeSong(s: Song) {
  return {
    song_id: s.id, project_id: s.project_id, filename: s.original_filename,
    duration_seconds: seconds(s.original_duration_ms), bpm: s.bpm, analysis_status: s.analysis_status,
    routine_type: s.routine_type, target_seconds: seconds(s.target_duration_ms),
    cut_status: s.cut_status, cut_seconds: seconds(s.cut_duration_ms), cut_is_old: isCutOld(s), updated_at: s.updated_at,
  };
}

export async function readSong(userId: string, id: string) {
  const db = await createClient();
  const { data, error } = await db.from("cs_songs").select("*").eq("user_id", userId).eq("id", id).maybeSingle<Song>();
  if (error) throw error;
  if (!data) throw notFound("Song");
  return withoutStuckJob(data);
}

export async function projectPage(userId: string, { project_id, limit, cursor }: z.output<typeof inProject>, cuts = false) {
  const db = await createClient();
  const { data: project, error: missing } = await db.from("cs_projects").select("name")
    .eq("user_id", userId).eq("id", project_id).maybeSingle();
  if (missing) throw missing;
  if (!project) throw notFound("Project");
  const songs = () => db.from("cs_songs").select("*").eq("user_id", userId).eq("project_id", project_id);
  let query = songs();
  if (cuts) query = query.or("cut_status.eq.ready,cut_storage_path.not.is.null");
  if (cursor !== undefined) {
    if (!z.uuid().safeParse(cursor).success) throw notFound("Song");
    const { data, error } = await songs().eq("id", cursor).maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Song");
    query = query.or(`created_at.lt.${data.created_at},and(created_at.eq.${data.created_at},id.lt.${cursor})`);
  }
  const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
  if (error) throw error;
  const rows = (data as Song[]).slice(0, limit).map(withoutStuckJob);
  return {
    project_name: project.name as string,
    items: cuts ? rows.filter(s => s.cut_status === "ready") : rows,
    next_cursor: data.length > limit ? rows[limit - 1].id : null,
  };
}

export const listSongs = defineOperation({
  name: "list_songs", method: "GET", path: "/projects/{project_id}/songs",
  title: "List songs",
  description: "Open a project to compare lengths, tempo, routine settings and cut progress. Use get_song for its parts.",
  input: inProject,
  output: listOutput(summary).extend({ project_name: z.string().describe("Name of this project.") }),
  async run({ userId }, input) {
    const page = await projectPage(userId, input);
    return { ...page, items: page.items.map(describeSong) };
  },
});

const section = z.object({
  name: z.string().describe("Part name for set_section_choices."),
  start_seconds: z.number().describe("Start in the full song."),
  end_seconds: z.number().describe("End in the full song."),
  choice: choice.nullable().describe("Saved choice or null for automatic selection."),
});
function sections(s: Song) {
  return nameSongSections(s.analysis?.sections ?? []).map(part => ({
    name: part.name, start_seconds: part.start, end_seconds: part.end, choice: s.section_tags?.[part.name] ?? null,
  }));
}
const parts = z.array(section).describe("Parts in playback order with current choices.");
export const getSong = defineOperation({
  name: "get_song", method: "GET", path: "/songs/{song_id}",
  title: "Get song",
  description: "Inspect the beat, counts of eight, parts, choices and the saved cut. This reads existing results without running analysis.",
  input: oneSong,
  output: summary.extend({
    beat_seconds: z.number().nullable().describe("Time between beats."),
    wanders: z.boolean().nullable().describe("Whether the tempo changes through the song, when measured."),
    eights: z.array(z.number()).describe("Start of each count of eight in seconds."),
    sections: parts,
    cut: z.object({
      sections_used: z.array(z.string()).describe("Parts heard in the cut."),
      sections_halved: z.array(z.string()).describe("Parts reduced to one count of eight."),
      join_seconds: z.array(z.number()).describe("Where parts join in the cut."),
      tempo_adjustment_pct: z.number().nullable().describe("Percent length change. Positive means slower."),
      note: z.string().nullable().describe("Advice saved with the cut."),
    }).nullable().describe("Saved cut information when available."),
  }),
  async run({ userId }, { song_id }) {
    const s = await readSong(userId, song_id);
    const cut = s.cut_metadata;
    return {
      ...describeSong(s), beat_seconds: s.analysis?.beat ?? null, wanders: s.analysis?.wanders ?? null,
      eights: s.analysis?.eights ?? [], sections: sections(s),
      cut: cut ? {
        sections_used: cut.sections_used ?? [], sections_halved: cut.sections_halved ?? [],
        join_seconds: (cut.crossfade_points ?? []).map(ms => ms / 1000),
        tempo_adjustment_pct: cut.tempo_adjustment_pct ?? null, note: cut.note ?? null,
      } : null,
    };
  },
});

async function save(s: Song, changes: Parameters<typeof editSong>[2]) {
  const db = await createClient();
  const { data, error } = await editSong(db, s.id, changes, s.updated_at).select("*").maybeSingle<Song>();
  if (error) throw error;
  if (!data) throw new ApiError("conflict", "The song changed. Open it again before saving.");
  return withoutStuckJob(data);
}

const presets = Object.entries(ROUTINE_DURATIONS).map(([type, ms]) => `${type} ${ms / 1000} seconds`).join(", ");

export const setRoutine = defineOperation({
  name: "set_routine", method: "PATCH", path: "/songs/{song_id}/routine",
  title: "Choose routine length",
  description: `Set the target length for a future cut. This does not make a cut or change the saved audio. Choose ${presets}, or custom with target_seconds.`,
  input: oneSong.extend({
    routine_type: routineType.describe("Routine preset or custom for your own length."),
    target_seconds: z.number().int().positive().optional().describe("Required only for custom. Give whole seconds from 1 through 659."),
  }),
  output: summary,
  async run({ userId }, { song_id, routine_type, target_seconds: length }) {
    if (routine_type === "custom" ? length === undefined || !validLength(Math.floor(length / 60), length % 60) : length !== undefined) {
      throw new ApiError("bad_request", "Give target_seconds only for custom, from 1 to 659.");
    }
    const s = await readSong(userId, song_id);
    return describeSong(await save(s, routine(routine_type, length ? length * 1000 : null)));
  },
});

export const setChoices = defineOperation({
  name: "set_section_choices", method: "PATCH", path: "/songs/{song_id}/sections",
  title: "Set section choices",
  description: "Replace all part choices for the next cut. Include choices to keep. Omitted parts return to automatic selection. This does not make a cut.",
  input: oneSong.extend({
    choices: z.array(z.strictObject({
      name: z.string().min(1).describe("Exact part name returned by get_song."),
      choice: choice.describe("KEEP if it fits, SKIP to omit, MUST for the whole part, OPEN to start or FINALE to end."),
    })).describe("One choice per named part. An empty list clears all choices."),
  }),
  output: z.object({ song_id: songId, sections: parts, updated_at: updated }),
  async run({ userId }, { song_id, choices }) {
    const s = await readSong(userId, song_id);
    if (s.analysis_status !== "ready" || !s.analysis) throw new ApiError("conflict", "Find the parts on the song page first.");
    const available = new Set(sections(s).map(part => part.name));
    for (const { name } of choices) {
      if (!available.has(name)) throw notFound("Part");
    }
    const tags = Object.fromEntries(choices.map(part => [part.name, part.choice]));
    if (Object.keys(tags).length !== choices.length) throw new ApiError("bad_request", "Give each part once.");
    const saved = await save(s, { section_tags: tags });
    return { song_id, sections: sections(saved), updated_at: saved.updated_at };
  },
});
