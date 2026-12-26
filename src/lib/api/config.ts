import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { ApiConfig } from "./kit/types";
import { enabled } from "./enabled";
import { operations } from "./operations";

function db() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export const api: ApiConfig = {
  app: "choreosync",
  name: "ChoreoSync",
  prefix: "cs",
  about: "Prepare music for dance routines in the key maker’s personal account. You can choose parts and lengths and retrieve finished cuts.",
  db,
  async owner(studioId, userId) {
    if (studioId !== userId || !enabled(userId)) return null;
    const { data, error } = await db().auth.admin.getUserById(userId);
    const user = data.user;
    if (error || user?.id !== userId || user.deleted_at) return null;
    if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return null;
    return { studioName: "Personal ChoreoSync account", timeZone: "America/New_York" };
  },
  operations,
};
