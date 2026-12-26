"use client";

import { addProject, changeProjectName } from "@/lib/music-workspace";
import { useState, useSyncExternalStore } from "react";
import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Plus, Music, FolderOpen, LogOut, MoreVertical, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import type { Project } from "@/lib/types";
import theme from "@/components/editor-theme.module.css";
import { cn } from "@/lib/utils";

interface Props {
  projects: Project[];
  songCounts: Record<string, number>;
  userEmail: string;
  showSettings: boolean;
}

export function DashboardClient({ projects, songCounts, userEmail, showSettings }: Props) {
  // The date's style and day depend on the visitor's browser, so the server leaves it blank.
  const inBrowser = useSyncExternalStore(() => () => {}, () => true, () => false);
  const [newProjectName, setNewProjectName] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [renameDialog, setRenameDialog] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Project | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const router = useRouter();
  const supabase = createClient();

  async function createProject(e: React.FormEvent) {
    e.preventDefault();
    if (!newProjectName.trim()) return;
    setCreating(true);
    setCreateError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      setCreating(false);
      setCreateError("Your session ended. Sign in again.");
      return;
    }

    const { error } = await addProject(supabase, user.id, newProjectName);

    if (!error) {
      setNewProjectName("");
      setDialogOpen(false);
      router.refresh();
    } else {
      setCreateError("Could not create the project. Check your connection and try again.");
    }
    setCreating(false);
  }

  async function renameProject(e: React.FormEvent) {
    e.preventDefault();
    if (!renameDialog || !renameDialog.name.trim()) return;

    const { error } = await changeProjectName(supabase, renameDialog.id, renameDialog.name);
    if (error) return setChangeError("Could not rename the project. Check your connection and try again.");

    setRenameDialog(null);
    router.refresh();
  }

  async function deleteProject(id: string) {
    // The songs go with their project, so their files are looked up first and removed last:
    // a delete that fails must not leave songs without their music.
    const { data: songs, error: readError } = await supabase
      .from("cs_songs")
      .select("storage_path, cut_storage_path")
      .eq("project_id", id);
    const { error } = readError ? { error: readError } : await supabase.from("cs_projects").delete().eq("id", id);
    if (error) return setChangeError("Could not delete the project. Check your connection and try again.");

    const paths = (songs ?? []).flatMap((s) => [s.storage_path, s.cut_storage_path]).filter(Boolean) as string[];
    if (paths.length > 0) await supabase.storage.from("choreosync").remove(paths);
    setDeleteConfirm(null);
    router.refresh();
  }

  async function handleSignOut() {
    await supabase.auth.signOut({ scope: "local" }); // only this browser, other devices stay signed in
    router.push("/");
    router.refresh();
  }

  return (
    <div className={cn(theme.workspace, "min-h-screen bg-gray-50")}>
      <header className="border-b bg-white">
        <div className="mx-auto max-w-5xl flex items-center justify-between px-4 py-3">
          <Link href="/dashboard">
            <span className="text-xl font-bold text-gray-900">
              Choreo<span className="text-violet-600">Sync</span>
            </span>
          </Link>
          <div className={showSettings ? "flex items-center gap-1 sm:gap-3" : "flex items-center gap-3"}>
            <span className="text-sm text-gray-500 hidden sm:inline">{userEmail}</span>
            {showSettings && (
              <Button asChild variant="ghost" size="sm" className="min-h-11 sm:min-h-8">
                <Link href="/settings" prefetch={false}>Settings</Link>
              </Button>
            )}
            <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={handleSignOut}>
              <LogOut className="h-4 w-4" aria-hidden />
              Sign out
            </Button>
          </div>
        </div>
      </header>

      <main data-anim="page" className="mx-auto max-w-5xl px-4 py-8">
        <div className="flex items-center justify-between mb-6">
          <h1 className="text-2xl font-bold text-gray-900">Projects</h1>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button>
                <Plus className="mr-2 h-4 w-4" />
                New Project
              </Button>
            </DialogTrigger>
            <DialogContent className={theme.workspace}>
              <DialogHeader>
                <DialogTitle>Create Project</DialogTitle>
                <DialogDescription>Give your competition music project a name.</DialogDescription>
              </DialogHeader>
              <form onSubmit={createProject} className="space-y-4">
                {createError && <p role="alert" className="text-sm text-red-700">{createError}</p>}
                <div className="space-y-1.5">
                  <Label htmlFor="project-name">Project Name</Label>
                  <Input
                    id="project-name"
                    placeholder="Spring Recital 2026"
                    value={newProjectName}
                    onChange={(e) => setNewProjectName(e.target.value)}
                    autoFocus
                  />
                </div>
                <Button type="submit" disabled={creating || !newProjectName.trim()}>
                  {creating ? "Creating..." : "Create"}
                </Button>
              </form>
            </DialogContent>
          </Dialog>
        </div>

        {projects.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-16 text-center">
              <FolderOpen className="h-12 w-12 text-gray-300 mb-4" />
              <h3 className="text-lg font-medium text-gray-900 mb-1">No projects yet</h3>
              <p className="text-sm text-gray-500 mb-4">
                Create a project to start uploading and editing your competition music.
              </p>
              <Button onClick={() => setDialogOpen(true)}>
                <Plus className="mr-2 h-4 w-4" />
                Create your first project
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div data-anim="stagger" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {projects.map((project) => (
              <Card
                key={project.id}
                className="hover:border-violet-300 hover:shadow-md transition-all h-full relative group"
              >
                <Link href={`/project/${project.id}`} className="block">
                  <CardHeader className="pb-2 pr-14">
                    <CardTitle className="text-base leading-snug wrap-anywhere">{project.name}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <div className="flex items-center gap-1.5 text-sm text-gray-500">
                      <Music className="h-3.5 w-3.5" />
                      {songCounts[project.id] || 0} song
                      {(songCounts[project.id] || 0) !== 1 ? "s" : ""}
                    </div>
                    <p className="text-xs text-gray-400 mt-1 min-h-4">
                      {inBrowser && new Date(project.created_at).toLocaleDateString()}
                    </p>
                  </CardContent>
                </Link>

                {/* Context menu */}
                <div className="absolute top-3 right-3">
                  {/* not modal: Rename and Delete open a window from here, and closing it would put back the menu's lock on the whole page */}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-11 w-11 p-0 transition-opacity focus-visible:opacity-100 data-[state=open]:opacity-100 sm:h-8 sm:w-8 sm:opacity-0 sm:group-hover:opacity-100"
                        aria-label={`Rename or delete ${project.name}`}
                        onClick={(e) => e.preventDefault()}
                      >
                        <MoreVertical className="h-4 w-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className={theme.workspace}>
                      <DropdownMenuItem
                        onClick={(e) => {
                          e.preventDefault();
                          setChangeError(null);
                          setRenameDialog({ id: project.id, name: project.name });
                        }}
                      >
                        <Pencil className="mr-2 h-3.5 w-3.5" />
                        Rename
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        className="text-red-700"
                        onClick={(e) => {
                          e.preventDefault();
                          setChangeError(null);
                          setDeleteConfirm(project);
                        }}
                      >
                        <Trash2 className="mr-2 h-3.5 w-3.5" />
                        Delete
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </Card>
            ))}
          </div>
        )}
      </main>

      {/* Rename dialog */}
      <Dialog open={!!renameDialog} onOpenChange={(open) => !open && setRenameDialog(null)}>
        <DialogContent className={theme.workspace} aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle>Rename Project</DialogTitle>
          </DialogHeader>
          <form onSubmit={renameProject} className="space-y-4">
            {changeError && <p role="alert" className="text-sm text-red-700">{changeError}</p>}
            <Label htmlFor="rename-project" className="sr-only">Project Name</Label>
            <Input
              id="rename-project"
              value={renameDialog?.name || ""}
              onChange={(e) =>
                setRenameDialog((prev) => prev ? { ...prev, name: e.target.value } : null)
              }
              autoFocus
            />
            <div className="flex gap-2">
              <Button type="submit" disabled={!renameDialog?.name.trim()}>
                Save
              </Button>
              <Button type="button" variant="ghost" onClick={() => setRenameDialog(null)}>
                Cancel
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete confirm dialog */}
      <Dialog open={!!deleteConfirm} onOpenChange={(open) => !open && setDeleteConfirm(null)}>
        <DialogContent className={theme.workspace}>
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">Delete &ldquo;{deleteConfirm?.name}&rdquo;?</DialogTitle>
          </DialogHeader>
          <DialogDescription className="text-sm text-gray-600">
            This will permanently delete the project and all its songs. This cannot be undone.
          </DialogDescription>
          {changeError && <p role="alert" className="text-sm text-red-700">{changeError}</p>}
          <div className="flex gap-2 mt-4">
            <Button variant="destructive" onClick={() => deleteConfirm && deleteProject(deleteConfirm.id)}>
              Delete
            </Button>
            <Button variant="ghost" onClick={() => setDeleteConfirm(null)}>
              Cancel
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
