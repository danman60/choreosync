import { NO_CONNECTION } from "@/lib/utils";

/** Saves a finished cut as a file. The page fetches the song first: given only its address, Safari's engine can open an mp3 as a player in place of the page instead of saving it. */
export async function saveCut(songId: string) {
  const response = await fetch(`/api/download?songId=${songId}&type=cut`);
  const data = await response.json().catch(() => null); // a server's error page is not JSON
  if (!data?.url) throw new Error(data?.error ?? NO_CONNECTION);
  const audio = await fetch(data.url).catch(() => null);
  if (!audio?.ok) throw new Error("The cut could not be fetched, so nothing was downloaded. Try again.");
  const url = URL.createObjectURL(await audio.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = data.filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
