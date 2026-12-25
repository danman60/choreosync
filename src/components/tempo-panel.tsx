"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MAX_TEMPO, MIN_TEMPO } from "@/lib/types";

interface Props {
  bpm: number | null;
  wanders: boolean;
  hasChoices: boolean;
  busy: boolean;
  /** Starts the song and says where it is, so taps can be placed in the music. */
  player: () => { play: (from?: number) => void; time: () => number } | null;
  onChange: (beat: { tempo: number; one?: number }) => void;
}

/** No tempo finder is always right, so the choreographer can correct the beat. The parts and joins follow it. */
export function TempoPanel({ bpm, wanders, hasChoices, busy, player, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [taps, setTaps] = useState<number[] | null>(null);

  const fits = (tempo: number) => tempo >= MIN_TEMPO && tempo <= MAX_TEMPO;
  const tapped = taps && taps.length >= 8 ? (60 * (taps.length - 1)) / (taps[taps.length - 1] - taps[0]) : null;
  const typedTempo = Number(typed);

  function tap() {
    const time = player()?.time();
    if (time === undefined) return;
    setTaps((all) => {
      const last = all?.at(-1);
      // a pause or a jump in the song starts the count again
      return !all || last === undefined || time <= last || time - last > 2 ? [time] : [...all, time];
    });
  }

  function use(beat: { tempo: number; one?: number }) {
    if (hasChoices && !window.confirm("The parts will move to the new beat, so your choices for them start over. Go on?")) return;
    setTaps(null);
    setTyped("");
    setOpen(false);
    onChange(beat);
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">{bpm ? `The beat: ${bpm} a minute` : "No steady beat was found"}</CardTitle>
          <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" aria-expanded={open} disabled={busy} onClick={() => setOpen(!open)}>
            {open ? "Close" : "Correct the beat"}
          </Button>
        </div>
        <p className="mt-1 text-sm text-gray-700">
          {bpm
            ? "Parts are two counts of eight, and the music is always joined on a 1. If this is not how you count the song, correct it."
            : "The song is split every 8 seconds. Tap the beat or type it, and the music will be joined on a 1."}
        </p>
        {bpm && wanders && (
          <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            This song speeds up and slows down, so a join can land beside the count. Listen to each join before you use the cut.
          </p>
        )}
      </CardHeader>
      {open && (
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-2">
            {bpm && (
              <>
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={busy || !fits(bpm / 2)} onClick={() => use({ tempo: bpm / 2 })}>
                  Half ({Math.round(bpm / 2)})
                </Button>
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={busy || !fits(bpm * 2)} onClick={() => use({ tempo: bpm * 2 })}>
                  Double ({Math.round(bpm * 2)})
                </Button>
              </>
            )}
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (fits(typedTempo)) use({ tempo: typedTempo });
              }}
            >
              <label className="grid gap-1 text-xs font-medium text-gray-600">
                Beats a minute
                <Input type="number" min={MIN_TEMPO} max={MAX_TEMPO} step="any" required value={typed} onChange={(e) => setTyped(e.target.value)} className="min-h-11 w-28 tabular-nums sm:min-h-9" />
              </label>
              <Button type="submit" variant="outline" size="sm" className="min-h-11 sm:min-h-9" disabled={busy || !fits(typedTempo)}>
                Use this number
              </Button>
            </form>
          </div>

          {taps === null ? (
            <Button
              variant="outline"
              className="min-h-11"
              disabled={busy}
              onClick={() => {
                player()?.play(player()?.time()); // from here on: a part that was playing would stop at its own end
                setTaps([]);
              }}
            >
              Tap the beat
            </Button>
          ) : (
            <div className="space-y-3 rounded-lg border border-violet-200 bg-violet-50 p-3">
              <p className="text-sm text-gray-700">The song is playing. Tap on every beat, and make your first tap a 1. Go for at least two counts of eight.</p>
              <div className="flex flex-wrap items-center gap-3">
                <Button
                  className="h-20 w-full touch-manipulation text-lg sm:w-44"
                  onPointerDown={tap}
                  onKeyDown={(e) => {
                    if (e.key === " " || e.key === "Enter") {
                      e.preventDefault();
                      if (!e.repeat) tap();
                    }
                  }}
                >
                  Tap{taps.length ? ` · ${((taps.length - 1) % 8) + 1}` : ""}
                </Button>
                <p role="status" className="text-sm tabular-nums text-gray-700">
                  {tapped ? `About ${Math.round(tapped)} beats a minute` : `${taps.length} of 8 taps`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" className="min-h-11 sm:min-h-9" disabled={busy || !tapped || !fits(tapped)} onClick={() => tapped && use({ tempo: tapped, one: taps[0] })}>
                  Use my beat
                </Button>
                <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" onClick={() => setTaps([])}>
                  Start again
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
