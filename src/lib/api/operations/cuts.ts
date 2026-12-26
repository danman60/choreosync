import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { downloadAddress, linkSeconds } from "@/lib/download";
import { cutFilename, recitalDetails } from "@/lib/music-workspace";
import type { Song } from "@/lib/types";
import { defineOperation, listOutput, notFound } from "../kit";
import { inProject, oneSong, projectPage, readSong } from "./songs";

const download = oneSong.extend({
  filename: z.string().describe("Name for the downloaded MP3."),
  url: z.url().describe("Temporary private download address. Keep it private."),
  expires_in_seconds: z.number().describe("Lifetime of the address in seconds."),
});

async function sign(s: Song) {
  if (s.cut_status !== "ready" || !s.cut_storage_path) return null;
  const file = await downloadAddress(await createClient(), s.cut_storage_path, cutFilename(s.original_filename));
  if (!file) return null;
  return { ...file, song_id: s.id, expires_in_seconds: linkSeconds };
}

export const getDownload = defineOperation({
  name: "get_cut_download", method: "GET", path: "/songs/{song_id}/download",
  title: "Download a finished cut",
  description: "Get a private address for the saved MP3 that expires in one hour. This does not remake an older cut.",
  input: oneSong, output: download,
  async run({ userId }, { song_id }) {
    const file = await sign(await readSong(userId, song_id));
    if (!file) throw notFound("Finished cut");
    return file;
  },
});

export const listDownloads = defineOperation({
  name: "list_cut_downloads", method: "GET", path: "/projects/{project_id}/downloads",
  title: "Download project cuts",
  description: "Get separate private addresses for finished cuts in one project. Each expires in an hour. The project page can package them as a ZIP. Songs without a working download are listed separately.",
  input: inProject,
  output: listOutput(download).extend({
    unavailable: z.array(oneSong.extend({
      filename: z.string().describe("Original song filename."),
    })).describe("Songs whose finished cut could not be downloaded on this page."),
  }),
  async run({ userId }, input) {
    const { items, next_cursor } = await projectPage(userId, input, true);
    const files = [];
    const unavailable = [];
    for (let i = 0; i < items.length; i += 8) {
      const batch = items.slice(i, i + 8);
      const results = await Promise.all(batch.map(sign));
      for (const [index, file] of results.entries()) {
        const song = batch[index];
        if (file) files.push(file);
        else unavailable.push({ song_id: song.id, filename: song.original_filename });
      }
    }
    return { items: files, unavailable, next_cursor };
  },
});

export const getRecital = defineOperation({
  name: "get_recital_details", method: "GET", path: "/songs/{song_id}/recital",
  title: "Get recital details",
  description: "Check title and exact cut length for a recital. Use the song page for the StudioBeat import file. Nothing is published.",
  input: oneSong,
  output: oneSong.extend({
    project_id: inProject.shape.project_id,
    version: z.number().int().describe("Recital file format version."),
    source: z.string().describe("App that produced these details."),
    song_title: z.string().describe("Song title without the file extension."),
    cut_seconds: z.number().describe("Exact saved cut length in seconds."),
    cut_filename: z.string().describe("Name of the competition MP3."),
    source_updated_at: z.iso.datetime({ offset: true }).describe("When the source song was last updated."),
  }),
  async run({ userId }, { song_id }) {
    const info = recitalDetails(await readSong(userId, song_id));
    if (!info) throw notFound("Finished cut");
    return {
      song_id, project_id: info.projectId, version: info.version, source: info.source, song_title: info.songTitle,
      cut_seconds: info.cutDurationMs / 1000, cut_filename: info.cutFilename, source_updated_at: info.sourceUpdatedAt,
    };
  },
});
