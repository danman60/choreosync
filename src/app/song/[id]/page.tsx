import { sessionNotice } from "@/lib/supabase/session-notice";
import { createClient } from "@/lib/supabase/server";
import { redirect, notFound } from "next/navigation";
import { SongClient } from "./song-client";
import { withoutStuckJob } from "@/lib/types";
import type { Song } from "@/lib/types";

export default async function SongPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const notice = await sessionNotice();
  if (notice) return notice;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { data } = await supabase
    .from("cs_songs")
    .select("*")
    .eq("id", id)
    .single<Song>();

  if (!data) notFound();

  const song = withoutStuckJob(data);
  if (song.analysis_status !== data.analysis_status || song.cut_status !== data.cut_status) {
    await supabase.from("cs_songs").update({ analysis_status: song.analysis_status, cut_status: song.cut_status }).eq("id", id);
  }

  // Get signed URLs for audio files. The sound is fetched as it plays, so a page left open for a day must still play.
  const { data: originalUrl } = await supabase.storage
    .from("choreosync")
    .createSignedUrl(song.storage_path, 86400);

  let cutUrl: { signedUrl: string } | null = null;
  if (song.cut_storage_path) {
    const { data } = await supabase.storage
      .from("choreosync")
      .createSignedUrl(song.cut_storage_path, 86400);
    cutUrl = data;
  }

  return (
    <SongClient
      song={song}
      audioUrl={originalUrl?.signedUrl || null}
      cutAudioUrl={cutUrl?.signedUrl || null}
    />
  );
}
