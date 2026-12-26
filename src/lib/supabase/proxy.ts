import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  const deadline = AbortSignal.timeout(5000);
  // A refresh can stage cookies before getUser finishes. Commit only a definitive result.
  const pending: Parameters<SetAllCookies>[0] = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        fetch: (input, init) => fetch(input, { ...init, signal: deadline }),
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          pending.push(...cookiesToSet);
        },
      },
    }
  );

  // Auth may back off and retry a token refresh. Bound the entire check as well as its fetches.
  const timedOut = new Promise<null>((resolve) => {
    deadline.addEventListener("abort", () => resolve(null), { once: true });
  });
  const result = await Promise.race([supabase.auth.getUser(), timedOut]).catch((error) => {
    if (deadline.aborted || isAuthRetryableFetchError(error) || error?.name === "AbortError" || error?.name === "TimeoutError") {
      return null;
    }
    throw error;
  });
  if (!result || isAuthRetryableFetchError(result.error) || (result.error?.status ?? 0) >= 500) {
    return NextResponse.next();
  }

  const { user } = result.data;
  // Protected routes
  const isProtected =
    request.nextUrl.pathname.startsWith("/dashboard") ||
    request.nextUrl.pathname.startsWith("/project") ||
    request.nextUrl.pathname.startsWith("/song");

  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", request.nextUrl.pathname);
    return NextResponse.redirect(url);
  }

  // Redirect logged-in users away from login
  if (request.nextUrl.pathname === "/login" && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return NextResponse.redirect(url);
  }

  pending.forEach(({ name, value }) => request.cookies.set(name, value));
  const response = NextResponse.next({ request });
  pending.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
  return response;
}
