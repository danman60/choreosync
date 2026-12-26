import { addProject, changeProjectName } from "@/lib/music-workspace";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { defineOperation, listInput, listOutput, notFound } from "../kit";

const project = z.object({
  project_id: z.uuid().describe("Project to open or rename."),
  name: z.string().describe("Name shown in Projects."),
  created_at: z.iso.datetime({ offset: true }).describe("When the project was created."),
});

export const listProjects = defineOperation({
  name: "list_projects", method: "GET", path: "/projects",
  title: "List projects",
  description: "Find projects and their song counts, newest first. Open one with list_songs to see its music.",
  input: z.object(listInput),
  output: listOutput(project.extend({ song_count: z.number().int().describe("Songs in this project.") })),
  async run({ userId }, { limit, cursor }) {
    const client = await createClient();
    const projects = () => client.from("cs_projects");
    let query = projects().select("id,name,created_at,cs_songs(count)").eq("user_id", userId);
    if (cursor !== undefined) {
      if (!z.uuid().safeParse(cursor).success) throw notFound("Project");
      const { data, error } = await projects().select("created_at").eq("user_id", userId).eq("id", cursor).maybeSingle();
      if (error) throw error;
      if (!data) throw notFound("Project");
      query = query.or(`created_at.lt.${data.created_at},and(created_at.eq.${data.created_at},id.lt.${cursor})`);
    }
    const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(limit + 1);
    if (error) throw error;
    return {
      items: data.slice(0, limit).map(row => ({
        project_id: row.id, name: row.name, created_at: row.created_at, song_count: row.cs_songs[0].count,
      })),
      next_cursor: data.length > limit ? data[limit - 1].id : null,
    };
  },
});

const name = z.string().trim().min(1).describe("Project name to show in Projects.");

export const createProject = defineOperation({
  name: "create_project", method: "POST", path: "/projects",
  title: "Create project",
  description: "Start an empty project. The owner can add audio on the project page.",
  input: z.object({ name }), output: project,
  async run({ userId }, input) {
    const { data, error } = await addProject(await createClient(), userId, input.name).select("id,name,created_at").single();
    if (error) throw error;
    return { project_id: data.id, name: data.name, created_at: data.created_at };
  },
});

export const renameProject = defineOperation({
  name: "rename_project", method: "PATCH", path: "/projects/{project_id}",
  title: "Rename project",
  description: "Change the name on the project. All songs and cuts stay in place.",
  input: z.object({ project_id: project.shape.project_id, name }), output: project,
  async run(_, input) {
    const { data, error } = await changeProjectName(await createClient(), input.project_id, input.name).select("id,name,created_at").maybeSingle();
    if (error) throw error;
    if (!data) throw notFound("Project");
    return { project_id: data.id, name: data.name, created_at: data.created_at };
  },
});
