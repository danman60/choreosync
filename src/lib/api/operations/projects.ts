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
