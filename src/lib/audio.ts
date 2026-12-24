import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { nameSongSections } from "@/lib/types";
import type { CutMetadata, Song, SongAnalysis, SongSection } from "@/lib/types";

const RATE = 22050; // for finding the beat and the loud parts
const CUT_RATE = 44100;
const HOP = 220; // samples per loudness step, about 10 ms
// shortcut: 15 minutes fits the server's 2 GB of memory, raise it if the server gets more
const MAX_SECONDS = 900;

/** A problem the choreographer can fix. Its message is shown on the page. */
export class SongError extends Error {}

const run = promisify(execFile);

async function ffmpeg(args: string[]) {
  const { stdout } = await run(ffmpegPath!, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    encoding: "buffer",
    maxBuffer: Infinity,
    timeout: 120_000,
  });
  return stdout;
}

// Uploads are read only as MP3 or WAV, so a playlist renamed to .mp3 cannot make ffmpeg open other files or addresses.
const songInput = (file: string) => ["-format_whitelist", "mp3,wav", "-protocol_whitelist", "file,pipe", "-i", file];

async function decode(file: string, rate: number) {
  let raw: Buffer;
  try {
    raw = await ffmpeg([...songInput(file), "-vn", "-t", `${MAX_SECONDS + 1}`, "-f", "f32le", "-ac", "1", "-ar", `${rate}`, "-"]);
  } catch (error) {
    // a number means ffmpeg ran and refused the file; anything else is our own fault
    if (typeof (error as { code?: unknown }).code !== "number") throw error;
    throw new SongError("This file could not be read as music. Upload an MP3 or WAV file.");
  }
  return new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
}

