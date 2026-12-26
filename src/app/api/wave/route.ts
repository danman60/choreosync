import { NextResponse } from "next/server";
import { measureWave } from "@/lib/audio";
import { createClient } from "@/lib/supabase/server";

/** GET /api/wave?songId=xxx&type=original|cut answers with the shape of the sound, so the page can draw it without fetching the whole file. */
export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { searchParams } = new URL(request.url);
  const songId = searchParams.get("songId");
  const type = searchParams.get("type");
  if (!songId || (type !== "original" && type !== "cut")) {
    return NextResponse.json({ error: "Valid song and file type required" }, { status: 400 });
  }

  const { data: song } = await supabase
    .from("cs_songs")
    .select("storage_path, cut_storage_path")
    .eq("id", songId)
    .eq("user_id", user.id)
    .single();
  const storagePath = type === "cut" ? song?.cut_storage_path : song?.storage_path;
  const { data: sound } = storagePath ? await supabase.storage.from("choreosync").download(storagePath) : { data: null };
  if (!sound) return NextResponse.json({ error: "Sound not found" }, { status: 404 });

  try {
    const wave = await measureWave(Buffer.from(await sound.arrayBuffer()));
    return NextResponse.json(wave, { headers: { "Cache-Control": "no-store" } }); // the next person in this browser must not get it
  } catch (error) {
    console.error("wave could not be measured:", error);
    return NextResponse.json({ error: "This sound could not be measured" }, { status: 422 }); // the page then does it itself
  }
}
