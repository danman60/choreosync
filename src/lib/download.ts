import type { SupabaseClient } from "@supabase/supabase-js";

export const linkSeconds = 3600;

export async function downloadAddress(db: SupabaseClient, path: string, filename: string) {
  const { data, error } = await db.storage.from("choreosync").createSignedUrl(path, linkSeconds);
  if (error || !data) return null;
  // The library would leave & and # in the filename as they are.
  return { url: `${data.signedUrl}&download=${encodeURIComponent(filename)}`, filename };
}