function loudness(audio: Float32Array, start: number, end: number) {
  const from = Math.max(0, Math.floor(start));
  const to = Math.min(audio.length, Math.floor(end));
  let sum = 0;
  for (let i = from; i < to; i++) sum += audio[i] * audio[i];
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

/** Beat spacing and first beat, both in loudness steps. `steady` is false when the song has no clear beat. */
function findBeat(audio: Float32Array) {
  const steps = Math.floor(audio.length / HOP);
  const levels = Array.from({ length: steps }, (_, i) => loudness(audio, i * HOP, (i + 1) * HOP));
  const rises = levels.map((level, i) => Math.max(level - (levels[i - 1] ?? 0), 0));
  // Spread over the neighbours, so a beat that falls between two steps still matches the next one.
  const smooth = rises.map((rise, i) => (rises[i - 1] ?? 0) + 2 * rise + (rises[i + 1] ?? 0));
  const average = smooth.reduce((a, b) => a + b, 0) / steps;
  const match = (lag: number) => {
    let sum = 0;
    for (let i = lag; i < steps; i++) sum += (smooth[i] - average) * (smooth[i - lag] - average);
    return sum;
  };

  // 180 down to 60 beats a minute. A drum on every second beat repeats best at half the tempo,
  // so spacings near 120 beats a minute (half a second) count for more.
  const slowest = Math.min(steps - 1, Math.round(RATE / HOP));
  let rough = 0;
  let best = -Infinity;
  for (let lag = Math.round(RATE / 3 / HOP); lag <= slowest; lag++) {
    const score = match(lag) * Math.exp(-0.5 * Math.log2((lag * HOP * 2) / RATE) ** 2);
    if (score > best) [rough, best] = [lag, score];
  }
  if (!(match(rough) / match(0) >= 0.06)) return { spacing: RATE / HOP / 2, first: 0, steady: false };

  // Whole steps drift by seconds over a full song, so fit the exact spacing against every beat.
  let fit = { spacing: rough, first: 0, score: -1 };
  for (let spacing = rough - 0.6; spacing <= rough + 0.6; spacing += 0.002) {
    for (let first = 0; first <= spacing - 1; first++) {
      let sum = 0;
      let count = 0;
      for (let at = first; at < steps; at += spacing, count++) sum += smooth[Math.round(at)] ?? 0;
      if (sum / count > fit.score) fit = { spacing, first, score: sum / count };
    }
  }
  return { ...fit, steady: true };
}

const thousandths = (seconds: number) => Math.round(seconds * 1000) / 1000;

export async function analyzeTrack(file: string) {
  const audio = await decode(file, RATE);
  const duration = audio.length / RATE;
  if (duration < 2) throw new SongError("This song is too short. Upload at least 2 seconds of music.");
  if (duration > MAX_SECONDS) throw new SongError("This file is longer than 15 minutes. Upload one song at a time.");
  if (!(loudness(audio, 0, audio.length) > 0.0001)) throw new SongError("There is no sound in this file.");

  // With no clear beat the song is still split evenly, every 8 seconds, and no tempo is claimed.
  const { spacing, first, steady } = findBeat(audio);
  const beats: number[] = [];
  for (let at = first; at * HOP < audio.length; at += spacing) beats.push(thousandths((at * HOP) / RATE));
  const downbeats = [...new Set([0, ...beats.filter((_, i) => i % 4 === 0), thousandths(duration)])].sort((a, b) => a - b);
  const edges = [0, ...beats.filter((beat, i) => i && i % 16 === 0 && beat > 3 && beat < duration - 3), thousandths(duration)];
  const sections = edges.slice(1).map((end, i) => ({
    label: i === 0 ? "intro" : i === edges.length - 2 ? "outro" : "instrumental",
    start: edges[i],
    end,
  }));
  const bpm = steady ? Math.round((600 * RATE) / (HOP * spacing)) / 10 : null;
  const analysis: SongAnalysis = { sections, beats, downbeats, bpm };
  return { analysis, bpm, original_duration_ms: Math.round(duration * 1000) };
}

const LABEL_SCORE: Record<string, number> = { chorus: 10, bridge: 6, verse: 5, instrumental: 4, intro: 2, outro: 2 };
const PROTECTED = ["MUST", "OPEN", "FINALE"];

/** The protected parts, then the best of the rest until the cut is long enough. Start part first, end part last. */
function chooseSections(all: SongSection[], tags: Song["section_tags"], targetMs: number, audio: Float32Array) {
  const sections = nameSongSections(all).map((section, i) => ({
    ...section,
    tag: tags[section.name],
    seconds: section.end - section.start,
    score:
      (LABEL_SCORE[section.label] ?? 3) +
      loudness(audio, section.start * RATE, section.end * RATE) * 20 +
      (i === 0 ? 3 : 0) +
      (tags[section.name] === "KEEP" ? 50 : 0),
  }));
  const chosen = new Set(sections.filter((section) => PROTECTED.includes(section.tag)));
  let seconds = [...chosen].reduce((sum, section) => sum + section.seconds, 0);
  const rest = sections.filter((section) => !chosen.has(section) && section.tag !== "SKIP").sort((a, b) => b.score - a.score);
  for (const section of rest) {
    if (seconds >= targetMs / 1000) break;
    chosen.add(section);
    seconds += section.seconds;
  }
  const place = (section: { tag?: string }) => (section.tag === "OPEN" ? 0 : section.tag === "FINALE" ? 2 : 1);
  return sections.filter((section) => chosen.has(section)).sort((a, b) => place(a) - place(b));
}

/** Writes the cut as an MP3 and returns what was used. */
export async function buildCut(song: Song, file: string, output: string): Promise<CutMetadata> {
  const { analysis, target_duration_ms: targetMs } = song;
  if (song.analysis_status !== "ready" || !analysis) throw new SongError("Find the parts of this song first.");
  if (!targetMs || targetMs < 0 || targetMs > 1_800_000) throw new SongError("Choose how long the cut should be first.");

  // The owner can edit the saved parts. analyzeTrack never makes this many, and every part costs time.
  if (analysis.sections.length > 200 || analysis.downbeats.length > 3000) throw new Error("saved parts were not made by this app");

  const audio = await decode(file, RATE);
  const lastSample = Math.floor((audio.length / RATE) * CUT_RATE);
  // For the same reason only numbers computed here reach the ffmpeg command.
  const sample = (seconds: number) => {
    const nearest = analysis.downbeats.reduce((a, b) => (Math.abs(b - seconds) < Math.abs(a - seconds) ? b : a), Infinity);
    return Math.min(lastSample, Math.max(0, Math.round(nearest * CUT_RATE)));
  };
  let parts = chooseSections(analysis.sections, song.section_tags ?? {}, targetMs, audio)
    .map(({ name, tag, start, end }) => ({ name, start: sample(start), length: sample(end) - sample(start), kept: PROTECTED.includes(tag) }))
    .filter((part) => part.length > CUT_RATE / 10);
  if (!parts.length) throw new SongError("Every part is left out. Keep at least one part.");

  const fade = Math.floor(CUT_RATE * Math.max(0.3, Math.min(2, 120 / (analysis.bpm ?? 120))));
  const target = (CUT_RATE * targetMs) / 1000;
  const longest = target / 0.95; // the speed changes by 5% at most
  // Parts that follow each other in the song play straight through; only a jump needs a crossfade.
  const join = (items: typeof parts) => {
    const pieces: { start: number; length: number }[] = [];
    for (const { start, length } of items) {
      const last = pieces.at(-1);
      if (last && last.start + last.length === start) last.length += length;
      else pieces.push({ start, length });
    }
    const overlaps: number[] = [];
    const joins: number[] = [];
    let length = pieces[0].length;
    for (const piece of pieces.slice(1)) {
      const overlap = Math.min(fade, Math.floor(length / 2), Math.floor(piece.length / 2));
      overlaps.push(overlap);
      joins.push(length - overlap);
      length += piece.length - overlap;
    }
    return { pieces, length, overlaps, joins };
  };

  // Protected parts stay whole. Shorten or drop the others, last one first, until the cut fits.
  if (join(parts).length > longest) {
    for (const part of [...parts].reverse()) {
      const extra = join(parts).length - target;
      if (extra <= 0) break;
      if (part.kept) continue;
      const keep = Math.max(0, part.length - Math.floor(extra + fade / 2));
      if (keep < CUT_RATE / 2 && parts.length > 1) parts = parts.filter((other) => other !== part);
      else part.length = Math.max(CUT_RATE / 2, keep);
    }
  }
  const { pieces, length, overlaps, joins } = join(parts);
  if (length > longest && parts.some((part) => part.kept)) {
    throw new SongError("The parts you chose to always keep are longer than the cut. Choose a longer cut, or keep fewer parts.");
  }

  const ratio = target / length;
  const stretch = ratio >= 0.95 && ratio <= 1.05 && Math.abs(ratio - 1) > 0.005;
  const seconds = (stretch ? target : Math.min(length, target)) / CUT_RATE;
  const fadeOut = Math.min(0.8, seconds / 3);
  // One input per piece: ffmpeg loses audio when a single input is split and joined out of song order.
  const graph = [
    ...pieces.map(
      ({ start, length }, i) =>
        `[${i}:a]aformat=sample_fmts=fltp:sample_rates=${CUT_RATE}:channel_layouts=stereo,atrim=start_sample=${start}:end_sample=${start + length},asetpts=PTS-STARTPTS[p${i}]`
    ),
    ...overlaps.map((overlap, i) => `[${i ? "j" : "p"}${i}][p${i + 1}]acrossfade=ns=${overlap}:c1=qsin:c2=qsin[j${i + 1}]`),
    `[${overlaps.length ? "j" : "p"}${overlaps.length}]${stretch ? `atempo=${(1 / ratio).toFixed(8)},` : ""}` +
      `afade=t=in:d=${Math.min(0.15, fadeOut).toFixed(4)},afade=t=out:st=${(seconds - fadeOut).toFixed(4)}:d=${fadeOut.toFixed(4)},loudnorm=I=-14:TP=-1:LRA=11,asetpts=N/SR/TB,apad[out]`,
  ].join(";");
  await ffmpeg([
    ...pieces.flatMap(() => songInput(file)),
    ...["-filter_complex", graph, "-map", "[out]", "-t", seconds.toFixed(6), "-c:a", "libmp3lame", "-b:a", "192k", output],
  ]);

  const heard = await decode(output, 8000);
  return {
    sections_used: parts.map((part) => part.name),
    crossfade_points: joins.map((at) => Math.round((at * 1000) / CUT_RATE)),
    tempo_adjustment_pct: stretch ? Math.round((ratio - 1) * 1000) / 10 : 0,
    final_duration_ms: Math.round(heard.length / 8),
  };
}
