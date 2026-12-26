import { createServerClient } from "@supabase/ssr";
import { currentCaller } from "@/lib/api/kit/acting";
import { clientAs } from "@/lib/api/kit/user-client";
import { cookies } from "next/headers";

export async function createClient() {
  const caller = currentCaller();
  if (caller) {
    return clientAs(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      caller.userId
    );
  }
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // The `setAll` method was called from a Server Component.
            // This can be ignored if you have middleware refreshing sessions.
          }
        },
      },
    }
  );
}
