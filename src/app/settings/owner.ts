import "server-only";
import { enabled } from "@/lib/api/enabled";
import { createClient } from "@/lib/supabase/server";

export async function settingsOwner() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user || !enabled(user.id)) return null;
  const { api } = await import("@/lib/api/config");
  if (!(await api.owner(user.id, user.id))) return null;
  return { api, studioId: user.id, userId: user.id };
}
