import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextResponse } from "next/server";
import { analyzeTrack, buildCut, SongError } from "@/lib/audio";
import { SONG_CHANGED } from "@/lib/music-workspace";
import { createClient } from "@/lib/supabase/server";
import { MAX_TEMPO, MIN_TEMPO, withoutStuckJob } from "@/lib/types";
import type { Song } from "@/lib/types";

/**
 * Finds the parts of a song, or makes its cut, and answers when it is saved.
 * Everything runs as the signed-in person, so the database and file rules decide what it can reach.
 */
export async function runSongJob(request: Request, job: "analyze" | "generate") {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Your session ended. Sign in again." }, { status: 401 });

  const body = await request.json().catch(() => null);
  const songId = body?.songId;
  if (typeof songId !== "string") return NextResponse.json({ error: "songId required" }, { status: 400 });
  const { tempo, one } = body;
  if (tempo !== undefined && !(typeof tempo === "number" && tempo >= MIN_TEMPO && tempo <= MAX_TEMPO)) {
    return NextResponse.json({ error: `Give a tempo from ${MIN_TEMPO} to ${MAX_TEMPO} beats a minute.` }, { status: 400 });
  }
  if (one !== undefined && !(typeof one === "number" && one >= 0)) return NextResponse.json({ error: "one must be a time in the song" }, { status: 400 });

  const songs = () => supabase.from("cs_songs");
  const { data: song } = await songs().select("*").eq("id", songId).eq("user_id", user.id).maybeSingle<Song>();
  if (!song) return NextResponse.json({ error: "Song not found" }, { status: 404 });

  // One request claims the song by changing the status it just read. A second press gets 409,
  // unless the first job stopped without finishing.
  const [column, busy] = job === "analyze" ? (["analysis_status", "analyzing"] as const) : (["cut_status", "generating"] as const);
  const alreadyWorking = () => NextResponse.json({ error: "Already working on this song. Give it a minute." }, { status: 409 });
  if (withoutStuckJob(song)[column] === busy) return alreadyWorking();
  const claim = songs().update({ [column]: busy }, { count: "exact" }).eq("id", songId).eq(column, song[column]);
  // Finding parts clears the choices. Only clear the version the editor confirmed.
  if (job === "analyze" && typeof body.updatedAt === "string") {
    if (body.updatedAt !== song.updated_at) return NextResponse.json({ error: SONG_CHANGED }, { status: 409 });
    claim.eq("updated_at", song.updated_at);
  }
  const { count, error: claimError } = await claim;
  if (claimError) {
    console.error(`${job} could not start for song ${songId}:`, claimError);
    return NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
  }
  if (!count) return job === "analyze" ? NextResponse.json({ error: SONG_CHANGED }, { status: 409 }) : alreadyWorking();

  const files = supabase.storage.from("choreosync");
  const folder = await mkdtemp(path.join(tmpdir(), "song-"));
  let newCut: string | null = null;
  try {
    const { data: audio, error: readError } = await files.download(song.storage_path);
    if (readError) throw readError;
    const source = path.join(folder, "source");
    await writeFile(source, Buffer.from(await audio.arrayBuffer()));

    let result: Partial<Song>;
    if (job === "analyze") {
      // other parts than before, so earlier choices no longer point at the same music
      result = { ...(await analyzeTrack(source, { tempo, one })), section_tags: {}, analysis_status: "ready" };
    } else {
      const output = path.join(folder, "cut.mp3");
      const metadata = await buildCut(song, source, output);
      // A new name each time: the file rules allow adding and deleting, not overwriting.
      newCut = `${user.id}/${song.project_id}/${song.id}-cut-${randomUUID()}.mp3`;
      const { error } = await files.upload(newCut, await readFile(output), { contentType: "audio/mpeg" });
      if (error) throw error;
      result = { cut_storage_path: newCut, cut_duration_ms: metadata.final_duration_ms, cut_metadata: metadata, cut_status: "ready" };
    }

    const { error: saveError } = await songs().update(result).eq("id", songId).select("id").single();
    if (saveError) throw saveError;
    if (newCut && song.cut_storage_path) await files.remove([song.cut_storage_path]);
    return NextResponse.json({ status: "ready" });
  } catch (error) {
    if (newCut) {
      // Saving can succeed while its answer gets lost, so look before deleting the new file.
      const { data: now, error: unknown } = await songs().select("cut_storage_path").eq("id", songId).maybeSingle();
      if (now?.cut_storage_path === newCut) return NextResponse.json({ status: "ready" });
      if (!unknown) await files.remove([newCut]);
    }
    // What was made earlier stays usable when making it again fails.
    const earlier = job === "generate" ? song.cut_storage_path : song.analysis;
    const { count: left } = await songs().update({ [column]: earlier ? "ready" : "failed" }, { count: "exact" }).eq("id", songId);
    if (left === 0) return NextResponse.json({ error: "This song was deleted." }, { status: 404 });
    if (error instanceof SongError) return NextResponse.json({ error: error.message }, { status: 422 });
    console.error(`${job} failed for song ${songId}:`, error);
    return NextResponse.json({ error: "Something went wrong on our side. Try again." }, { status: 500 });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
