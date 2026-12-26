"use client";

import { useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";
import { NO_CONNECTION } from "@/lib/utils";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(
    searchParams.get("error") ? "That email link did not work. It may be old, already used, or opened in another browser. Ask for a new one below." : null
  );
  const requested = searchParams.get("redirect") || "/dashboard";
  const redirect = /^\/(?![/\\])\S*$/.test(requested) ? requested : "/dashboard";

  const supabase = createClient();

  async function handleMagicLink() {
    if (!email.trim()) return;
    setLoading(true);
    setError(null);
    setMessage(null);
    const callback = new URL("/auth/callback", window.location.origin);
    callback.searchParams.set("redirect", redirect);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: callback.toString(), shouldCreateUser: false }, // signing in never makes an account
    });
    if (error?.status === 429) setError("Too many links were asked for. Wait a minute, then try again.");
    else if (error) setError(error.status ? "We could not send a link to this address. If you are new here, sign up first." : NO_CONNECTION);
    else setMessage("Open the sign-in link from your email in this browser.");
    setLoading(false);
  }

  async function handleEmailAuth(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setMessage(null);

    if (isSignUp) {
      const { error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback?redirect=${redirect}`,
        },
      });
      if (error) {
        setError(error.status ? error.message : NO_CONNECTION); // no status: the request never arrived
      } else {
        setMessage("Check your email for a confirmation link. If you already have a login with us, no email comes: sign in instead."); // the service does not say which
      }
    } else {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (error) {
        setError(error.status ? error.message : NO_CONNECTION); // no status: the request never arrived
      } else {
        router.push(redirect);
        router.refresh();
      }
    }
    setLoading(false);
  }

  return (
    <Card className="w-full max-w-md border-[#e5e7eb] bg-[#ffffff] text-[#111827]">
      <CardHeader className="text-center">
        <Link href="/" className="inline-block justify-center mb-2">
          <span className="text-2xl font-bold text-[#111827]">
            Choreo<span className="text-[#5b21b6]">Sync</span>
          </span>
        </Link>
        <CardTitle className="text-xl text-[#111827]">
          {isSignUp ? "Create an account" : "Welcome back"}
        </CardTitle>
        <CardDescription className="text-[#4b5563]">
          {isSignUp
            ? "Sign up to start creating competition-ready music cuts"
            : "Sign in to your ChoreoSync account"}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form onSubmit={handleEmailAuth} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="email" className="text-[#111827]">Email</Label>
            <Input
              id="email"
              className="border-[#d1d5db] bg-[#ffffff] text-[#111827] placeholder:text-[#4b5563]"
              type="email"
              placeholder="you@studio.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password" className="text-[#111827]">Password</Label>
            <Input
              id="password"
              className="border-[#d1d5db] bg-[#ffffff] text-[#111827] placeholder:text-[#4b5563]"
              type="password"
              placeholder="Min 6 characters"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={6}
            />
          </div>
          {error && (
            <p role="alert" className="text-sm text-[#991b1b]">{error}</p>
          )}
          {message && (
            <p role="status" className="text-sm text-[#166534]">{message}</p>
          )}
          <Button type="submit" className="w-full bg-[#5b21b6] text-[#ffffff] hover:bg-[#4c1d95]" disabled={loading}>
            {loading ? "..." : isSignUp ? "Sign Up" : "Sign In"}
          </Button>
        </form>
        <Button type="button" variant="outline" className="w-full border-[#d1d5db] bg-[#ffffff] text-[#111827] disabled:bg-[#e5e7eb] disabled:text-[#4b5563] disabled:opacity-100" disabled={loading || !email.trim()} onClick={handleMagicLink}>
          Email me a sign-in link
        </Button>

        <p className="text-center text-sm text-[#4b5563]">
          {isSignUp ? "Already have an account?" : "Don't have an account?"}{" "}
          <button
            type="button"
            className="text-[#5b21b6] hover:underline font-medium"
            onClick={() => {
              setIsSignUp(!isSignUp);
              setError(null);
              setMessage(null);
            }}
          >
            {isSignUp ? "Sign in" : "Sign up"}
          </button>
        </p>
      </CardContent>
    </Card>
  );
}
