import { createServerClient, type SetAllCookies } from "@supabase/ssr";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

export async function updateSession(request: NextRequest) {
  const deadline = AbortSignal.timeout(5000);
  const pending: Parameters<SetAllCookies>[0] = [];

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      global: {
        async fetch(input, init) {
          const response = await fetch(input, { ...init, signal: deadline });
          // Auth treats only 502/503/504 as retryable. Other 5xx responses must
          // not turn a failed refresh into a session removal either.
          if (response.status >= 500 && ![502, 503, 504].includes(response.status)) {
            throw new Error("Sign-in service unavailable");
          }
          return response;
        },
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

  // Refresh retries can outlast an individual fetch. Bound the whole check.
  const timedOut = new Promise<null>((resolve) => {
    deadline.addEventListener("abort", () => resolve(null), { once: true });
  });
  const result = await Promise.race([supabase.auth.getUser(), timedOut]).catch((error) => {
    if (deadline.aborted || isAuthRetryableFetchError(error) ||
        error?.name === "AbortError" || error?.name === "TimeoutError") return null;
    throw error;
  });

  // A refresh may already have rotated the session before the user lookup stalled.
  // Forward exactly the SDK's updates, including on redirects and timeouts.
  pending.forEach(({ name, value }) => request.cookies.set(name, value));
  function withCookies(response: NextResponse) {
    pending.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
    return response;
  }

  const path = request.nextUrl.pathname;
  const isProtected =
    path.startsWith("/dashboard") ||
    path.startsWith("/project") ||
    path.startsWith("/song");

  if (!result || isAuthRetryableFetchError(result.error)) {
    if (isProtected || path === "/settings") {
      // A private page would otherwise repeat the stalled lookup. This request-only
      // hint can only suppress data. It never supplies an identity or grants access.
      const headers = new Headers(request.headers);
      headers.set("x-choreosync-auth-unavailable", "1");
      return withCookies(NextResponse.next({ request: { headers } }));
    }
    return withCookies(NextResponse.next({ request }));
  }

  const { user } = result.data;
  if (isProtected && !user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.searchParams.set("redirect", request.nextUrl.pathname);
    return withCookies(NextResponse.redirect(url));
  }

  // Redirect logged-in users away from login
  if (path === "/login" && user) {
    const url = request.nextUrl.clone();
    url.pathname = "/dashboard";
    return withCookies(NextResponse.redirect(url));
  }

  return withCookies(NextResponse.next({ request }));
}
