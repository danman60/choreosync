"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowLeft,
  Wand2,
  Scissors,
  Download,
  RefreshCw,
  Loader2,
  CheckCircle2,
} from "lucide-react";
import Link from "next/link";
import { WaveformPlayer } from "@/components/waveform-player";
import type { PlayerControls } from "@/components/waveform-player";
import { SectionTagger } from "@/components/section-tagger";
import { TempoPanel } from "@/components/tempo-panel";
import theme from "@/components/editor-theme.module.css";
import { cn, problemText } from "@/lib/utils";
import type { Song, RoutineType, SectionTag } from "@/lib/types";
import { ROUTINE_LABELS, ROUTINE_DURATIONS, formatDuration, isCutOld, nameSongSections, withoutStuckJob } from "@/lib/types";

interface Props {
  song: Song;
  audioUrl: string | null;
  cutAudioUrl: string | null;
}

/** How long the work has taken so far. A clock, not a percentage: the server does not report how far it is. */
function Working({ since }: { since?: string }) {
  const [start] = useState(() => {
    const [now, saved] = [Date.now(), since ? Date.parse(since) : NaN];
    return now - saved >= 0 && now - saved < 10 * 60_000 ? saved : now; // a page opened mid-job counts from when the job began
  });
  const [now, setNow] = useState(start);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <div className="cs-wait mx-auto mt-4 max-w-xs" aria-hidden />
      <p className="mt-2 text-xs tabular-nums text-gray-600">{formatDuration(Math.max(0, now - start))} so far</p>
    </>
  );
}

const LENGTH_HINT = "Enter a duration from 0:01 to 10:59.";
const NOT_SAVED = "Your last change could not be saved. Check your connection and try again.";

