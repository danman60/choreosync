import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { ApiConfig } from "./kit/types";
import { apiOn } from "./kit/keys";
import { operations } from "./operations";

export function enabled(account: string) {
  return !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && apiOn(account);
}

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
    if (error || data.user?.id !== userId) return null;
    return { studioName: "Personal ChoreoSync account", timeZone: "America/New_York" };
  },
  operations,
};
