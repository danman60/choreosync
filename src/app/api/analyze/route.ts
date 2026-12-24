import { runSongJob } from "@/lib/song-job";

export const maxDuration = 300;

/** POST /api/analyze { songId } finds the parts and the beat of a song. */
export async function POST(request: Request) {
  return runSongJob(request, "analyze");
}
