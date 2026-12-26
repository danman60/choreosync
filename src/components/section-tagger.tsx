"use client";

import { useState, useMemo } from "react";
import { SaveStatus, type SaveState } from "@/components/save-status";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { SongSection, SectionTag } from "@/lib/types";
import { durationInWords, formatDuration, nameSongSections } from "@/lib/types";

/** One look per choice, shared by the buttons, the rows and the strip above the wave. */
export const TAGS: { value: SectionTag; label: string; color: string; desc: string; row: string; bg: string; fg: string; edge: string }[] = [
  { value: "KEEP", label: "Keep if it fits", color: "bg-emerald-100 text-emerald-800 border-emerald-300", desc: "Picked first when there is room", row: "border-l-emerald-300 bg-emerald-50", bg: "#d1fae5", fg: "#065f46", edge: "#059669" },
  { value: "SKIP", label: "Leave out", color: "bg-red-100 text-red-800 border-red-300", desc: "Never in the cut", row: "border-l-red-300 bg-red-50", bg: "#fee2e2", fg: "#991b1b", edge: "#b91c1c" },
  { value: "MUST", label: "Always keep", color: "bg-violet-100 text-violet-800 border-violet-300", desc: "Always in the cut, whole", row: "border-l-violet-500 bg-violet-50", bg: "#ddd6fe", fg: "#4c1d95", edge: "#5b21b6" },
  { value: "OPEN", label: "Start here", color: "bg-blue-100 text-blue-800 border-blue-300", desc: "The cut opens with this part", row: "border-l-blue-300 bg-blue-50", bg: "#dbeafe", fg: "#1e40af", edge: "#1d4ed8" },
  { value: "FINALE", label: "End here", color: "bg-amber-100 text-amber-800 border-amber-300", desc: "The cut finishes with this part", row: "border-l-amber-300 bg-amber-50", bg: "#fef3c7", fg: "#92400e", edge: "#b45309" },
];

/** One sentence: what is chosen so far, against the length asked for. */
function cutSummary(chosen: number, target: number, hasChoices: boolean) {
  const [have, want, gap] = [chosen, target, Math.abs(chosen - target)].map(durationInWords);
  const near = Math.abs(chosen - target) <= 5;
  if (!hasChoices) {
    return chosen - target < -5
      ? `Only ${have} of music is available for a cut of ${want}.`
      : `ChoreoSync will choose about ${want} from ${have} of music.`;
  }
  if (near) return `You have chosen ${have} for a cut of ${want}.`;
  return chosen > target
    ? `You have chosen ${have}. Your cut is ${want}, so that is ${gap} too long.`
    : `Chosen so far: ${have}. Your cut is ${want}, so ChoreoSync fills the other ${gap}.`;
}

interface Props {
  sections: SongSection[];
  saves: Record<string, SaveState>;
  sectionTags: Record<string, SectionTag>;
  targetDurationMs: number | null;
  onTagChange: (sectionName: string, tag: SectionTag | null) => void;
  onClear: () => void;
  onPlay: (section: SongSection) => void;
}

