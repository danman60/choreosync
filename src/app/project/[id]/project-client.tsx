"use client";

import { useState, useCallback, useEffect, useRef } from "react";
import { downloadZip } from "client-zip";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  ArrowLeft,
  Upload,
  Music,
  Clock,
  Disc3,
  Download,
  Trash2,
  Wand2,
} from "lucide-react";
import Link from "next/link";
import { DropZone } from "@/components/drop-zone";
import theme from "@/components/editor-theme.module.css";
import { saveCut } from "@/lib/save-cut";
import { cn, NO_CONNECTION, problemText } from "@/lib/utils";
import type { Project, Song, RoutineType } from "@/lib/types";
import { ROUTINE_LABELS, ROUTINE_DURATIONS, formatDuration, isCutOld } from "@/lib/types";

interface Props {
  project: Project;
  songs: Song[];
  userId: string;
}

const MAX_FILE_SIZE = 50 * 1024 * 1024;
const ALLOWED_EXTENSIONS = /\.(mp3|wav)$/i;

function statusBadge(status: string) {
  switch (status) {
    case "ready":
      return <Badge variant="default" className="bg-green-600">Parts found</Badge>;
    case "analyzing":
    case "generating":
      return <Badge variant="secondary">Finding the parts…</Badge>;
    case "failed":
      return <Badge variant="destructive">Could not find the parts</Badge>;
    default:
      return <Badge variant="outline">Parts not found yet</Badge>;
  }
}

