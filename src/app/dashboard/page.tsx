import { sessionNotice } from "@/lib/supabase/session-notice";
import { enabled } from "@/lib/api/enabled";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { DashboardClient } from "./dashboard-client";
import type { Project } from "@/lib/types";

export default async function DashboardPage() {
  const notice = await sessionNotice();
  if (notice) return notice;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect("/login");

  const { error: profileError } = await supabase.from("cs_profiles").upsert(
    { id: user.id, email: user.email ?? null },
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (profileError) {
    return <main className="mx-auto max-w-md p-8"><h1 className="text-xl font-semibold">Your account is signed in</h1><p className="mt-3 text-sm text-gray-600">We could not prepare your music workspace. Refresh this page to try again.</p></main>;
  }


  const { data: projects } = await supabase
    .from("cs_projects")
    .select("*")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  // Get song counts per project
  const { data: songCounts } = await supabase
    .from("cs_songs")
    .select("project_id")
    .eq("user_id", user.id);

  const countMap: Record<string, number> = {};
  songCounts?.forEach((s) => {
    countMap[s.project_id] = (countMap[s.project_id] || 0) + 1;
  });

  return (
    <DashboardClient
      showSettings={enabled(user.id)}
      projects={(projects as Project[]) || []}
      songCounts={countMap}
      userEmail={user.email || ""}
    />
  );
}