export function SectionTagger({
  sections,
  saves,
  sectionTags,
  targetDurationMs,
  onTagChange,
  onClear,
  onPlay,
}: Props) {
  const [expandedHelp, setExpandedHelp] = useState(false);

  // Name sections (part1, part2, etc.)
  const namedSections = useMemo(() => nameSongSections(sections), [sections]);

  // Calculate selected duration (simulate the algorithm)
  const selectedDuration = useMemo(() => {
    let total = 0;
    for (const sec of namedSections) {
      const tag = sectionTags[sec.name];
      if (tag === "SKIP") continue;
      // If there are explicit KEEP/MUST tags, only count tagged sections
      const hasExplicitTags = Object.values(sectionTags).some(
        (t) => t === "KEEP" || t === "MUST" || t === "OPEN" || t === "FINALE"
      );
      if (hasExplicitTags && !tag) continue;
      total += sec.end - sec.start;
    }
    return total;
  }, [namedSections, sectionTags]);

  const hasIncludedTags = Object.values(sectionTags).some((tag) => tag === "KEEP" || tag === "MUST" || tag === "OPEN" || tag === "FINALE");
  const targetSec = targetDurationMs ? targetDurationMs / 1000 : null;
  const durationDiff = targetSec ? selectedDuration - targetSec : null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base leading-snug text-balance">Choose the parts of the song</CardTitle>
          <button
            className="min-h-10 shrink-0 whitespace-nowrap rounded-md px-2 text-sm font-medium text-violet-600 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 sm:min-h-8"
            aria-expanded={expandedHelp}
            onClick={() => setExpandedHelp(!expandedHelp)}
          >
            {expandedHelp ? "Hide help" : "How this works"}
          </button>
        </div>
        {expandedHelp && (
          <div className="text-sm text-gray-600 space-y-1 mt-2 p-3 bg-gray-50 rounded-lg">
            <p>A part is two counts of eight. Press a part to hear it. Say what you want for any part, leave the rest blank, and ChoreoSync picks for you. It may use only one count of eight of a part you left blank. To reach the exact length, the music may be played a little faster or slower. The cut says by how much.</p>
            <ul className="list-disc list-inside space-y-0.5">
              <li><strong>Always keep</strong>: this part is always in the cut, whole</li>
              <li><strong>Keep if it fits</strong>: picked first when there is room</li>
              <li><strong>Leave out</strong>: never in the cut</li>
              <li><strong>Start here</strong>: the cut opens with this part</li>
              <li><strong>End here</strong>: the cut finishes with this part</li>
            </ul>
          </div>
        )}
        {targetSec && durationDiff !== null && (
          <p className={`mt-2 text-sm ${durationDiff > 5 && hasIncludedTags ? "font-medium text-amber-700" : durationDiff < -5 && !hasIncludedTags ? "font-medium text-red-700" : "text-gray-700"}`}>
            {cutSummary(selectedDuration, targetSec, hasIncludedTags)}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-2 lg:space-y-1.5">
        {namedSections.map((sec, index) => {
          const save = saves[sec.name];
          const currentTag = sectionTags[sec.name] || null;
          const duration = sec.end - sec.start;

          return (
            <div
              key={sec.name}
              data-anim="choice-row"
              className={`flex flex-col items-start gap-2 rounded-lg border border-l-4 border-gray-200 px-3 py-2 lg:py-1 lg:flex-row lg:flex-wrap lg:items-center lg:gap-3 ${TAGS.find((tag) => tag.value === currentTag)?.row ?? "border-l-gray-200 bg-gray-50"}`}
            >
              <div className="flex-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onPlay(sec)}
                  aria-label={`Play part ${index + 1}`}
                  className="flex min-h-10 flex-wrap items-center gap-2 rounded text-left hover:text-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 sm:min-h-8"
                >
                  <Play className="h-4 w-4 text-violet-600" aria-hidden />
                  <span className={`text-sm font-medium ${currentTag === "SKIP" ? "text-gray-600 line-through" : "text-gray-900"}`}>
                    Part {index + 1} of {namedSections.length}
                  </span>
                  <span className="text-xs text-gray-600 tabular-nums">
                    {formatDuration(sec.start * 1000)} to {formatDuration(sec.end * 1000)} ({durationInWords(duration)})
                    {index === 0 ? ", start of the song" : index === namedSections.length - 1 ? ", end of the song" : ""}
                  </span>
                </button>
              </div>

              <div className="grid w-full grid-cols-3 gap-1.5 lg:flex lg:w-auto lg:items-center">
                {TAGS.map((tag) => (
                  <button
                    key={tag.value}
                    onClick={() =>
                      onTagChange(
                        sec.name,
                        currentTag === tag.value ? null : tag.value
                      )
                    }
                    className={`min-h-11 min-w-0 rounded border px-1 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-600 sm:min-h-8 sm:px-2 ${
                      currentTag === tag.value
                        ? tag.color
                        : "bg-white text-gray-600 border-gray-300 hover:border-gray-500"
                    }`}
                    data-anim="press"
                    aria-pressed={currentTag === tag.value}
                    aria-label={`${tag.label}: part ${index + 1}`}
                    title={tag.desc}
                  >
                    {tag.label}
                  </button>
                ))}
                <span className="flex items-center justify-center lg:order-first lg:w-16">
                  <SaveStatus state={save} />
                </span>
              </div>
              {save?.status === "failed" && (
                <p role="alert" className="w-full text-sm font-medium text-red-800">{save.message}</p>
              )}
            </div>
          );
        })}

        {Object.keys(sectionTags).length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            className="min-h-11 text-sm text-gray-600 sm:min-h-8"
            onClick={onClear}
          >
            Clear all choices
          </Button>
        )}
        {saves.clear?.status === "failed" ? (
          <p role="alert" className="text-sm font-medium text-red-800">{saves.clear.message}</p>
        ) : saves.clear && (
          <div className="flex min-h-11 items-center px-3"><SaveStatus state={saves.clear} /></div>
        )}
      </CardContent>
    </Card>
  );
}
