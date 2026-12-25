import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const NO_CONNECTION = "The connection dropped. Check it, refresh this page and try again.";

/** What to show for a failed request. A dropped connection arrives as a TypeError with the browser's own words, "Failed to fetch". */
export function problemText(error: unknown): string {
  return error instanceof TypeError ? NO_CONNECTION : error instanceof Error ? error.message : String(error);
}
