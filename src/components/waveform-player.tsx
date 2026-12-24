"use client";

import { useRef, useEffect, useState, useCallback, useImperativeHandle } from "react";
import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { Play, Pause, SkipBack } from "lucide-react";
import { formatDuration, nameSongSections } from "@/lib/types";
import type { SongSection, SectionTag } from "@/lib/types";

/** What a page can do with the player: play a stretch of the song, and ask where the song is. */
export interface PlayerControls {
  play: (from?: number, to?: number) => void;
  time: () => number;
}

interface Props {
  ref?: Ref<PlayerControls>;
  audioUrl: string;
  sections?: SongSection[];
  sectionTags?: Record<string, SectionTag>;
  onTimeUpdate?: (time: number) => void;
}

/** The player that was started last. The song and the cut share a page, and only one of them may be heard. */
let sounding: import("wavesurfer.js").default | undefined;

export function WaveformPlayer({
  ref,
  audioUrl,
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

    async function init() {
      const WaveSurfer = (await import("wavesurfer.js")).default;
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
        <div className="relative h-7 rounded overflow-hidden bg-gray-100">
          {nameSongSections(sections).map((sec, index) => {
            const left = (sec.start / duration) * 100;
            const width = ((sec.end - sec.start) / duration) * 100;
            const tag = sectionTags?.[sec.name];
            const isTagged = tag && tag !== "SKIP";
            const isSkipped = tag === "SKIP";
            const bg = isSkipped ? "#fee2e2" : isTagged ? "#ddd6fe" : "#ede9fe";
            return (
              <button
                type="button"
                key={sec.name}
                onClick={() => play(sec.start, sec.end)}
                aria-label={`Play part ${index + 1}`}
                data-section-name={sec.name}
                data-section-tag={tag ?? ""}
                className={`absolute top-0 h-full cursor-pointer flex items-center justify-center overflow-hidden text-[10px] border-r border-white ${
                  isSkipped ? "text-[#991b1b] line-through font-semibold" : isTagged ? "text-[#111827] font-bold ring-1 ring-inset ring-violet-700" : "text-[#374151] font-medium"
                }`}
                style={{
                  left: `${left}%`,
                  width: `${width}%`,
                  backgroundColor: bg,
                }}
                title={`Part ${index + 1}, ${formatDuration(sec.start * 1000)} to ${formatDuration(sec.end * 1000)}`}
              >
                {width > 2.5 && <span>{index + 1}</span>}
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
        {!ready && (
          <p role={failed ? "alert" : "status"} className="absolute inset-0 flex items-center justify-center px-3 text-center text-sm text-gray-600">
            {failed ? "Audio could not be loaded. Refresh to try again." : "Loading audio…"}
          </p>
        )}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3">
        <Button variant="outline" size="sm" className="h-11 w-11 sm:h-9 sm:w-9" onClick={restart} aria-label="Restart audio" disabled={!ready}>
          <SkipBack className="h-4 w-4" />
        </Button>
        <Button variant="outline" size="sm" className="h-11 w-11 sm:h-9 sm:w-9" onClick={togglePlay} aria-label={playing ? "Pause audio" : "Play audio"} disabled={!ready}>
          {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
        </Button>
        <span className="text-sm text-gray-500 tabular-nums">
          {ready ? `${formatDuration(currentTime * 1000)} / ${formatDuration(duration * 1000)}` : "--:-- / --:--"}
        </span>
      </div>
    </div>
  );
}