export function ProjectClient({ project, songs, userId }: Props) {
  const [uploading, setUploading] = useState(false);
  const [finding, setFinding] = useState(false);
  const [zipping, setZipping] = useState(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const ownLength = useRef<Record<string, number>>({}); // by song: another type overwrites the saved length
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const router = useRouter();
  const supabase = createClient();

  const handleUpload = useCallback(
    async (files: FileList | null) => {
      if (!files || files.length === 0) return;
      setUploading(true);
      setError(null);

      const fileArray = Array.from(files);
      const failed: string[] = [];

      for (const file of fileArray) {
        if (!ALLOWED_EXTENSIONS.test(file.name)) {
          setError(`${file.name}: Only MP3 and WAV files are supported.`);
          setUploading(false);
          return;
        }
        if (file.size > MAX_FILE_SIZE) {
          setError(`${file.name}: File too large (max 50MB).`);
          setUploading(false);
          return;
        }
      }

      for (let i = 0; i < fileArray.length; i++) {
        const file = fileArray[i];
        setUploadProgress(`Uploading ${i + 1} of ${fileArray.length}: ${file.name}`);

        // The stored name leaves out the song's own name: storage refuses accents, brackets and other common characters.
        const storagePath = `${userId}/${project.id}/${crypto.randomUUID()}${file.name.slice(-4).toLowerCase()}`;

        const { error: uploadError } = await supabase.storage
          .from("choreosync")
          .upload(storagePath, new File([file], file.name, { type: /\.wav$/i.test(file.name) ? "audio/wav" : "audio/mpeg" })); // storage refuses some names computers give a WAV

        if (uploadError) {
          console.error("upload failed:", uploadError);
          failed.push(file.name);
          continue;
        }

        const { error: insertError } = await supabase.from("cs_songs").insert({
          project_id: project.id,
          user_id: userId,
          original_filename: file.name,
          storage_path: storagePath,
        });

        if (insertError) {
          // no code means the answer got lost: the song may be saved, so its file stays
          if (insertError.code) await supabase.storage.from("choreosync").remove([storagePath]);
          console.error("song could not be saved:", insertError);
          failed.push(file.name);
        }
      }

      if (failed.length) setError(`${failed.join(", ")} could not be uploaded. Check your connection and try again.`);
      setUploading(false);
      setUploadProgress(null);
      router.refresh();
    },
    [supabase, userId, project.id, router]
  );

  // A song can be worked on from its own page or another tab: keep looking for the result.
  const working = songs.some((s) => s.analysis_status === "analyzing" || s.cut_status === "generating");
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(timer);
  }, [working, router]);

  async function updateRoutineType({ id: songId, routine_type, target_duration_ms }: Song, routineType: RoutineType) {
    if (routine_type === "custom" && target_duration_ms) ownLength.current[songId] = target_duration_ms;
    const targetMs =
      routineType === "custom" ? ownLength.current[songId] ?? 150000 : ROUTINE_DURATIONS[routineType]; // 2:30 until they change it on the song page

    setError(null);
    const { error: saveError } = await supabase
      .from("cs_songs")
      .update({ routine_type: routineType, target_duration_ms: targetMs })
      .eq("id", songId);
    if (saveError) setError("Your last change could not be saved. Check your connection and try again.");

    router.refresh();
  }

  async function deleteSong(song: Song) {
    if (!window.confirm(`Delete ${song.original_filename} and its cut?`)) return;
    // the deleted row names its files as they are now, this page may be older than the last cut
    const { data: deleted, error } = await supabase.from("cs_songs").delete().eq("id", song.id).select("storage_path, cut_storage_path").maybeSingle();
    if (error) { setError("Could not delete the song."); return; }
    const paths = [deleted?.storage_path, deleted?.cut_storage_path].filter(Boolean) as string[];
    const { error: cleanupError } = paths.length ? await supabase.storage.from("choreosync").remove(paths) : { error: null };
    if (cleanupError) setError("The song was removed, but its stored audio could not be cleared.");
    router.refresh();
  }

  async function downloadSong(song: Song) {
    setError(null);
    await saveCut(song.id).catch((err) => setError(problemText(err)));
  }

  async function analyzeAll() {
    setFinding(true);
    setError(null);
    const pending = songs.filter(
      (s) => s.analysis_status === "pending" || s.analysis_status === "failed"
    );
    const problems: string[] = [];
    for (const song of pending) {
      // This list can be old. Finding the parts again would clear the choices made for them since.
      const { data: now } = await supabase.from("cs_songs").select("analysis_status").eq("id", song.id).maybeSingle();
      if (now?.analysis_status === "ready") continue;
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songId: song.id }),
      }).catch(() => null);
      if (!response) {
        problems.push(NO_CONNECTION);
        break;
      }
      if (!response.ok && response.status !== 409) {
        const data = await response.json().catch(() => null);
        problems.push(`${song.original_filename}: ${data?.error ?? "The server took too long to answer. Try again."}`);
      }
    }
    if (problems.length) setError(problems.join(" "));
    setFinding(false);
    router.refresh();
  }

  /** One zip with every cut. If a single one cannot be fetched, nothing is saved and the page says which. */
  async function downloadAllCuts() {
    setZipping(true);
    setError(null);
    try {
      const response = await fetch("/api/download/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ songIds: cutsReady.map((s) => s.id) }),
      });
      const { downloads } = (await response.json().catch(() => ({}))) as { downloads?: { songId: string; url: string; filename: string }[] };
      const names = new Map<string, number>();
      const files = await Promise.all(
        cutsReady.map(async (song) => {
          const found = downloads?.find((d) => d.songId === song.id);
          const audio = found && (await fetch(found.url).catch(() => null));
          if (!audio?.ok) throw new Error(`The cut of ${song.original_filename} could not be fetched, so nothing was downloaded. Try again.`);
          const same = names.get(found!.filename) ?? 0;
          names.set(found!.filename, same + 1);
          return { name: same ? found!.filename.replace(/\.mp3$/, ` (${same + 1}).mp3`) : found!.filename, input: await audio.blob() };
        })
      );
      const url = URL.createObjectURL(await downloadZip(files).blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = `${project.name.replace(/[\\/:*?"<>|]/g, " ").trim() || "Project"} cuts.zip`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      setError(problemText(err));
    } finally {
      setZipping(false);
    }
  }

  const pendingAnalysis = songs.filter(
    (s) => s.analysis_status === "pending" || s.analysis_status === "failed"
  );
  const cutsReady = songs.filter((s) => s.cut_status === "ready");

  return (
    <div className={cn(theme.workspace, "min-h-screen bg-gray-50")}>
      <header className="border-b bg-white">
        <div className="mx-auto max-w-5xl flex items-center gap-3 px-4 py-3">
          <Button asChild variant="ghost" size="icon" className="h-11 w-11 sm:h-9 sm:w-9">
            <Link href="/dashboard" aria-label="Back to projects">
              <ArrowLeft className="h-4 w-4" aria-hidden />
            </Link>
          </Button>
          <span className="text-xl font-bold text-gray-900">
            Choreo<span className="text-violet-600">Sync</span>
          </span>
        </div>
      </header>

      <main data-anim="page" className="mx-auto max-w-5xl px-4 py-5 sm:py-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="text-balance break-words text-2xl font-bold text-gray-900">{project.name}</h1>
            <p className="text-sm text-gray-500">
              {songs.length} song{songs.length !== 1 ? "s" : ""}
              {cutsReady.length > 0 &&
                ` / ${cutsReady.length} cut${cutsReady.length !== 1 ? "s" : ""} ready`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {pendingAnalysis.length > 0 && (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={analyzeAll} disabled={finding}>
                <Wand2 className="mr-2 h-4 w-4" />
                {finding ? "Finding the parts…" : `Find the parts in ${pendingAnalysis.length} song${pendingAnalysis.length !== 1 ? "s" : ""}`}
              </Button>
            )}
            {cutsReady.length > 0 && (
              <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={downloadAllCuts} disabled={zipping}>
                <Download className="mr-2 h-4 w-4" />
                {zipping ? "Getting the cuts…" : "Download All"}
              </Button>
            )}
            <input
              ref={uploadInput}
              type="file"
              accept=".mp3,.wav,audio/mpeg,audio/wav"
              multiple
              className="hidden"
              onChange={(e) => {
                handleUpload(e.target.files);
                e.target.value = ""; // or the browser ignores the same file chosen again after a failed upload
              }}
              disabled={uploading}
            />
            <Button type="button" size="sm" className="min-h-11 sm:min-h-8" disabled={uploading} onClick={() => uploadInput.current?.click()}>
              <Upload className="mr-2 h-4 w-4" aria-hidden />
              {uploading ? "Uploading..." : "Upload"}
            </Button>
          </div>
        </div>

        {uploadProgress && (
          <div role="status" className="mb-4 rounded-lg bg-violet-50 border border-violet-200 px-4 py-2 text-sm text-violet-700">
            {uploadProgress}
            <div className="cs-wait mt-2" aria-hidden />
          </div>
        )}

        {error && (
          <div role="alert" className="sticky top-2 z-10 mb-4 rounded-lg bg-red-50 border border-red-200 px-4 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {songs.length === 0 ? (
          <DropZone onDrop={(files) => handleUpload(files)} disabled={uploading}>
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Music className="h-12 w-12 text-gray-300 mb-4" />
              <h3 className="text-lg font-medium text-gray-900 mb-1">
                No songs yet
              </h3>
              <p className="text-sm text-gray-500 mb-4">
                Drag & drop MP3 or WAV files here, or use the Upload button.
              </p>
            </div>
          </DropZone>
        ) : (
          <div data-anim="stagger" className="space-y-3">
            {songs.map((song) => (
              <Card key={song.id} className="py-0 hover:shadow-sm transition-shadow">
                <CardContent className="flex flex-wrap items-center gap-3 px-4 py-4 sm:flex-nowrap sm:gap-4 sm:px-6">
                  <Link href={`/song/${song.id}`} aria-hidden="true" tabIndex={-1} className="shrink-0">
                    <Disc3 className="h-8 w-8 text-violet-500 hover:text-violet-700 transition-colors" />
                  </Link>

                  <div className="flex-1 basis-[calc(100%-3rem)] min-w-0 sm:basis-auto">
                    <Link
                      href={`/song/${song.id}`}
                      className="text-sm font-medium text-gray-900 hover:text-violet-600 break-words block"
                    >
                      {song.original_filename}
                    </Link>
                    <div className="flex flex-wrap items-center gap-2 mt-1">
                      {song.original_duration_ms && (
                        <span className="flex items-center gap-1 text-xs text-gray-500">
                          <Clock className="h-3 w-3" />
                          {formatDuration(song.original_duration_ms)}
                        </span>
                      )}
                      {song.bpm && (
                        <span className="text-xs text-gray-500">
                          {song.bpm} BPM
                        </span>
                      )}
                      {statusBadge(song.analysis_status)}
                      {song.cut_status === "ready" && (
                        <Badge className="bg-violet-600">{isCutOld(song) ? "Cut from before your last change" : "Cut ready"}</Badge>
                      )}
                    </div>
                  </div>

                  <div className="hidden sm:block">
                    <Select
                      value={song.routine_type || ""}
                      onValueChange={(v) =>
                        updateRoutineType(song, v as RoutineType)
                      }
                    >
                      <SelectTrigger className="w-44">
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
                  </div>

                  <div className="flex w-full shrink-0 justify-end gap-1 sm:w-auto">
                    {song.cut_status === "ready" && (
                      <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" aria-label={`Download cut for ${song.original_filename}`} onClick={() => downloadSong(song)}>
                        <Download className="h-4 w-4" aria-hidden />
                        <span className="sm:sr-only">Download cut</span>
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`Delete ${song.original_filename}`}
                      onClick={() => deleteSong(song)}
                      className="min-h-11 text-red-500 hover:text-red-700 sm:min-h-8"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                      <span className="sm:sr-only">Delete</span>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}

            {/* Drop zone at bottom for adding more */}
            <DropZone onDrop={(files) => handleUpload(files)} disabled={uploading} />
          </div>
        )}
      </main>
    </div>
  );
}
