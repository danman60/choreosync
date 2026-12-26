import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { durationInWords, formatDuration, nameSongSections } from "@/lib/types";
import type { CutMetadata, Song, SongAnalysis } from "@/lib/types";

const RATE = 22050; // for finding the beat
const HOP = 220; // samples per loudness step, about 10 ms
const CUT_RATE = 44100;
// shortcut: 15 minutes fits the server's 2 GB of memory, raise it if the server gets more
const MAX_SECONDS = 900;

/** A problem the choreographer can fix. Its message is shown on the page. */
export class SongError extends Error {}

const run = promisify(execFile);

async function ffmpeg(args: string[], input?: Buffer) {
  const running = run(ffmpegPath!, ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", ...args], {
    encoding: "buffer",
    maxBuffer: Infinity,
    timeout: 120_000,
  });
  running.child.stdin?.on("error", () => {}); // if ffmpeg stops early, `running` says why
  running.child.stdin?.end(input);
  return (await running).stdout;
}

async function decode(file: string, rate: number, channels: 1 | 2, most = MAX_SECONDS + 1, input?: Buffer) {
  let raw: Buffer;
  try {
    // Uploads are read only as MP3 or WAV, so a playlist renamed to .mp3 cannot make ffmpeg open other files or addresses.
    raw = await ffmpeg([
      ...["-format_whitelist", "mp3,wav", "-protocol_whitelist", "file,pipe", "-i", file],
      ...["-vn", "-t", `${most}`, "-f", "f32le", "-ac", `${channels}`, "-ar", `${rate}`, "-"],
    ], input);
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

/** What the choreographer said about the beat: the tempo, and a moment where they counted "1". */
export interface BeatHint {
  tempo?: number;
  one?: number;
}

/** Beat spacing and first beat, both in loudness steps. `steady` is false when the song has no clear beat. */
function findBeat(audio: Float32Array, hint: BeatHint) {
  const steps = Math.floor(audio.length / HOP);
  const levels = Array.from({ length: steps }, (_, i) => loudness(audio, i * HOP, (i + 1) * HOP));
  const rises = levels.map((level, i) => Math.max(level - (levels[i - 1] ?? 0), 0));
  // Spread over the neighbours, so a beat that falls between two steps still matches the next one.
  const smooth = rises.map((rise, i) => (rises[i - 1] ?? 0) + 2 * rise + (rises[i + 1] ?? 0));
  const average = smooth.reduce((a, b) => a + b, 0) / steps;
  const matches: number[] = [];
  const match = (lag: number) => {
    if (matches[lag] === undefined) {
      let sum = 0;
      for (let i = lag; i < steps; i++) sum += (smooth[i] - average) * (smooth[i - lag] - average);
      matches[lag] = Math.max(sum, 0);
    }
    return matches[lag];
  };

  const perMinute = (60 * RATE) / HOP;
  // Tempos near 120 count for more: a drum on every second beat also repeats well at half the tempo.
  const likely = (lag: number, width = 1) => Math.exp(-0.5 * (Math.log2((lag * 120) / perMinute) / width) ** 2);
  // A real beat also repeats after 2, 4 and 8 beats. A syncopated pattern at 3/4 or 2/3 of the beat does not.
  const repeats = (lag: number, weights: [number, number][]) =>
    weights.reduce((sum, [beats, weight]) => sum + weight * Math.max(match(Math.floor(lag * beats)), match(Math.ceil(lag * beats))), 0);

  let rough = 0;
  let reach = 0.6;
  if (hint.tempo) {
    rough = perMinute / hint.tempo;
    reach = rough * 0.03;
  } else {
    const slowest = Math.min(steps - 1, perMinute / 60);
    let best = 0;
    for (let lag = perMinute / 180; lag <= slowest; lag += 0.25) {
      const score = repeats(lag, [[1, 1], [2, 1], [4, 1], [8, 1]]) * likely(lag);
      if (score > best) [rough, best] = [lag, score];
    }
    // Half, same or double: these weights read all 14 test songs of known tempo right, but it stays a close call.
    const inRange = [rough / 2, rough, rough * 2].filter((lag) => lag >= perMinute / 181 && lag <= slowest);
    const score = (lag: number) => repeats(lag, [[1, 1], [2, 0.5], [4, 0.5]]) * likely(lag, 1.2);
    rough = inRange.reduce((a, b) => (score(b) > score(a) ? b : a), rough);
    if (!(repeats(rough, [[1, 1]]) / match(0) >= 0.06)) {
      return { spacing: perMinute / 120, first: 0, steady: false, wanders: false };
    }
  }

  // Whole steps drift by seconds over a full song, so fit the exact spacing against every beat: first coarse, then fine.
  let fit = { spacing: rough, first: 0, score: -1 };
  const search = (middle: number, width: number, step: number) => {
    for (let spacing = middle - width; spacing <= middle + width; spacing += step) {
      for (let first = 0; first <= spacing - 1; first++) {
        let sum = 0;
        let count = 0;
        for (let at = first; at < steps; at += spacing, count++) sum += smooth[Math.round(at)] ?? 0;
        if (sum / count > fit.score) fit = { spacing, first, score: sum / count };
      }
    }
  };
  search(rough, reach, 0.003);
  search(fit.spacing, 0.003, 0.0003);

  // Played without a click, a song slides away from an even grid. Then its quarter beats point another way in every stretch.
  const { spacing, first } = fit;
  const sum = [0, 0];
  for (let part = 0; part < 8; part++) {
    const way = [0, 0];
    for (let i = Math.floor((part * steps) / 8); i < ((part + 1) * steps) / 8; i++) {
      const angle = (8 * Math.PI * i) / spacing;
      way[0] += (smooth[i] - average) * Math.cos(angle);
      way[1] += (smooth[i] - average) * Math.sin(angle);
    }
    const size = Math.hypot(way[0], way[1]) || 1;
    sum[0] += way[0] / size / 8;
    sum[1] += way[1] / size / 8;
  }
  const wanders = Math.hypot(sum[0], sum[1]) < 0.6;
  return { spacing, first, steady: true, wanders };
}

/** Which of 16 beats starts a phrase: the one where the sound changes most, from one beat to the next and over two. */
function findPhrase(audio: Float32Array, beats: number[], hint: BeatHint) {
  // Three rough bands (bass, middle, top) per beat, as loudness on a log scale.
  const bands = beats.slice(0, -1).map((beat, i) => {
    let [bass, middle] = [0, 0];
    const sums = [0, 0, 0];
    const to = Math.min(audio.length, Math.floor(beats[i + 1] * RATE));
    for (let at = Math.floor(beat * RATE); at < to; at++) {
      bass += 0.04 * (audio[at] - bass);
      middle += 0.5 * (audio[at] - middle);
      sums[0] += bass * bass;
      sums[1] += (middle - bass) ** 2;
      sums[2] += (audio[at] - middle) ** 2;
    }
    return sums.map((sum) => Math.log10(sum / Math.max(1, to - beat * RATE) + 1e-7));
  });
  const mean = (from: number, to: number, band: number) => bands.slice(from, to).reduce((sum, b) => sum + b[band], 0) / (to - from);
  const scores = new Array<number>(16).fill(0);
  for (const span of [1, 2]) {
    const changes = bands.map((_, i) =>
      i < span || i + span > bands.length ? 0 : [0, 1, 2].reduce((sum, band) => sum + Math.abs(mean(i, i + span, band) - mean(i - span, i, band)), 0)
    );
    const usual = [...changes].sort((a, b) => a - b)[Math.floor(changes.length / 2)];
    const byPhase = scores.map((_, phase) => changes.reduce((sum, change, i) => sum + (i % 16 === phase ? Math.max(0, change - usual) ** 2 : 0), 0));
    const most = Math.max(...byPhase) || 1;
    byPhase.forEach((score, phase) => (scores[phase] += score / most));
  }

  const counted = hint.one === undefined ? null : beats.reduce((a, b, i) => (Math.abs(b - hint.one!) < Math.abs(beats[a] - hint.one!) ? i : a), 0);
  const phases = scores.map((_, phase) => phase).filter((phase) => counted === null || (phase - counted) % 8 === 0);
  return phases.reduce((a, b) => (scores[b] > scores[a] ? b : a));
}

/** Where the music has faded to nothing, in seconds. */
function findSoundEnd(audio: Float32Array, perSecond: number) {
  let end = audio.length / perSecond;
  const silence = Math.min(0.003, loudness(audio, 0, audio.length) / 10); // a quiet recording is not silence
  while (end > 2 && loudness(audio, (end - 0.1) * perSecond, end * perSecond) < silence) end -= 0.1;
  return end;
}

const thousandths = (seconds: number) => Math.round(seconds * 1000) / 1000;

/** What the page needs to draw a sound: the loudest moment in each of 3000 even stretches, ten for every bar on the widest page. */
export async function measureWave(sound: Buffer) {
  const audio = await decode("pipe:0", 8000, 2, MAX_SECONDS + 1, sound); // left and right apart: mixed, opposite sides would cancel out
  if (audio.length / 16000 > MAX_SECONDS) throw new SongError("This file is longer than 15 minutes.");
  return Array.from({ length: 3000 }, (_, i) => {
    let most = 0;
    for (let at = Math.floor((i * audio.length) / 3000); at < ((i + 1) * audio.length) / 3000; at++) most = Math.max(most, Math.abs(audio[at]));
    return thousandths(most);
  });
}

export async function analyzeTrack(file: string, hint: BeatHint = {}) {
  const audio = await decode(file, RATE, 1);
  const length = audio.length / RATE;
  if (length < 2) throw new SongError("This song is too short. Upload at least 2 seconds of music.");
  if (length > MAX_SECONDS) throw new SongError("This file is longer than 15 minutes. Upload one song at a time.");
  if (!(loudness(audio, 0, audio.length) > 0.0001)) throw new SongError("There is no sound in this file.");

  // With no clear beat the song is still split evenly, every 8 seconds, and no tempo is claimed.
  const { spacing, first, steady, wanders } = findBeat(audio, hint);
  const beat = (spacing * HOP) / RATE;
  const beats: number[] = [];
  for (let at = (first * HOP) / RATE; at < length; at += beat) beats.push(at);

  // Parts are two counts of eight. What comes before the first "1" belongs to the first part.
  const phase = steady ? findPhrase(audio, beats, hint) : 0;
  const soundEnd = findSoundEnd(audio, RATE);
  const eights = beats.filter((_, i) => i % 8 === phase % 8).map(thousandths);
  const starts = beats.filter((at, i) => i % 16 === phase && at >= 8 * beat && at <= soundEnd - 4 * beat).map(thousandths);
  const edges = [0, ...starts, thousandths(length)];
  const sections = starts.concat(edges.at(-1)!).map((end, i) => ({ label: "part", start: edges[i], end }));
  const bpm = steady ? Math.round(600 / beat) / 10 : null;
  const analysis: SongAnalysis = { sections, beat, eights, bpm, wanders };
  return { analysis, bpm, original_duration_ms: Math.round(length * 1000) };
}

/** One count of eight. The first can carry a lead-in, the last can be shorter. */
interface Eight {
  part: string;
  tag?: string;
  /** seconds in the song; `one` is where its count starts */
  start: number;
  one: number;
  end: number;
  score: number;
}

const JUMP_COST = 2; // a jump in the music is worth it only for clearly better music

/**
 * Chooses which counts of eight to use for every possible number of them, in song order.
 * Counts are never cut up here, so the dancers' "1" always falls where the next "1" would have been.
 */
function chooseEights(middle: Eight[], open: Eight[], finale: Eight[], most: number) {
  type Choice = { score: number; before: Choice | null; eight: Eight | null };
  const last = open.at(-1);
  const follows = (a: Eight | null | undefined, b: Eight) => !!a && Math.abs(a.end - b.one) < 0.01;
  // byCount[n] keeps the best choice of n counts that used the newest eight, and the best that did not
  let byCount: { used: Choice | null; skipped: Choice | null }[] = [{ used: null, skipped: { score: 0, before: null, eight: null } }];
  middle.forEach((eight, i) => {
    const previous = middle[i - 1];
    const sameParts = previous?.part === eight.part;
    const next: typeof byCount = Array.from({ length: Math.min(byCount.length + 1, most + 1) }, () => ({ used: null, skipped: null }));
    byCount.forEach(({ used, skipped }, n) => {
      const better = (a: Choice | null, b: Choice | null) => (!a || (b && b.score > a.score) ? b : a);
      if (eight.tag !== "MUST") {
        // leaving half a part behind costs a little, so parts stay whole when they can
        next[n].skipped = better(next[n].skipped, better(used && { ...used, score: used.score - (sameParts ? 0.3 : 0) }, skipped));
      }
      if (n + 1 > most) return;
      const add = (from: Choice | null, connected: boolean, half: boolean) =>
        from && { score: from.score + eight.score - (connected ? 0 : JUMP_COST) - (half ? 0.3 : 0), before: from, eight };
      const first = skipped?.eight === null;
      next[n + 1].used = better(add(used, follows(previous, eight), false), add(skipped, first && (!last || follows(last, eight)), sameParts));
    });
    byCount = next;
  });
  return byCount.map(({ used, skipped }) => {
    const ends = [used, skipped].filter((c): c is Choice => !!c).map((choice) => {
      const chosen: Eight[] = [];
      for (let c: Choice | null = choice; c?.eight; c = c.before) chosen.unshift(c.eight);
      const before = chosen.at(-1) ?? last;
      const connected = !finale.length || !before || follows(before, finale[0]);
      return { eights: [...open, ...chosen, ...finale], score: choice.score - (connected ? 0 : JUMP_COST) };
    });
    return ends.sort((a, b) => b.score - a.score)[0];
  });
}

/** Writes the cut as an MP3 and returns what was used. */
export async function buildCut(song: Song, file: string, output: string): Promise<CutMetadata> {
  const { analysis, target_duration_ms: targetMs } = song;
  const tags = song.section_tags ?? {};
  if (song.analysis_status !== "ready" || !analysis?.eights) throw new SongError("Find the parts of this song first.");
  if (!targetMs || targetMs < 0 || targetMs > 1_800_000) throw new SongError("Choose how long the cut should be first.");
  // The owner can edit the saved parts. analyzeTrack never makes such ones, and every part costs time.
  const beat = Number(analysis.beat);
  const saved = analysis.eights.map(Number);
  const even = saved.every((one, i) => (i ? Math.abs(one - saved[i - 1] - 8 * beat) < 0.01 : one >= 0));
  if (!even || !(beat > 0.2 && beat < 2) || !analysis.sections.length || analysis.sections.length > 250 || saved.length > 500) {
    throw new Error("saved parts were not made by this app");
  }

  const audio = await decode(file, CUT_RATE, 2);
  const songEnd = audio.length / 2 / CUT_RATE;
  const target = targetMs / 1000;
  const level = (from: number, to: number) => loudness(audio, Math.floor(from * CUT_RATE) * 2, Math.floor(to * CUT_RATE) * 2);
  const soundEnd = findSoundEnd(audio, CUT_RATE * 2);

  // The song as counts of eight, each knowing its part.
  const parts = nameSongSections(analysis.sections);
  const ones = saved.filter((one) => one < soundEnd - beat);
  const eights: Eight[] = ones.map((one, i) => {
    const end = ones[i + 1] ?? soundEnd;
    const part = parts.find((p) => one >= p.start - 0.01 && one < p.end - 0.01) ?? parts[parts.length - 1];
    return { part: part.name, tag: tags[part.name], start: i ? one : 0, one, end, score: 0 };
  });
  if (!eights.length) throw new SongError("This song is too short to cut.");
  const loudest = Math.max(...eights.map((e) => level(e.one, e.end))) || 1;
  eights.forEach((e, i) => (e.score = level(e.one, e.end) / loudest + (e.tag === "KEEP" ? 10 : 0) + (i ? 0 : 1)));

  // The last eight runs to the end of the song and is usually not a whole one, so nothing may follow it.
  const closing = eights[eights.length - 1];
  const whole = Math.abs(closing.end - closing.one - 8 * beat) < beat / 4;
  const usable = eights.filter((e) => e.tag !== "SKIP");
  if (!usable.length) throw new SongError("Every part is left out. Keep at least one part.");
  const open = usable.filter((e) => e.tag === "OPEN" && (e !== closing || whole));
  const finale = usable.filter((e) => e.tag === "FINALE");
  const closingInside = whole && closing.tag === "MUST" && finale.length > 0;
  const middle = usable.filter((e) => e.tag !== "OPEN" && e.tag !== "FINALE" && (e !== closing || closingInside));
  // The first eight can carry a long lead-in, which changes the length, so cuts without it are tried too.
  const [first] = eights;
  const noLeadIn = first.one > beat && first.tag !== "MUST" && middle.includes(first) ? middle.filter((e) => e !== first) : null;
  const followed = open.includes(closing) && middle.length + finale.length > 0;
  if (followed || closingInside) closing.end = closing.one + 8 * beat; // exactly, because something follows it

  // How long the last count may ring on: into the music after it, but never into a part that was left out.
  const ring = (list: Eight[]) => {
    const { end } = list.at(-1)!;
    const next = eights.find((e) => Math.abs(e.one - end) < 0.01);
    return list.at(-1) === closing || next?.tag === "SKIP" ? 0 : Math.max(0, Math.min(4 * beat, songEnd - end));
  };
  const measure = (list: Eight[]) => list.reduce((sum, e, i) => sum + e.end - (i ? e.one : e.start), 0);
  const most = Math.ceil((target * 1.1) / (8 * beat)) + 1;

  // Every way to end: on a count of eight that rings out, or with the song's own ending.
  const closingFree = usable.includes(closing) && !open.includes(closing);
  const endings = finale.length ? [finale] : closing.tag === "MUST" ? [[closing]] : closingFree ? [[], [closing]] : [[]];
  let best: { list: Eight[]; tail: number; speed: number; worth: number; four?: Eight } | null = null;
  let longestUnder: { list: Eight[]; tail: number } | null = null;
  // What was chosen can need more counts than fit at all. Then nothing is tried below, and this is the length to name.
  const kept = [...open, ...middle.filter((e) => e.tag === "MUST"), ...endings[0]];
  let shortest = kept.length ? measure(kept) + Math.min(beat, ring(kept)) : Infinity;
  for (const ending of endings) {
    for (const choice of [middle, noLeadIn].flatMap((from) => (from ? chooseEights(from, open, ending, most) : []))) {
      if (!choice?.eights.length) continue;
      // When eights are too coarse for a short cut, one that nobody asked for may be a count of four: the last one,
      // or, only if no other cut has the right length, the last one before a fixed ending.
      const list = choice.eights;
      const four = list.findLast((e) => e !== closing && !["MUST", "OPEN", "FINALE"].includes(e.tag ?? ""));
      const atEnd = four === list.at(-1);
      const shorter = four && list.map((e) => (e === four ? { ...e, end: e.one + 4 * beat } : e));
      for (const option of shorter ? [list, shorter] : [list]) {
        const music = measure(option);
        // what is left after the song's last whole count of eight can be half a second: not a cut on its own
        if (option.length === 1 && option[0] === closing && usable.length > 1 && music < 4 * beat) continue;
        const longestTail = ring(option);
        const tail = Math.min(longestTail, Math.max(Math.min(2 * beat, longestTail), target - music));
        const speed = target / (music + tail);
        shortest = Math.min(shortest, music + Math.min(beat, longestTail));
        if ((option === list || atEnd) && music + tail <= target + 0.001 && (!longestUnder || music + tail > measure(longestUnder.list) + longestUnder.tail)) longestUnder = { list: option, tail };
        if (speed < 0.95 || speed > 1.05) continue;
        const plainEnd = longestTail || option.at(-1) === closing ? 0 : 1; // an ending that cannot ring on is second best
        // the score leaves the ending out, so a last part marked "Keep if it fits" gets its points here
        const lastKept = !finale.length && ending[0]?.tag === "KEEP" ? closing.score : 0;
        const worth = ((choice.score + lastKept) * (target / (8 * beat))) / list.length - 40 * Math.abs(speed - 1) - plainEnd - (option === list ? 0 : atEnd ? 1 : 1000);
        if (!best || worth > best.worth) best = { list: option, tail, speed, worth, four: option === list || atEnd ? undefined : four };
      }
    }
  }
  if (!best && !longestUnder) {
    throw new SongError(
      kept.length
        ? `The parts you chose are ${durationInWords(shortest)} long and the cut is ${durationInWords(target)}. Choose a longer cut, or fewer parts.`
        : `The shortest cut of this song is ${durationInWords(Math.ceil(shortest))}. Choose a longer cut.`
    );
  }
  const { list, tail } = best ?? longestUnder!;
  const speed = best?.speed ?? 1;

  // Join the pieces. Each crossfade is short, centred on the "1", and made of music from outside the pieces, so no beat is lost.
  const pieces: { start: number; end: number }[] = [];
  list.forEach((e, i) => {
    const start = i ? e.one : e.start;
    const previous = pieces.at(-1);
    if (previous && Math.abs(previous.end - start) < 0.01) previous.end = e.end;
    else pieces.push({ start, end: e.end });
  });
  const music = pieces.reduce((sum, p) => sum + p.end - p.start, 0);
  const seconds = music + tail;
  const mix = new Float32Array(Math.ceil(seconds * CUT_RATE) * 2);
  const half = 0.02;
  const fade = tail || (list.at(-1) === closing ? 0 : beat); // with nothing to ring on into, the last beat fades instead
  let at = 0;
  const joins: number[] = [];
  pieces.forEach((piece, i) => {
    const isLast = i === pieces.length - 1;
    const before = i ? half : 0;
    const after = isLast ? tail : half;
    const span = piece.end - piece.start;
    const from = Math.round((piece.start - before) * CUT_RATE);
    const to = Math.round((at - before) * CUT_RATE);
    const count = Math.round((before + span + after) * CUT_RATE);
    for (let n = 0; n < count; n++) {
      const source = from + n;
      const place = to + n;
      if (source < 0 || source * 2 + 1 >= audio.length || place < 0 || place * 2 + 1 >= mix.length) continue;
      const t = n / CUT_RATE;
      let gain = 1;
      if (t < 2 * before) gain = Math.sin(((t / (2 * before)) * Math.PI) / 2);
      const left = before + span + after - t;
      if (isLast) {
        if (left < fade) gain *= (left / fade) ** 2;
      } else if (left < 2 * half) gain *= Math.sin(((left / (2 * half)) * Math.PI) / 2);
      mix[place * 2] += audio[source * 2] * gain;
      mix[place * 2 + 1] += audio[source * 2 + 1] * gain;
    }
    at += span;
    if (!isLast) joins.push(at * speed);
  });

  const final = seconds * speed;
  const filters = [
    ...(Math.abs(final - seconds) > 0.005 ? [`atempo=${(1 / speed).toFixed(8)}`] : []),
    "afade=t=in:d=0.01",
    "loudnorm=I=-14:TP=-1:LRA=11",
    ...["asetpts=N/SR/TB", "apad"],
  ];
  await ffmpeg(
    [
      ...["-f", "f32le", "-ar", `${CUT_RATE}`, "-ac", "2", "-i", "-", "-af", filters.join(",")],
      ...["-t", final.toFixed(6), "-c:a", "libmp3lame", "-b:a", "192k", output],
    ],
    Buffer.from(mix.buffer)
  );

  const used = [...new Set(list.map((e) => e.part))];
  const heard = Math.round((await decode(output, 8000, 1, 2 * MAX_SECONDS)).length / 8);
  const notes: string[] = [];
  if (!best) {
    const only = measure(usable) < target * 0.95;
    const why = only ? `This song has only ${formatDuration(heard)} of music that you have not left out` : `The nearest length that keeps the count is ${formatDuration(heard)}`;
    notes.push(`You asked for ${formatDuration(targetMs)}. ${why}, so the cut is ${formatDuration(heard)}.`);
  }
  if (best?.four) {
    notes.push(`To be exactly ${formatDuration(targetMs)}, this cut has one count of four instead of eight, in ${best.four.part.replace("part", "part ")}.`);
  }
  if ((closing.tag === "OPEN" || closing.tag === "MUST") && !list.includes(closing)) {
    notes.push(`The last ${durationInWords(closing.end - closing.one)} of the song are not in the cut. They are not a full count of eight, so nothing can follow them.`);
  }
  let quiet = 0; // seconds before the ring-out that are far below the loudest music, as in a long fade-out
  while (quiet < music && loudness(mix, (music - quiet - 0.5) * CUT_RATE * 2, (music - quiet) * CUT_RATE * 2) < loudest * 0.05) quiet += 0.5;
  if (quiet >= 3) {
    notes.push(`The last ${durationInWords(quiet + tail)} of this cut are almost silent, because the song is there. To end on sounding music, press “End here” on an earlier part.`);
  }
  if (analysis.wanders && joins.length) notes.push("This song speeds up and slows down, so listen to every join before you use the cut.");
  return {
    sections_used: used,
    sections_halved: used.filter((name) => list.filter((e) => e.part === name).length === 1 && eights.filter((e) => e.part === name).length > 1),
    crossfade_points: joins.map((join) => Math.round(join * 1000)),
    tempo_adjustment_pct: Math.round((speed - 1) * 1000) / 10,
    final_duration_ms: heard,
    made_with: { target_ms: targetMs, tags, one: saved[0], bpm: analysis.bpm },
    note: notes.join(" ") || null,
  };
}
