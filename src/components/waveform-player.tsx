"use client";

import { useRef, useEffect, useState, useCallback, useImperativeHandle } from "react";
import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { Play, Pause, SkipBack } from "lucide-react";
import { formatDuration, nameSongSections } from "@/lib/types";
import type { SongSection, SectionTag } from "@/lib/types";
import { TAGS } from "@/components/section-tagger";

/** What a page can do with the player: play a stretch of the song, and ask where the song is. */
export interface PlayerControls {
  play: (from?: number, to?: number) => void;
  time: () => number;
}

interface Props {
  ref?: Ref<PlayerControls>;
  audioUrl: string;
  /** Answers with the shape of the same sound. */
  waveUrl: string;
  sections?: SongSection[];
  sectionTags?: Record<string, SectionTag>;
  onTimeUpdate?: (time: number) => void;
}

/** The player that was started last. The song and the cut share a page, and only one of them may be heard. */
let sounding: import("wavesurfer.js").default | undefined;

export function WaveformPlayer({
  ref,
  audioUrl,
  waveUrl,
  sections,
  sectionTags,
  onTimeUpdate,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const wavesurferRef = useRef<import("wavesurfer.js").default | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [readyUrl, setReadyUrl] = useState<string | null>(null);
  const [errorUrl, setErrorUrl] = useState<string | null>(null);
  const file = audioUrl.split("?")[0]; // a fresh link to the same file must not stop the music
  const ready = readyUrl === file;
  const failed = errorUrl === file;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let cancelled = false;
    let ws: import("wavesurfer.js").default | undefined;
    const waiting = new AbortController();
    const tooLong = setTimeout(() => waiting.abort(), 10_000);

    async function init() {
      const [{ default: WaveSurfer }, wave] = await Promise.all([
        import("wavesurfer.js"),
        fetch(waveUrl, { signal: waiting.signal }).then((r) => (r.ok ? r.json() : undefined)).catch(() => undefined),
      ]);
      if (cancelled) return;
      const player = WaveSurfer.create({
        container: container!,
        waveColor: "#c4b5fd",
        progressColor: "#7c3aed",
        cursorColor: "#4c1d95",
        cursorWidth: 2,
        barWidth: 2,
        barGap: 1,
        barRadius: 2,
        height: 100,
        normalize: true,
        url: audioUrl,
        // Given the wave, the library plays the sound while it comes in. Without it, or when it takes too long, it fetches the whole file first.
        peaks: wave && [wave],
      });

      ws = player;
      player.on("ready", () => {
        if (cancelled) return;
        setDuration(player.getDuration());
        setCurrentTime(0);
        setPlaying(false);
        setErrorUrl(null);
        setReadyUrl(file);
      });

      player.on("error", () => {
        if (!cancelled) {
          setErrorUrl(file);
          setReadyUrl(null);
          setPlaying(false);
        }
      });
      player.on("timeupdate", (time: number) => {
        if (cancelled) return;
        setCurrentTime(time);
        onTimeUpdate?.(time);
      });

      player.on("play", () => {
        if (sounding !== player) sounding?.pause();
        sounding = player;
        setPlaying(true);
      });
      player.on("pause", () => setPlaying(false));
      player.on("finish", () => setPlaying(false));
      wavesurferRef.current = player;
    }

    init().catch(() => {
      if (!cancelled) setErrorUrl(file);
    });

    return () => {
      cancelled = true;
      clearTimeout(tooLong);
      waiting.abort();
      wavesurferRef.current = null;
      if (sounding === ws) sounding = undefined;
      ws?.destroy();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  const play = useCallback((from?: number, to?: number) => void wavesurferRef.current?.play(from, to), []);
  useImperativeHandle(ref, () => ({ play, time: () => wavesurferRef.current?.getCurrentTime() ?? 0 }), [play]);

  const togglePlay = useCallback(() => {
    wavesurferRef.current?.playPause();
  }, []);

  const restart = useCallback(() => {
    wavesurferRef.current?.seekTo(0);
    wavesurferRef.current?.pause();
    setPlaying(false);
  }, []);

  return (
    <div className="space-y-2">
      {/* Section overlay bar */}
      {ready && sections && sections.length > 0 && duration > 0 && (
        <div data-anim="bars" className="relative h-11 rounded overflow-hidden bg-gray-100">
          {nameSongSections(sections).map((sec, index) => {
            const left = (sec.start / duration) * 100;
            const width = ((sec.end - sec.start) / duration) * 100;
            const tag = sectionTags?.[sec.name];
            const look = TAGS.find((t) => t.value === tag);
            return (
              <button
                type="button"
                key={sec.name}
                onClick={() => play(sec.start, sec.end)}
                aria-label={`Play part ${index + 1}`}
                data-section-name={sec.name}
                data-section-tag={tag ?? ""}
                className={`absolute top-0 h-full cursor-pointer flex items-center justify-center overflow-hidden text-[10px] border-r border-white ${
                  tag === "SKIP" ? "cs-hatch line-through font-semibold" : look ? "font-bold" : "font-medium"
                }`}
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  backgroundColor: look?.bg ?? "#f3f4f6",
                  color: look?.fg ?? "#374151",
                  boxShadow: look ? `inset 0 -3px 0 ${look.edge}` : undefined,
                }}
                title={`Part ${index + 1}, ${formatDuration(sec.start * 1000)} to ${formatDuration(sec.end * 1000)}`}
              >
                {width > 2.5 && <span className={width < 5 ? "hidden sm:inline" : undefined}>{index + 1}</span>} {/* on a phone a long song has no room for the numbers: the colours show the choices, the rows below carry the numbers */}
              </button>
            );
          })}
          {/* Playhead indicator */}
          {duration > 0 && (
            <div
              className="absolute top-0 h-full w-0.5 bg-violet-800 z-10 pointer-events-none"
              style={{ left: `${(currentTime / duration) * 100}%` }}
            />
          )}
        </div>
      )}

      {/* Waveform */}
      <div className="relative min-h-[100px]">
        <div ref={containerRef} className="w-full" />
        {/* parts that will be left out are washed out on the wave itself */}
        {ready && duration > 0 && sections && nameSongSections(sections).filter((sec) => sectionTags?.[sec.name] === "SKIP").map((sec) => (
          <div
            key={sec.name}
            aria-hidden
            className="cs-hatch pointer-events-none absolute inset-y-0 z-10 bg-white/70"
            style={{ left: `${(sec.start / duration) * 100}%`, width: `${((sec.end - sec.start) / duration) * 100}%` }}
          />
        ))}
        {!ready && (
          <p role={failed ? "alert" : "status"} className="absolute inset-0 flex items-center justify-center px-3 text-center text-sm text-gray-600">
            {failed ? "Audio could not be loaded. Refresh to try again." : "Loading audio…"}
          </p>
        )}
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="outline" size="sm" className="h-11 w-11 sm:h-9 sm:w-9" onClick={restart} aria-label="Restart audio" disabled={!ready}>
          <SkipBack className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="sm" className="h-11 w-11 sm:h-9 sm:w-9" onClick={togglePlay} aria-label={playing ? "Pause audio" : "Play audio"} disabled={!ready}>
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <span className="text-sm text-gray-500 tabular-nums">
          {ready ? `${formatDuration(currentTime * 1000)} / ${formatDuration(duration * 1000)}` : "--:-- / --:--"}
        </span>
        {ready && sections && sections.length > 0 && (
          <ul aria-label="What the colours mean" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600 sm:ml-auto">
            {TAGS.map((t) => (
              <li key={t.value} className="flex items-center gap-1">
                <span aria-hidden className={`h-3 w-3 rounded-[3px] border ${t.value === "SKIP" ? "cs-hatch" : ""}`} style={{ backgroundColor: t.bg, borderColor: t.edge }} />
                {t.label}
              </li>
            ))}
            <li className="flex items-center gap-1">
              <span aria-hidden className="h-3 w-3 rounded-[3px] border border-gray-400 bg-gray-100" />
              Blank: ChoreoSync picks
            </li>
          </ul>
        )}
      </div>
    </div>
  );
}
