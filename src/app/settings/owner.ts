import "server-only";
import { api, enabled } from "@/lib/api/config";
import { createClient } from "@/lib/supabase/server";

export async function settingsOwner() {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user || !enabled(user.id) || !(await api.owner(user.id, user.id))) return null;
  return { studioId: user.id, userId: user.id };
}
