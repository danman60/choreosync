import { apiOn } from "./kit/keys";

export function enabled(account: string) {
  return !!process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() && apiOn(account);
}
