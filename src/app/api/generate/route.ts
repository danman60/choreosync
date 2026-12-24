import { runSongJob } from "@/lib/song-job";

export const maxDuration = 300;

/** POST /api/generate { songId } makes the cut from the chosen parts. */
export async function POST(request: Request) {
  return runSongJob(request, "generate");
}
