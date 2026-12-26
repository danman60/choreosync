import Image from "next/image";
import Link from "next/link";
import { Music, Zap, Clock, Download, ArrowRight } from "lucide-react";

const steps = [
  { icon: Music, title: "Upload your tracks", description: "Create a project, add MP3 or WAV files, and choose a routine duration." },
  { icon: Zap, title: "Choose the parts", description: "Listen to the original track, say which parts to keep or leave out, and make a cut." },
  { icon: Download, title: "Preview and export", description: "Play the cut, change your choices, and download the MP3 with its measured duration." },
];

const features = [
  { icon: Clock, title: "Routine durations", description: "Choose solo, duo, small group, large group, production, or a custom duration." },
  { icon: Zap, title: "You decide what stays", description: "Choose where the cut starts and ends, keep the parts you must have, and leave out the rest." },
  { icon: Music, title: "Normalized audio", description: "The editor applies crossfades and loudness normalization to the finished cut." },
  { icon: Download, title: "Project exports", description: "Download cuts in batches and export measured cut details for StudioBeat recital planning." },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#ffffff] text-[#111827]">
      <header className="border-b border-[#e5e7eb]">
        <nav className="mx-auto flex max-w-6xl items-center justify-between px-5 py-3 sm:px-8" aria-label="Main navigation">
          <Link href="/" className="text-xl font-bold tracking-tight text-[#111827] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5b21b6]">
            <span>Choreo<span className="text-[#5b21b6]">Sync</span></span>
          </Link>
          <Link href="/login" className="rounded-md px-3 py-2 text-sm font-semibold text-[#374151] hover:bg-[#f3f4f6] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5b21b6]">Sign in</Link>
        </nav>
      </header>

      <main>
        <section data-anim="page" className="mx-auto max-w-6xl px-5 pb-12 pt-10 text-center sm:px-8 sm:pt-14">
          <h1 className="mx-auto max-w-3xl text-[clamp(2rem,4.8vw,3.6rem)] font-bold leading-[1.08] tracking-tight text-balance text-[#111827]">
            Competition music cuts
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-[#374151] sm:text-lg">
            Upload songs, review their sections and create music edits to fit your dance routines.
          </p>
          <Link href="/login" className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#5b21b6] px-6 py-3 font-semibold text-[#ffffff] transition-colors hover:bg-[#4c1d95] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#5b21b6]">
            Open music editor <ArrowRight className="h-4 w-4" />
          </Link>
          <figure className="mx-auto mt-9 max-w-4xl overflow-hidden rounded-xl border border-[#e5e7eb] bg-[#f8fafc] shadow-sm">
            <picture>
              <source media="(max-width: 640px)" srcSet="/demo-cut-mobile.png" />
              <Image src="/demo-cut-desktop.png" width={1440} height={900} priority alt="Actual ChoreoSync editor showing chosen parts, the finished cut and its download buttons" className="h-auto w-full" />
            </picture>
            <figcaption className="border-t border-[#e5e7eb] bg-[#ffffff] px-4 py-3 text-sm text-[#4b5563]">The ChoreoSync editor with a cut of <a className="inline-flex min-h-11 items-center underline" href="https://commons.wikimedia.org/wiki/File:Josh_Woodward_-_21_-_Airplane_Mode.ogg">&ldquo;Airplane Mode&rdquo; by Josh Woodward</a> (<a className="inline-flex min-h-11 items-center underline" href="https://creativecommons.org/licenses/by/3.0/us/">CC BY 3.0 US</a>).</figcaption>
          </figure>
        </section>

        <section className="bg-[#f8fafc] px-5 py-14 sm:px-8 sm:py-16">
          <div className="mx-auto max-w-5xl">
            <h2 className="mb-8 text-center text-3xl font-bold text-balance text-[#111827]">How it works</h2>
            <div className="grid gap-6 md:grid-cols-3">
              {steps.map(({ icon: Icon, title, description }) => (
                <div key={title} className="rounded-xl border border-[#e5e7eb] bg-[#ffffff] p-5">
                  <Icon className="mb-3 h-6 w-6 text-[#5b21b6]" />
                  <h3 className="mb-2 font-semibold text-[#111827]">{title}</h3>
                  <p className="text-sm leading-relaxed text-[#374151]">{description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="px-5 py-14 sm:px-8 sm:py-16">
          <div className="mx-auto max-w-5xl">
            <h2 className="mb-8 text-center text-3xl font-bold text-balance text-[#111827]">Routine tools</h2>
            <div className="grid gap-5 sm:grid-cols-2">
              {features.map(({ icon: Icon, title, description }) => (
                <div key={title} className="flex gap-4 rounded-xl border border-[#e5e7eb] p-5">
                  <Icon className="mt-0.5 h-6 w-6 shrink-0 text-[#5b21b6]" />
                  <div>
                    <h3 className="mb-1 font-semibold text-[#111827]">{title}</h3>
                    <p className="text-sm leading-relaxed text-[#374151]">{description}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e5e7eb] px-5 py-6 sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-3 text-sm text-[#4b5563]">
          <span>ChoreoSync {new Date().getFullYear()}</span>
          <span>Competition music editing</span>
        </div>
      </footer>
    </div>
  );
}