export function SongClient({ song: initialSong, audioUrl, cutAudioUrl }: Props) {
  const [song, setSong] = useState(initialSong);
  const [sectionTags, setSectionTags] = useState<Record<string, SectionTag>>(
    initialSong.section_tags || {}
  );
  const [analyzing, setAnalyzing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const supabase = createClient();

  const sections = song.analysis?.sections || [];
  const fullSong = useRef<PlayerControls>(null);
  const cutIsOld = isCutOld({ ...song, section_tags: sectionTags });
  // "part4" in the saved cut is shown as "Part 4", the name the choices list uses.
  const partName = (name: string) => {
    const index = nameSongSections(sections).findIndex((section) => section.name === name);
    return `${index < 0 ? name : `Part ${index + 1}`}${song.cut_metadata?.sections_halved?.includes(name) ? " (one count of eight)" : ""}`;
  };

  // Changes are saved one after the other, so an earlier one that is slow can never land on top of a later one.
  const saving = useRef<Promise<boolean>>(Promise.resolve(true));
  function save(change: Partial<Song>) {
    saving.current = saving.current
      .then(async () => {
        // Saving to a song that is gone is no error, it just gives no row back.
        const { data } = await supabase.from("cs_songs").update(change).eq("id", song.id).select("id");
        if (!data?.length) return false;
        router.refresh(); // or the browser's Back button brings back this page as it was before the change
        return true;
      })
      .catch(() => false);
    return saving.current;
  }

  const reload = useCallback(async () => {
    let last, saved, row;
    do {
      last = saving.current;
      saved = await last;
      ({ data: row } = await supabase.from("cs_songs").select("*").eq("id", song.id).single<Song>());
    } while (saving.current !== last); // something was changed while reading, so read again
    if (!row) return;
    const data = withoutStuckJob(row);
    setSong(data);
    if (saved) setSectionTags(data.section_tags ?? {}); // new parts start without choices
    if (data.analysis_status !== "analyzing" && data.cut_status !== "generating") router.refresh();
    return data;
  }, [supabase, song.id, router]);

  // This page can be opened while the server is still working on the song: keep looking for the result.
  const working = song.analysis_status === "analyzing" || song.cut_status === "generating";
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(async () => {
      const now = await reload();
      const states = [now?.analysis_status, now?.cut_status];
      // the work ended well, so "the connection dropped" or "already working" is over
      if (now && !states.some((state) => state === "analyzing" || state === "generating" || state === "failed")) setError(null);
    }, 3000);
    return () => clearInterval(timer);
  }, [working, reload]);

  async function handleAnalyze(beat?: { tempo: number; one?: number }) {
    setAnalyzing(true);
    setError(null);
    try {
      await saving.current; // the server clears the choices, a late save must not bring them back
      const resp = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songId: song.id, ...beat }),
      });
      const data = await resp.json().catch(() => ({ error: "The server took too long to answer. Try again." }));
      if (!resp.ok) throw new Error(data.error);

      setSectionTags({});
      await reload();
    } catch (err) {
      setError(problemText(err));
      // A lost answer does not stop the server: keep looking, also once the connection is back.
      if (err instanceof TypeError) setSong((s) => ({ ...s, analysis_status: "analyzing" }));
      else await reload();
    } finally {
      setAnalyzing(false);
    }
  }

  async function handleGenerate() {
    const isCustom = song.routine_type === "custom";
    if (isCustom && !customFits) return setError(LENGTH_HINT);
    setGenerating(true);
    setError(null);
    try {
      // The cut is made from what this page shows, whatever was saved before.
      const shown = { section_tags: sectionTags, routine_type: song.routine_type, target_duration_ms: isCustom ? customMs : song.target_duration_ms };
      if (!(await save(shown))) throw new Error(NOT_SAVED);

      const resp = await fetch("/api/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songId: song.id }),
      });
      const data = await resp.json().catch(() => ({ error: "The server took too long to answer. Try again." }));
      if (!resp.ok) throw new Error(data.error);

      await reload();
    } catch (err) {
      setError(problemText(err));
      if (err instanceof TypeError) setSong((s) => ({ ...s, cut_status: "generating" }));
      else await reload();
    } finally {
      setGenerating(false);
    }
  }

  async function handleDownload() {
    setDownloading(true);
    try {
      const resp = await fetch(`/api/download?songId=${song.id}&type=cut`);
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error);

      // Trigger browser download
      const a = document.createElement("a");
      a.href = data.url;
      a.download = data.filename;
      a.click();
    } catch (err) {
      setError(problemText(err));
    } finally {
      setDownloading(false);
    }
  }

  function exportRecitalCut() {
    const durationMs = song.cut_duration_ms;
    if (song.cut_status !== "ready" || !durationMs || durationMs <= 0) return;

    const title = song.original_filename.replace(/\.[^.]+$/, "");
    const metadata = {
      version: 1,
      source: "choreosync",
      projectId: song.project_id,
      songId: song.id,
      songTitle: title,
      cutDurationMs: durationMs,
      cutFilename: `cut-${title}.mp3`,
      sourceUpdatedAt: song.updated_at,
    };
    const blob = new Blob([JSON.stringify(metadata, null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `choreosync-cut-${song.id}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const [customMinutes, setCustomMinutes] = useState(
    song.routine_type === "custom" && song.target_duration_ms
      ? Math.floor(song.target_duration_ms / 60000)
      : 2
  );
  const [customSeconds, setCustomSeconds] = useState(
    song.routine_type === "custom" && song.target_duration_ms
      ? Math.round((song.target_duration_ms % 60000) / 1000)
      : 30
  );

  const customMs = (customMinutes * 60 + customSeconds) * 1000;
  const customFits =
    Number.isInteger(customMinutes) && Number.isInteger(customSeconds) &&
    customMinutes >= 0 && customMinutes <= 10 && customSeconds >= 0 && customSeconds <= 59 && customMs > 0;

  /** Shows a change at once and saves it. A message about how it was before goes away. */
  async function change(changed: Partial<Song>) {
    setError(null);
    setSong((s) => ({ ...s, ...changed }));
    if (!(await save(changed))) setError(NOT_SAVED);
  }

  function updateRoutineType(routineType: RoutineType) {
    const targetMs = routineType !== "custom" ? ROUTINE_DURATIONS[routineType] : customFits ? customMs : song.target_duration_ms;
    change({ routine_type: routineType, target_duration_ms: targetMs });
  }

  function updateCustomDuration() {
    if (!customFits) setError(LENGTH_HINT);
    else if (customMs !== song.target_duration_ms) change({ target_duration_ms: customMs });
    else if (error === LENGTH_HINT) setError(null);
  }

  function changeTags(tags: Record<string, SectionTag>) {
    setSectionTags(tags);
    change({ section_tags: tags });
  }

  function handleTagChange(sectionName: string, tag: SectionTag | null) {
    const next = { ...sectionTags };
    if (tag === null) {
      delete next[sectionName];
    } else {
      next[sectionName] = tag;
    }
    changeTags(next);
  }

  const isAnalyzed = song.analysis_status === "ready";
  const isAnalyzing = song.analysis_status === "analyzing" || analyzing;
  const hasRoutineType = !!song.routine_type && !!song.target_duration_ms;
  const isCutReady = song.cut_status === "ready";
  const isGenerating = song.cut_status === "generating" || generating;

  return (
    <div className={cn(theme.workspace, "min-h-screen bg-gray-50")}>
      <header className="border-b bg-white">
        <div className="mx-auto max-w-5xl flex items-center gap-3 px-4 py-3">
          <Button asChild variant="ghost" size="icon" className="h-11 w-11 sm:h-9 sm:w-9">
            <Link href={`/project/${song.project_id}`} aria-label="Back to project">
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
          <span className="text-xl font-bold text-gray-900">
            Choreo<span className="text-violet-600">Sync</span>
          </span>
        </div>
      </header>

      <main data-anim="page" className="mx-auto max-w-5xl space-y-5 px-4 py-5 sm:space-y-6 sm:py-8">
        {/* Song header */}
        <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
          <div className="min-w-0 flex-1">
            <h1 className="text-balance break-words text-xl font-bold text-gray-900 sm:text-2xl">
              {song.original_filename}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-3 tabular-nums">
              {song.bpm && (
                <span className="text-sm text-gray-500">
                  {song.bpm} BPM
                </span>
              )}
              {song.original_duration_ms && (
                <span className="text-sm text-gray-500">
                  {formatDuration(song.original_duration_ms)}
                </span>
              )}
              <Badge
                variant={
                  isAnalyzed
                    ? "default"
                    : song.analysis_status === "failed"
                    ? "destructive"
                    : "secondary"
                }
                className={isAnalyzed ? "bg-green-600" : ""}
              >
                {song.analysis_status === "ready"
                  ? "Parts found"
                  : song.analysis_status === "analyzing"
                  ? "Finding the parts…"
                  : song.analysis_status === "failed"
                  ? "Could not find the parts"
                  : "Parts not found yet"}
              </Badge>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2 lg:justify-end">
            <Select
              value={song.routine_type || ""}
              onValueChange={(v) => updateRoutineType(v as RoutineType)}
            >
              <SelectTrigger aria-label="Routine type" className="min-h-11 w-full sm:min-h-9 sm:w-48">
                <SelectValue placeholder="Routine type" />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(ROUTINE_LABELS).map(([key, label]) => (
                  <SelectItem key={key} value={key}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {song.routine_type === "custom" && (
              <div role="group" aria-labelledby="cut-length" className="flex flex-wrap items-end gap-2">
                <p id="cut-length" className="w-0 min-w-full text-sm font-medium text-gray-900">Length of the cut</p>
                <label className="grid gap-1 text-xs font-medium text-gray-600">
                  Minutes
                  <Input
                    type="number"
                    min={0}
                    max={10}
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(Number(e.target.value))}
                    onBlur={updateCustomDuration}
                    className="min-h-11 w-20 text-center tabular-nums sm:min-h-9"
                  />
                </label>
                <span aria-hidden className="pb-3 text-sm text-gray-500 sm:pb-2">:</span>
                <label className="grid gap-1 text-xs font-medium text-gray-600">
                  Seconds
                  <Input
                    type="number"
                    min={0}
                    max={59}
                    value={customSeconds}
                    onChange={(e) => setCustomSeconds(Number(e.target.value))}
                    onBlur={updateCustomDuration}
                    className="min-h-11 w-20 text-center tabular-nums sm:min-h-9"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Waveform + Original Audio */}
        {audioUrl && (
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">The full song</CardTitle>
            </CardHeader>
            <CardContent>
              <WaveformPlayer
                ref={fullSong}
                audioUrl={audioUrl}
                sections={isAnalyzed ? sections : undefined}
                sectionTags={sectionTags}
              />
            </CardContent>
          </Card>
        )}

        {/* Analyze button */}
        {!isAnalyzed && !isAnalyzing && (
          <Button onClick={() => handleAnalyze()} disabled={analyzing} size="lg">
            <Wand2 className="mr-2 h-4 w-4" />
            Find the parts of this song
          </Button>
        )}

        {isAnalyzing && (
          <Card>
            <CardContent role="status" className="py-8 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-violet-600 mx-auto mb-3" />
              <p className="text-sm text-gray-600">
                Listening to the song to find its parts and its beat…
              </p>
              <p className="text-xs text-gray-600 mt-1">
                This usually takes less than a minute.
              </p>
              <Working since={analyzing ? undefined : song.updated_at} />
            </CardContent>
          </Card>
        )}

        {isAnalyzed && !isAnalyzing && (
          <TempoPanel
            bpm={song.bpm}
            wanders={!!song.analysis?.wanders}
            hasChoices={Object.keys(sectionTags).length > 0}
            busy={isGenerating || !audioUrl}
            player={() => fullSong.current}
            onChange={handleAnalyze}
          />
        )}

        {/* Section Tagger (Phase 3) */}
        {isAnalyzed && sections.length > 0 && (
          <SectionTagger
            sections={sections}
            sectionTags={sectionTags}
            targetDurationMs={song.target_duration_ms}
            onTagChange={handleTagChange}
            onClear={() => changeTags({})}
            onPlay={(section) => fullSong.current?.play(section.start, section.end)}
          />
        )}

        {/* Generate Cut button */}
        {isAnalyzed && hasRoutineType && (
          <div className="flex flex-wrap gap-3">
            <Button
              onClick={handleGenerate}
              disabled={isGenerating || isAnalyzing}
              variant={isCutReady && !cutIsOld ? "outline" : "default"}
              size="lg"
              className="min-h-11 flex-1 sm:flex-none"
            >
              {isGenerating ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : isCutReady ? (
                <RefreshCw className="mr-2 h-4 w-4" />
              ) : (
                <Scissors className="mr-2 h-4 w-4" />
              )}
              {isCutReady ? "Make the cut again" : isGenerating ? "Making the cut…" : "Make the cut"}
            </Button>

            {isCutReady && (
              <Button
                variant={cutIsOld || isGenerating ? "outline" : "default"}
                size="lg"
                onClick={handleDownload}
                disabled={downloading}
                className="min-h-11 flex-1 sm:flex-none"
              >
                <Download className="mr-2 h-4 w-4" />
                {downloading ? "Getting it ready…" : "Download the cut"}
              </Button>
            )}
          </div>
        )}

        {isGenerating && (
          <Card>
            <CardContent role="status" className="py-8 text-center">
              <Loader2 className="h-8 w-8 animate-spin text-violet-600 mx-auto mb-3" />
              <p className="text-sm text-gray-600">
                Making your cut: joining the parts smoothly and evening out the volume…
              </p>
              <p className="text-xs text-gray-600 mt-1">
                This usually takes less than a minute.
              </p>
              <Working since={generating ? undefined : song.updated_at} />
            </CardContent>
          </Card>
        )}

        {/* Cut Preview */}
        {isCutReady && cutAudioUrl && (
          <Card className="border-violet-200 bg-violet-50">
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-base">
                  {!cutIsOld && <CheckCircle2 key={song.cut_storage_path} data-anim="pop" className="h-5 w-5 text-green-600" aria-hidden />}
                  Competition Cut
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2 tabular-nums">
                  {song.cut_duration_ms && (
                    <Badge variant="outline" className="border-violet-300 text-violet-700">
                      {formatDuration(song.cut_duration_ms)}
                    </Badge>
                  )}
                  {song.cut_metadata?.tempo_adjustment_pct !== undefined &&
                    song.cut_metadata.tempo_adjustment_pct !== 0 && (
                      <Badge variant="outline" className="border-gray-300 text-gray-600">
                        {/* the number is the change in length: above zero means the music was slowed */}
                        {song.cut_metadata.tempo_adjustment_pct > 0 ? "Slowed to fit" : "Sped up to fit"}:{" "}
                        {Math.abs(song.cut_metadata.tempo_adjustment_pct)}% {song.cut_metadata.tempo_adjustment_pct > 0 ? "longer" : "shorter"}
                      </Badge>
                    )}
                </div>
              </div>
            </CardHeader>
            <CardContent>
              {cutIsOld && (
                <p role="status" className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">
                  This cut is from before your last change. Press &ldquo;Make the cut again&rdquo; to hear the change.
                </p>
              )}
              {song.cut_metadata?.note && (
                <p className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900">{song.cut_metadata.note}</p>
              )}
              <WaveformPlayer audioUrl={cutAudioUrl} />
              {song.cut_duration_ms != null && song.cut_duration_ms > 0 && (
                <div className="mt-4 space-y-2 border-t border-violet-200 pt-4">
                  <p className="text-sm text-gray-700">This cut is {(song.cut_duration_ms / 1000).toFixed(3)} seconds long. To add its title and length to your StudioBeat recital, download the recital details.</p>
                  <Button variant="outline" className="min-h-11 max-w-full sm:min-h-9" onClick={exportRecitalCut}>
                    <Download className="mr-2 h-4 w-4" />
                    Download recital details
                  </Button>
                </div>
              )}
              {song.cut_metadata?.sections_used && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <span className="text-xs text-gray-500">Parts used:</span>
                  {song.cut_metadata.sections_used.map((s, i) => (
                    <Badge key={i} variant="outline" className="border-violet-200 bg-white text-xs text-gray-700">
                      {partName(s)}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        )}

        {/* Prompt if missing routine type */}
        {isAnalyzed && !hasRoutineType && (
          <Card>
            <CardContent className="py-6 text-center">
              <p className="text-sm text-gray-600">
                Choose a routine type at the top. It sets how long the cut should be.
              </p>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  );
}
