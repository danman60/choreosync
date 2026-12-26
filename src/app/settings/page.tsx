import { sessionNotice } from "@/lib/supabase/session-notice";
import { notFound } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { listKeys } from "@/lib/api/kit/keys";
import theme from "@/components/editor-theme.module.css";
import { settingsOwner } from "./owner";
import { Access } from "./access";

export default async function Settings() {
  const notice = await sessionNotice();
  if (notice) return notice;

  const owner = await settingsOwner();
  if (!owner) notFound();
  const keys = await listKeys(owner.api, owner.studioId).catch(() => null);
  return (
    <div className={`${theme.workspace} flex h-dvh flex-col bg-gray-50 text-gray-900 tabular-nums`}>
      <header className="border-b bg-white">
        <div className="mx-auto flex max-w-4xl items-center gap-4 px-4 py-2">
          <Link href="/dashboard" className="flex min-h-11 items-center gap-2 rounded text-sm font-medium hover:text-violet-700 focus-visible:outline-2">
            <ArrowLeft size={16} aria-hidden /> Projects
          </Link>
          <span className="border-l pl-4 font-semibold">Settings</span>
        </div>
      </header>
      <main className="min-h-0 overflow-y-auto">
        <div className="mx-auto max-w-4xl space-y-4 px-4 py-5 sm:space-y-6 sm:py-8">
          <h1 className="text-2xl font-bold">API and AI access</h1>
          {keys ? <Access account={owner.userId} initialKeys={keys} /> :
            <p role="alert">We could not load your keys. Refresh this page to try again.</p>}
        </div>
      </main>
    </div>
  );
}
